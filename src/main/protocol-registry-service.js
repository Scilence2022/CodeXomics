'use strict';
// @ts-check
/**
 * Main-process Protocol Registry Service.
 *
 * Inventories structured wet-lab / commercial kit / enzyme protocols from two roots:
 *   1. Built-in (read-only):  <appPath>/src/data/protocols/<category>/*.yaml
 *   2. User lab library (rw): <userData>/protocols/<id>.yaml
 *
 * Mirrors SkillRegistryService's security & caching boundary: the renderer never
 * touches the filesystem directly and consumes validated snapshots + on-demand
 * definitions over explicit IPC channels.
 */

const crypto = require('crypto');
const fs = require('fs').promises;
const path = require('path');
const yaml = require('js-yaml');
const {
  PROTOCOL_SCHEMA_VERSION,
  PROTOCOL_CATEGORIES,
  BUILTIN_PRESETS,
  isSafeProtocolId,
  normalizeProtocolId,
  validateProtocolDefinition,
  summarizeProtocol,
} = require('../shared/protocol-schema');
const { parseProtocolPdfText, MAX_AI_PDF_CHARS } = require('../shared/protocol-pdf-parser');
const { extractPdfFromBuffer } = require('./document-reader');

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const PROTOCOL_MAX_BYTES = 512 * 1024;
const MAX_PROTOCOLS_PER_ROOT = 500;
const MAX_PDF_BATCH_SIZE = 20;

function cloneSerializable(value) {
  return JSON.parse(JSON.stringify(value));
}

function isPathInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' || (Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative));
}

function createDiagnostic(severity, message, details = {}) {
  return { severity, message, ...details };
}

class ProtocolRegistryService {
  constructor(options = {}) {
    this.app = options.app || null;
    this.builtinRoot =
      options.builtinRoot ||
      (this.app && typeof this.app.getAppPath === 'function'
        ? path.join(this.app.getAppPath(), 'src', 'data', 'protocols')
        : path.resolve(__dirname, '../data/protocols'));
    this.userRoot =
      options.userRoot ||
      (this.app && typeof this.app.getPath === 'function'
        ? path.join(this.app.getPath('userData'), 'protocols')
        : null);
    this.cacheTtlMs = options.cacheTtlMs || DEFAULT_CACHE_TTL_MS;
    this.cachedSnapshot = null;
    this.cachedFullById = new Map();
    this.cachedAt = 0;
  }

  async _scanYamlFiles(rootDir, maxDepth = 2) {
    const files = [];
    const walk = async (dir, depth) => {
      if (depth > maxDepth || files.length >= MAX_PROTOCOLS_PER_ROOT) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (error) {
        if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return;
        throw error;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (files.length >= MAX_PROTOCOLS_PER_ROOT) break;
        if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full, depth + 1);
        } else if (entry.isFile() && /\.(?:ya?ml|json)$/i.test(entry.name)) {
          files.push(full);
        }
      }
    };
    await walk(rootDir, 0);
    return files;
  }

  async _loadRoot(rootDir, source, diagnostics) {
    const loaded = [];
    if (!rootDir) return loaded;
    const files = await this._scanYamlFiles(rootDir, 2);
    for (const filePath of files) {
      if (!isPathInside(rootDir, filePath)) {
        diagnostics.push(createDiagnostic('error', 'Protocol file path escapes root directory', { source, filePath }));
        continue;
      }
      try {
        const stat = await fs.stat(filePath);
        if (stat.size > PROTOCOL_MAX_BYTES) {
          diagnostics.push(
            createDiagnostic('error', `Protocol file exceeds ${PROTOCOL_MAX_BYTES} byte limit`, {
              source,
              file: path.relative(rootDir, filePath),
            })
          );
          continue;
        }
        const rawText = await fs.readFile(filePath, 'utf8');
        const parsed = /\.json$/i.test(filePath) ? JSON.parse(rawText) : yaml.load(rawText);
        const fallbackId = path.basename(filePath, path.extname(filePath));
        const validation = validateProtocolDefinition(parsed, { fallbackId, source });
        if (!validation.valid || !validation.protocol) {
          diagnostics.push(
            createDiagnostic('error', `Invalid protocol file: ${validation.errors.join('; ')}`, {
              source,
              file: path.relative(rootDir, filePath),
            })
          );
          continue;
        }
        const protocol = {
          ...validation.protocol,
          source,
          sourceFile: path.relative(rootDir, filePath),
          updatedAt: stat.mtime.toISOString(),
        };
        loaded.push(protocol);
      } catch (error) {
        diagnostics.push(
          createDiagnostic('error', `Failed to parse protocol file: ${error.message}`, {
            source,
            file: path.relative(rootDir, filePath),
          })
        );
      }
    }
    return loaded;
  }

  async loadSnapshot() {
    const diagnostics = [];
    const fullById = new Map();

    const builtinProtocols = await this._loadRoot(this.builtinRoot, 'builtin', diagnostics);
    for (const proto of builtinProtocols) {
      if (fullById.has(proto.id)) {
        diagnostics.push(
          createDiagnostic('warning', `Duplicate built-in protocol id "${proto.id}" skipped`, {
            source: 'builtin',
            file: proto.sourceFile,
          })
        );
        continue;
      }
      fullById.set(proto.id, proto);
    }

    const userProtocols = await this._loadRoot(this.userRoot, 'user', diagnostics);
    let userLoadedCount = 0;
    for (const proto of userProtocols) {
      if (fullById.has(proto.id) && fullById.get(proto.id).source === 'builtin') {
        diagnostics.push(
          createDiagnostic(
            'error',
            `User protocol "${proto.id}" cannot reuse a built-in protocol id; keeping built-in. Use a distinct id (or fork) instead.`,
            { source: 'user', file: proto.sourceFile }
          )
        );
        continue;
      }
      fullById.set(proto.id, proto);
      userLoadedCount++;
    }

    const protocols = [...fullById.values()]
      .sort((a, b) => {
        if (a.category !== b.category) return a.category.localeCompare(b.category);
        return a.name.localeCompare(b.name);
      })
      .map(p => summarizeProtocol(p));

    const protocolsById = {};
    const vendorsSet = new Set();
    const categoryCounts = {};
    for (const summary of protocols) {
      protocolsById[summary.id] = summary;
      if (summary.vendor) vendorsSet.add(summary.vendor);
      categoryCounts[summary.category] = (categoryCounts[summary.category] || 0) + 1;
    }

    const hash = crypto
      .createHash('sha256')
      .update(JSON.stringify(protocols))
      .digest('hex')
      .slice(0, 16);

    this.cachedFullById = fullById;
    return {
      success: true,
      schemaVersion: PROTOCOL_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      registryHash: hash,
      categories: cloneSerializable(PROTOCOL_CATEGORIES),
      builtinPresets: cloneSerializable(BUILTIN_PRESETS),
      vendors: [...vendorsSet].sort((a, b) => a.localeCompare(b)),
      counts: {
        total: protocols.length,
        builtin: builtinProtocols.length,
        user: userLoadedCount,
        byCategory: categoryCounts,
      },
      protocols,
      protocolsById,
      diagnostics,
    };
  }

  async getSnapshot(options = {}) {
    const force = Boolean(options.force);
    if (!force && this.cachedSnapshot && Date.now() - this.cachedAt < this.cacheTtlMs) {
      return cloneSerializable(this.cachedSnapshot);
    }
    try {
      const snapshot = await this.loadSnapshot();
      this.cachedSnapshot = snapshot;
      this.cachedAt = Date.now();
      return cloneSerializable(snapshot);
    } catch (error) {
      return {
        success: false,
        schemaVersion: PROTOCOL_SCHEMA_VERSION,
        generatedAt: new Date().toISOString(),
        registryHash: 'empty',
        categories: cloneSerializable(PROTOCOL_CATEGORIES),
        builtinPresets: cloneSerializable(BUILTIN_PRESETS),
        vendors: [],
        counts: { total: 0, builtin: 0, user: 0, byCategory: {} },
        protocols: [],
        protocolsById: {},
        diagnostics: [createDiagnostic('error', `Protocol snapshot failed: ${error.message}`, { source: 'registry' })],
      };
    }
  }

  async reload() {
    this.cachedSnapshot = null;
    this.cachedAt = 0;
    return this.getSnapshot({ force: true });
  }

  async getProtocol(protocolId) {
    if (!isSafeProtocolId(protocolId)) {
      return { success: false, error: `Invalid protocol id: "${protocolId}"`, protocol: null };
    }
    await this.getSnapshot();
    const proto = this.cachedFullById.get(protocolId) || null;
    if (!proto) {
      return { success: false, error: `Protocol not found: "${protocolId}"`, protocol: null };
    }
    return {
      success: true,
      error: null,
      protocol: cloneSerializable(proto),
    };
  }

  async saveUserProtocol(rawProtocol, options = {}) {
    if (!this.userRoot) {
      return { success: false, error: 'User protocols directory is not configured.' };
    }
    await this.getSnapshot();

    const candidate = { ...(rawProtocol || {}) };
    if (!candidate.id && candidate.name) {
      candidate.id = normalizeProtocolId(candidate.name);
    }

    const validation = validateProtocolDefinition(candidate, { source: 'user' });
    if (!validation.valid || !validation.protocol) {
      return { success: false, error: validation.errors.join('; '), errors: validation.errors };
    }

    const protocol = { ...validation.protocol, source: 'user' };
    const existing = this.cachedFullById.get(protocol.id);
    if (existing && existing.source === 'builtin') {
      return {
        success: false,
        error: `Cannot overwrite built-in protocol "${protocol.id}". Fork it with a new id (e.g. "${protocol.id}_custom") instead.`,
      };
    }
    if (existing && options.overwrite === false) {
      return { success: false, error: `Protocol "${protocol.id}" already exists.` };
    }

    try {
      await fs.mkdir(this.userRoot, { recursive: true });
      const targetPath = path.resolve(this.userRoot, `${protocol.id}.yaml`);
      if (!isPathInside(this.userRoot, targetPath)) {
        return { success: false, error: 'Protocol file path escapes user protocols root.' };
      }

      const toPersist = cloneSerializable(protocol);
      delete toPersist.source;
      delete toPersist.sourceFile;
      delete toPersist.updatedAt;

      const serialized = yaml.dump(toPersist, { lineWidth: 110, noRefs: true, sortKeys: false });
      await fs.writeFile(targetPath, serialized, 'utf8');

      const snapshot = await this.reload();
      const saved = this.cachedFullById.get(protocol.id);
      return {
        success: true,
        protocol: saved ? cloneSerializable(saved) : protocol,
        snapshot,
      };
    } catch (error) {
      return { success: false, error: `Failed to save user protocol: ${error.message}` };
    }
  }

  async forkProtocol(sourceId, overrides = {}) {
    const res = await this.getProtocol(sourceId);
    if (!res.success || !res.protocol) {
      return { success: false, error: res.error || `Source protocol "${sourceId}" not found.` };
    }
    const base = cloneSerializable(res.protocol);
    const desiredId =
      normalizeProtocolId(overrides.id || `${base.id}_lab`) || `${base.id}_lab_${Date.now().toString(36)}`;
    let finalId = desiredId;
    await this.getSnapshot();
    let suffix = 2;
    while (this.cachedFullById.has(finalId)) {
      finalId = `${desiredId}_${suffix++}`;
    }

    const forked = {
      ...base,
      ...overrides,
      id: finalId,
      name: overrides.name || `${base.name} (Lab Custom)`,
      shortName: overrides.shortName || `${base.shortName || base.name} (Lab)`,
      basedOn: base.id,
      source: 'user',
      designConstraints: {
        ...(base.designConstraints || {}),
        ...(overrides.designConstraints || {}),
      },
      benchTemplate: {
        ...(base.benchTemplate || {}),
        ...(overrides.benchTemplate || {}),
      },
    };
    return this.saveUserProtocol(forked, { overwrite: false });
  }

  async deleteUserProtocol(protocolId) {
    if (!this.userRoot) {
      return { success: false, error: 'User protocols directory is not configured.' };
    }
    if (!isSafeProtocolId(protocolId)) {
      return { success: false, error: `Invalid protocol id: "${protocolId}"` };
    }
    await this.getSnapshot();
    const existing = this.cachedFullById.get(protocolId);
    if (!existing) {
      return { success: false, error: `Protocol not found: "${protocolId}"` };
    }
    if (existing.source === 'builtin') {
      return { success: false, error: `Built-in protocol "${protocolId}" is read-only and cannot be deleted.` };
    }

    const targetPath = path.resolve(this.userRoot, existing.sourceFile || `${protocolId}.yaml`);
    if (!isPathInside(this.userRoot, targetPath)) {
      return { success: false, error: 'Target path escapes user protocols directory.' };
    }
    try {
      await fs.unlink(targetPath);
      const snapshot = await this.reload();
      return { success: true, deletedId: protocolId, snapshot };
    } catch (error) {
      return { success: false, error: `Failed to delete protocol: ${error.message}` };
    }
  }

  async importProtocolsFromText(text, format = 'yaml') {
    if (typeof text !== 'string' || !text.trim()) {
      return { success: false, error: 'Import content is empty.' };
    }
    let parsed;
    try {
      parsed = format === 'json' ? JSON.parse(text) : yaml.load(text);
    } catch (error) {
      return { success: false, error: `Failed to parse ${format.toUpperCase()}: ${error.message}` };
    }

    const items = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.protocols)
        ? parsed.protocols
        : [parsed];

    const imported = [];
    const errors = [];
    for (const item of items) {
      const saveRes = await this.saveUserProtocol(item, { overwrite: true });
      if (saveRes.success) {
        imported.push(saveRes.protocol.id);
      } else {
        errors.push(`${item?.id || item?.name || 'entry'}: ${saveRes.error}`);
      }
    }
    const snapshot = await this.reload();
    return {
      success: imported.length > 0 && errors.length === 0,
      importedCount: imported.length,
      importedIds: imported,
      errors,
      snapshot,
    };
  }

  async exportProtocolsToText(protocolIds = null, format = 'yaml') {
    await this.getSnapshot();
    const list = [];
    if (Array.isArray(protocolIds) && protocolIds.length > 0) {
      for (const id of protocolIds) {
        const p = this.cachedFullById.get(id);
        if (p) list.push(cloneSerializable(p));
      }
    } else {
      for (const p of this.cachedFullById.values()) {
        list.push(cloneSerializable(p));
      }
    }
    const cleaned = list.map(p => {
      const copy = { ...p };
      delete copy.sourceFile;
      delete copy.updatedAt;
      return copy;
    });
    const payload = cleaned.length === 1 ? cleaned[0] : { schemaVersion: PROTOCOL_SCHEMA_VERSION, protocols: cleaned };
    const content =
      format === 'json'
        ? JSON.stringify(payload, null, 2)
        : yaml.dump(payload, { lineWidth: 110, noRefs: true, sortKeys: false });
    return { success: true, count: cleaned.length, format, content };
  }

  /**
   * Extract text from a PDF buffer and automatically recognize vendor,
   * catalog number, category, reaction mix, thermocycler, and method steps.
   */
  async parseProtocolPdfBuffer(buffer, options = {}) {
    const fileName = String(options.fileName || 'protocol.pdf');
    await this.getSnapshot();
    const existingIds = new Set([...this.cachedFullById.keys(), ...(Array.isArray(options.reservedIds) ? options.reservedIds : [])]);

    try {
      const extracted = await extractPdfFromBuffer(buffer);
      const parsed = parseProtocolPdfText(extracted.fullText, {
        fileName,
        pageCount: extracted.pageCount,
        isScanned: extracted.isScanned,
        existingIds: [...existingIds],
      });
      return {
        success: parsed.success,
        fileName,
        pageCount: extracted.pageCount,
        isScanned: extracted.isScanned,
        fullTextLength: extracted.totalChars,
        rawTextExcerpt: extracted.fullText.slice(0, MAX_AI_PDF_CHARS),
        protocol: parsed.protocol,
        extractionMeta: parsed.extractionMeta,
        errors: parsed.errors || [],
      };
    } catch (error) {
      return {
        success: false,
        fileName,
        pageCount: 0,
        isScanned: false,
        fullTextLength: 0,
        rawTextExcerpt: '',
        protocol: null,
        extractionMeta: null,
        error: error.message || 'Failed to parse PDF document.',
        errors: [error.message || 'Failed to parse PDF document.'],
      };
    }
  }

  /**
   * Parse a batch of PDF buffers while keeping generated IDs unique across the batch.
   */
  async parseProtocolPdfBatch(files) {
    if (!Array.isArray(files) || files.length === 0) {
      return { success: false, error: 'No PDF files provided.', items: [] };
    }
    const limited = files.slice(0, MAX_PDF_BATCH_SIZE);
    const items = [];
    const reservedIds = [];
    let parsedCount = 0;
    let errorCount = 0;

    for (const file of limited) {
      const fileName = String(file?.fileName || 'protocol.pdf');
      const buf = file?.buffer;
      if (!buf || (typeof buf.byteLength !== 'number' && !Buffer.isBuffer(buf))) {
        errorCount++;
        items.push({
          success: false,
          fileName,
          error: 'Empty or invalid PDF buffer.',
          errors: ['Empty or invalid PDF buffer.'],
        });
        continue;
      }
      const res = await this.parseProtocolPdfBuffer(buf, { fileName, reservedIds });
      if (res.success && res.protocol?.id) {
        parsedCount++;
        reservedIds.push(res.protocol.id);
      } else {
        errorCount++;
      }
      items.push(res);
    }

    return {
      success: parsedCount > 0,
      truncated: files.length > MAX_PDF_BATCH_SIZE,
      totalCount: limited.length,
      parsedCount,
      errorCount,
      items,
    };
  }

  /**
   * Persist multiple user protocols in a single batch and reload the snapshot once.
   */
  async saveUserProtocolsBatch(protocols, options = {}) {
    if (!this.userRoot) {
      return { success: false, error: 'User protocols directory is not configured.', savedIds: [], errors: [] };
    }
    if (!Array.isArray(protocols) || protocols.length === 0) {
      return { success: false, error: 'No protocols to save.', savedIds: [], errors: [] };
    }
    await this.getSnapshot();
    const savedIds = [];
    const errors = [];

    for (const raw of protocols) {
      const res = await this.saveUserProtocol(raw, { overwrite: options.overwrite !== false });
      if (res.success && res.protocol?.id) {
        savedIds.push(res.protocol.id);
      } else {
        errors.push(`${raw?.id || raw?.name || 'protocol'}: ${res.error || 'save failed'}`);
      }
    }

    const snapshot = await this.reload();
    return {
      success: savedIds.length > 0 && errors.length === 0,
      savedCount: savedIds.length,
      savedIds,
      errors,
      snapshot,
    };
  }
}

module.exports = { ProtocolRegistryService };
