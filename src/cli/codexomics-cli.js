'use strict';
// @ts-check

/**
 * codexomics: command-line client for a running CodeXomics instance.
 *
 * The CLI is a thin adapter over the app's MCP HTTP endpoint (POST /mcp,
 * JSON-RPC 2.0). It keeps no tool registry of its own: tool names, input
 * schemas, credential scopes and execution policy all come from the server, so
 * ChatBox, external MCP clients and the CLI share one execution path.
 *
 * Output contract (`--json`): exactly one JSON envelope on stdout, success or
 * failure, and a documented exit code. Diagnostics go to stderr.
 */

const fs = require('node:fs');
const { parseArgs } = require('node:util');
const { version: CLI_VERSION } = require('../version.js');

const DEFAULT_URL = 'http://127.0.0.1:3002';
// The server's own limits are 30 s (tools mode) and 120 s (agent mode); the
// client deadline sits above both so the server's timeout message wins.
const DEFAULT_TIMEOUT_SECONDS = 150;
const MCP_PROTOCOL_VERSION = '2024-11-05';
const CANCEL_GRACE_MS = 2000;
const AGENT_TOOL = 'codexomics_chat';

const EXIT_CODES = Object.freeze({
  OK: 0,
  TOOL_ERROR: 1,
  USAGE_ERROR: 2,
  TOOL_NOT_FOUND: 2,
  SERVER_UNREACHABLE: 3,
  CLIENT_UNAVAILABLE: 3,
  AUTH_FAILED: 4,
  PERMISSION_DENIED: 4,
  TIMEOUT: 5,
  PROTOCOL_ERROR: 6,
  INTERRUPTED: 130,
});

const HELP_TEXT = `codexomics ${CLI_VERSION} - drive a running CodeXomics instance from the shell

Usage:
  codexomics [options] <command> [arguments]

Commands:
  status                        Check the server, its mode and version, and the credential
  tools list [--full]           List the tools this credential may call (--full adds schemas)
  tools describe <tool>         Show one tool's description and parameters
  call <tool> [--args <json>] [--param key=value ...]
                                Execute a tool. --args takes JSON, @file.json, or - for stdin;
                                --param values are coerced using the tool's input schema
  chat <prompt...> [--multi-agent]
                                Send a natural-language request to the in-app agent
  help                          Show this help

Options:
  --json                        Print one JSON envelope on stdout (machine-readable)
  --pretty                      Indent JSON output
  --url <url>                   Server URL (env CODEXOMICS_MCP_URL, default ${DEFAULT_URL})
  --key-file <path>             Read the API key from a file
                                (otherwise env CODEXOMICS_MCP_KEY, then CODEXOMICS_MCP_MASTER_KEY)
  --timeout <seconds>           Overall deadline (default ${DEFAULT_TIMEOUT_SECONDS})
  --window <windowId>           Target a genome window (sets the windowId argument)
  -h, --help                    Show this help
  -V, --version                 Print the CLI version

Exit codes:
  0 ok  1 tool error  2 usage error or unknown tool  3 server or app window unavailable
  4 authentication or permission  5 timeout  6 protocol error  130 interrupted

The API key is never accepted as a command-line flag, so it stays out of shell
history and process listings.`;

class CliError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{ hint?: string, details?: unknown }} [extra]
   */
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.hint = extra.hint;
    this.details = extra.details;
  }
}

function exitCodeFor(code) {
  return Object.prototype.hasOwnProperty.call(EXIT_CODES, code) ? EXIT_CODES[code] : EXIT_CODES.TOOL_ERROR;
}

// ---------------------------------------------------------------------------
// Argument handling
// ---------------------------------------------------------------------------

const OPTION_SPEC = {
  json: { type: 'boolean' },
  pretty: { type: 'boolean' },
  url: { type: 'string' },
  'key-file': { type: 'string' },
  timeout: { type: 'string' },
  window: { type: 'string' },
  args: { type: 'string' },
  param: { type: 'string', multiple: true },
  full: { type: 'boolean' },
  'multi-agent': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'V' },
};

function parseCliArgs(argv) {
  try {
    const { values, positionals } = parseArgs({ args: argv, options: OPTION_SPEC, allowPositionals: true });
    return { options: values, positionals };
  } catch (error) {
    throw new CliError('USAGE_ERROR', error.message, { hint: 'Run `codexomics help` for usage.' });
  }
}

function resolveServerUrl(options, env) {
  const raw = String(options.url || env.CODEXOMICS_MCP_URL || DEFAULT_URL).trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError('USAGE_ERROR', `Invalid server URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CliError('USAGE_ERROR', `Server URL must use http or https: ${raw}`);
  }
  // Accept either the base URL or the advertised .../mcp endpoint.
  const pathname = url.pathname.replace(/\/+$/, '').replace(/\/mcp$/, '');
  return `${url.origin}${pathname}`;
}

function resolveApiKey(options, env, readFile) {
  if (options['key-file']) {
    let key;
    try {
      key = String(readFile(options['key-file'])).trim();
    } catch (error) {
      throw new CliError('USAGE_ERROR', `Cannot read key file ${options['key-file']}: ${error.message}`);
    }
    if (!key) throw new CliError('USAGE_ERROR', `Key file ${options['key-file']} is empty`);
    return key;
  }
  const key = String(env.CODEXOMICS_MCP_KEY || env.CODEXOMICS_MCP_MASTER_KEY || '').trim();
  return key || null;
}

function resolveTimeoutMs(options) {
  if (options.timeout === undefined) return DEFAULT_TIMEOUT_SECONDS * 1000;
  const seconds = Number(options.timeout);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new CliError('USAGE_ERROR', `--timeout must be a positive number of seconds, got "${options.timeout}"`);
  }
  return Math.round(seconds * 1000);
}

async function readAllStdin(stdin) {
  if (!stdin) throw new CliError('USAGE_ERROR', 'No stdin available for --args -');
  const chunks = [];
  for await (const chunk of stdin) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function loadArgsObject(spec, io) {
  if (spec === undefined) return {};
  let text;
  let source;
  if (spec === '-') {
    text = await readAllStdin(io.stdin);
    source = 'stdin';
  } else if (spec.startsWith('@')) {
    source = spec.slice(1);
    try {
      text = String(io.readFile(source));
    } catch (error) {
      throw new CliError('USAGE_ERROR', `Cannot read --args file ${source}: ${error.message}`);
    }
  } else {
    text = spec;
    source = '--args';
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new CliError('USAGE_ERROR', `${source} is not valid JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliError('USAGE_ERROR', `${source} must be a JSON object of tool arguments`);
  }
  return parsed;
}

function splitParam(raw) {
  const index = raw.indexOf('=');
  if (index <= 0) throw new CliError('USAGE_ERROR', `--param expects key=value, got "${raw}"`);
  return [raw.slice(0, index).trim(), raw.slice(index + 1)];
}

function schemaTypes(propertySchema) {
  if (!propertySchema) return [];
  if (Array.isArray(propertySchema.type)) return propertySchema.type;
  if (propertySchema.type) return [propertySchema.type];
  if (Array.isArray(propertySchema.enum) && propertySchema.enum.length) {
    return [...new Set(propertySchema.enum.map(value => typeof value))];
  }
  return [];
}

/**
 * Coerce a --param string using the property's JSON schema. Untyped or
 * string-typed properties keep the raw string.
 */
function coerceParamValue(name, raw, propertySchema) {
  const types = schemaTypes(propertySchema).filter(type => type !== 'null');
  if (types.length === 0 || types.includes('string')) return raw;
  if (types.includes('integer') || types.includes('number')) {
    const value = Number(raw.trim());
    if (raw.trim() === '' || !Number.isFinite(value)) {
      throw new CliError('USAGE_ERROR', `Parameter "${name}" expects a number, got "${raw}"`);
    }
    if (!types.includes('number') && !Number.isInteger(value)) {
      throw new CliError('USAGE_ERROR', `Parameter "${name}" expects an integer, got "${raw}"`);
    }
    return value;
  }
  if (types.includes('boolean')) {
    const lowered = raw.trim().toLowerCase();
    if (lowered === 'true') return true;
    if (lowered === 'false') return false;
    throw new CliError('USAGE_ERROR', `Parameter "${name}" expects true or false, got "${raw}"`);
  }
  if (types.includes('array') || types.includes('object')) {
    try {
      return JSON.parse(raw);
    } catch {
      if (types.includes('array')) {
        return raw
          .split(',')
          .map(item => item.trim())
          .filter(Boolean);
      }
      throw new CliError('USAGE_ERROR', `Parameter "${name}" expects a JSON object, got "${raw}"`);
    }
  }
  return raw;
}

/** Merge --args, --param and --window into one argument object, checked against the schema. */
function buildToolArguments(tool, baseArgs, params, windowId) {
  const schema = tool?.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
  const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const knownNames = Object.keys(properties);
  const args = { ...baseArgs };

  for (const raw of params || []) {
    const [name, value] = splitParam(raw);
    if (knownNames.length > 0 && !Object.prototype.hasOwnProperty.call(properties, name)) {
      const suggestion = closestName(name, knownNames);
      throw new CliError('USAGE_ERROR', `Unknown parameter "${name}" for ${tool.name}`, {
        hint: suggestion ? `Did you mean "${suggestion}"?` : `Known parameters: ${knownNames.join(', ')}`,
      });
    }
    args[name] = coerceParamValue(name, value, properties[name]);
  }

  if (windowId) args.windowId = windowId;

  const missing = (Array.isArray(schema.required) ? schema.required : []).filter(
    name => args[name] === undefined || args[name] === null || args[name] === ''
  );
  if (missing.length > 0) {
    throw new CliError('USAGE_ERROR', `Missing required parameter(s) for ${tool.name}: ${missing.join(', ')}`, {
      hint: `Run \`codexomics tools describe ${tool.name}\` to see its parameters.`,
    });
  }
  return args;
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

function closestName(name, candidates) {
  const needle = name.toLowerCase();
  let best = null;
  let bestScore = Infinity;
  for (const candidate of candidates) {
    const lowered = candidate.toLowerCase();
    const score = lowered.includes(needle) || needle.includes(lowered) ? 0 : editDistance(needle, lowered);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best && bestScore <= Math.max(2, Math.floor(needle.length / 3)) ? best : null;
}

// ---------------------------------------------------------------------------
// MCP HTTP client
// ---------------------------------------------------------------------------

class McpHttpClient {
  /**
   * @param {{ baseUrl: string, apiKey: string|null, timeoutMs: number, fetchImpl?: typeof fetch,
   *   interruptSignal?: AbortSignal }} options
   */
  constructor({ baseUrl, apiKey, timeoutMs, fetchImpl, interruptSignal }) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.fetch = fetchImpl || globalThis.fetch;
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (interruptSignal) signals.push(interruptSignal);
    this.signal = AbortSignal.any(signals);
    this.timeoutMs = timeoutMs;
    this.sessionId = null;
    this.nextId = 1;
  }

  _translateFetchError(error) {
    if (this.signal.aborted) {
      const reason = this.signal.reason;
      if (reason && reason.name === 'TimeoutError') {
        return new CliError('TIMEOUT', `No response from CodeXomics within ${this.timeoutMs / 1000} s`);
      }
      return new CliError('INTERRUPTED', 'Interrupted');
    }
    const cause = error && error.cause && error.cause.code ? ` (${error.cause.code})` : '';
    return new CliError('SERVER_UNREACHABLE', `Cannot reach CodeXomics at ${this.baseUrl}${cause}`, {
      hint: 'Start CodeXomics and its MCP server (MCP menu, `npm run start-with-mcp`, or `npm run mcp-server`), or set --url.',
    });
  }

  async health() {
    let response;
    try {
      response = await this.fetch(`${this.baseUrl}/health`, { method: 'GET', signal: this.signal });
    } catch (error) {
      throw this._translateFetchError(error);
    }
    if (!response.ok) {
      throw new CliError('PROTOCOL_ERROR', `GET /health returned HTTP ${response.status}`);
    }
    try {
      return await response.json();
    } catch {
      throw new CliError('PROTOCOL_ERROR', 'GET /health did not return JSON; is this a CodeXomics server?');
    }
  }

  _headers() {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      'User-Agent': `codexomics-cli/${CLI_VERSION}`,
    };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    if (this.sessionId) headers['MCP-Session-Id'] = this.sessionId;
    return headers;
  }

  async _post(body, signal = this.signal) {
    let response;
    try {
      response = await this.fetch(`${this.baseUrl}/mcp`, {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      throw this._translateFetchError(error);
    }

    if (response.status === 401) {
      const payload = await response.json().catch(() => ({}));
      throw new CliError('AUTH_FAILED', payload.message || 'CodeXomics rejected the credential', {
        hint: this.apiKey
          ? 'Check that the key matches CODEXOMICS_MCP_MASTER_KEY or an entry in CODEXOMICS_MCP_API_KEYS_JSON on the server.'
          : 'No key was provided. Set CODEXOMICS_MCP_KEY or pass --key-file.',
      });
    }
    if (response.status === 202 || response.status === 204) return { response, payload: null };
    if (response.status === 404) {
      throw new CliError('PROTOCOL_ERROR', 'The server no longer recognises this MCP session');
    }
    const text = await response.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      throw new CliError('PROTOCOL_ERROR', `Unexpected non-JSON response (HTTP ${response.status})`, {
        details: text.slice(0, 500),
      });
    }
    if (!response.ok && !(payload && payload.jsonrpc)) {
      throw new CliError('PROTOCOL_ERROR', `HTTP ${response.status} from ${this.baseUrl}/mcp`, { details: payload });
    }
    return { response, payload };
  }

  async request(method, params) {
    const id = this.nextId;
    this.nextId += 1;
    this.lastRequestId = id;
    const { payload } = await this._post({ jsonrpc: '2.0', id, method, params });
    if (!payload) throw new CliError('PROTOCOL_ERROR', `Empty response to ${method}`);
    if (payload.error) {
      throw new CliError('PROTOCOL_ERROR', payload.error.message || `${method} failed`, { details: payload.error });
    }
    return payload.result;
  }

  async initialize() {
    const id = this.nextId;
    this.nextId += 1;
    const { response, payload } = await this._post({
      jsonrpc: '2.0',
      id,
      method: 'initialize',
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'codexomics-cli', version: CLI_VERSION },
      },
    });
    if (!payload || payload.error) {
      throw new CliError('PROTOCOL_ERROR', payload?.error?.message || 'MCP initialize failed', {
        details: payload?.error,
      });
    }
    this.sessionId = response.headers.get('MCP-Session-Id') || null;
    await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return payload.result;
  }

  /** Best effort: tell the server to stop work for a request we abandoned. */
  async cancel(requestId, reason) {
    if (!this.sessionId || requestId === undefined) return;
    try {
      await this._post(
        { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId, reason } },
        AbortSignal.timeout(CANCEL_GRACE_MS)
      );
    } catch {
      // The command is already failing; a lost cancellation must not mask why.
    }
  }

  async listTools() {
    const result = await this.request('tools/list', {});
    return Array.isArray(result?.tools) ? result.tools : [];
  }

  async callTool(name, args) {
    try {
      return await this.request('tools/call', { name, arguments: args });
    } catch (error) {
      if (error instanceof CliError && (error.code === 'TIMEOUT' || error.code === 'INTERRUPTED')) {
        await this.cancel(this.lastRequestId, error.message);
      }
      throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// Result decoding
// ---------------------------------------------------------------------------

function tryParseJson(text) {
  if (typeof text !== 'string') return undefined;
  const trimmed = text.trim();
  if (!trimmed || !'{["'.includes(trimmed[0])) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/** Turn an MCP tools/call result into plain data. JSON text is parsed; other content is kept. */
function decodeToolResult(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const items = content.map(item => {
    if (item && item.type === 'text') {
      const parsed = tryParseJson(item.text);
      return parsed === undefined ? { type: 'text', text: item.text } : { type: 'json', value: parsed };
    }
    return item;
  });
  let data;
  if (items.length === 1 && items[0].type === 'json') data = items[0].value;
  else if (items.length === 1 && items[0].type === 'text') data = items[0].text;
  else data = { content: items };
  const isError = result?.isError === true || (data && typeof data === 'object' && data.success === false);
  return { data, isError };
}

function toolErrorMessage(data) {
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object') {
    if (typeof data.error === 'string') return data.error;
    if (data.error && typeof data.error.message === 'string') return data.error.message;
    if (typeof data.message === 'string') return data.message;
    const firstText = Array.isArray(data.content) ? data.content.find(item => item.type === 'text') : null;
    if (firstText) return firstText.text;
  }
  return 'Tool reported an error';
}

function classifyToolError(message) {
  if (/Tool '[^']+' not found/.test(message)) return 'TOOL_NOT_FOUND';
  if (
    /not available while the MCP server is in agent mode|MCP permission "[^"]+" is required|not permitted to execute/.test(
      message
    )
  ) {
    return 'PERMISSION_DENIED';
  }
  if (/requires a connected CodeXomics client|internal MCP handler has not started/.test(message)) {
    return 'CLIENT_UNAVAILABLE';
  }
  if (/\btimeout (after \d+|for \S+)/i.test(message)) return 'TIMEOUT';
  return 'TOOL_ERROR';
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function firstSentence(text) {
  const line = String(text || '')
    .split('\n')[0]
    .trim();
  const match = line.match(/^(.{1,160}?[.!?])(\s|$)/);
  return match ? match[1] : line.slice(0, 160);
}

function firstLine(text, limit = 120) {
  const line = String(text || '')
    .split('\n')[0]
    .trim();
  return line.length > limit ? `${line.slice(0, limit - 3)}...` : line;
}

function summariseTool(tool) {
  return { name: tool.name, description: firstSentence(tool.description) };
}

function findTool(tools, name) {
  const tool = tools.find(candidate => candidate.name === name);
  if (tool) return tool;
  const suggestion = closestName(
    name,
    tools.map(candidate => candidate.name)
  );
  throw new CliError('TOOL_NOT_FOUND', `Tool "${name}" is not available to this credential`, {
    hint: suggestion
      ? `Did you mean "${suggestion}"?`
      : 'Run `codexomics tools list` to see the tools this server exposes.',
  });
}

async function commandStatus(context) {
  const health = await context.client.health();
  const data = {
    server: context.baseUrl,
    status: health.status || null,
    mode: health.mode || null,
    appVersion: health.appVersion || null,
    cliVersion: CLI_VERSION,
    versionMatch: health.appVersion ? health.appVersion === CLI_VERSION : null,
    serverReady: health.serverReady ?? null,
    mainWindowReady: health.mainWindowReady ?? null,
    authenticated: null,
    toolCount: null,
  };
  if (!health.appVersion) {
    context.warnings.push('The server does not report its version; it predates this CLI.');
  } else if (!data.versionMatch) {
    context.warnings.push(`CLI ${CLI_VERSION} differs from CodeXomics ${health.appVersion}; tool schemas may differ.`);
  }
  try {
    await context.client.initialize();
    data.toolCount = (await context.client.listTools()).length;
    data.authenticated = true;
  } catch (error) {
    if (!(error instanceof CliError) || error.code !== 'AUTH_FAILED') throw error;
    data.authenticated = false;
    context.warnings.push(`${error.message}. ${error.hint || ''}`.trim());
  }
  return { data };
}

async function commandToolsList(context) {
  await context.client.initialize();
  const tools = await context.client.listTools();
  const sorted = [...tools].sort((a, b) => a.name.localeCompare(b.name));
  return {
    data: {
      count: sorted.length,
      tools: context.options.full ? sorted : sorted.map(summariseTool),
    },
  };
}

async function commandToolsDescribe(context, name) {
  if (!name) throw new CliError('USAGE_ERROR', 'Usage: codexomics tools describe <tool>');
  await context.client.initialize();
  const tool = findTool(await context.client.listTools(), name);
  return { tool: name, data: tool };
}

async function runToolCall(context, toolName, args) {
  const result = await context.client.callTool(toolName, args);
  const { data, isError } = decodeToolResult(result);
  if (isError) {
    const message = toolErrorMessage(data);
    const code = classifyToolError(message);
    throw new CliError(code, message, {
      details: data === message ? undefined : data,
      hint:
        code === 'CLIENT_UNAVAILABLE'
          ? 'This tool runs inside the app. Launch CodeXomics, open a genome window, and start the MCP server from the app.'
          : undefined,
    });
  }
  return { tool: toolName, data };
}

async function commandCall(context, toolName) {
  if (!toolName) throw new CliError('USAGE_ERROR', 'Usage: codexomics call <tool> [--args <json>] [--param key=value]');
  const baseArgs = await loadArgsObject(context.options.args, context.io);
  await context.client.initialize();
  const tool = findTool(await context.client.listTools(), toolName);
  const args = buildToolArguments(tool, baseArgs, context.options.param, context.options.window);
  return runToolCall(context, toolName, args);
}

async function commandChat(context, words) {
  const prompt = words.join(' ').trim();
  if (!prompt) throw new CliError('USAGE_ERROR', 'Usage: codexomics chat <prompt...>');
  await context.client.initialize();
  const tools = await context.client.listTools();
  if (!tools.some(tool => tool.name === AGENT_TOOL)) {
    throw new CliError('TOOL_NOT_FOUND', `This server does not expose ${AGENT_TOOL}`, {
      hint: 'Switch the CodeXomics MCP server to agent mode, or use `codexomics call` for direct tool execution.',
    });
  }
  const args = { prompt };
  if (context.options['multi-agent']) args.activate_multi_agent = true;
  if (context.options.window) args.windowId = context.options.window;
  return runToolCall(context, AGENT_TOOL, args);
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

function buildEnvelope({ ok, command, tool, data, error, meta }) {
  return {
    ok,
    command,
    ...(tool ? { tool } : {}),
    data: ok ? (data === undefined ? null : data) : null,
    error: ok
      ? null
      : {
          code: error.code,
          message: error.message,
          ...(error.hint ? { hint: error.hint } : {}),
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
    meta,
  };
}

function formatJsonForHumans(value) {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function renderHuman(command, outcome) {
  const data = outcome.data;
  if (command === 'status') {
    const rows = [
      ['Server', `${data.server} (${data.status || 'unknown'})`],
      ['Mode', data.mode || 'unknown'],
      ['App version', data.appVersion || 'unknown'],
      ['CLI version', data.cliVersion],
      [
        'Genome window',
        data.mainWindowReady === null ? 'unknown' : data.mainWindowReady ? 'connected' : 'not connected',
      ],
      ['Credential', data.authenticated === true ? `accepted (${data.toolCount} tools)` : 'rejected or missing'],
    ];
    return rows.map(([label, value]) => `${label.padEnd(14)}${value}`).join('\n');
  }
  if (command === 'tools list') {
    if (data.tools.length === 0) return 'No tools are available to this credential.';
    if (data.tools[0] && data.tools[0].inputSchema) return formatJsonForHumans(data.tools);
    const width = Math.min(40, Math.max(...data.tools.map(tool => tool.name.length)) + 2);
    const lines = data.tools.map(tool => `${tool.name.padEnd(width)}${tool.description}`);
    return `${lines.join('\n')}\n\n${data.count} tools`;
  }
  if (command === 'tools describe') {
    const schema = data.inputSchema || {};
    const required = new Set(schema.required || []);
    const params = Object.entries(schema.properties || {}).map(([name, property]) => {
      const type = schemaTypes(property).join('|') || 'any';
      const flag = required.has(name) ? ', required' : '';
      const description = property.description ? ` - ${firstLine(property.description)}` : '';
      return `  ${name} (${type}${flag})${description}`;
    });
    return [
      data.name,
      '',
      String(data.description || '').trim(),
      '',
      'Parameters:',
      ...(params.length ? params : ['  (none)']),
    ].join('\n');
  }
  if (command === 'chat' && data && typeof data === 'object') {
    const text = data.response || data.result?.response || data.message;
    if (typeof text === 'string') return text;
  }
  return formatJsonForHumans(data);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Run the CLI. Returns the process exit code; never calls process.exit.
 *
 * @param {string[]} argv
 * @param {{ env?: Record<string, string|undefined>, stdout?: { write(s: string): unknown },
 *   stderr?: { write(s: string): unknown }, stdin?: AsyncIterable<Buffer|string>,
 *   fetchImpl?: typeof fetch, readFile?: (path: string) => string|Buffer,
 *   interruptSignal?: AbortSignal }} [io]
 */
async function main(argv, io = {}) {
  const env = io.env || process.env;
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const resolvedIo = {
    stdin: io.stdin === undefined ? process.stdin : io.stdin,
    readFile: io.readFile || (filePath => fs.readFileSync(filePath, 'utf8')),
  };
  const startedAt = Date.now();
  const wantsJson = argv.includes('--json');
  const pretty = argv.includes('--pretty');
  let command = null;
  let toolName = null;
  let baseUrl = null;
  const warnings = [];

  const emit = (outcome, error) => {
    const meta = {
      cliVersion: CLI_VERSION,
      server: baseUrl,
      durationMs: Date.now() - startedAt,
      ...(warnings.length ? { warnings } : {}),
    };
    if (wantsJson) {
      const envelope = buildEnvelope({
        ok: !error,
        command,
        tool: outcome?.tool || toolName,
        data: outcome?.data,
        error,
        meta,
      });
      stdout.write(`${JSON.stringify(envelope, null, pretty ? 2 : 0)}\n`);
    } else {
      for (const warning of warnings) stderr.write(`codexomics: warning: ${warning}\n`);
      if (error) {
        stderr.write(`codexomics: error [${error.code}] ${error.message}\n`);
        if (error.hint) stderr.write(`hint: ${error.hint}\n`);
      } else if (outcome && outcome.text !== undefined) {
        stdout.write(`${outcome.text}\n`);
      } else if (outcome) {
        stdout.write(`${renderHuman(command, outcome)}\n`);
      }
    }
    return error ? exitCodeFor(error.code) : EXIT_CODES.OK;
  };

  try {
    const { options, positionals } = parseCliArgs(argv);
    if (options.version) {
      command = 'version';
      return emit({ data: { version: CLI_VERSION }, text: CLI_VERSION });
    }
    const [verb, ...rest] = positionals;
    if (verb === 'call') toolName = rest[0] || null;
    else if (verb === 'chat') toolName = AGENT_TOOL;
    else if (verb === 'tools' && rest[0] === 'describe') toolName = rest[1] || null;
    if (options.help || !verb || verb === 'help') {
      command = 'help';
      return emit({ data: { usage: HELP_TEXT }, text: HELP_TEXT });
    }

    baseUrl = resolveServerUrl(options, env);
    const client = new McpHttpClient({
      baseUrl,
      apiKey: resolveApiKey(options, env, resolvedIo.readFile),
      timeoutMs: resolveTimeoutMs(options),
      fetchImpl: io.fetchImpl,
      interruptSignal: io.interruptSignal,
    });
    const context = { client, options, io: resolvedIo, baseUrl, warnings };

    let outcome;
    if (verb === 'status') {
      command = 'status';
      outcome = await commandStatus(context);
    } else if (verb === 'tools' && rest[0] === 'list') {
      command = 'tools list';
      outcome = await commandToolsList(context);
    } else if (verb === 'tools' && rest[0] === 'describe') {
      command = 'tools describe';
      outcome = await commandToolsDescribe(context, rest[1]);
    } else if (verb === 'call') {
      command = 'call';
      outcome = await commandCall(context, rest[0]);
    } else if (verb === 'chat') {
      command = 'chat';
      outcome = await commandChat(context, rest);
    } else {
      command = verb;
      throw new CliError('USAGE_ERROR', `Unknown command: ${[verb, ...rest.slice(0, 1)].join(' ')}`, {
        hint: 'Run `codexomics help` for usage.',
      });
    }
    return emit(outcome);
  } catch (error) {
    const cliError =
      error instanceof CliError ? error : new CliError('PROTOCOL_ERROR', error?.message || String(error));
    return emit(null, cliError);
  }
}

module.exports = {
  main,
  McpHttpClient,
  CliError,
  EXIT_CODES,
  CLI_VERSION,
  buildToolArguments,
  coerceParamValue,
  decodeToolResult,
  classifyToolError,
  resolveServerUrl,
};
