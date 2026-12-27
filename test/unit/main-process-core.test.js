// @vitest-environment node
/**
 * Main-Process Core Modules Unit Tests
 *
 * Covers window-registry, mcp-lifecycle, ipc-attachments, ipc-alignments,
 * sqlite-worker-pool, knowledge-embedding, and codexomics-rpc.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import vm from 'node:vm';
import EventEmitter from 'node:events';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const windowRegistryMod = require('../../src/main/window-registry.js');
const securityUtils = require('../../src/main/security-utils.js');
const { registerAttachmentsIpcHandlers } = require('../../src/main/ipc-attachments.js');
const { registerAlignmentsIpcHandlers } = require('../../src/main/ipc-alignments.js');
const { registerResourcesIpcHandlers } = require('../../src/main/ipc-resources.js');
const { SqliteWorkerClient } = require('../../src/main/sqlite-worker-pool.js');
const { computeEmbedding } = require('../../src/main/knowledge-embedding.js');

function makeFakeWindow({ destroyed = false, loading = false } = {}) {
  const win = new EventEmitter();
  win.isDestroyed = () => destroyed;
  win.webContents = new EventEmitter();
  win.webContents.isLoading = () => loading;
  win.webContents.send = vi.fn();
  return win;
}

describe('window-registry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    windowRegistryMod.windowRegistry.clear();
    windowRegistryMod.pendingRegistrations.clear();
    windowRegistryMod.setDependencies({ mainWindow: null, unifiedMCPServer: null });
  });

  afterEach(() => {
    windowRegistryMod.stopWindowCleanupInterval();
    windowRegistryMod.windowRegistry.clear();
    windowRegistryMod.pendingRegistrations.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('registers, updates, clears metadata on navigate, syncs MCP, and cleans up on close', async () => {
    const mcp = { registerWindow: vi.fn(), unregisterWindow: vi.fn() };
    windowRegistryMod.setDependencies({ unifiedMCPServer: mcp });
    const id = windowRegistryMod.generateWindowId();
    const win = makeFakeWindow();

    await expect(windowRegistryMod.registerGenomeWindow(id, win)).resolves.toMatchObject({
      windowId: id,
      status: 'registered',
      isNew: true,
    });
    expect(mcp.registerWindow).toHaveBeenCalledWith(id, win);

    const entry = windowRegistryMod.windowRegistry.get(id);
    entry.genomeName = 'ECOLI.gbk';
    win.webContents.emit('dom-ready');
    win.webContents.emit('did-navigate');
    expect(entry.genomeName).toBeNull();

    await expect(windowRegistryMod.registerGenomeWindow(id, win)).resolves.toMatchObject({
      status: 'updated',
      isNew: false,
    });
    expect(windowRegistryMod.syncWindowsWithMCPServer()).toEqual({ synced: 1, failed: 0 });
    expect(windowRegistryMod.getWindowRegistryStatus()).toMatchObject({ total: 1, valid: 1, destroyed: 0 });

    win.emit('closed');
    expect(windowRegistryMod.windowRegistry.has(id)).toBe(false);
    expect(mcp.unregisterWindow).toHaveBeenCalledWith(id);
  });

  it('rejects invalid or destroyed windows and handles deferred registration retries', async () => {
    await expect(windowRegistryMod.registerGenomeWindow('bad', {})).rejects.toThrow(/Invalid window/);
    await expect(windowRegistryMod.registerGenomeWindow('dead', makeFakeWindow({ destroyed: true }))).rejects.toThrow(
      /destroyed/
    );

    const win = makeFakeWindow({ loading: true });
    const promise = windowRegistryMod.registerGenomeWindowDeferred('deferred', win, 2);
    win.webContents.isLoading = () => false;
    await vi.advanceTimersByTimeAsync(windowRegistryMod.REGISTRATION_RETRY_DELAY_MS);
    await expect(promise).resolves.toMatchObject({ windowId: 'deferred', status: 'registered' });
  });

  it('periodically removes destroyed windows when cleanup interval runs', async () => {
    const win = makeFakeWindow();
    await windowRegistryMod.registerGenomeWindow('w1', win);
    win.isDestroyed = () => true;

    windowRegistryMod.startWindowCleanupInterval(100);
    await vi.advanceTimersByTimeAsync(150);
    expect(windowRegistryMod.windowRegistry.size).toBe(0);
  });
});

describe('mcp-lifecycle', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-mcplife-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function loadMcpLifecycle(fakeMCPServerCtor) {
    const source = fs.readFileSync(path.resolve('src/main/mcp-lifecycle.js'), 'utf8');
    const sandbox = {
      __dirname: path.resolve('src/main'),
      module: { exports: {} },
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout,
      require: id => {
        if (id === 'electron') return { app: { getPath: () => tmpDir }, BrowserWindow: class {} };
        if (id === '../mcp-server') return fakeMCPServerCtor;
        if (id === './security-utils') return securityUtils;
        if (id === './mcp-auth-config') return { getMcpAuthConfig: () => ({ requireAuth: true }) };
        return require(id);
      },
    };
    sandbox.exports = sandbox.module.exports;
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox, { filename: 'mcp-lifecycle.js' });
    return sandbox.module.exports;
  }

  it('round-trips MCP settings and falls back to defaults on corrupt JSON', () => {
    const lifecycle = loadMcpLifecycle(class {});
    expect(lifecycle.loadMCPServerSettings()).toEqual(lifecycle.MCP_SETTINGS_DEFAULTS);

    lifecycle.saveMCPServerSettings({ httpPort: 4010, wsPort: 4011 });
    expect(lifecycle.loadMCPServerSettings()).toEqual({ httpPort: 4010, wsPort: 4011 });

    fs.writeFileSync(path.join(tmpDir, 'mcp-server-settings.json'), '{broken json');
    expect(lifecycle.loadMCPServerSettings()).toEqual(lifecycle.MCP_SETTINGS_DEFAULTS);
  });

  it('detects available vs occupied local TCP ports', async () => {
    const lifecycle = loadMcpLifecycle(class {});
    const blocker = net.createServer();
    await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
    const busyPort = blocker.address().port;
    try {
      expect(await lifecycle.checkPortAvailable(busyPort)).toEqual({ available: false, port: busyPort });
    } finally {
      await new Promise(resolve => blocker.close(resolve));
    }
    expect((await lifecycle.checkPortAvailable(busyPort)).available).toBe(true);
  });

  it('enforces start/stop state guards and syncs windows on start', async () => {
    let status = 'stopped';
    let serverRef = null;
    const stopMock = vi.fn(async () => {});
    const registerWindowMock = vi.fn();
    class FakeServer extends EventEmitter {
      constructor() {
        super();
        this.registerWindow = registerWindowMock;
        this.setMainWindowRegistry = vi.fn();
        this.start = vi.fn(async () => {});
        this.stop = stopMock;
      }
    }
    const lifecycle = loadMcpLifecycle(FakeServer);
    const mainWin = makeFakeWindow();
    const reg = new Map([['w1', { window: mainWin }]]);
    lifecycle.setMCPDependencies({
      mainWindow: mainWin,
      windowRegistry: reg,
      getUnifiedMCPServer: () => serverRef,
      setUnifiedMCPServer: s => (serverRef = s),
      getUnifiedServerStatus: () => status,
      setUnifiedServerStatus: s => (status = s),
      startWindowCleanupInterval: vi.fn(),
      stopWindowCleanupInterval: vi.fn(),
    });
    lifecycle.saveMCPServerSettings({ httpPort: 0, wsPort: 0 });
    expect((await lifecycle.startUnifiedMCPServer()).success).toBe(true);
    expect(status).toBe('running');
    expect(registerWindowMock).toHaveBeenCalledWith('w1', mainWin);
    expect(await lifecycle.startUnifiedMCPServer()).toEqual({ success: true, status: 'running' });

    expect(await lifecycle.stopUnifiedMCPServer()).toEqual({ success: true, status: 'stopped' });
    expect(stopMock).toHaveBeenCalledTimes(1);
    expect(await lifecycle.stopUnifiedMCPServer()).toEqual({ success: true, status: 'stopped' });
  });
});

describe('ipc-attachments', () => {
  let tmpDir;
  let handlers;
  let app;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-att-'));
    handlers = new Map();
    app = { getPath: () => tmpDir };
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    registerAttachmentsIpcHandlers({ ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) }, app });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('creates storage path, copies allowed attachments, strips traversal names, and deletes cleanly', async () => {
    const storage = await handlers.get('get-attachments-storage-path')({});
    expect(storage.success).toBe(true);
    expect(fs.existsSync(storage.path)).toBe(true);

    const srcFile = path.join(storage.path, 'note.txt');
    fs.writeFileSync(srcFile, 'attachment body');

    const copied = await handlers.get('copy-attachment-file')({}, srcFile, storage.path, '../../evil.txt');
    expect(copied.success).toBe(true);
    expect(copied.filename).toBe('evil.txt');
    expect(copied.targetPath).toBe(path.join(storage.path, 'evil.txt'));
    expect(fs.readFileSync(copied.targetPath, 'utf8')).toBe('attachment body');

    expect((await handlers.get('delete-attachment-file')({}, '')).success).toBe(false);
    expect((await handlers.get('delete-attachment-file')({}, copied.targetPath)).success).toBe(true);
    expect(fs.existsSync(copied.targetPath)).toBe(false);
    expect((await handlers.get('delete-attachment-file')({}, copied.targetPath)).success).toBe(true);

    // Outside userData/documents/approved paths must be refused.
    const outside = await handlers.get('delete-attachment-file')({}, '/etc/hosts');
    expect(outside.success).toBe(false);
  });
});

describe('ipc-alignments', () => {
  let tmpDir;
  let handlers;
  let genomePage;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-aln-'));
    handlers = new Map();
    genomePage = path.join(tmpDir, 'index.html');
    fs.writeFileSync(genomePage, '<html></html>');
    const app = { getPath: () => tmpDir };
    class FakeBamReader {
      async initialize() {
        this.fileSize = 128;
        return { success: true };
      }
      async getRecordsForRange(_chr, _s, _e, _settings, signal) {
        if (signal) {
          await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
        }
        return [{ id: 'r1' }];
      }
      async getDepthForRange() {
        return { binSize: 1, alignedBases: [1, 2] };
      }
      reset() {
        this.resetCalled = true;
      }
    }
    vi.spyOn(console, 'error').mockImplementation(() => {});
    registerAlignmentsIpcHandlers({
      ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
      app,
      getBamReaderClass: () => FakeBamReader,
      getBamReaderState: r => ({ header: {}, references: [], totalReads: 1, fileSize: r.fileSize, hasIndex: false }),
      toIpcSafeValue: value => JSON.parse(JSON.stringify(value)),
      genomePage,
    });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('enforces ownership, UUID validation, and cancellation for BAM readers and guards SAM queries', async () => {
    const bamPath = path.join(tmpDir, 'a.bam');
    fs.writeFileSync(bamPath, 'BAM');
    const owner = Object.assign(new EventEmitter(), {
      id: 1,
      isDestroyed: () => false,
      mainFrame: { url: pathToFileURL(genomePage).href },
    });
    const other = Object.assign(new EventEmitter(), {
      id: 2,
      isDestroyed: () => false,
      mainFrame: { url: 'https://evil.example' },
    });

    const init = await handlers.get('bam-reader:initialize')({ sender: owner }, bamPath);
    expect(init.success).toBe(true);

    await expect(
      handlers.get('bam-reader:get-depth-for-range')({ sender: other }, init.readerId, 'chr1', 0, 2, {})
    ).rejects.toThrow(/not available for this window/);
    await expect(
      handlers.get('bam-reader:get-records-for-range')({ sender: owner }, init.readerId, 'chr1', 0, 2, {}, 'not-uuid')
    ).rejects.toThrow(/Invalid BAM query identifier/);

    const reqId = '11111111-1111-1111-1111-111111111111';
    const pending = handlers.get('bam-reader:get-records-for-range')(
      { sender: owner },
      init.readerId,
      'chr1',
      0,
      2,
      {},
      reqId
    );
    handlers.get('bam-reader:cancel-range-query')({ sender: owner }, init.readerId, reqId);
    await expect(pending).resolves.toBeNull();

    expect(await handlers.get('bam-reader:get-depth-for-range')({ sender: owner }, init.readerId, 'chr1', 0, 2, {})).toEqual({
      binSize: 1,
      alignedBases: [1, 2],
    });
    expect(await handlers.get('bam-reader:destroy')({ sender: owner }, init.readerId)).toEqual({ success: true });

    await expect(
      handlers.get('sam-reader:get-region')({ sender: other, senderFrame: other.mainFrame }, bamPath, 'chr1', 0, 10, {}, reqId)
    ).rejects.toThrow(/Untrusted SAM query sender/);
    await expect(
      handlers.get('sam-reader:get-region')({ sender: owner, senderFrame: owner.mainFrame }, bamPath, 'chr1', 0, 10, {}, reqId)
    ).rejects.toThrow(/SAM file is required/);
  });
});

describe('SqliteWorkerClient', () => {
  let tmpDir;
  let scriptPath;
  let client;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-worker-'));
    scriptPath = path.join(tmpDir, 'echo-worker.cjs');
    fs.writeFileSync(
      scriptPath,
      `const { parentPort } = require('node:worker_threads');
       parentPort.on('message', msg => {
         if (msg.mode === 'error') return parentPort.postMessage({ id: msg.id, error: 'worker boom' });
         if (msg.mode === 'hang') return;
         if (msg.mode === 'crash') return process.exit(2);
         parentPort.postMessage({ id: msg.id, value: { echoed: msg.value } });
       });`
    );
    client = new SqliteWorkerClient(scriptPath, { timeoutMs: 200, idleMs: 60 });
  });

  afterEach(() => {
    client?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reuses the worker, propagates errors, times out, and rejects pending calls on crash', async () => {
    expect(await client.run({ mode: 'ok', value: 1 })).toEqual({ echoed: 1 });
    expect(await client.run({ mode: 'ok', value: 2 })).toEqual({ echoed: 2 });
    await expect(client.run({ mode: 'error' })).rejects.toThrow('worker boom');
    await expect(client.run({ mode: 'hang' })).rejects.toThrow(/timed out/i);
    await expect(client.run({ mode: 'crash' })).rejects.toThrow(/exited with code 2/);
  });
});

describe('knowledge-embedding', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns null without fetching when input, endpoint, or model is missing', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await computeEmbedding('', { endpoint: 'https://example.test', model: 'm' })).toBeNull();
    expect(await computeEmbedding('hi', { endpoint: '', model: 'm' })).toBeNull();
    expect(await computeEmbedding('hi', { endpoint: 'https://example.test', model: '' })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('supports OpenAI-compatible and Google embedding payloads and fails soft on HTTP/network errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{ embedding: [0.1, 'bad', 0.3] }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ embedding: { values: [1, 2] } }) })
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    expect(await computeEmbedding('lacZ', { endpoint: 'https://api.example/v1', model: 'emb-1', apiKey: 'k1' })).toEqual([
      0.1,
      0,
      0.3,
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example/v1/embeddings');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer k1');

    expect(
      await computeEmbedding('lacZ', {
        endpoint: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'text-embedding-004',
        apiKey: 'gk',
      })
    ).toEqual([1, 2]);
    expect(fetchMock.mock.calls[1][0]).toContain(':embedContent');
    expect(fetchMock.mock.calls[1][1].headers['x-goog-api-key']).toBe('gk');

    expect(await computeEmbedding('x', { endpoint: 'https://api.example/v1', model: 'm' })).toBeNull();
    expect(await computeEmbedding('x', { endpoint: 'https://api.example/v1', model: 'm' })).toBeNull();
  });
});

describe('codexomics-rpc', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function loadRpc() {
    const handlers = new Map();
    const listeners = new Map();
    const source = fs.readFileSync(path.resolve('src/codexomics-rpc.js'), 'utf8');
    const sandbox = {
      module: { exports: {} },
      console: { log() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout,
      require: id => {
        if (id === 'electron') {
          return {
            ipcMain: {
              handle: (ch, fn) => handlers.set(ch, fn),
              on: (ch, fn) => listeners.set(ch, fn),
            },
          };
        }
        return require(id);
      },
    };
    sandbox.exports = sandbox.module.exports;
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox, { filename: 'codexomics-rpc.js' });
    return { rpc: sandbox.module.exports, handlers, listeners };
  }

  it('dispatches RPC calls, resolves/rejects responses, times out, and cleans up on destroy', async () => {
    vi.useFakeTimers();
    const { rpc } = loadRpc();
    await expect(rpc.ping()).rejects.toThrow(/not running/);

    const win = makeFakeWindow();
    rpc.setMainWindow(win);
    expect(rpc.isReady()).toBe(true);

    const pOk = rpc.navigateToPosition('chr1', 1, 100);
    const req1 = win.webContents.send.mock.calls[0][1];
    rpc.handleResponse({ requestId: req1.requestId, success: true, result: { moved: true } });
    await expect(pOk).resolves.toEqual({ moved: true });

    const pErr = rpc.ping();
    const req2 = win.webContents.send.mock.calls[1][1];
    rpc.handleResponse({ requestId: req2.requestId, success: false, error: 'rpc boom' });
    await expect(pErr).rejects.toThrow('rpc boom');

    const pTimeout = rpc.call('slowMethod', {}, 100);
    vi.advanceTimersByTime(101);
    await expect(pTimeout).rejects.toThrow(/timeout/i);

    const pPending = rpc.call('hanging', {}, 5000);
    expect(rpc.getStatus().pendingRequests).toBe(1);
    rpc.destroy();
    await expect(pPending).rejects.toThrow(/destroyed/);
  });
});

describe('ipc-resources', () => {
  it('closes only the tracked resource manager window on close-resource-manager and ignores unrelated senders', () => {
    const onHandlers = new Map();
    const handleHandlers = new Map();
    const created = [];
    const unrelatedWin = Object.assign(makeFakeWindow(), { close: vi.fn() });

    class FakeBrowserWindow {
      constructor() {
        const win = Object.assign(makeFakeWindow(), {
          close: vi.fn(() => win.emit('closed')),
          destroy: vi.fn(),
          show: vi.fn(),
          loadFile: vi.fn(async () => {}),
        });
        created.push(win);
        return win;
      }

      static fromWebContents(wc) {
        return [...created, unrelatedWin].find(w => w.webContents === wc) || null;
      }
    }

    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    registerResourcesIpcHandlers({
      ipcMain: {
        on: (ch, fn) => onHandlers.set(ch, fn),
        handle: (ch, fn) => handleHandlers.set(ch, fn),
      },
      BrowserWindow: FakeBrowserWindow,
      getMainGenomeTarget: () => null,
    });

    expect(onHandlers.has('open-resource-manager')).toBe(true);
    expect(onHandlers.has('close-resource-manager')).toBe(true);

    onHandlers.get('open-resource-manager')({});
    expect(created).toHaveLength(1);
    const rmWin = created[0];

    // Unrelated window cannot trigger close on itself or the resource manager window
    onHandlers.get('close-resource-manager')({ sender: unrelatedWin.webContents });
    expect(unrelatedWin.close).not.toHaveBeenCalled();
    expect(rmWin.close).not.toHaveBeenCalled();

    // Tracked resource manager window closes cleanly
    onHandlers.get('close-resource-manager')({ sender: rmWin.webContents });
    expect(rmWin.close).toHaveBeenCalledTimes(1);
  });
});
