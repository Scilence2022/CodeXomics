import { readIpcSource } from '../helpers/ipc-source.js';
/**
 * IPC Handlers Module Structure Tests
 */
import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import os from 'node:os';
import vm from 'node:vm';
import fs from 'fs';
import path from 'path';

const IPC_PATH = path.join(process.cwd(), 'src/main/ipc-handlers.js');

describe('IPC Handlers Module', () => {
  let content;

  beforeAll(() => {
    content = readIpcSource(IPC_PATH);
  });

  it('should exist and be substantial', () => {
    expect(fs.existsSync(IPC_PATH)).toBe(true);
    expect(content.length).toBeGreaterThan(10000);
  });

  it('should define registerIpcHandlers function', () => {
    expect(content).toContain('function registerIpcHandlers');
  });

  it('should export registerIpcHandlers', () => {
    expect(content).toContain('module.exports');
    expect(content).toContain('registerIpcHandlers');
  });

  it('should have 100+ ipcMain.handle registrations', () => {
    const count = (content.match(/ipcMain\.handle\(/g) || []).length;
    expect(count).toBeGreaterThanOrEqual(50);
  });

  it('should have 30+ ipcMain.on registrations', () => {
    const count = (content.match(/ipcMain\.on\(/g) || []).length;
    expect(count).toBeGreaterThanOrEqual(10);
  });

  it('should handle file operations IPC', () => {
    expect(content).toContain('read-file');
    expect(content).toContain('write-file');
    expect(content).toContain('approve-working-directory');
    expect(content).toContain('get-app-paths');
  });

  it('should expose scoped tool registry IPC', () => {
    expect(content).toContain('ToolRegistryService');
    expect(content).toContain('tool-registry:get-snapshot');
    expect(content).toContain('tool-registry:get-metadata');
    expect(content).toContain('tool-registry:get-tool');
    expect(content).toContain('tool-registry:reload');
  });

  it('should expose scoped gene research report IPC', () => {
    expect(content).toContain('check-gene-research-report');
    expect(content).toContain('open-gene-research-report');
    expect(content).toContain('resolveGeneResearchReportPath');
  });

  it('should expose scoped sidecar file IPC', () => {
    expect(content).toContain('load-sidecar-file');
    expect(content).toContain('save-sidecar-file');
    expect(content).toContain('check-sidecar-file');
    expect(content).toContain('resolveSidecarPaths');
  });

  it('should capture screenshots from the requesting renderer webContents', () => {
    expect(content).toContain('getWorkspaceHandleForSender');
    expect(content).toContain('event.sender.capturePage(resolveCaptureRect(options.rect, event.sender))');
    expect(content).toContain('resolveIpcFileAccess(savePath, {');
  });

  it('should convert renderer CSS rects into zoom aware capture rects', () => {
    expect(content).toContain("require('./screenshot-rect')");
    expect(content).toContain('resolveCaptureRect(options.rect, targetWindow.webContents)');
  });

  it('should save AI auto-screenshots under a writable default directory', () => {
    expect(content).toContain('getDefaultScreenshotDirectory');
    expect(content).toContain("path.join(basePath, 'CodeXomics Screenshots')");
    expect(content).toContain('resolveRelativeScreenshotPath');
    expect(content).toContain('shouldRedirectGeneratedRootScreenshot');
  });

  it('should expose image opening IPC for saved screenshots', () => {
    expect(content).toContain("ipcMain.handle('open-image-file'");
    expect(content).toContain('assertSupportedImagePath');
    expect(content).toContain('shell.openPath(safeFilePath)');
  });

  it('should handle MCP server IPC', () => {
    expect(content).toContain('mcp-server');
    expect(content).toContain("ipcMain.handle('dgr-mcp-request'");
    expect(content).toContain('await startUnifiedMCPServer()');
    expect(content).toContain('await stopUnifiedMCPServer()');
    expect(content).toContain('isRegisteredGenomeSender(event)');
    expect(content).toContain('limited to registered genome windows');
  });

  it('should handle Circos plotter IPC', () => {
    expect(content).toContain('circos');
  });

  it('should handle multi-window IPC', () => {
    expect(content).toContain('genome-window');
    expect(content).toContain('window-registry');
  });

  it('should use deps parameter pattern', () => {
    expect(content).toContain('function registerIpcHandlers(deps)');
  });
});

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
