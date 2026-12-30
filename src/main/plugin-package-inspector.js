'use strict';

const crypto = require('crypto');
const path = require('path');
const AdmZip = require('adm-zip');
const MAX_PACKAGE_BYTES = 32 * 1024 * 1024;
const MAX_PACKAGE_FILES = 500;
const RECEIPT_FILE = '.codexomics-package.json';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, canonical(value[key])])
    );
  }
  return value;
}

function validateName(name, allowReceipt = false) {
  if (
    typeof name !== 'string' ||
    !name ||
    name.length > 4096 ||
    name.includes('\\') ||
    path.posix.isAbsolute(name) ||
    name
      .split('/')
      .some(
        part =>
          !part ||
          part === '.' ||
          part === '..' ||
          part.length > 255 ||
          /[<>:"|?*]/.test(part) ||
          [...part].some(char => char.charCodeAt(0) < 32) ||
          /[ .]$/.test(part) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
      ) ||
    (!allowReceipt && name.toLowerCase() === RECEIPT_FILE)
  ) {
    throw new Error('Unsafe plugin package path');
  }
}

function createPathRegistry(allowReceipt = false) {
  const names = new Map();
  const explicit = new Set();
  return (name, directory = false) => {
    validateName(name, allowReceipt);
    const parts = name.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const original = parts.slice(0, i).join('/');
      const key = original.normalize('NFC').toLowerCase();
      const isDirectory = i < parts.length || directory;
      const existing = names.get(key);
      if (existing && (existing.original !== original || existing.directory !== isDirectory)) {
        throw new Error('Colliding plugin package path');
      }
      if (i === parts.length) {
        if (explicit.has(key)) throw new Error('Duplicate plugin package path');
        explicit.add(key);
      }
      names.set(key, { original, directory: isDirectory });
    }
  };
}

function parseArchive(data) {
  if (
    Array.isArray(data) &&
    (data.length > MAX_PACKAGE_BYTES || data.some(v => !Number.isInteger(v) || v < 0 || v > 255))
  ) {
    throw new Error('Invalid plugin archive bytes');
  }
  const bytes = Array.isArray(data)
    ? Buffer.from(data)
    : ArrayBuffer.isView(data)
      ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      : Buffer.from(data);
  if (!bytes.length || bytes.length > MAX_PACKAGE_BYTES) throw new Error('Invalid plugin archive size');
  const entries = new AdmZip(bytes).getEntries();
  if (entries.length > MAX_PACKAGE_FILES) throw new Error('Plugin archive has too many entries');
  const register = createPathRegistry();
  const files = new Map();
  let totalBytes = 0;
  for (const entry of entries) {
    const name = entry.isDirectory ? entry.entryName.replace(/\/$/, '') : entry.entryName;
    register(name, entry.isDirectory);
    const type = (entry.header.attr >>> 16) & 0o170000;
    if (type && type !== (entry.isDirectory ? 0o040000 : 0o100000)) {
      throw new Error('Plugin archive special files are not supported');
    }
    if (entry.isDirectory) continue;
    if (totalBytes + entry.header.size > MAX_PACKAGE_BYTES) throw new Error('Plugin archive exceeds inspection limits');
    const content = entry.getData();
    if (content.length !== entry.header.size) throw new Error('Plugin archive size mismatch');
    totalBytes += content.length;
    files.set(name, content);
  }
  return files;
}

function digestFiles(manifest, files) {
  const entries = [...files].sort(([a], [b]) => a.localeCompare(b));
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        manifest: canonical(manifest),
        files: entries.map(([name, bytes]) => [name, bytes.toString('base64')]),
      })
    )
    .digest('hex');
}

function readPackage({ data, manifest, pluginId, version } = {}) {
  const files =
    Array.isArray(data) || data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? parseArchive(data) : new Map();
  if (!(Array.isArray(data) || data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
    if (!data || typeof data !== 'object') throw new Error('Plugin package contents are required');
    const register = createPathRegistry();
    let totalBytes = 0;
    for (const [name, content] of Object.entries(data)) {
      register(name);
      const bytes = Buffer.from(typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
      totalBytes += bytes.length;
      if (totalBytes > MAX_PACKAGE_BYTES || files.size >= MAX_PACKAGE_FILES) {
        throw new Error('Plugin package exceeds inspection limits');
      }
      files.set(name, bytes);
    }
  }
  if (!files.size) throw new Error('Plugin package is empty');
  if (files.has('plugin.json') && files.has('manifest.json')) throw new Error('Ambiguous plugin manifests');
  const manifestFile = ['plugin.json', 'manifest.json', 'package.json'].find(name => files.has(name));
  if (!manifestFile && (Array.isArray(data) || data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
    throw new Error('Plugin archive must contain a package manifest');
  }
  const actualManifest = manifestFile ? JSON.parse(files.get(manifestFile).toString('utf8')) : manifest;
  if (
    !actualManifest ||
    typeof actualManifest !== 'object' ||
    actualManifest.id !== pluginId ||
    actualManifest.version !== version
  ) {
    throw new Error('Plugin package identity/version does not match the requested plugin');
  }
  const presets = require('../shared/plugin-track-presets')(actualManifest);
  const uiThemes = require('../shared/plugin-ui-themes')(actualManifest);
  const isDataContribution = presets.length > 0 || uiThemes.length > 0;
  if (isDataContribution && !require('semver').valid(actualManifest.version)) {
    throw new Error('Invalid preset version');
  }
  if (
    isDataContribution &&
    [...files.keys()].some(
      name => !['plugin.json', 'manifest.json', 'README.txt', 'README.md', 'LICENSE'].includes(name)
    )
  ) {
    throw new Error('Data plugins accept only a manifest and text documentation');
  }
  const entries = [...files].sort(([a], [b]) => a.localeCompare(b));
  return {
    files,
    evidence: {
      sha256: digestFiles(actualManifest, files),
      manifest: actualManifest,
      files: entries
        .filter(([name]) => /\.(?:[cm]?js|html)$/i.test(name))
        .map(([name, bytes]) => ({ name, content: bytes.toString('utf8') })),
      fileCount: files.size,
      totalBytes: entries.reduce((total, [, bytes]) => total + bytes.length, 0),
      scope: 'static_source_and_declared_permissions',
    },
  };
}

function inspectPluginPackage(options) {
  return readPackage(options).evidence;
}

module.exports = {
  inspectPluginPackage,
  readPackage,
  parseArchive,
  digestFiles,
  createPathRegistry,
  RECEIPT_FILE,
  MAX_PACKAGE_BYTES,
  MAX_PACKAGE_FILES,
};
