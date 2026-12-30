'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const semver = require('semver');
const hostVersion = require('../version');
const pluginPackageStore = require('./plugin-package-store');
const {
  readPackage,
  digestFiles,
  RECEIPT_FILE,
  MAX_PACKAGE_BYTES,
} = require('./plugin-package-inspector');

const LOCK_FIELDS = ['id', 'version', 'source', 'sourceHash', 'publisherId', 'packageSha256'];
const DEFAULT_SOURCES = [
  { id: 'localhost', url: 'http://127.0.0.1:3001/api/v1', priority: 0, enabled: true },
];

const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sourceUrlHash(url) {
  return sha256Hex(typeof url === 'string' ? url : '');
}

function validatePluginId(id) {
  if (
    typeof id !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) ||
    /[ .]$/.test(id) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(id)
  ) {
    throw new Error('Invalid plugin ID');
  }
  return id;
}

function validateProjectId(projectId) {
  if (
    typeof projectId !== 'string' ||
    !projectId.trim() ||
    projectId.length > 128 ||
    /[\\/\0]/.test(projectId) ||
    [...projectId].some(char => char.charCodeAt(0) < 32)
  ) {
    throw new Error('Invalid project ID');
  }
  return projectId;
}

function normalizeLocks(entries = []) {
  if (!Array.isArray(entries)) throw new Error('Invalid plugin lock list');
  const seen = new Set();
  const list = [];
  for (const row of entries) {
    if (
      !row ||
      !LOCK_FIELDS.every(key => typeof row[key] === 'string' && row[key].length <= 256) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(row.id) ||
      !row.version ||
      !row.source ||
      !isDigest(row.sourceHash) ||
      !isDigest(row.packageSha256) ||
      seen.has(row.id)
    ) {
      throw new Error('Invalid or duplicate plugin lock');
    }
    validatePluginId(row.id);
    seen.add(row.id);
    list.push(Object.fromEntries(LOCK_FIELDS.map(key => [key, row[key]])));
  }
  return list;
}

function assertSafeSourceUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) throw new Error('Unsafe marketplace source URL');
  const url = new URL(rawUrl);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  ) {
    throw new Error('Unsafe marketplace source URL');
  }
  return url.toString().replace(/\/+$/, '');
}

function checkCompatibility(manifest) {
  const engines = manifest?.engines;
  if (!engines) return;
  if (engines.codexomics && !semver.satisfies(hostVersion.version, engines.codexomics)) {
    throw new Error('Incompatible application version');
  }
  if (engines.pluginApi && !semver.satisfies(hostVersion.pluginApiVersion, engines.pluginApi)) {
    throw new Error('Incompatible plugin API version');
  }
}

function vaultKeyFor(lock) {
  return sha256Hex(
    JSON.stringify([
      lock.id,
      lock.version,
      lock.source,
      lock.sourceHash,
      lock.publisherId || '',
      lock.packageSha256,
    ])
  );
}

async function statIfExists(target) {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeFilesStrict(directory, files) {
  await fs.mkdir(directory, { recursive: true });
  for (const [name, content] of files) {
    const destination = path.join(directory, name);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, content, { flag: 'wx' });
  }
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function inspectDirectoryPackage(packageDir, pluginId) {
  const files = await pluginPackageStore.readDirectory(packageDir, { allowReceipt: true });
  const raw = files.get(RECEIPT_FILE);
  if (!raw) throw new Error('Vaulted package receipt is missing');
  files.delete(RECEIPT_FILE);
  const manifest = JSON.parse(files.get('plugin.json')?.toString('utf8') || 'null');
  if (!manifest || manifest.id !== pluginId || typeof manifest.version !== 'string' || !manifest.version) {
    throw new Error('Vaulted package manifest mismatch');
  }
  const installedSha256 = digestFiles(manifest, files);
  const receipt = JSON.parse(raw.toString('utf8'));
  if (
    receipt.pluginId !== pluginId ||
    receipt.version !== manifest.version ||
    !isDigest(receipt.packageSha256) ||
    receipt.installedSha256 !== installedSha256
  ) {
    throw new Error('Vaulted package integrity mismatch');
  }
  return {
    manifest,
    files,
    installedSha256,
    packageSha256: receipt.packageSha256,
    attested: true,
    raw,
  };
}

class PluginProjectEnvironmentManager {
  constructor({ userData, userPluginsPath, readInstallState, fetchImpl } = {}) {
    this.userData = userData;
    this.userPluginsPath = userPluginsPath;
    this.readInstallState = readInstallState;
    this.fetchImpl = fetchImpl || globalThis.fetch;
    this.vaultRoot = path.join(userData, 'plugin-versions');
    this.stateFile = path.join(userData, 'plugin-environments.json');
    this.runtimeSources = new Map();
    this.tail = Promise.resolve();
    this.state = null;
  }

  run(work) {
    const result = this.tail.then(work);
    this.tail = result.catch(() => {});
    return result;
  }

  syncRuntimeSources(sources = []) {
    if (!Array.isArray(sources)) throw new Error('Invalid marketplace source list');
    const next = new Map();
    for (const entry of sources) {
      if (!entry || !entry.enabled || typeof entry.id !== 'string' || !entry.id.trim()) continue;
      try {
        const url = assertSafeSourceUrl(entry.url);
        next.set(entry.id, { id: entry.id, url, enabled: true });
      } catch {
        // Ignore unsafe source URLs.
      }
    }
    this.runtimeSources = next;
    return this.runtimeSources.size;
  }

  async readConfiguredSources() {
    const byKey = new Map();
    const register = source => {
      if (!source || !source.enabled || typeof source.id !== 'string' || !source.id.trim()) return;
      try {
        const url = assertSafeSourceUrl(source.url);
        const hash = sourceUrlHash(url);
        byKey.set(`${source.id}:${hash}`, { id: source.id, url, hash, enabled: true });
      } catch {
        // Ignore unsafe configured source URLs.
      }
    };

    // 1. Persisted marketplace-settings.json (or config.json fallback)
    const configDir = path.join(this.userData, 'config');
    let persisted = null;
    try {
      const marketCfg = await readJsonIfExists(path.join(configDir, 'marketplace-settings.json'));
      if (Array.isArray(marketCfg?.sources)) persisted = marketCfg.sources;
    } catch {
      // Ignore malformed optional config file.
    }
    if (!persisted) {
      try {
        const mainCfg = await readJsonIfExists(path.join(configDir, 'config.json'));
        if (Array.isArray(mainCfg?.marketplace?.sources)) persisted = mainCfg.marketplace.sources;
      } catch {
        // Ignore malformed optional config file.
      }
    }
    for (const source of persisted || DEFAULT_SOURCES) register(source);

    // 2. Runtime-synced sources from trusted Settings / Genome Browser windows
    for (const source of this.runtimeSources.values()) register(source);

    return [...byKey.values()];
  }

  async loadState() {
    if (this.state) return this.state;
    try {
      const parsed = JSON.parse(await fs.readFile(this.stateFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.projects && typeof parsed.projects === 'object') {
        this.state = {
          revision: Number.isInteger(parsed.revision) ? parsed.revision : 0,
          projects: parsed.projects,
        };
        return this.state;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    this.state = { revision: 0, projects: {} };
    return this.state;
  }

  async persistState(nextState) {
    await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
    const temporary = `${this.stateFile}.${crypto.randomUUID()}`;
    try {
      await fs.writeFile(temporary, JSON.stringify(nextState), { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, this.stateFile);
      this.state = nextState;
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {});
    }
  }

  async assertSafePluginVaultRoot(pluginId) {
    validatePluginId(pluginId);
    await fs.mkdir(this.vaultRoot, { recursive: true });
    const rootStat = await fs.lstat(this.vaultRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      throw new Error('Unsafe plugin version vault root');
    }
    const entries = await fs.readdir(this.vaultRoot);
    for (const name of entries) {
      if (name !== pluginId && name.normalize('NFC').toLowerCase() === pluginId.normalize('NFC').toLowerCase()) {
        throw new Error('Plugin version vault collides with another package identity');
      }
    }
    const pluginDir = path.join(this.vaultRoot, pluginId);
    const pluginStat = await statIfExists(pluginDir);
    if (pluginStat && (!pluginStat.isDirectory() || pluginStat.isSymbolicLink())) {
      throw new Error('Unsafe plugin version directory');
    }
    return pluginDir;
  }

  vaultEntryPath(pluginId, key) {
    validatePluginId(pluginId);
    if (!isDigest(key)) throw new Error('Invalid plugin vault key');
    return path.join(this.vaultRoot, pluginId, key);
  }

  async inspectVaultEntry(lock) {
    const key = vaultKeyFor(lock);
    const entryDir = this.vaultEntryPath(lock.id, key);
    for (const folder of [this.vaultRoot, path.join(this.vaultRoot, lock.id), entryDir]) {
      const stat = await statIfExists(folder);
      if (!stat) return null;
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new Error('Unsafe plugin version vault entry');
      }
    }
    const identityRaw = await pluginPackageStore.readBounded(path.join(entryDir, 'identity.json'), 16384);
    const identity = JSON.parse(identityRaw.toString('utf8'));
    if (
      !identity ||
      identity.id !== lock.id ||
      identity.version !== lock.version ||
      identity.source !== lock.source ||
      identity.sourceHash !== lock.sourceHash ||
      (identity.publisherId || '') !== (lock.publisherId || '') ||
      identity.packageSha256 !== lock.packageSha256 ||
      !isDigest(identity.installedSha256)
    ) {
      throw new Error('Vaulted package provenance mismatch');
    }
    const disk = await inspectDirectoryPackage(path.join(entryDir, 'package'), lock.id);
    if (
      disk.manifest.version !== lock.version ||
      disk.packageSha256 !== lock.packageSha256 ||
      disk.installedSha256 !== identity.installedSha256
    ) {
      throw new Error('Vaulted package receipt mismatch');
    }
    checkCompatibility(disk.manifest);
    return {
      key,
      identity,
      manifest: disk.manifest,
      installedSha256: disk.installedSha256,
      packageSha256: disk.packageSha256,
    };
  }

  async storeVerifiedPackageInVault(lock, { files, manifest, rawReceipt, archiveSha256 = null }) {
    const pluginDir = await this.assertSafePluginVaultRoot(lock.id);
    const key = vaultKeyFor(lock);
    const destination = path.join(pluginDir, key);

    // If an immutable entry already exists, verify it and reuse without overwriting.
    if (await statIfExists(destination)) {
      const existing = await this.inspectVaultEntry(lock);
      if (!existing) throw new Error('Existing vault entry is unreadable');
      return existing;
    }

    await fs.mkdir(pluginDir, { recursive: true });
    const stageDir = path.join(this.vaultRoot, `.stage-${crypto.randomUUID()}`);
    await fs.mkdir(stageDir);
    try {
      const packageFiles = new Map(files);
      packageFiles.delete(RECEIPT_FILE);
      if (!packageFiles.has('plugin.json')) {
        packageFiles.set('plugin.json', Buffer.from(JSON.stringify(manifest, null, 2)));
      }
      if (manifest.execution !== 'data' && !packageFiles.has('index.js')) {
        packageFiles.set('index.js', Buffer.from(`module.exports = ${JSON.stringify(manifest)};\n`));
      }
      const installedSha256 = digestFiles(manifest, packageFiles);
      const receiptBuffer =
        rawReceipt ||
        Buffer.from(
          JSON.stringify({
            pluginId: lock.id,
            version: manifest.version,
            packageSha256: lock.packageSha256,
            installedSha256,
          })
        );
      packageFiles.set(RECEIPT_FILE, receiptBuffer);

      const packageDir = path.join(stageDir, 'package');
      await writeFilesStrict(packageDir, packageFiles);
      const verified = await inspectDirectoryPackage(packageDir, lock.id);
      if (verified.packageSha256 !== lock.packageSha256 || verified.installedSha256 !== installedSha256) {
        throw new Error('Staged vault package verification failed');
      }
      checkCompatibility(verified.manifest);

      const identity = {
        id: lock.id,
        version: lock.version,
        source: lock.source,
        sourceHash: lock.sourceHash,
        publisherId: lock.publisherId || '',
        packageSha256: lock.packageSha256,
        installedSha256: verified.installedSha256,
        archiveSha256: isDigest(archiveSha256) ? archiveSha256 : null,
        storedAt: new Date().toISOString(),
      };
      await fs.writeFile(path.join(stageDir, 'identity.json'), JSON.stringify(identity), { flag: 'wx', mode: 0o600 });

      try {
        await fs.rename(stageDir, destination);
      } catch (error) {
        if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY') {
          const existing = await this.inspectVaultEntry(lock);
          if (existing) return existing;
        }
        throw error;
      }
      return await this.inspectVaultEntry(lock);
    } finally {
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async readMatchingProfileInstall(lock) {
    if (!this.readInstallState || !this.userPluginsPath) return null;
    const state = await this.readInstallState();
    const record = state?.records && Object.hasOwn(state.records, lock.id) ? state.records[lock.id] : null;
    if (!record || record.id !== lock.id || !isDigest(record.installedSha256)) return null;
    const recordSourceHash = sourceUrlHash(record.sourceUrl || '');
    if (
      record.version !== lock.version ||
      record.source !== lock.source ||
      recordSourceHash !== lock.sourceHash ||
      (record.publisherId || '') !== (lock.publisherId || '') ||
      record.packageSha256 !== lock.packageSha256
    ) {
      return null;
    }
    const installPath = path.join(this.userPluginsPath, lock.id);
    const disk = await pluginPackageStore.loadPackage(installPath, lock.id);
    if (
      !disk.attested ||
      disk.installedSha256 !== record.installedSha256 ||
      disk.packageSha256 !== lock.packageSha256 ||
      disk.manifest.version !== lock.version
    ) {
      return null;
    }
    checkCompatibility(disk.manifest);
    const files = await pluginPackageStore.readDirectory(installPath, { allowReceipt: true });
    const rawReceipt = files.get(RECEIPT_FILE);
    files.delete(RECEIPT_FILE);
    return {
      files,
      manifest: disk.manifest,
      rawReceipt,
      archiveSha256: record.archiveSha256 || null,
    };
  }

  async archiveInstalledRecord(pluginId, record) {
    if (!record || !isDigest(record.packageSha256) || !isDigest(record.installedSha256) || !record.source) {
      return null;
    }
    const lock = {
      id: pluginId,
      version: record.version,
      source: record.source,
      sourceHash: sourceUrlHash(record.sourceUrl || ''),
      publisherId: record.publisherId || '',
      packageSha256: record.packageSha256,
    };
    const matched = await this.readMatchingProfileInstall(lock);
    if (!matched) return null;
    return this.run(() => this.storeVerifiedPackageInVault(lock, matched));
  }

  async fetchVerifiedReleaseForLock(lock, sources) {
    if (lock.source === 'manual') {
      throw new Error(`Manual package "${lock.id}@${lock.version}" is not available locally; import it first`);
    }
    const matchingSources = sources.filter(s => s.id === lock.source && s.hash === lock.sourceHash);
    if (!matchingSources.length) {
      throw new Error(`Marketplace source "${lock.source}" is not configured or its URL does not match this lock`);
    }
    if (typeof this.fetchImpl !== 'function') {
      throw new Error('Network fetch is unavailable');
    }
    const source = matchingSources[0];
    const baseUrl = source.url.replace(/\/+$/, '');

    // 1. Fetch plugin catalog entry (direct endpoint with list fallback)
    let pluginRecord = null;
    const directUrl = `${baseUrl}/plugins/${encodeURIComponent(lock.id)}`;
    try {
      const directResp = await this.fetchImpl(directUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (directResp.ok) {
        const directJson = await directResp.json();
        pluginRecord = directJson?.data?.plugin || directJson?.data || directJson?.plugin || directJson;
      }
    } catch {
      // Fall through to list endpoint.
    }
    if (!pluginRecord || pluginRecord.id !== lock.id) {
      const listResp = await this.fetchImpl(`${baseUrl}/plugins`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!listResp.ok) {
        throw new Error(`Marketplace query failed: HTTP ${listResp.status}`);
      }
      const listJson = await listResp.json();
      const data = listJson?.data || listJson;
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.plugins)
          ? data.plugins
          : data?.plugins && typeof data.plugins === 'object'
            ? Object.values(data.plugins)
            : [];
      pluginRecord = list.find(entry => entry && entry.id === lock.id) || null;
    }
    if (!pluginRecord || pluginRecord.id !== lock.id) {
      throw new Error(`Plugin "${lock.id}" not found in source "${lock.source}"`);
    }

    const candidates = Array.isArray(pluginRecord.releases) ? pluginRecord.releases : [pluginRecord];
    const release = candidates.find(
      item =>
        item &&
        item.id === lock.id &&
        item.version === lock.version &&
        item.downloadAvailable !== false &&
        !item.withdrawn
    );
    if (!release) {
      throw new Error(`Release "${lock.id}@${lock.version}" is unavailable in source "${lock.source}"`);
    }
    if ((release.publisherId || '') !== (lock.publisherId || '')) {
      throw new Error(`Publisher mismatch for "${lock.id}@${lock.version}"`);
    }
    const archiveSha256 = release.archiveSha256 || release.packageSha256;
    const catalogChecksum = release.security?.checksum;
    if (
      !isDigest(archiveSha256) ||
      !isDigest(catalogChecksum) ||
      (release.packageSha256 && release.packageSha256 !== archiveSha256) ||
      (release.security?.archiveSha256 && release.security.archiveSha256 !== archiveSha256)
    ) {
      throw new Error(`Release "${lock.id}@${lock.version}" lacks verified catalog digests`);
    }
    if (catalogChecksum !== lock.packageSha256) {
      throw new Error(`Catalog digest mismatch for "${lock.id}@${lock.version}"`);
    }
    checkCompatibility({ engines: release.engines });

    // 2. Download verified archive bytes with strict bounds
    const downloadUrl = `${baseUrl}/plugins/${encodeURIComponent(lock.id)}/${encodeURIComponent(lock.version)}/download`;
    const downloadResp = await this.fetchImpl(downloadUrl, {
      method: 'GET',
      headers: { Accept: 'application/zip, application/octet-stream' },
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    if (!downloadResp.ok) {
      throw new Error(`Download failed for "${lock.id}@${lock.version}": HTTP ${downloadResp.status}`);
    }
    if (downloadResp.headers?.get?.('content-type')?.includes('application/json')) {
      throw new Error('Published archive required; JSON fallback is unverified');
    }
    const declared = downloadResp.headers?.get?.('content-length');
    if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_PACKAGE_BYTES)) {
      await downloadResp.body?.cancel?.();
      throw new Error('Plugin archive exceeds download limit');
    }

    let bytes;
    if (downloadResp.body && typeof downloadResp.body.getReader === 'function') {
      const reader = downloadResp.body.getReader();
      const chunks = [];
      let length = 0;
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          length += next.value.byteLength;
          if (length > MAX_PACKAGE_BYTES) throw new Error('Plugin archive exceeds download limit');
          chunks.push(Buffer.from(next.value));
        }
      } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
      } finally {
        reader.releaseLock();
      }
      bytes = Buffer.concat(chunks, length);
    } else {
      bytes = Buffer.from(await downloadResp.arrayBuffer());
      if (bytes.length > MAX_PACKAGE_BYTES) throw new Error('Plugin archive exceeds download limit');
    }

    if (!bytes.length) throw new Error('Downloaded archive is empty');
    if (sha256Hex(bytes) !== archiveSha256) {
      throw new Error(`Downloaded archive digest mismatch for "${lock.id}@${lock.version}"`);
    }

    // 3. Run canonical package inspection (blocks invalid manifests, symlinks, JS in data plugins, etc.)
    const inspected = readPackage({
      data: bytes,
      manifest: { id: lock.id, version: lock.version },
      pluginId: lock.id,
      version: lock.version,
    });
    if (
      inspected.evidence.sha256 !== lock.packageSha256 ||
      inspected.evidence.manifest.id !== lock.id ||
      inspected.evidence.manifest.version !== lock.version
    ) {
      throw new Error(`Inspected package contents differ from lock for "${lock.id}@${lock.version}"`);
    }
    checkCompatibility(inspected.evidence.manifest);
    const files = new Map(inspected.files);
    files.set('plugin.json', Buffer.from(JSON.stringify(inspected.evidence.manifest, null, 2)));
    return {
      files,
      manifest: inspected.evidence.manifest,
      rawReceipt: null,
      archiveSha256,
    };
  }

  /**
   * Inspect a project's isolated environment status relative to its locks.
   * Never leaks URLs or raw plugin source files.
   */
  async getProjectStatus(projectId, rawLocks = []) {
    validateProjectId(projectId);
    const locks = normalizeLocks(rawLocks);
    const state = await this.run(() => this.loadState());
    const bound = Object.hasOwn(state.projects, projectId) ? state.projects[projectId] : null;
    const boundById = new Map((bound?.packages || []).map(entry => [entry.id, entry]));

    const packages = [];
    let readyCount = 0;
    for (const lock of locks) {
      const boundEntry = boundById.get(lock.id) || null;
      let boundVerified = false;
      if (
        boundEntry &&
        boundEntry.version === lock.version &&
        boundEntry.source === lock.source &&
        boundEntry.sourceHash === lock.sourceHash &&
        (boundEntry.publisherId || '') === (lock.publisherId || '') &&
        boundEntry.packageSha256 === lock.packageSha256
      ) {
        try {
          const verified = await this.inspectVaultEntry(lock);
          boundVerified = Boolean(verified && verified.installedSha256 === boundEntry.installedSha256);
        } catch {
          boundVerified = false;
        }
      }
      let vaultCached = boundVerified;
      if (!vaultCached) {
        try {
          vaultCached = Boolean(await this.inspectVaultEntry(lock));
        } catch {
          vaultCached = false;
        }
      }
      if (boundVerified) readyCount++;
      packages.push({
        id: lock.id,
        version: lock.version,
        boundVersion: boundEntry?.version || null,
        boundReady: boundVerified,
        vaultCached,
      });
    }

    const extraBound = bound
      ? (bound.packages || []).filter(entry => !locks.some(lock => lock.id === entry.id)).length
      : 0;
    const environmentReady = locks.length > 0 && readyCount === locks.length && extraBound === 0;
    return {
      projectId,
      revision: state.revision,
      hasEnvironment: Boolean(bound && bound.packages?.length),
      environmentReady,
      readyCount,
      totalLocks: locks.length,
      extraBound,
      updatedAt: bound?.updatedAt || null,
      packages,
    };
  }

  /**
   * One-click atomic two-phase restoration of a project's complete plugin environment.
   * Either every lock resolves, verifies, and commits, or the previous environment stays intact.
   */
  restoreProjectEnvironment({ projectId, locks: rawLocks = [] }) {
    return this.run(async () => {
      validateProjectId(projectId);
      const locks = normalizeLocks(rawLocks);
      const state = await this.loadState();

      if (locks.length === 0) {
        if (!Object.hasOwn(state.projects, projectId)) {
          return {
            success: true,
            projectId,
            revision: state.revision,
            cleared: true,
            restoredCount: 0,
            items: [],
          };
        }
        const projects = { ...state.projects };
        delete projects[projectId];
        await this.persistState({ revision: state.revision + 1, projects });
        return {
          success: true,
          projectId,
          revision: this.state.revision,
          cleared: true,
          restoredCount: 0,
          items: [],
        };
      }

      // Phase 1: Resolve and verify EVERY lock before committing anything.
      const sources = await this.readConfiguredSources();
      const staged = [];
      const items = [];
      const failures = [];

      for (const lock of locks) {
        try {
          // 1a. Check existing immutable vault entry
          let vaultEntry = null;
          try {
            vaultEntry = await this.inspectVaultEntry(lock);
          } catch {
            vaultEntry = null;
          }
          if (vaultEntry) {
            staged.push({ lock, origin: 'vault', vaultEntry });
            items.push({ id: lock.id, version: lock.version, status: 'resolved', origin: 'vault' });
            continue;
          }

          // 1b. Check currently installed profile package
          let profilePkg = null;
          try {
            profilePkg = await this.readMatchingProfileInstall(lock);
          } catch {
            profilePkg = null;
          }
          if (profilePkg) {
            staged.push({ lock, origin: 'profile', payload: profilePkg });
            items.push({ id: lock.id, version: lock.version, status: 'resolved', origin: 'profile' });
            continue;
          }

          // 1c. Fetch exact verified release from configured matching marketplace source
          const downloaded = await this.fetchVerifiedReleaseForLock(lock, sources);
          staged.push({ lock, origin: 'marketplace', payload: downloaded });
          items.push({ id: lock.id, version: lock.version, status: 'resolved', origin: 'marketplace' });
        } catch (error) {
          const reason = error?.message || 'Verification failed';
          failures.push(`${lock.id}@${lock.version}: ${reason}`);
          items.push({ id: lock.id, version: lock.version, status: 'failed', error: reason });
        }
      }

      // Fail closed: keep previous project environment and global profile completely untouched.
      if (failures.length > 0) {
        return {
          success: false,
          projectId,
          revision: state.revision,
          error: failures.join('; '),
          items,
        };
      }

      // Phase 2: Materialize into immutable vault, re-verify every entry on disk, then commit atomically.
      const committedPackages = [];
      for (const entry of staged) {
        const verified =
          entry.origin === 'vault'
            ? await this.inspectVaultEntry(entry.lock)
            : await this.storeVerifiedPackageInVault(entry.lock, entry.payload);
        if (!verified) {
          throw new Error(`Vault verification failed for "${entry.lock.id}@${entry.lock.version}"`);
        }
        committedPackages.push({
          ...entry.lock,
          installedSha256: verified.installedSha256,
          execution: verified.manifest.execution || 'metadata',
        });
      }

      const projects = { ...state.projects };
      Object.defineProperty(projects, projectId, {
        value: {
          projectId,
          updatedAt: new Date().toISOString(),
          packages: committedPackages,
        },
        enumerable: true,
        configurable: true,
      });
      await this.persistState({ revision: state.revision + 1, projects });
      return {
        success: true,
        projectId,
        revision: this.state.revision,
        restoredCount: committedPackages.length,
        items,
      };
    });
  }

  clearProjectEnvironment(projectId) {
    return this.restoreProjectEnvironment({ projectId, locks: [] });
  }

  /**
   * Snapshot of all verified project environments for multi-version runtime consumers
   * (e.g., Genome Browser track presets). Every entry is re-verified on disk and
   * never exposes raw source URLs or executable code.
   */
  snapshot() {
    return this.run(async () => {
      const state = await this.loadState();
      const projects = {};
      for (const [projectId, env] of Object.entries(state.projects)) {
        if (!env || !Array.isArray(env.packages)) continue;
        const verifiedPackages = [];
        for (const pkg of env.packages) {
          try {
            const verified = await this.inspectVaultEntry(pkg);
            if (!verified || verified.installedSha256 !== pkg.installedSha256) continue;
            verifiedPackages.push({
              id: pkg.id,
              version: pkg.version,
              source: pkg.source,
              sourceHash: pkg.sourceHash,
              publisherId: pkg.publisherId || '',
              packageSha256: pkg.packageSha256,
              installedSha256: verified.installedSha256,
              execution: verified.manifest.execution || 'metadata',
              codeExecutionBlocked: true,
              // Only declarative data manifests are projected for runtime rendering.
              manifest:
                verified.manifest.execution === 'data'
                  ? {
                      schemaVersion: verified.manifest.schemaVersion,
                      id: verified.manifest.id,
                      name: verified.manifest.name,
                      description: verified.manifest.description,
                      version: verified.manifest.version,
                      type: verified.manifest.type,
                      execution: 'data',
                      permissions: verified.manifest.permissions || [],
                      contributes: verified.manifest.contributes,
                    }
                  : {
                      id: verified.manifest.id,
                      name: verified.manifest.name,
                      description: verified.manifest.description,
                      version: verified.manifest.version,
                      type: verified.manifest.type,
                      execution: verified.manifest.execution || 'metadata',
                    },
            });
          } catch {
            // Skip any corrupted or incompatible vaulted package.
          }
        }
        if (verifiedPackages.length) {
          Object.defineProperty(projects, projectId, {
            value: {
              projectId,
              updatedAt: env.updatedAt || null,
              packages: verifiedPackages,
            },
            enumerable: true,
            configurable: true,
          });
        }
      }
      return {
        revision: state.revision,
        projects,
      };
    });
  }
}

module.exports = {
  PluginProjectEnvironmentManager,
  normalizeLocks,
  sourceUrlHash,
  vaultKeyFor,
  assertSafeSourceUrl,
  checkCompatibility,
};
