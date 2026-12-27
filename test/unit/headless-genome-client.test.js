// @vitest-environment node
import { it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { HeadlessGenomeClient } from '../../src/main/headless-genome-client';
import { ToolGateway } from '../../src/main/tool-gateway';

it('isolates background datasets and preserves a loaded revision across rejected replacements', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-worker-'));
  const file = path.join(root, 'sample.fa');
  const service = new HeadlessGenomeClient({ maxDatasets: 1, maxTotalBytes: 12 });
  const gateway = new ToolGateway({ getWindowRegistry: () => new Map(), headlessGenomeService: service });
  try {
    await fs.writeFile(file, '>test\nAAAA');
    const [a, b] = await Promise.all([service.loadFromFile(file), service.loadFromFile(file)]);
    expect(a).toEqual(b);
    expect(service.get(a.windowId)).not.toHaveProperty('data');
    await fs.writeFile(file, '>test\n' + 'C'.repeat(20));
    await expect(service.loadFromFile(file)).rejects.toThrow(/budget/);
    const args = { toolName: 'get_sequence', parameters: { start: 1, end: 4 } };
    expect((await gateway.execute({ ...args, windowId: a.windowId })).result.sequence).toBe('AAAA');
    expect(
      (await gateway.executeOnWindows({ ...args, windowIds: [a.windowId] })).results[0].result.result.sequence
    ).toBe('AAAA');
    await fs.writeFile(file, '>test\nTTTT');
    await expect(service.loadFromFile(file, { timeoutMs: 1 })).rejects.toThrow(/timeout/);
    expect((await gateway.execute({ ...args, windowId: a.windowId })).result.sequence).toBe('AAAA');
    await expect(service.loadFromFile(file, { signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(service.has(a.windowId)).toBe(true);
    const newer = await service.loadFromFile(file);
    expect(service.has(a.windowId)).toBe(false);
    await expect(
      service.query(newer.windowId, 'get_current_state', {}, { signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(await service.unload(newer.windowId)).toBe(true);
    expect(service.getStats()).toMatchObject({ count: 0, totalBytes: 0 });
  } finally {
    service.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
