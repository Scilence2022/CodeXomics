import { afterEach, it, expect, vi } from 'vitest';
import FileManager from '../../src/renderer/modules/FileManager';
import { fastaLines } from '../../src/shared/genome-file-formats';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it.each(['wrapped', 'single'])('can cancel a sub-32 MiB %s record before publishing', async kind => {
  const controller = new AbortController();
  const browser = { currentSequence: { old: 'original' }, currentAnnotations: { old: [] }, loadedGenomePath: 'old.fa' };
  const manager = new FileManager(browser);
  manager.currentFile = {
    path: 'new.fa',
    data: '>new\n' + (kind === 'wrapped' ? 'N'.repeat(80) + '\n' : 'N'.repeat(80)).repeat(5000),
  };
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (time += 10));
  const postTask = vi.fn(async callback => {
    controller.abort();
    callback();
  });
  vi.stubGlobal('scheduler', { postTask });
  await expect(manager.parseFasta({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  expect(postTask).toHaveBeenCalledOnce();
  expect(browser).toEqual({
    currentSequence: { old: 'original' },
    currentAnnotations: { old: [] },
    loadedGenomePath: 'old.fa',
  });
});
it('keeps physical line numbers, whitespace and multiple records across chunk boundaries', () => {
  const records = {};
  const sequences = {};
  const data = '>x note\r\n  aa a\tt t  c c\r\n>y\nNN';
  Array.from(fastaLines(data, sequences, records, 3));
  expect(sequences).toEqual({ x: 'AAATTCC', y: 'NN' });
  expect(records.y.line).toBe(3);
  expect(() => Array.from(fastaLines(data + '\n>x\nN', {}, {}, 3))).toThrow(/lines 1 and 5/);
});
