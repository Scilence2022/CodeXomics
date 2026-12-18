import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { GenomeTextCache, isGenomeSource, readGenomeSource } from '../../src/main/genome-source.js';

describe('genome source fingerprint', () => {
  it('recognizes nucleotide FASTA aliases and their gzip suffixes', () => {
    expect(isGenomeSource('/data/reference.fas')).toBe(true);
    expect(isGenomeSource('/data/reference.FNA.GZ')).toBe(true);
    expect(isGenomeSource('/data/reference.fna.gz.tmp')).toBe(false);
    expect(isGenomeSource('/data/reference.vcf.gz')).toBe(false);
  });

  it('identifies canonical files independently of their name and content', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'codexomics-source-'));
    try {
      const file = join(directory, 'fixture.fa');
      const copy = join(directory, 'other', 'fixture.fa');
      const alias = join(directory, 'alias.fa');
      await mkdir(join(directory, 'other'));
      await writeFile(file, 'fixture');
      await writeFile(copy, 'fixture');
      await symlink(file, alias);
      const original = await readGenomeSource(file);
      expect(original.genomeId).toMatch(/^source_[a-f0-9]{64}$/);
      expect((await readGenomeSource(alias)).genomeId).toBe(original.genomeId);
      expect((await readGenomeSource(copy)).genomeId).not.toBe(original.genomeId);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('shares the decoded content identity across plain and recompressed sources', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'codexomics-source-'));
    try {
      const plain = join(directory, 'fixture.fa');
      const compressed = plain + '.gz';
      const text = '>chr1\nACGT\n';
      await writeFile(plain, text);
      await writeFile(compressed, gzipSync(text, { level: 1 }));
      const first = await readGenomeSource(plain, { includeText: true });
      const second = await readGenomeSource(compressed, { includeText: true });
      expect(second).toMatchObject({ sha256: first.sha256, text });
      await writeFile(compressed, gzipSync(text, { level: 9 }));
      expect(await readGenomeSource(compressed)).toMatchObject({ sha256: first.sha256 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('invalidates a cached fingerprint when a same-size replacement preserves the modification time', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'codexomics-source-'));
    try {
      const file = join(directory, 'fixture.fa');
      const pending = join(directory, 'pending.fa');
      const time = new Date('2025-01-01T00:00:00Z');
      await writeFile(file, '>chr1\nACGT\n');
      await utimes(file, time, time);
      const original = await readGenomeSource(file);
      await writeFile(pending, '>chr1\nTGCA\n');
      await utimes(pending, time, time);
      await rename(pending, file);
      const changed = await readGenomeSource(file);
      expect(changed.genomeId).toBe(original.genomeId);
      expect(changed.sha256).not.toBe(original.sha256);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

it('reuses only unchanged text and evicts the least recently used source within budget', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'codexomics-cache-'));
  try {
    const textCache = new GenomeTextCache(1050);
    const read = name => readGenomeSource(join(directory, name), { includeText: true, textCache });
    for (const name of ['a', 'b', 'c']) await writeFile(join(directory, name), name);
    const a = await read('a');
    const b = await read('b');
    expect(await read('a')).toBe(a);
    await read('c');
    expect(await read('b')).not.toBe(b);
    await writeFile(join(directory, 'b'), 'changed');
    expect((await read('b')).text).toBe('changed');
    expect(textCache.bytes).toBeLessThanOrEqual(textCache.limit);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
