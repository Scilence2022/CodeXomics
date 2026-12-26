'use strict';

const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { createGunzip } = require('node:zlib');
const { getGenomeFileFormat } = require('../shared/genome-file-formats');

const MAX_FILE_BYTES = 500 * 1024 * 1024;
const MAX_GZIP_BYTES = 256 * 1024 * 1024;
const fingerprints = new Map();

function isGenomeSource(filePath) {
  return getGenomeFileFormat(filePath) !== null;
}

function genomeSourceId(canonicalPath) {
  return 'source_' + createHash('sha256').update(canonicalPath).digest('hex');
}

function statVersion(stats) {
  return [stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs].join(':');
}

function genomeSourceChanged() {
  return Object.assign(
    new Error('The genome file contents changed. Reload the genome before using its companion file.'),
    {
      code: 'GENOME_SOURCE_CHANGED',
    }
  );
}

// One per renderer. Only decoded text is budgeted here, never the fingerprint index.
class GenomeTextCache {
  constructor(limit) {
    this.limit = limit;
    this.bytes = 0;
    this.entries = new Map();
  }

  get(key, version) {
    const hit = this.entries.get(key);
    if (hit?.source.version !== version) return;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.source;
  }

  set(key, source) {
    const bytes = source.text.length * 2 + 512;
    this.remove(key);
    if (bytes > this.limit) return;
    while (this.bytes + bytes > this.limit) this.remove(this.entries.keys().next().value);
    this.entries.set(key, { source, bytes });
    this.bytes += bytes;
  }

  remove(key) {
    this.bytes -= this.entries.get(key)?.bytes || 0;
    this.entries.delete(key);
  }
}

async function readGenomeSource(
  filePath,
  { includeText = false, textCache = null, gzip = /\.gz$/i.test(filePath) } = {}
) {
  const canonicalPath = await fs.realpath(filePath);
  const key = JSON.stringify([canonicalPath, gzip]);
  const stats = await fs.stat(canonicalPath, { bigint: true });
  if (!stats.isFile() || stats.size > MAX_FILE_BYTES) {
    throw new Error('Genome source must be a regular file no larger than 500 MiB');
  }
  const version = statVersion(stats);
  const hit = includeText && textCache?.get(key, version);
  if (hit) return hit;
  const cached = fingerprints.get(key);
  if (!includeText && cached?.version === version) return cached;

  const handle = await fs.open(canonicalPath, 'r');
  try {
    if (statVersion(await handle.stat({ bigint: true })) !== version) throw genomeSourceChanged();
    const hash = createHash('sha256');
    const decoder = includeText ? new TextDecoder('utf-8', { ignoreBOM: !gzip }) : null;
    const chunks = [];
    let bytes = 0;
    const readChunks = async stream => {
      for await (const chunk of stream) {
        bytes += chunk.length;
        if (bytes > (gzip ? MAX_GZIP_BYTES : MAX_FILE_BYTES)) {
          throw new Error(gzip ? 'Gzip output exceeds the 256 MiB import limit' : 'Genome source exceeds 500 MiB');
        }
        hash.update(chunk);
        if (decoder) chunks.push(decoder.decode(chunk, { stream: true }));
      }
    };

    const stream = handle.createReadStream({ autoClose: false });
    if (gzip) await pipeline(stream, createGunzip(), readChunks);
    else await readChunks(stream);

    if (
      statVersion(await handle.stat({ bigint: true })) !== version ||
      statVersion(await fs.stat(filePath, { bigint: true })) !== version
    ) {
      throw genomeSourceChanged();
    }
    // Keep file identity independent of revision and avoid persisting absolute paths in chat.
    const genomeId = genomeSourceId(canonicalPath);
    // Keep the exact source change time for internal companion-file comparisons.
    const identity = { genomeId, version, sha256: hash.digest('hex'), changedAtNs: stats.ctimeNs };
    fingerprints.delete(key);
    fingerprints.set(key, identity);
    if (fingerprints.size > 32) fingerprints.delete(fingerprints.keys().next().value);

    if (!decoder) return identity;
    chunks.push(decoder.decode());
    const source = { ...identity, text: chunks.join('') };
    textCache?.set(key, source);
    return source;
  } finally {
    await handle.close();
  }
}

module.exports = {
  statVersion,
  GenomeTextCache,
  genomeSourceId,
  isGenomeSource,
  readGenomeSource,
  genomeSourceChanged,
};
