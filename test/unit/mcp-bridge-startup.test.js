/**
 * MCP Bridge Startup Behavior Tests
 *
 * Executes the real startMCPBridgeWithAvailabilityCheck method against mocked
 * ipcRenderer and mcpBridge collaborators.
 */
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function extractAsyncMethod(source, signature) {
  const start = source.indexOf(`\n  ${signature}`);
  if (start === -1) throw new Error(`Signature not found: ${signature}`);
  const braceStart = source.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    if (depth === 0) return source.slice(start + 1, i + 1);
  }
  throw new Error(`Unclosed method: ${signature}`);
}

function loadStartMethod(ipcRenderer) {
  const source = fs.readFileSync(path.resolve('src/renderer/renderer-modular.js'), 'utf8');
  const methodSource = extractAsyncMethod(source, "async startMCPBridgeWithAvailabilityCheck(loadState = 'initialized')");
  const sandbox = { ipcRenderer, console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sandbox);
  return vm.runInContext(`(class BridgeHost { ${methodSource} }).prototype.startMCPBridgeWithAvailabilityCheck`, sandbox);
}

describe('MCP Bridge startup behavior', () => {
  it('starts the bridge on the configured wsPort even when the port is not listening yet', async () => {
    const ipcRenderer = {
      invoke: vi.fn(async channel => {
        if (channel === 'mcp-server-status') return { isRunning: false };
        if (channel === 'mcp-server-get-settings') return { wsPort: 4567 };
        if (channel === 'mcp-server-check-port') return { available: true };
        return {};
      }),
    };
    const start = loadStartMethod(ipcRenderer);
    const host = {
      currentGenomeName: 'ECOLI.gbk',
      mcpBridge: { currentGenomeName: null, wsUrl: null, start: vi.fn(), stop: vi.fn(), isConnected: () => false },
      updateMCPBridgeUI: vi.fn(),
    };

    await start.call(host, 'loaded');
    expect(host.mcpBridge.currentGenomeName).toBe('ECOLI.gbk');
    expect(host.mcpBridge.wsUrl).toBe('ws://localhost:4567');
    expect(host.mcpBridge.start).toHaveBeenCalledTimes(1);
    expect(host.mcpBridge.stop).not.toHaveBeenCalled();
    expect(host.updateMCPBridgeUI).toHaveBeenCalledWith(false);
  });

  it('stops the legacy bridge when the in-process unified-claude-mcp server is running', async () => {
    const ipcRenderer = {
      invoke: vi.fn(async channel =>
        channel === 'mcp-server-status' ? { isRunning: true, serverType: 'unified-claude-mcp' } : {}
      ),
    };
    const start = loadStartMethod(ipcRenderer);
    const host = {
      mcpBridge: { start: vi.fn(), stop: vi.fn(), isConnected: () => true },
      updateMCPBridgeUI: vi.fn(),
    };

    await start.call(host, 'initialized');
    expect(host.mcpBridge.stop).toHaveBeenCalledTimes(1);
    expect(host.mcpBridge.start).not.toHaveBeenCalled();
    expect(host.updateMCPBridgeUI).toHaveBeenCalledWith(false);
  });

  it('falls back to starting the bridge on default port 3003 when IPC fails', async () => {
    const ipcRenderer = {
      invoke: vi.fn(async () => {
        throw new Error('ipc down');
      }),
    };
    const start = loadStartMethod(ipcRenderer);
    const host = {
      mcpBridge: { wsUrl: null, start: vi.fn(), stop: vi.fn(), isConnected: () => false },
      updateMCPBridgeUI: vi.fn(),
    };

    await start.call(host);
    expect(host.mcpBridge.wsUrl).toBe('ws://localhost:3003');
    expect(host.mcpBridge.start).toHaveBeenCalledTimes(1);
  });
});
