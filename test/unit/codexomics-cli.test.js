// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  main,
  CLI_VERSION,
  buildToolArguments,
  decodeToolResult,
  classifyToolError,
  resolveServerUrl,
} = require('../../src/cli/codexomics-cli.js');

const KEY = 'test-key-0123456789abcdef';

const TOOLS = [
  {
    name: 'compute_gc',
    description: 'Calculate GC content percentage for a DNA sequence',
    inputSchema: {
      type: 'object',
      properties: { sequence: { type: 'string', description: 'DNA sequence' }, windowId: { type: 'string' } },
      required: ['sequence'],
    },
  },
  {
    name: 'navigate_to_position',
    description: 'Navigate to a genomic position.',
    inputSchema: {
      type: 'object',
      properties: {
        chromosome: { type: 'string' },
        start: { type: 'integer' },
        end: { type: 'integer' },
        highlight: { type: 'boolean' },
        tracks: { type: 'array', items: { type: 'string' } },
        windowId: { type: 'string' },
      },
      required: ['chromosome', 'start'],
    },
  },
  { name: 'codexomics_chat', description: 'Agent chat.', inputSchema: { type: 'object', properties: {} } },
];

/**
 * A fake CodeXomics MCP endpoint. `onCall` decides the tools/call result;
 * every request is recorded for assertions.
 */
function createServer({ onCall, health, status } = {}) {
  const requests = [];
  const json = (body, init = {}) =>
    new Response(JSON.stringify(body), {
      status: init.status || 200,
      headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    });

  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/health') {
      return json(health || { status: 'healthy', appVersion: CLI_VERSION, mode: 'tools', mainWindowReady: true });
    }
    const body = JSON.parse(init.body);
    const headers = init.headers || {};
    requests.push({ path, body, headers });
    if (status) return json({ error: 'Unauthorized', message: 'Invalid API key' }, { status });
    switch (body.method) {
      case 'initialize':
        return json(
          { jsonrpc: '2.0', id: body.id, result: { serverInfo: { name: 'codexomics' } } },
          { headers: { 'MCP-Session-Id': 'session-1' } }
        );
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return new Response(null, { status: 204 });
      case 'tools/list':
        return json({ jsonrpc: '2.0', id: body.id, result: { tools: TOOLS } });
      case 'tools/call':
        return onCall(body, init);
      default:
        return json({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } });
    }
  };
  const textResult = (body, value, isError = false) =>
    json({
      jsonrpc: '2.0',
      id: body.id,
      result: { content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) },
    });
  return { fetchImpl, requests, textResult };
}

function createIo(fetchImpl, extra = {}) {
  const out = [];
  const err = [];
  return {
    out,
    err,
    io: {
      env: { CODEXOMICS_MCP_KEY: KEY, CODEXOMICS_CLI_URL: 'http://127.0.0.1:3002' },
      stdout: { write: text => out.push(text) },
      stderr: { write: text => err.push(text) },
      stdin: null,
      fetchImpl,
      ...extra,
    },
    envelope: () => JSON.parse(out.join('')),
  };
}

describe('codexomics CLI', () => {
  it('calls a tool, coerces --param values from the schema, and returns a JSON envelope', async () => {
    const server = createServer({ onCall: body => server.textResult(body, { navigated: true }) });
    const run = createIo(server.fetchImpl);

    const code = await main(
      [
        'call',
        'navigate_to_position',
        '--param',
        'chromosome=chr1',
        '--param',
        'start=100',
        '--param',
        'highlight=true',
        '--param',
        'tracks=genes,gc',
        '--window',
        'w-2',
        '--json',
      ],
      run.io
    );

    expect(code).toBe(0);
    const envelope = run.envelope();
    expect(envelope).toMatchObject({
      ok: true,
      command: 'call',
      tool: 'navigate_to_position',
      data: { navigated: true },
      error: null,
      meta: { cliVersion: CLI_VERSION, transport: 'mcp', endpoint: 'http://127.0.0.1:3002' },
    });
    const call = server.requests.find(request => request.body.method === 'tools/call');
    expect(call.body.params).toEqual({
      name: 'navigate_to_position',
      arguments: { chromosome: 'chr1', start: 100, highlight: true, tracks: ['genes', 'gc'], windowId: 'w-2' },
    });
    expect(call.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(call.headers['MCP-Session-Id']).toBe('session-1');
    expect(run.out).toHaveLength(1);
  });

  it('reads --args from stdin and lets --param override it', async () => {
    const server = createServer({ onCall: body => server.textResult(body, { gcContent: '50.00' }) });
    async function* stdin() {
      yield Buffer.from('{"sequence":"AAAA","windowId":"w-1"}');
    }
    const run = createIo(server.fetchImpl, { stdin: stdin() });

    const code = await main(['call', 'compute_gc', '--args', '-', '--param', 'sequence=ATGC', '--json'], run.io);

    expect(code).toBe(0);
    const call = server.requests.find(request => request.body.method === 'tools/call');
    expect(call.body.params.arguments).toEqual({ sequence: 'ATGC', windowId: 'w-1' });
  });

  it('rejects unknown tools before executing anything and suggests the closest name', async () => {
    const server = createServer({ onCall: () => Promise.reject(new Error('must not run')) });
    const run = createIo(server.fetchImpl);

    const code = await main(['call', 'compute_gcc', '--json'], run.io);

    expect(code).toBe(2);
    expect(run.envelope().error).toMatchObject({ code: 'TOOL_NOT_FOUND', hint: 'Did you mean "compute_gc"?' });
    expect(server.requests.some(request => request.body.method === 'tools/call')).toBe(false);
  });

  it('reports usage errors for bad parameter names, types, and missing required parameters', async () => {
    const server = createServer({ onCall: () => Promise.reject(new Error('must not run')) });

    const typo = createIo(server.fetchImpl);
    expect(await main(['call', 'compute_gc', '--param', 'seq=AT', '--json'], typo.io)).toBe(2);
    expect(typo.envelope().error.hint).toBe('Did you mean "sequence"?');

    const badInt = createIo(server.fetchImpl);
    expect(
      await main(
        ['call', 'navigate_to_position', '--param', 'chromosome=chr1', '--param', 'start=1.5', '--json'],
        badInt.io
      )
    ).toBe(2);
    expect(badInt.envelope().error.message).toMatch(/expects an integer/);

    const missing = createIo(server.fetchImpl);
    expect(await main(['call', 'compute_gc', '--json'], missing.io)).toBe(2);
    expect(missing.envelope().error.message).toMatch(/Missing required parameter\(s\) for compute_gc: sequence/);
  });

  it('maps tool failures to stable error codes and exit statuses', async () => {
    const cases = [
      ['GC failed: empty sequence', 'TOOL_ERROR', 1],
      [
        'Error executing tool compute_gc: MCP permission "annotation:read" is required for compute_gc',
        'PERMISSION_DENIED',
        4,
      ],
      [
        "Error executing tool compute_gc: Tool 'compute_gc' requires a connected CodeXomics client. This tool cannot be executed remotely.",
        'CLIENT_UNAVAILABLE',
        3,
      ],
    ];
    for (const [message, errorCode, exitCode] of cases) {
      const server = createServer({
        onCall: body =>
          new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: { content: [{ type: 'text', text: message }], isError: true },
            }),
            { headers: { 'Content-Type': 'application/json' } }
          ),
      });
      const run = createIo(server.fetchImpl);
      expect(await main(['call', 'compute_gc', '--param', 'sequence=AT', '--json'], run.io)).toBe(exitCode);
      expect(run.envelope()).toMatchObject({ ok: false, data: null, error: { code: errorCode, message } });
      expect(run.envelope().error.details).toBeUndefined();
    }
  });

  it('treats a structured success:false result as a tool error and keeps the payload', async () => {
    const server = createServer({
      onCall: body => server.textResult(body, { success: false, error: 'No genome loaded' }),
    });
    const run = createIo(server.fetchImpl);

    expect(await main(['call', 'compute_gc', '--param', 'sequence=AT', '--json'], run.io)).toBe(1);
    expect(run.envelope().error).toEqual({
      code: 'TOOL_ERROR',
      message: 'No genome loaded',
      details: { success: false, error: 'No genome loaded' },
    });
  });

  it('reports authentication failures with exit code 4 and points at the missing key', async () => {
    const server = createServer({ status: 401 });
    const run = createIo(server.fetchImpl);
    run.io.env = { CODEXOMICS_CLI_URL: 'http://127.0.0.1:3002' };

    expect(await main(['tools', 'list', '--json'], run.io)).toBe(4);
    expect(run.envelope().error).toMatchObject({ code: 'AUTH_FAILED', message: 'Invalid API key' });
    expect(run.envelope().error.hint).toMatch(/CODEXOMICS_MCP_KEY/);
    expect(server.requests[0].headers.Authorization).toBeUndefined();
  });

  it('reports an unreachable server with exit code 3', async () => {
    const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const run = createIo(() => Promise.reject(refused));

    expect(await main(['tools', 'list', '--json', '--url', 'http://127.0.0.1:9/mcp'], run.io)).toBe(3);
    expect(run.envelope().error).toMatchObject({
      code: 'SERVER_UNREACHABLE',
      message: 'Cannot reach the CodeXomics MCP server at http://127.0.0.1:9 (ECONNREFUSED)',
    });
  });

  it('times out, cancels the in-flight request on the server, and exits 5', async () => {
    // The deadline also covers connecting, so a slow runner may abort before the call is sent.
    const hang = (_body, init) =>
      new Promise((_, reject) => {
        if (init.signal.aborted) reject(init.signal.reason);
        else init.signal.addEventListener('abort', () => reject(init.signal.reason));
      });
    const server = createServer({ onCall: hang });
    const run = createIo(server.fetchImpl);

    const code = await main(['call', 'compute_gc', '--param', 'sequence=AT', '--timeout', '0.5', '--json'], run.io);

    expect(code).toBe(5);
    expect(run.envelope().error.code).toBe('TIMEOUT');
    const call = server.requests.find(request => request.body.method === 'tools/call');
    const cancel = server.requests.find(request => request.body.method === 'notifications/cancelled');
    expect(cancel.body.params.requestId).toBe(call.body.id);
    expect(cancel.headers['MCP-Session-Id']).toBe('session-1');
  });

  it('exits 130 when interrupted', async () => {
    const interrupt = new AbortController();
    const server = createServer({
      onCall: (_body, init) => {
        setTimeout(() => interrupt.abort(new Error('Interrupted')), 0);
        return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
      },
    });
    const run = createIo(server.fetchImpl, { interruptSignal: interrupt.signal });

    expect(await main(['call', 'compute_gc', '--param', 'sequence=AT', '--json'], run.io)).toBe(130);
    expect(run.envelope().error.code).toBe('INTERRUPTED');
    expect(server.requests.some(request => request.body.method === 'notifications/cancelled')).toBe(true);
  });

  it('status reports version skew and a rejected credential without failing', async () => {
    const server = createServer({ status: 401, health: { status: 'healthy', appVersion: '0.1.0', mode: 'agent' } });
    const run = createIo(server.fetchImpl);

    expect(await main(['status', '--json'], run.io)).toBe(0);
    const envelope = run.envelope();
    expect(envelope.data).toMatchObject({
      mode: 'agent',
      appVersion: '0.1.0',
      cliVersion: CLI_VERSION,
      versionMatch: false,
      authenticated: false,
      toolCount: null,
    });
    expect(envelope.meta.warnings.join('\n')).toMatch(/differs from CodeXomics 0\.1\.0/);
  });

  it('routes chat through codexomics_chat and prints the agent response in human mode', async () => {
    const server = createServer({
      onCall: body => server.textResult(body, { success: true, response: 'Found 3 genes.' }),
    });
    const run = createIo(server.fetchImpl);

    expect(await main(['chat', 'find', 'lacZ', '--multi-agent'], run.io)).toBe(0);
    expect(run.out.join('')).toBe('Found 3 genes.\n');
    const call = server.requests.find(request => request.body.method === 'tools/call');
    expect(call.body.params).toEqual({
      name: 'codexomics_chat',
      arguments: { prompt: 'find lacZ', activate_multi_agent: true },
    });
  });

  it('writes human-mode errors to stderr only', async () => {
    const server = createServer({ onCall: () => Promise.reject(new Error('must not run')) });
    const run = createIo(server.fetchImpl);

    expect(await main(['call', 'compute_gcc'], run.io)).toBe(2);
    expect(run.out).toEqual([]);
    expect(run.err.join('')).toMatch(/error \[TOOL_NOT_FOUND\]/);
  });

  it('does not accept the API key as a flag', async () => {
    const run = createIo(() => Promise.reject(new Error('must not connect')));
    expect(await main(['tools', 'list', '--key', KEY, '--json'], run.io)).toBe(2);
    expect(run.envelope().error.code).toBe('USAGE_ERROR');
  });
});

describe('codexomics CLI helpers', () => {
  it('normalises server URLs', () => {
    expect(resolveServerUrl({ url: 'http://localhost:4000/mcp/' }, {})).toBe('http://localhost:4000');
    expect(resolveServerUrl({}, { CODEXOMICS_CLI_URL: 'https://host.test/base' })).toBe('https://host.test/base');
    expect(() => resolveServerUrl({ url: 'ftp://x' }, {})).toThrow(/http or https/);
  });

  it('keeps every content item when a result is not a single text block', () => {
    const decoded = decodeToolResult({
      content: [
        { type: 'text', text: '{"ok":1}' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
      ],
    });
    expect(decoded).toEqual({
      isError: false,
      data: {
        content: [
          { type: 'json', value: { ok: 1 } },
          { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        ],
      },
    });
    expect(decodeToolResult({ content: [{ type: 'text', text: 'plain' }] }).data).toBe('plain');
  });

  it('classifies server error messages', () => {
    expect(classifyToolError("Error executing tool x: Tool 'x' not found")).toBe('TOOL_NOT_FOUND');
    expect(classifyToolError('Tool foo is not available while the MCP server is in agent mode')).toBe(
      'PERMISSION_DENIED'
    );
    expect(classifyToolError('Tool execution timeout after 30 seconds')).toBe('TIMEOUT');
    expect(classifyToolError('Tool execution timeout for get_genome_info (window: win_1)')).toBe('TIMEOUT');
    expect(
      classifyToolError('CodeXomics is not ready to run getCurrentState: its internal MCP handler has not started.')
    ).toBe('CLIENT_UNAVAILABLE');
  });

  it('passes schema-less parameters through as strings', () => {
    const args = buildToolArguments({ name: 'free', inputSchema: {} }, {}, ['anything=42']);
    expect(args).toEqual({ anything: '42' });
  });
});
