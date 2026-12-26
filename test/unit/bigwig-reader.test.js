// @vitest-environment node
import { expect, it } from 'vitest';
import { readBigWig } from '../../src/main/bigwig-reader';
import path from 'node:path';

it('reads actual uncompressed BigWig intervals, closes and reopens the file', async () => {
  const file = path.resolve('test/fixtures/two-intervals.bw');
  expect(await readBigWig(file)).toEqual({ references: 1 });
  const read = (start, end, chromosome = 'chr1') => readBigWig(file, { chromosome, start, end });
  expect(await read(0, 10)).toEqual([{ start: 0, end: 10, value: 1.5 }]);
  expect(await read(15, 40)).toEqual([{ start: 20, end: 30, value: 3.5 }]);
  await expect(read(0, 3, 'missing')).rejects.toThrow(/Unknown/);
  await expect(read(5, 0)).rejects.toThrow(/Invalid/);
  await expect(readBigWig('package.json')).rejects.toThrow();
});
