// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const {
  PluginProjectEnvironmentManager,
  sourceUrlHash,
  vaultKeyFor,
} = require('../../src/main/plugin-project-environments');
const pluginPackageStore = require('../../src/main/plugin-package-store');
const { inspectPluginPackage } = require('../../src/main/plugin-package-inspector');
const baseManifest = require('../../examples/plugins/feature-colors/plugin.json');

function makePaletteRelease(id, version, fillHex, outlineHex = '#111111') {
  const manifest = structuredClone(baseManifest);
  manifest.id = id;
  manifest.version = version;
  manifest.contributes.trackPresets[0].light.fill = fillHex;
  manifest.contributes.trackPresets[0].light.outline = outlineHex;
  manifest.contributes.trackPresets[0].dark.fill = fillHex;
  manifest.contributes.trackPresets[0].dark.outline = outlineHex;
  const zip = new AdmZip();
  zip.addFile('plugin.json', Buffer.from(JSON.stringify(manifest)));
  const bytes = zip.toBuffer();
  const archiveSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const evidence = inspectPluginPackage({ data: bytes, manifest, pluginId: id, version });
  return {
    manifest,
    bytes,
    archiveSha256,
    packageSha256: evidence.sha256,
  };
}

function createFakeMarketplaceFetch(endpoint, catalogById) {
  const base = endpoint.replace(/\/+$/, '');
  return vi.fn(async url => {
    const normalized = String(url);
    for (const [id, releases] of Object.entries(catalogById)) {
      if (normalized === `${base}/plugins/${encodeURIComponent(id)}`) {
        const latest = releases[releases.length - 1];
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            success: true,
            data: {
              plugin: {
                id,
                version: latest.manifest.version,
                publisherId: latest.publisherId || '',
                downloadAvailable: true,
                archiveSha256: latest.archiveSha256,
                security: { checksum: latest.packageSha256, archiveSha256: latest.archiveSha256 },
                releases: releases.map(r => ({
                  id,
                  version: r.manifest.version,
                  publisherId: r.publisherId || '',
                  downloadAvailable: r.downloadAvailable !== false,
                  withdrawn: Boolean(r.withdrawn),
                  engines: r.manifest.engines,
                  archiveSha256: r.archiveSha256,
                  security: { checksum: r.packageSha256, archiveSha256: r.archiveSha256 },
                })),
              },
            },
          }),
        };
      }
      for (const release of releases) {
        const dl = `${base}/plugins/${encodeURIComponent(id)}/${encodeURIComponent(release.manifest.version)}/download`;
        if (normalized === dl) {
          const payload = release.downloadBytes || release.bytes;
          return {
            ok: true,
            status: 200,
            headers: new Headers({
              'content-type': 'application/zip',
              'content-length': String(payload.length),
            }),
            arrayBuffer: async () => payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength),
          };
        }
      }
    }
    return {
      ok: false,
      status: 404,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ success: false, error: 'Not found' }),
    };
  });
}

describe('PluginProjectEnvironmentManager', () => {
  it('coexists multiple versions across projects, restores from marketplace/profile/vault, and survives restart', async () => {
    const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-proj-env-'));
    const userPluginsPath = path.join(userData, 'plugins');
    const endpoint = 'http://127.0.0.1:4123/api/v1';
    const hash = sourceUrlHash(endpoint);
    try {
      await fs.mkdir(path.join(userData, 'config'), { recursive: true });
      await fs.writeFile(
        path.join(userData, 'config', 'marketplace-settings.json'),
        JSON.stringify({ sources: [{ id: 'lab', url: endpoint, enabled: true }] })
      );

      const v1 = { ...makePaletteRelease('feature-colors', '1.0.0', '#1144aa'), publisherId: 'studio' };
      const v2 = { ...makePaletteRelease('feature-colors', '1.1.0', '#cc5500'), publisherId: 'studio' };
      const helper = { ...makePaletteRelease('helper-palette', '2.0.0', '#16a34a'), publisherId: 'studio' };

      // Install helper@2.0.0 in the global profile to test offline profile archiving.
      const helperInstallPath = path.join(userPluginsPath, 'helper-palette');
      const helperReceipt = await pluginPackageStore.installPackage({
        pluginId: 'helper-palette',
        installPath: helperInstallPath,
        data: helper.bytes,
        manifest: helper.manifest,
        packageSha256: helper.packageSha256,
        expectedInstalledSha256: null,
      });
      const installState = {
        revision: 1,
        records: {
          'helper-palette': {
            id: 'helper-palette',
            version: '2.0.0',
            source: 'lab',
            sourceUrl: endpoint,
            publisherId: 'studio',
            packageSha256: helper.packageSha256,
            installedSha256: helperReceipt.installedSha256,
            archiveSha256: helper.archiveSha256,
          },
        },
      };

      const fetchMock = createFakeMarketplaceFetch(endpoint, {
        'feature-colors': [v1, v2],
      });

      const manager = new PluginProjectEnvironmentManager({
        userData,
        userPluginsPath,
        readInstallState: async () => installState,
        fetchImpl: fetchMock,
      });

      const lockAlpha = [
        {
          id: 'feature-colors',
          version: '1.0.0',
          source: 'lab',
          sourceHash: hash,
          publisherId: 'studio',
          packageSha256: v1.packageSha256,
        },
        {
          id: 'helper-palette',
          version: '2.0.0',
          source: 'lab',
          sourceHash: hash,
          publisherId: 'studio',
          packageSha256: helper.packageSha256,
        },
      ];
      const lockBeta = [
        {
          id: 'feature-colors',
          version: '1.1.0',
          source: 'lab',
          sourceHash: hash,
          publisherId: 'studio',
          packageSha256: v2.packageSha256,
        },
      ];

      // Restore alpha (1.0.0 from marketplace + helper from local profile) and beta (1.1.0 from marketplace).
      const resAlpha = await manager.restoreProjectEnvironment({ projectId: 'alpha', locks: lockAlpha });
      expect(resAlpha.success).toBe(true);
      expect(resAlpha.items).toEqual([
        { id: 'feature-colors', version: '1.0.0', status: 'resolved', origin: 'marketplace' },
        { id: 'helper-palette', version: '2.0.0', status: 'resolved', origin: 'profile' },
      ]);

      const resBeta = await manager.restoreProjectEnvironment({ projectId: 'beta', locks: lockBeta });
      expect(resBeta.success).toBe(true);
      expect(resBeta.items).toEqual([
        { id: 'feature-colors', version: '1.1.0', status: 'resolved', origin: 'marketplace' },
      ]);

      // Global profile must not have been overwritten with feature-colors.
      await expect(fs.access(path.join(userPluginsPath, 'feature-colors'))).rejects.toThrow();

      // Re-restoring alpha works purely from the local immutable vault without network calls.
      fetchMock.mockClear();
      const resAlphaOffline = await manager.restoreProjectEnvironment({ projectId: 'alpha', locks: lockAlpha });
      expect(resAlphaOffline.success).toBe(true);
      expect(resAlphaOffline.items.every(item => item.origin === 'vault')).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();

      // Restarting a fresh manager verifies both coexisting projects from disk without leaking URLs.
      const rebooted = new PluginProjectEnvironmentManager({
        userData,
        userPluginsPath,
        readInstallState: async () => ({ revision: 0, records: {} }),
        fetchImpl: vi.fn(),
      });
      const snapshot = await rebooted.snapshot();
      expect(JSON.stringify(snapshot)).not.toContain(endpoint);
      expect(snapshot.projects.alpha.packages.map(p => `${p.id}@${p.version}`)).toEqual([
        'feature-colors@1.0.0',
        'helper-palette@2.0.0',
      ]);
      expect(snapshot.projects.beta.packages.map(p => `${p.id}@${p.version}`)).toEqual(['feature-colors@1.1.0']);
      expect(snapshot.projects.alpha.packages[0].manifest.contributes.trackPresets[0].light.fill).toBe('#1144aa');
      expect(snapshot.projects.beta.packages[0].manifest.contributes.trackPresets[0].light.fill).toBe('#cc5500');
      const readTrackPresets = require('../../src/shared/plugin-track-presets');
      expect(readTrackPresets(snapshot.projects.alpha.packages[0].manifest)).toHaveLength(1);
      expect(readTrackPresets(snapshot.projects.beta.packages[0].manifest)).toHaveLength(1);

      const alphaStatus = await rebooted.getProjectStatus('alpha', lockAlpha);
      expect(alphaStatus.environmentReady).toBe(true);
      expect(alphaStatus.readyCount).toBe(2);

      // Tampering a vaulted file on disk invalidates integrity verification.
      const key = vaultKeyFor(lockBeta[0]);
      await fs.writeFile(path.join(userData, 'plugin-versions', 'feature-colors', key, 'package', 'extra.txt'), 'bad');
      const tamperedStatus = await rebooted.getProjectStatus('beta', lockBeta);
      expect(tamperedStatus.environmentReady).toBe(false);
      expect(tamperedStatus.packages[0].boundReady).toBe(false);
      const tamperedSnap = await rebooted.snapshot();
      expect(tamperedSnap.projects.beta).toBeUndefined();
      expect(tamperedSnap.projects.alpha.packages).toHaveLength(2);
    } finally {
      await fs.rm(userData, { recursive: true, force: true });
    }
  });

  it('fails closed on missing, tampered, publisher-mismatched, or unconfigured locks while preserving working environments', async () => {
    const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-proj-env-fail-'));
    const endpoint = 'http://127.0.0.1:4124/api/v1';
    const hash = sourceUrlHash(endpoint);
    try {
      const v1 = { ...makePaletteRelease('feature-colors', '1.0.0', '#1144aa'), publisherId: 'studio' };
      const tampered = {
        ...makePaletteRelease('tampered-pkg', '1.0.0', '#222222'),
        publisherId: 'studio',
        downloadBytes: Buffer.from('corrupted-zip-bytes'),
      };
      const wrongPublisher = {
        ...makePaletteRelease('publisher-pkg', '1.0.0', '#333333'),
        publisherId: 'impostor',
      };

      const fetchMock = createFakeMarketplaceFetch(endpoint, {
        'feature-colors': [v1],
        'tampered-pkg': [tampered],
        'publisher-pkg': [wrongPublisher],
      });

      const manager = new PluginProjectEnvironmentManager({
        userData,
        userPluginsPath: path.join(userData, 'plugins'),
        readInstallState: async () => ({ revision: 0, records: {} }),
        fetchImpl: fetchMock,
      });
      manager.syncRuntimeSources([{ id: 'lab', url: endpoint, enabled: true }]);

      const workingLock = {
        id: 'feature-colors',
        version: '1.0.0',
        source: 'lab',
        sourceHash: hash,
        publisherId: 'studio',
        packageSha256: v1.packageSha256,
      };
      expect((await manager.restoreProjectEnvironment({ projectId: 'alpha', locks: [workingLock] })).success).toBe(true);

      // Attempt atomic restore with one good lock + one missing lock -> must fail and preserve workingLock!
      const missingRes = await manager.restoreProjectEnvironment({
        projectId: 'alpha',
        locks: [
          workingLock,
          {
            id: 'missing-pkg',
            version: '9.9.9',
            source: 'lab',
            sourceHash: hash,
            publisherId: 'studio',
            packageSha256: 'a'.repeat(64),
          },
        ],
      });
      expect(missingRes.success).toBe(false);
      expect(missingRes.error).toMatch(/missing-pkg@9\.9\.9/);
      expect((await manager.snapshot()).projects.alpha.packages.map(p => p.id)).toEqual(['feature-colors']);

      // Tampered archive bytes rejected
      const tamperedRes = await manager.restoreProjectEnvironment({
        projectId: 'alpha',
        locks: [
          {
            id: 'tampered-pkg',
            version: '1.0.0',
            source: 'lab',
            sourceHash: hash,
            publisherId: 'studio',
            packageSha256: tampered.packageSha256,
          },
        ],
      });
      expect(tamperedRes.success).toBe(false);
      expect(tamperedRes.error).toMatch(/digest mismatch/i);

      // Publisher mismatch rejected
      const pubRes = await manager.restoreProjectEnvironment({
        projectId: 'alpha',
        locks: [
          {
            id: 'publisher-pkg',
            version: '1.0.0',
            source: 'lab',
            sourceHash: hash,
            publisherId: 'studio',
            packageSha256: wrongPublisher.packageSha256,
          },
        ],
      });
      expect(pubRes.success).toBe(false);
      expect(pubRes.error).toMatch(/Publisher mismatch/i);

      // Unconfigured source URL hash rejected without network access
      fetchMock.mockClear();
      const unconfiguredRes = await manager.restoreProjectEnvironment({
        projectId: 'alpha',
        locks: [
          {
            id: 'feature-colors',
            version: '1.0.0',
            source: 'lab',
            sourceHash: sourceUrlHash('https://untrusted.example.com/api/v1'),
            publisherId: 'studio',
            packageSha256: v1.packageSha256,
          },
        ],
      });
      expect(unconfiguredRes.success).toBe(false);
      expect(unconfiguredRes.error).toMatch(/not configured/i);
      expect(fetchMock).not.toHaveBeenCalled();

      // Missing manual package rejected without network access
      const manualRes = await manager.restoreProjectEnvironment({
        projectId: 'alpha',
        locks: [
          {
            id: 'manual-only',
            version: '1.0.0',
            source: 'manual',
            sourceHash: sourceUrlHash(''),
            publisherId: '',
            packageSha256: 'b'.repeat(64),
          },
        ],
      });
      expect(manualRes.success).toBe(false);
      expect(manualRes.error).toMatch(/Manual package/);
      expect(fetchMock).not.toHaveBeenCalled();

      // Original working environment remained completely intact throughout every failure!
      const finalSnap = await manager.snapshot();
      expect(finalSnap.projects.alpha.packages).toHaveLength(1);
      expect(finalSnap.projects.alpha.packages[0].version).toBe('1.0.0');
    } finally {
      await fs.rm(userData, { recursive: true, force: true });
    }
  });
});
