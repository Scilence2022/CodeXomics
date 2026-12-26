import { describe, expect, it, vi, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createGenomeFileTabs } from '../../src/main/genome-file-tabs';
import { genomeSourceId } from '../../src/main/genome-source';

const dirs = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'genome-tabs-'));
  dirs.push(dir);
  const file = path.join(dir, 'plasmid.gbk.gz');
  await fs.writeFile(file, '');
  const registry = new Map();
  const create = vi.fn(() => {
    const windowId = String(registry.size + 1);
    const window = { windowId, webContents: {}, isDestroyed: () => false, focus: vi.fn() };
    registry.set(windowId, { window });
    return window;
  });
  return { ...createGenomeFileTabs(registry), registry, file, dir, create };
}

describe('genome file tabs', () => {
  it('reserves a single tab for simultaneous opens, accepts its own load and allows retry after failure', async () => {
    const { file, open, finish, create, registry } = await fixture();
    const results = await Promise.all([open(file, create), open(file, create)]);
    expect(results.filter(result => result.reused)).toHaveLength(1);
    const tab = registry.get('1').window;
    expect(tab.focus).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    expect((await open(file, () => tab, tab.webContents)).reused).toBe(false);
    finish(tab.webContents);
    expect((await open(file, create)).windowId).toBe('2');
  });

  it('matches the committed real path across tabs and ignores closed tabs and unrelated namesakes', async () => {
    const { file, dir, open, create, registry } = await fixture();
    const tab = create();
    registry.get('1').genomeId = genomeSourceId(await fs.realpath(file));
    const alias = path.join(dir, 'link.gb');
    await fs.symlink(file, alias);
    expect(await open(alias, create)).toMatchObject({ reused: true, windowId: '1' });
    expect((await open(file, create, tab.webContents)).reused).toBe(true);
    expect(tab.focus).toHaveBeenCalledTimes(2);
    await fs.mkdir(path.join(dir, 'other'));
    const copy = path.join(dir, 'other', path.basename(file));
    await fs.copyFile(file, copy);
    expect((await open(copy, create)).reused).toBe(false);
    tab.isDestroyed = () => true;
    expect((await open(file, create)).reused).toBe(false);
  });

  it('does not reserve companion files', async () => {
    const { open, create } = await fixture();
    await open('annotations.gff3', create);
    await open('annotations.gff3', create);
    expect(create).toHaveBeenCalledTimes(2);
  });
});
