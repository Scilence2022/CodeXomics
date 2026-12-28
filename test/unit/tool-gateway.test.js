// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';

const require = createRequire(import.meta.url);
const { ToolGateway, resolveWindowTarget, attachRoutingMeta } = require('../../src/main/tool-gateway.js');

function fakeWindow({ focused = false, destroyed = false } = {}) {
  const webContents = { send: vi.fn() };
  return { webContents, isDestroyed: () => destroyed, isFocused: () => focused, isVisible: () => true };
}

function registryOf(entries) {
  return new Map(entries.map(([id, win, genomeName = null]) => [id, { window: win, genomeName }]));
}

describe('resolveWindowTarget', () => {
  it('prefers an explicit window, then the focused one, then the only live one', () => {
    const a = fakeWindow();
    const b = fakeWindow({ focused: true });
    const registry = registryOf([
      ['w1', a, 'A'],
      ['w2', b, 'B'],
    ]);
    expect(resolveWindowTarget(registry, 'get_current_state', 'w1')).toMatchObject({ windowId: 'w1', genomeName: 'A' });
    expect(resolveWindowTarget(registry, 'get_current_state', null)).toMatchObject({ windowId: 'w2', genomeName: 'B' });
    expect(resolveWindowTarget(registryOf([['w1', a, 'A']]), 'get_current_state', null).windowId).toBe('w1');
  });

  it('refuses an unknown window and an ambiguous default for genome tools', () => {
    const registry = registryOf([
      ['w1', fakeWindow(), 'A'],
      ['w2', fakeWindow(), 'B'],
    ]);
    expect(() => resolveWindowTarget(registry, 'get_current_state', 'w9')).toThrow(
      /not a registered CodeXomics window/
    );
    expect(() => resolveWindowTarget(registry, 'get_current_state', null)).toThrow(/Ambiguous target: 2/);
    expect(resolveWindowTarget(registry, 'get_current_state', null, { activeWindowId: 'w2' }).windowId).toBe('w2');
    expect(resolveWindowTarget(registry, 'list_genome_tabs', null).windowId).toBe('w1');
  });

  it('falls back to the legacy main window only when the registry has none', () => {
    const fallback = fakeWindow();
    expect(resolveWindowTarget(new Map(), 'x', null, { fallbackWindow: fallback })).toMatchObject({
      window: fallback,
      windowId: 'legacy',
    });
    expect(resolveWindowTarget(new Map(), 'x', null).window).toBeNull();
  });
});

describe('ToolGateway', () => {
  function setup(entries) {
    const ipcMain = new EventEmitter();
    const registry = registryOf(entries);
    const gateway = new ToolGateway({ getWindowRegistry: () => registry, logger: { warn: vi.fn() } });
    gateway.attachIpc(ipcMain);
    return { gateway, ipcMain };
  }

  it('dispatches to the target window and resolves with its reply plus routing metadata', async () => {
    const win = fakeWindow({ focused: true });
    const { gateway, ipcMain } = setup([['w1', win, 'ECOLI.gbk']]);

    const pending = gateway.execute({
      toolName: 'get_current_state',
      parameters: { a: 1 },
      executionContext: { source: 'cli' },
      timeoutMs: 1000,
    });
    const [channel, call] = win.webContents.send.mock.calls[0];
    expect(channel).toBe('mcp-tool-call');
    expect(call).toMatchObject({
      method: 'getCurrentState',
      toolName: 'get_current_state',
      parameters: { a: 1 },
      executionContext: { source: 'cli' },
    });

    ipcMain.emit(
      'mcp-tool-response',
      { sender: win.webContents },
      { requestId: call.requestId, success: true, result: { ok: 1 } }
    );
    await expect(pending).resolves.toEqual({ ok: 1, _meta: { windowId: 'w1', genomeName: 'ECOLI.gbk' } });
    expect(gateway.pending.size).toBe(0);
  });

  it('rejects renderer failures and ignores replies from another window', async () => {
    const win = fakeWindow({ focused: true });
    const other = fakeWindow();
    const { gateway, ipcMain } = setup([['w1', win]]);

    const pending = gateway.execute({ toolName: 'zoom_in', timeoutMs: 1000 });
    const { requestId } = win.webContents.send.mock.calls[0][1];
    ipcMain.emit('mcp-tool-response', { sender: other.webContents }, { requestId, success: true, result: 'spoofed' });
    expect(gateway.pending.size).toBe(1);
    ipcMain.emit('mcp-tool-response', { sender: win.webContents }, { requestId, success: false, error: 'boom' });
    await expect(pending).rejects.toThrow('boom');
  });

  it('preserves pre-write failure metadata across IPC rejections', async () => {
    const win = fakeWindow({ focused: true });
    const { gateway, ipcMain } = setup([['w1', win]]);

    const pending = gateway.execute({ toolName: 'save_primer', timeoutMs: 1000 });
    const { requestId } = win.webContents.send.mock.calls[0][1];
    ipcMain.emit(
      'mcp-tool-response',
      { sender: win.webContents },
      {
        requestId,
        success: false,
        error: 'Primer "lysC_F" already exists with a different sequence. Choose a unique name.',
        errorCode: 'PRIMER_NAME_CONFLICT',
        sideEffectsOccurred: false,
      }
    );
    await expect(pending).rejects.toMatchObject({
      message: expect.stringContaining('already exists with a different sequence'),
      errorCode: 'PRIMER_NAME_CONFLICT',
      sideEffectsOccurred: false,
    });
  });

  it('cancels in the renderer on timeout and on abort', async () => {
    const win = fakeWindow({ focused: true });
    const { gateway } = setup([['w1', win]]);

    await expect(gateway.execute({ toolName: 'zoom_in', timeoutMs: 10 })).rejects.toThrow(
      'Tool execution timeout for zoom_in (window: w1)'
    );
    expect(win.webContents.send).toHaveBeenLastCalledWith('mcp-tool-cancel', expect.any(Object));

    const controller = new AbortController();
    const pending = gateway.execute({ toolName: 'zoom_in', timeoutMs: 1000, signal: controller.signal });
    controller.abort(new Error('user cancelled'));
    await expect(pending).rejects.toThrow('user cancelled');
    expect(win.webContents.send).toHaveBeenLastCalledWith('mcp-tool-cancel', expect.any(Object));
    expect(gateway.pending.size).toBe(0);
  });

  it('routes agent progress to the requester, or to the unrouted listener', async () => {
    const win = fakeWindow({ focused: true });
    const { gateway, ipcMain } = setup([['w1', win]]);
    const onProgress = vi.fn();
    gateway.onUnroutedProgress = vi.fn();

    const pending = gateway.execute({ toolName: 'codexomics_chat', timeoutMs: 1000, onProgress });
    const { requestId } = win.webContents.send.mock.calls[0][1];
    ipcMain.emit('mcp-agent-progress', {}, { requestId, message: 'step 1' });
    ipcMain.emit('mcp-agent-progress', {}, { requestId: 'someone-else', message: 'other' });
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ message: 'step 1' }));
    expect(gateway.onUnroutedProgress).toHaveBeenCalledWith(expect.objectContaining({ message: 'other' }));

    ipcMain.emit('mcp-tool-response', { sender: win.webContents }, { requestId, success: true, result: {} });
    await pending;
  });

  it('fails clearly when no genome window is open', async () => {
    const { gateway } = setup([]);
    await expect(gateway.execute({ toolName: 'get_current_state', timeoutMs: 100 })).rejects.toThrow(
      /requires an open CodeXomics genome window/
    );
  });

  it('wraps non-object results so routing metadata is never lost', () => {
    expect(attachRoutingMeta('text', 'w1', null)).toEqual({
      _meta: { windowId: 'w1', genomeName: null },
      result: 'text',
    });
  });
});

it('coordinates overlapping workspace turns and CLI mutations per target in both directions', async () => {
  const a = fakeWindow();
    const b = fakeWindow();
  const registry = registryOf([
    ['a', a],
    ['b', b],
  ]);
  const gateway = new ToolGateway({ getWindowRegistry: () => registry });
  const first = new EventEmitter();
    const second = new EventEmitter();
  const call = (windowId, mutating = true) =>
    gateway.execute({
      toolName: mutating ? 'navigate_to_position' : 'get_current_state',
      timeoutMs: 1000,
      windowId,
      executionContext: { source: 'cli', mutating },
    });
  const complete = win =>
    gateway.handleResponse(
      {
        requestId: win.webContents.send.mock.calls.at(-1)[1].requestId,
        success: true,
        result: {},
      },
      win.webContents
    );
  expect(gateway.reserveWorkspaceTurn(first, 'one', ['a'])).toBe(true);
  expect(gateway.reserveWorkspaceTurn(second, 'two', ['a'])).toBe(true);
  gateway.releaseWorkspaceTurn(first, 'one');
  await expect(call('a')).rejects.toThrow('CODEXOMICS_BUSY');
  const read = call('a', false);
  complete(a);
  await read;
  const other = call('b');
  expect(gateway.reserveWorkspaceTurn(first, 'three', ['b'])).toBe(false);
  complete(b);
  await other;
  second.emit('render-process-gone');
  const next = call('a');
  complete(a);
  await next;
});
