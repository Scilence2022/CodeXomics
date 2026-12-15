// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { CliControlServer } = require('../../src/main/cli-control-server.js');
const { getCliControlPaths } = require('../../src/shared/cli-control-paths.js');
const { main, CLI_VERSION } = require('../../src/cli/codexomics-cli.js');

const posixOnly = process.platform === 'win32' ? it.skip : it;

const REGISTRY_TOOLS = [
  {
    name: 'compute_gc',
    description: 'Calculate GC content.',
    category: 'sequence',
    isBuiltIn: true,
    surfaces: ['chatbox', 'mcp', 'cli'],
    parameters: { type: 'object', properties: { sequence: { type: 'string' } }, required: ['sequence'] },
  },
  {
    name: 'navigate_to_position',
    description: 'Navigate.',
    category: 'navigation',
    isBuiltIn: true,
    surfaces: ['chatbox', 'mcp', 'cli'],
    parameters: {
      type: 'object',
      properties: { chromosome: { type: 'string' }, start: { type: 'integer' } },
      required: ['chromosome', 'start'],
    },
  },
  { name: 'add_task', description: 'LLM checklist.', isBuiltIn: true, surfaces: ['chatbox'], parameters: {} },
  { name: 'coordinate_task', description: 'Registry-only.', isBuiltIn: false, surfaces: ['chatbox', 'mcp', 'cli'] },
];

describe('CLI control socket', () => {
  let dir;
  let env;
  let server;
  let gateway;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cxcli-'));
    env = { CODEXOMICS_CLI_DIR: dir };
    gateway = {
      listWindows: vi.fn(() => [{ windowId: 'w1', genomeName: 'ECOLI.gbk', isFocused: true, isVisible: true }]),
      execute: vi.fn(async request => ({ success: true, result: { echoed: request.parameters } })),
    };
    server = new CliControlServer({
      gateway,
      toolRegistryService: { getSnapshot: async () => ({ tools: REGISTRY_TOOLS }) },
      appVersion: CLI_VERSION,
      getMcpStatus: () => ({ status: 'stopped', mode: null }),
      env,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    expect((await server.start()).status).toBe('listening');
  });

  afterEach(async () => {
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('honors cancellation during catalog lookup before dispatch', async () => {
    let finish;
    server.getCatalog = () =>
      new Promise(resolve => {
        finish = resolve;
      });
    const connection = { authenticated: true, inFlight: new Map(), send: vi.fn() };
    const call = server._handleLine(
      connection,
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'tools/call',
        id: 4,
        params: { name: 'navigate_to_position' },
      })
    );
    await server._handleLine(
      connection,
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 4 },
      })
    );
    finish(REGISTRY_TOOLS);
    await call;
    expect(gateway.execute).not.toHaveBeenCalled();
    expect(connection.inFlight.size).toBe(0);
    expect(connection.send.mock.calls[0][0].error.data.code).toBe('INTERRUPTED');
  });

  async function run(argv, extra = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
      env,
      stdin: null,
      stdout: { write: text => out.push(text) },
      stderr: { write: text => err.push(text) },
      ...extra,
    });
    const text = out.join('');
    return { code, out: text, err: err.join(''), envelope: () => JSON.parse(text) };
  }

  posixOnly('locks the socket directory, socket, and token to the current user', () => {
    const paths = getCliControlPaths({ env });
    expect(fs.statSync(paths.dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(paths.socketPath).mode & 0o777).toBe(0o600);
    expect(fs.statSync(paths.tokenPath).mode & 0o777).toBe(0o600);
  });

  it('reports status without an MCP server or key', async () => {
    const result = await run(['status', '--json']);
    expect(result.code).toBe(0);
    expect(result.envelope()).toMatchObject({
      ok: true,
      data: {
        transport: 'local',
        appVersion: CLI_VERSION,
        versionMatch: true,
        tabs: [{ windowId: 'w1', genomeName: 'ECOLI.gbk' }],
        toolCount: 2,
        mcp: { status: 'stopped' },
      },
      meta: { transport: 'local', endpoint: getCliControlPaths({ env }).socketPath },
    });
  });

  it('lists only built-in tools whose surfaces include the CLI', async () => {
    const result = await run(['tools', 'list', '--json']);
    expect(result.envelope().data.tools.map(tool => tool.name)).toEqual(['compute_gc', 'navigate_to_position']);

    const hidden = await run(['call', 'add_task', '--json']);
    expect(hidden.code).toBe(2);
    expect(hidden.envelope().error.code).toBe('TOOL_NOT_FOUND');
    expect(gateway.execute).not.toHaveBeenCalled();
  });

  it('lists the views in the selected tab using the renderer result envelope', async () => {
    server.getCatalog = async () => [{ name: 'list_views', inputSchema: { type: 'object', properties: {} } }];
    const views = [{ viewId: 'view-1', title: 'First', isActive: true }];
    gateway.execute.mockResolvedValueOnce({ success: true, result: { views, count: 1 } });
    const result = await run(['views', '--tab', 'w1', '--json']);
    expect(result.envelope().data).toEqual({ views, count: 1 });
    expect(gateway.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        toolName: 'list_views',
        windowId: 'w1',
        executionContext: expect.objectContaining({ mutating: false }),
      })
    );
  });

  it('lists genome tabs and routes a view selection through the same gateway call', async () => {
    const tabs = await run(['tabs', '--json']);
    expect(tabs.envelope().data).toMatchObject({ count: 1, tabs: [{ windowId: 'w1' }] });
    const result = await run([
      'call',
      'navigate_to_position',
      '--param',
      'chromosome=chr1',
      '--param',
      'start=100',
      '--tab',
      'w1',
      '--view',
      'view-2',
      '--json',
    ]);
    expect(result.code).toBe(0);
    expect(gateway.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        windowId: 'w1',
        parameters: { chromosome: 'chr1', start: 100, targetViewId: 'view-2' },
      })
    );
  });

  it('runs a tool through the gateway with a CLI execution context', async () => {
    const result = await run([
      'call',
      'navigate_to_position',
      '--param',
      'chromosome=chr1',
      '--param',
      'start=100',
      '--tab',
      'w1',
      '--json',
    ]);

    expect(result.code).toBe(0);
    expect(result.envelope().data).toEqual({ success: true, result: { echoed: { chromosome: 'chr1', start: 100 } } });
    const request = gateway.execute.mock.calls[0][0];
    expect(request).toMatchObject({ toolName: 'navigate_to_position', windowId: 'w1' });
    expect(request.executionContext).toMatchObject({ source: 'cli', isAdmin: true, mutating: true });
    expect(request.timeoutMs).toBeLessThan(150000);

    await run(['call', 'compute_gc', '--param', 'sequence=AT', '--json']);
    expect(gateway.execute.mock.calls[1][0].executionContext.mutating).toBe(false);
  });

  it('reports a tool that ran and failed as a tool error', async () => {
    gateway.execute.mockResolvedValueOnce({ success: false, result: { success: false, error: 'No genome loaded' } });
    const result = await run(['call', 'compute_gc', '--param', 'sequence=AT', '--json']);
    expect(result.code).toBe(1);
    expect(result.envelope().error).toMatchObject({ code: 'TOOL_ERROR', message: 'No genome loaded' });
  });

  it('maps a busy refusal to exit code 7', async () => {
    gateway.execute.mockRejectedValueOnce(new Error('CODEXOMICS_BUSY: ChatBox is running a turn in this window.'));
    const result = await run([
      'call',
      'navigate_to_position',
      '--param',
      'chromosome=c',
      '--param',
      'start=1',
      '--json',
    ]);
    expect(result.code).toBe(7);
    expect(result.envelope().error).toMatchObject({
      code: 'BUSY',
      message: 'ChatBox is running a turn in this window.',
    });
  });

  it('maps a missing genome window and a bad window id', async () => {
    gateway.execute.mockRejectedValueOnce(
      new Error("Tool 'compute_gc' requires an open CodeXomics genome window, and none is available.")
    );
    const missing = await run(['call', 'compute_gc', '--param', 'sequence=AT', '--json']);
    expect(missing.code).toBe(3);
    expect(missing.envelope().error.code).toBe('CLIENT_UNAVAILABLE');

    gateway.execute.mockRejectedValueOnce(new Error("Requested windowId 'w9' is not a registered CodeXomics window."));
    const unknown = await run(['call', 'compute_gc', '--param', 'sequence=AT', '--tab', 'w9', '--json']);
    expect(unknown.code).toBe(2);
    expect(unknown.envelope().error.code).toBe('USAGE_ERROR');
  });

  it('streams chat progress to stderr and prints the answer', async () => {
    gateway.execute.mockImplementationOnce(async request => {
      request.onProgress({ type: 'tool', message: 'Searching for lacZ' });
      return { success: true, response: 'lacZ is at 363231..366305.' };
    });
    const result = await run(['chat', 'where', 'is', 'lacZ']);
    expect(result.code).toBe(0);
    expect(result.err).toContain('… Searching for lacZ');
    expect(result.out).toBe('lacZ is at 363231..366305.\n');
    expect(gateway.execute.mock.calls[0][0]).toMatchObject({
      toolName: 'codexomics_chat',
      method: 'codexomicsChat',
      parameters: { prompt: 'where is lacZ', activate_multi_agent: false },
    });
  });

  it('times out, aborts the work in the app, and exits 5', async () => {
    let seenSignal;
    gateway.execute.mockImplementationOnce(
      request =>
        new Promise((_, reject) => {
          seenSignal = request.signal;
          request.signal.addEventListener('abort', () => reject(request.signal.reason));
        })
    );
    const result = await run(['call', 'compute_gc', '--param', 'sequence=AT', '--timeout', '0.3', '--json']);
    expect(result.code).toBe(5);
    expect(result.envelope().error.code).toBe('TIMEOUT');
    await vi.waitFor(() => expect(seenSignal.aborted).toBe(true));
  });

  it('rejects a stale or foreign token', async () => {
    fs.writeFileSync(getCliControlPaths({ env }).tokenPath, 'not-the-token\n');
    const result = await run(['status', '--json']);
    expect(result.code).toBe(4);
    expect(result.envelope().error.code).toBe('AUTH_FAILED');
  });

  it('reports a stopped app with exit code 3', async () => {
    await server.stop();
    const result = await run(['status', '--json']);
    expect(result.code).toBe(3);
    expect(result.envelope().error).toMatchObject({ code: 'SERVER_UNREACHABLE' });
    expect(result.envelope().error.hint).toMatch(/Start CodeXomics/);
  });

  posixOnly('leaves a live instance alone and replaces a stale socket', async () => {
    const paths = getCliControlPaths({ env });
    const token = fs.readFileSync(paths.tokenPath, 'utf8');
    const makeServer = () =>
      new CliControlServer({
        gateway,
        toolRegistryService: server.toolRegistryService,
        appVersion: CLI_VERSION,
        env,
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      });

    expect((await makeServer().start()).status).toBe('in-use');
    expect(fs.readFileSync(paths.tokenPath, 'utf8')).toBe(token);

    // Simulate a crash: the listener is gone but a file is left at the socket path.
    await new Promise(resolve => server.server.close(resolve));
    server.server = null;
    fs.writeFileSync(paths.socketPath, '');

    const replacement = makeServer();
    expect((await replacement.start()).status).toBe('listening');
    expect(fs.readFileSync(paths.tokenPath, 'utf8')).not.toBe(token);
    expect((await run(['status', '--json'])).code).toBe(0);
    await replacement.stop();
  });

  it('can be switched off', async () => {
    const off = new CliControlServer({
      gateway,
      toolRegistryService: server.toolRegistryService,
      appVersion: CLI_VERSION,
      env: { ...env, CODEXOMICS_CLI_CONTROL: 'off' },
    });
    expect((await off.start()).status).toBe('disabled');
  });
});
