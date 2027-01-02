import { readIpcSource } from '../helpers/ipc-source.js';
/**
 * IPC Handlers Runtime Security & Registration Tests
 */
import { it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import os from 'node:os';
import vm from 'node:vm';
import fs from 'fs';
import path from 'path';

const IPC_PATH = path.join(process.cwd(), 'src/main/ipc-handlers.js');

function registerHandlers(directory, deps = {}) {
  const handlers = new Map();
  const ipcMain = new EventEmitter();
  ipcMain.handle = (channel, handler) => {
    if (handlers.has(channel)) throw new Error('Duplicate handler for ' + channel);
    handlers.set(channel, handler);
  };
  const requireMain = createRequire(IPC_PATH);
  const module = { exports: {} };
  const electron = {
    ipcMain,
    app: { getPath: () => directory },
  };
  const load = (filename, target) =>
    vm.runInNewContext(
      fs.readFileSync(filename, 'utf8'),
      {
        module: target,
        __dirname: path.dirname(IPC_PATH),
        process,
        Buffer,
        console: { ...console, error: vi.fn() },
        require(name) {
          if (name === 'electron') return electron;
          if (name === './evo2-service') return { registerEvo2Ipc: vi.fn() };
          if (name === './plugin-version-ipc') return { registerPluginVersionIpc: vi.fn() };
          return requireMain(name);
        },
      },
      { filename }
    );
  load(path.join(path.dirname(IPC_PATH), 'window-management.js'), { exports: {} });
  load(IPC_PATH, module);
  module.exports.registerIpcHandlers({ windowRegistry: new Map(), ...deps });
  return { handlers, ipcMain };
}

it('enforces image file permissions even with AI hints and repeat limits disabled', async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'image-permissions-'));
  try {
    const profile = path.join(root, 'profile');
    await fs.promises.mkdir(path.join(profile, 'config'), { recursive: true });
    await fs.promises.writeFile(
      path.join(profile, 'config', 'general-settings.json'),
      JSON.stringify({ disableAiSecurityRestrictions: true })
    );
    const filePath = path.join(root, 'outside.png');
    await fs.promises.writeFile(filePath, '');
    const { handlers } = registerHandlers(profile);
    for (const hint of [{ aiInitiated: true }, { ai_initiated: true }, { source: 'ai' }]) {
      const result = await handlers.get('open-image-file')({}, { filePath, ...hint });
      expect(result).toMatchObject({ success: false, error: expect.stringContaining('outside approved') });
    }
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

it('registers each IPC endpoint once when window management and handlers load together', () => {
  const createDeepGeneResearchWindow = vi.fn();
  const { handlers, ipcMain } = registerHandlers(os.tmpdir(), {
    createDeepGeneResearchWindow,
  });
  const channels = [...readIpcSource(IPC_PATH).matchAll(/ipcMain\.(handle|on)\(\s*'([^']+)'/g)];
  for (const [, method, channel] of channels) {
    if (method === 'handle') expect(handlers.get(channel), channel).toBeTypeOf('function');
    else expect(ipcMain.listenerCount(channel), channel).toBe(1);
  }
  ipcMain.emit('open-deep-gene-research-window', {}, { source: 'menu' });
  expect(createDeepGeneResearchWindow).toHaveBeenCalledExactlyOnceWith({ source: 'menu' });
  expect(handlers.get('workspace-chat:submit')).toBeTypeOf('function');
  expect(ipcMain.listenerCount('analyze-in-chatbox')).toBe(0);
});

it('protects the loaded genome and aliases while writing a separate edit result', async () => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'codexomics-edit-output-'));
  try {
    const { handlers } = registerHandlers(directory);
    const write = handlers.get('write-file');
    const source = path.join(directory, 'source.gbk');
    const alias = path.join(directory, 'alias.gbk');
    const output = path.join(directory, 'edited.gbk');
    await fs.promises.writeFile(source, 'original');
    await fs.promises.link(source, alias);

    for (const destination of [source, alias]) {
      expect(await write({}, destination, 'edited', undefined, source)).toMatchObject({
        success: false,
        error: expect.stringContaining('preserve the source genome'),
      });
    }
    expect(await fs.promises.readFile(source, 'utf8')).toBe('original');
    expect(await write({}, output, 'edited', undefined, source)).toMatchObject({ success: true });
    expect(await fs.promises.readFile(output, 'utf8')).toBe('edited');
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
});

it('publishes versioned exports without overwriting an existing or concurrent writer', async () => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cx-export-versions-'));
  try {
    const { handlers } = registerHandlers(directory);
    const output = path.join(directory, 'report.md');
    const write = content => handlers.get('write-file')({}, output, content, undefined, undefined, true);
    const results = await Promise.all([write('one'), write('two')]);
    expect(results.filter(result => result.success)).toHaveLength(1);
    expect(results.find(result => !result.success)).toMatchObject({ errorCode: 'FILE_EXISTS' });
    const saved = await fs.promises.readFile(output, 'utf8');
    expect(saved).toBe(results[0].success ? 'one' : 'two');
    expect((await write('replacement')).success).toBe(false);
    expect(await fs.promises.readFile(output, 'utf8')).toBe(saved);
    expect(await fs.promises.readdir(directory)).not.toContainEqual(expect.stringMatching(/\.tmp$/));
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
});
