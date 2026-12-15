'use strict';
// @ts-check

/**
 * codexomics: command-line client for a running CodeXomics instance.
 *
 * The CLI is one of three entry points to CodeXomics tools, next to ChatBox and
 * the MCP server. By default it talks to the app over a local control socket
 * that exists whenever the app runs (src/main/cli-control-server.js); `--url`
 * switches to the MCP server for remote control. Either way the call runs
 * through the same executor as ChatBox, and the CLI keeps no tool registry of
 * its own: names and schemas come from the app.
 *
 * Output contract (`--json`): exactly one JSON envelope on stdout, success or
 * failure, and a documented exit code. Diagnostics go to stderr.
 */

const fs = require('node:fs');
const net = require('node:net');
const { parseArgs } = require('node:util');
const { version: CLI_VERSION } = require('../version.js');
const { getCliControlPaths, CLI_CONTROL_PROTOCOL } = require('../shared/cli-control-paths.js');

const DEFAULT_TIMEOUT_SECONDS = 150;
const DEFAULT_CHAT_TIMEOUT_SECONDS = 330;
// The app's own deadline is set a little inside the CLI's, so the app's
// timeout (which also cancels the work) is what the user sees.
const SERVER_DEADLINE_MARGIN_MS = 2000;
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
  BUSY: 7,
  INTERRUPTED: 130,
});

const ERROR_HINTS = Object.freeze({
  CLIENT_UNAVAILABLE: 'This tool runs in a genome tab. Open one in CodeXomics and retry.',
  BUSY: 'ChatBox is changing this genome right now. Retry when its turn finishes, or use a read-only tool.',
});

const HELP_TEXT = `codexomics ${CLI_VERSION} - drive a running CodeXomics instance from the shell

Usage:
  codexomics [options] <command> [arguments]

Commands:
  status                        App version, open genome tabs, tool count, MCP server state
  tabs                          List genome tabs and their windowIds
  views                         List views in the targeted genome tab
  tools list [--full]           List the tools the CLI can call (--full adds schemas)
  tools describe <tool>         Show one tool's description and parameters
  call <tool> [--args <json>] [--param key=value ...]
                                Execute a tool. --args takes JSON, @file.json, or - for stdin;
                                --param values are coerced using the tool's input schema
  chat <prompt...> [--multi-agent]
                                Ask the in-app agent; progress is printed to stderr
  help                          Show this help

Options:
  --json                        Print one JSON envelope on stdout (machine-readable)
  --pretty                      Indent JSON output
  --view <viewId>               Select a view for a browser call (see \`codexomics views\`)
  --tab <windowId>              Target a genome tab (see \`codexomics tabs\`)
  --timeout <seconds>           Overall deadline (default ${DEFAULT_TIMEOUT_SECONDS}; chat ${DEFAULT_CHAT_TIMEOUT_SECONDS})
  --url <url>                   Use a CodeXomics MCP server instead of the local app
                                (env CODEXOMICS_CLI_URL); needs an MCP key
  --key-file <path>             MCP key file for --url
                                (otherwise env CODEXOMICS_MCP_KEY, then CODEXOMICS_MCP_MASTER_KEY)
  -h, --help                    Show this help
  -V, --version                 Print the CLI version

Exit codes:
  0 ok  1 tool error  2 usage error or unknown tool  3 app or genome tab unavailable
  4 authentication or permission  5 timeout  6 protocol error  7 busy (retry)  130 interrupted

Locally the CLI needs no key: it reads a per-launch token that only your user
account can read. An MCP key is never accepted as a flag, so it stays out of
shell history and process listings.`;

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
    this.hint = extra.hint || ERROR_HINTS[code];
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
  tab: { type: 'string' },
  view: { type: 'string' },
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
  const raw = String(options.url || env.CODEXOMICS_CLI_URL || '').trim();
  if (!raw) return null;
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

function resolveTimeoutMs(options, verb) {
  if (options.timeout === undefined) {
    return (verb === 'chat' ? DEFAULT_CHAT_TIMEOUT_SECONDS : DEFAULT_TIMEOUT_SECONDS) * 1000;
  }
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

/** Merge --args and --param into one argument object, checked against the schema. */
function buildToolArguments(tool, baseArgs, params) {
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

// A plain controller and timer rather than AbortSignal.any([AbortSignal.timeout()]):
// on Node 20 the composed signal holds its sources weakly, so the timeout signal
// can be collected and never fire, leaving the command waiting forever.
function deadlineSignal(timeoutMs, interruptSignal) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')),
    timeoutMs
  );
  if (typeof timer.unref === 'function') timer.unref();
  const clear = () => clearTimeout(timer);
  controller.signal.addEventListener('abort', clear, { once: true });
  if (interruptSignal) {
    if (interruptSignal.aborted) controller.abort(interruptSignal.reason);
    else interruptSignal.addEventListener('abort', () => controller.abort(interruptSignal.reason), { once: true });
  }
  return controller.signal;
}

function abortError(signal, timeoutMs) {
  const reason = signal.reason;
  if (reason && reason.name === 'TimeoutError') {
    return new CliError('TIMEOUT', `No response from CodeXomics within ${timeoutMs / 1000} s`);
  }
  return new CliError('INTERRUPTED', 'Interrupted');
}

// ---------------------------------------------------------------------------
// Local control socket client (default transport)
// ---------------------------------------------------------------------------

class LocalControlClient {
  /**
   * @param {{ paths: { dir: string, tokenPath: string, socketPath: string }, timeoutMs: number,
   *   interruptSignal?: AbortSignal, readToken?: (path: string) => string|Buffer }} options
   */
  constructor({ paths, timeoutMs, interruptSignal, readToken = filePath => fs.readFileSync(filePath, 'utf8') }) {
    this.paths = paths;
    this.timeoutMs = timeoutMs;
    this.signal = deadlineSignal(timeoutMs, interruptSignal);
    // Separate from the user-file reader: the in-app console blocks reads of
    // files a command names, but the CLI must still read its own token.
    this.readToken = readToken;
    this.socket = null;
    this.pending = new Map();
    this.nextId = 1;
    this.appVersion = null;
    this.failure = null;
  }

  /** Deadline to hand the app, slightly inside our own. */
  serverTimeoutMs() {
    return Math.max(1000, this.timeoutMs - SERVER_DEADLINE_MARGIN_MS);
  }

  _notRunning(detail) {
    return new CliError('SERVER_UNREACHABLE', `CodeXomics is not running for this user (${detail})`, {
      hint: 'Start CodeXomics; the command line works whenever the app is open. Use --url to reach an MCP server instead.',
    });
  }

  async connect() {
    let token;
    try {
      token = String(this.readToken(this.paths.tokenPath)).trim();
    } catch (error) {
      if (error && error.code === 'ENOENT') throw this._notRunning(`no ${this.paths.tokenPath}`);
      throw new CliError('AUTH_FAILED', `Cannot read the CLI token at ${this.paths.tokenPath}: ${error.message}`);
    }

    if (this.signal.aborted) throw abortError(this.signal, this.timeoutMs);
    await new Promise((resolve, reject) => {
      const socket = net.createConnection(this.paths.socketPath);
      this.socket = socket;
      const onDeadline = () => {
        socket.destroy();
        reject(abortError(this.signal, this.timeoutMs));
      };
      this.signal.addEventListener('abort', onDeadline, { once: true });
      socket.once('connect', () => this.signal.removeEventListener('abort', onDeadline));
      socket.once('error', () => this.signal.removeEventListener('abort', onDeadline));
      const onError = error => {
        reject(
          error && (error.code === 'ENOENT' || error.code === 'ECONNREFUSED')
            ? this._notRunning(`${error.code} on ${this.paths.socketPath}`)
            : new CliError('SERVER_UNREACHABLE', `Cannot connect to ${this.paths.socketPath}: ${error.message}`)
        );
      };
      socket.once('error', onError);
      socket.once('connect', () => {
        socket.off('error', onError);
        socket.on('error', error => this._fail(new CliError('PROTOCOL_ERROR', `Connection error: ${error.message}`)));
        resolve();
      });
    });

    let buffer = '';
    this.socket.setEncoding('utf8');
    this.socket.on('data', chunk => {
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) this._onMessage(line);
        newline = buffer.indexOf('\n');
      }
    });
    this.socket.on('close', () =>
      this._fail(new CliError('PROTOCOL_ERROR', 'CodeXomics closed the command-line connection'))
    );
    this.signal.addEventListener('abort', () => this._abortInFlight(), { once: true });

    const result = await this.request('initialize', {
      token,
      clientInfo: { name: 'codexomics-cli', version: CLI_VERSION },
    });
    if (result?.protocol !== CLI_CONTROL_PROTOCOL) {
      throw new CliError('PROTOCOL_ERROR', `Unsupported control protocol ${result?.protocol || 'unknown'}`, {
        hint: `This CLI speaks ${CLI_CONTROL_PROTOCOL}; update the CLI or the app so they match.`,
      });
    }
    this.appVersion = result.appVersion || null;
    return result;
  }

  _onMessage(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.method === 'notifications/progress') {
      const pending = this.pending.get(message.params?.requestId);
      try {
        pending?.onNotification?.(message.params);
      } catch {
        // Progress output is advisory.
      }
      return;
    }
    const pending = this.pending.get(message.id);
    if (!pending) {
      if (message.error) this._fail(this._toCliError(message.error));
      return;
    }
    this.pending.delete(message.id);
    if (message.error) pending.reject(this._toCliError(message.error));
    else pending.resolve(message.result);
  }

  _toCliError(error) {
    const code =
      error?.data?.code && Object.prototype.hasOwnProperty.call(EXIT_CODES, error.data.code)
        ? error.data.code
        : 'PROTOCOL_ERROR';
    const hint =
      code === 'AUTH_FAILED'
        ? `The token in ${this.paths.tokenPath} belongs to a different CodeXomics launch. Restart the app, or check CODEXOMICS_CLI_DIR.`
        : undefined;
    return new CliError(code, error?.message || 'Request failed', { hint });
  }

  _fail(error) {
    this.failure ||= error;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  _abortInFlight() {
    const error = abortError(this.signal, this.timeoutMs);
    for (const id of this.pending.keys()) {
      this._write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } });
    }
    this._fail(error);
  }

  _write(message) {
    if (this.socket && !this.socket.destroyed) this.socket.write(`${JSON.stringify(message)}\n`);
  }

  request(method, params = {}, { onNotification } = {}) {
    if (this.signal.aborted) return Promise.reject(abortError(this.signal, this.timeoutMs));
    if (this.failure) return Promise.reject(this.failure);
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onNotification });
      this._write({ jsonrpc: '2.0', id, method, params });
    });
  }

  close() {
    if (this.socket && !this.socket.destroyed) this.socket.end();
  }
}

// ---------------------------------------------------------------------------
// MCP HTTP client (--url)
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
    this.signal = deadlineSignal(timeoutMs, interruptSignal);
    this.timeoutMs = timeoutMs;
    this.sessionId = null;
    this.nextId = 1;
  }

  _translateFetchError(error) {
    if (this.signal.aborted) return abortError(this.signal, this.timeoutMs);
    const cause = error && error.cause && error.cause.code ? ` (${error.cause.code})` : '';
    return new CliError('SERVER_UNREACHABLE', `Cannot reach the CodeXomics MCP server at ${this.baseUrl}${cause}`, {
      hint: 'Start the MCP server in CodeXomics (MCP menu or `npm run start-with-mcp`), or drop --url to use the local app.',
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
    if (data.result && typeof data.result === 'object' && data.result !== data) {
      const inner = toolErrorMessage(data.result);
      if (inner !== 'Tool reported an error') return inner;
    }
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
  if (
    /requires a connected CodeXomics client|internal MCP handler has not started|requires an open CodeXomics genome window/.test(
      message
    )
  ) {
    return 'CLIENT_UNAVAILABLE';
  }
  if (/\btimeout (after \d+|for \S+)/i.test(message)) return 'TIMEOUT';
  return 'TOOL_ERROR';
}

function assertToolSucceeded(data, isError) {
  if (!isError) return data;
  const message = toolErrorMessage(data);
  throw new CliError(classifyToolError(message), message, { details: data === message ? undefined : data });
}

// ---------------------------------------------------------------------------
// Transports: the commands below see one interface
// ---------------------------------------------------------------------------

function createLocalTransport(client) {
  return {
    kind: 'local',
    endpoint: client.paths.socketPath,
    async open() {
      await client.connect();
    },
    async status() {
      const status = await client.request('status');
      return {
        transport: 'local',
        endpoint: client.paths.socketPath,
        appVersion: status.appVersion || null,
        tabs: status.windows || [],
        toolCount: status.toolCount ?? null,
        mcp: status.mcp || null,
      };
    },
    async listTools() {
      return (await client.request('tools/list')).tools || [];
    },
    async listTabs() {
      return (await client.request('windows/list')).windows || [];
    },
    async callTool(name, args, windowId) {
      const { result } = await client.request('tools/call', {
        name,
        arguments: args,
        windowId: windowId || undefined,
        timeoutMs: client.serverTimeoutMs(),
      });
      return assertToolSucceeded(result, Boolean(result && typeof result === 'object' && result.success === false));
    },
    async chat(prompt, { multiAgent, windowId, onProgress }) {
      const { result } = await client.request(
        'chat',
        {
          prompt,
          multiAgent: Boolean(multiAgent),
          windowId: windowId || undefined,
          timeoutMs: client.serverTimeoutMs(),
        },
        { onNotification: onProgress }
      );
      return assertToolSucceeded(result, Boolean(result && typeof result === 'object' && result.success === false));
    },
    close() {
      client.close();
    },
  };
}

function createMcpTransport(client) {
  let initialised = false;
  const ensureInitialised = async () => {
    if (!initialised) {
      await client.initialize();
      initialised = true;
    }
  };
  const call = async (name, args) => {
    await ensureInitialised();
    const { data, isError } = decodeToolResult(await client.callTool(name, args));
    return assertToolSucceeded(data, isError);
  };
  return {
    kind: 'mcp',
    endpoint: client.baseUrl,
    async open() {},
    async status(warnings) {
      const health = await client.health();
      const data = {
        transport: 'mcp',
        endpoint: client.baseUrl,
        appVersion: health.appVersion || null,
        mode: health.mode || null,
        status: health.status || null,
        mainWindowReady: health.mainWindowReady ?? null,
        authenticated: null,
        toolCount: null,
      };
      try {
        await ensureInitialised();
        data.toolCount = (await client.listTools()).length;
        data.authenticated = true;
      } catch (error) {
        if (!(error instanceof CliError) || error.code !== 'AUTH_FAILED') throw error;
        data.authenticated = false;
        warnings.push(`${error.message}. ${error.hint || ''}`.trim());
      }
      return data;
    },
    async listTools() {
      await ensureInitialised();
      return client.listTools();
    },
    async listTabs() {
      const data = await call('list_genome_tabs', {});
      return Array.isArray(data?.tabs) ? data.tabs : [];
    },
    async callTool(name, args, windowId) {
      return call(name, windowId ? { ...args, windowId } : args);
    },
    async chat(prompt, { multiAgent, windowId }) {
      await ensureInitialised();
      const tools = await client.listTools();
      if (!tools.some(tool => tool.name === AGENT_TOOL)) {
        throw new CliError('TOOL_NOT_FOUND', `This MCP server does not expose ${AGENT_TOOL}`, {
          hint: 'Use the local app (drop --url), or switch the MCP server to agent mode.',
        });
      }
      const args = { prompt };
      if (multiAgent) args.activate_multi_agent = true;
      if (windowId) args.windowId = windowId;
      return call(AGENT_TOOL, args);
    },
    close() {},
  };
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
  const tool =
    tools.find(candidate => candidate.name === name) ||
    (name === 'capture_screenshot' && tools.find(candidate => candidate.name === 'capture_snapshot'));
  if (tool) return tool;
  const suggestion = closestName(
    name,
    tools.map(candidate => candidate.name)
  );
  throw new CliError('TOOL_NOT_FOUND', `Tool "${name}" is not available to the command line`, {
    hint: suggestion ? `Did you mean "${suggestion}"?` : 'Run `codexomics tools list` to see the available tools.',
  });
}

async function commandStatus(context) {
  const data = await context.transport.status(context.warnings);
  data.cliVersion = CLI_VERSION;
  data.versionMatch = data.appVersion ? data.appVersion === CLI_VERSION : null;
  if (!data.appVersion) {
    context.warnings.push('The app does not report its version; it predates this CLI.');
  } else if (!data.versionMatch) {
    context.warnings.push(`CLI ${CLI_VERSION} differs from CodeXomics ${data.appVersion}; tool schemas may differ.`);
  }
  return { data };
}

async function commandTabs(context) {
  const tabs = await context.transport.listTabs();
  return { data: { count: tabs.length, tabs } };
}

async function commandToolsList(context) {
  const tools = await context.transport.listTools();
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
  const tool = findTool(await context.transport.listTools(), name);
  return { tool: name, data: tool };
}

async function commandCall(context, toolName) {
  if (!toolName) throw new CliError('USAGE_ERROR', 'Usage: codexomics call <tool> [--args <json>] [--param key=value]');
  const baseArgs = await loadArgsObject(context.options.args, context.io);
  const tool = findTool(await context.transport.listTools(), toolName);
  if (tool.name === 'switch_genome_tab' && context.options.tab) baseArgs.windowId = context.options.tab;
  const args = buildToolArguments(tool, baseArgs, context.options.param);
  const { view, tab } = context.options;
  if (view !== undefined) {
    if (!view.trim()) throw new CliError('USAGE_ERROR', 'Supply a non-empty view ID');
    if (['switch_to_view', 'close_view'].includes(tool.name)) {
      if (['view_id', 'view_index', 'view_name'].some(key => key in args)) {
        throw new CliError('USAGE_ERROR', 'Specify only one view selector');
      }
      args.view_id = view;
    } else if (['get_current_state', 'navigate_to_position', 'open_new_view'].includes(tool.name)) {
      args.targetViewId = view;
    } else {
      throw new CliError('USAGE_ERROR', 'This tool does not support --view. Use switch_to_view first.');
    }
  }
  const data = await context.transport.callTool(tool.name, args, tab);
  return { tool: toolName, data };
}

async function commandChat(context, words) {
  const prompt = words.join(' ').trim();
  if (!prompt) throw new CliError('USAGE_ERROR', 'Usage: codexomics chat <prompt...>');
  const data = await context.transport.chat(prompt, {
    multiAgent: context.options['multi-agent'],
    windowId: context.options.tab,
    onProgress: context.onProgress,
  });
  return { tool: AGENT_TOOL, data };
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

function describeTabs(windows) {
  if (!windows || windows.length === 0) return 'none open';
  const focused = windows.find(window => window.isFocused);
  const label = focused ? `, focused: ${focused.genomeName || focused.windowId}` : '';
  return `${windows.length} open${label}`;
}

function renderHuman(command, outcome) {
  const data = outcome.data;
  if (command === 'status') {
    const rows =
      data.transport === 'local'
        ? [
            ['Connected', `local app (${data.endpoint})`],
            ['App version', data.appVersion || 'unknown'],
            ['CLI version', data.cliVersion],
            ['Tabs', describeTabs(data.tabs)],
            ['Tools', String(data.toolCount ?? 'unknown')],
            [
              'MCP server',
              data.mcp ? `${data.mcp.status}${data.mcp.mode ? ` (${data.mcp.mode} mode)` : ''}` : 'unknown',
            ],
          ]
        : [
            ['Connected', `MCP server ${data.endpoint} (${data.status || 'unknown'})`],
            ['Mode', data.mode || 'unknown'],
            ['App version', data.appVersion || 'unknown'],
            ['CLI version', data.cliVersion],
            [
              'Genome tab',
              data.mainWindowReady === null ? 'unknown' : data.mainWindowReady ? 'connected' : 'not connected',
            ],
            ['Credential', data.authenticated === true ? `accepted (${data.toolCount} tools)` : 'rejected or missing'],
          ];
    return rows.map(([label, value]) => `${label.padEnd(14)}${value}`).join('\n');
  }
  if (command === 'views') {
    return (
      data.views.map(view => `${view.viewId}  ${view.title}${view.isActive ? '  [active]' : ''}`).join('\n') ||
      'No views are open.'
    );
  }
  if (command === 'tabs') {
    if (data.count === 0) return 'No genome tabs are open.';
    return data.tabs
      .map(
        window => `${window.windowId}  ${window.genomeName || '(no genome)'}${window.isFocused ? '  [focused]' : ''}`
      )
      .join('\n');
  }
  if (command === 'tools list') {
    if (data.tools.length === 0) return 'No tools are available.';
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
 *   stderr?: { write(s: string): unknown }, stdin?: AsyncIterable<Buffer|string>|null,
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
  let transport = null;
  const warnings = [];

  const emit = (outcome, error) => {
    const meta = {
      cliVersion: CLI_VERSION,
      transport: transport ? transport.kind : null,
      endpoint: transport ? transport.endpoint : null,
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

    if (options.view !== undefined && verb !== 'call') throw new CliError('USAGE_ERROR', '--view requires call');
    const commands = {
      status: () => commandStatus(context),
      tabs: () => commandTabs(context),
      views: async () => {
        const { data } = await commandCall(context, 'list_views');
        const inventory = data?.result ?? data;
        if (!Array.isArray(inventory?.views)) throw new CliError('PROTOCOL_ERROR', 'Expected a view inventory');
        return { data: inventory };
      },
      'tools list': () => commandToolsList(context),
      'tools describe': () => commandToolsDescribe(context, rest[1]),
      call: () => commandCall(context, rest[0]),
      chat: () => commandChat(context, rest),
    };
    command = verb === 'tools' ? `tools ${rest[0] || ''}`.trim() : verb;
    if (!commands[command]) {
      throw new CliError('USAGE_ERROR', `Unknown command: ${[verb, ...rest.slice(0, 1)].join(' ')}`, {
        hint: 'Run `codexomics help` for usage.',
      });
    }

    const timeoutMs = resolveTimeoutMs(options, verb);
    const baseUrl = resolveServerUrl(options, env);
    transport = baseUrl
      ? createMcpTransport(
          new McpHttpClient({
            baseUrl,
            apiKey: resolveApiKey(options, env, resolvedIo.readFile),
            timeoutMs,
            fetchImpl: io.fetchImpl,
            interruptSignal: io.interruptSignal,
          })
        )
      : createLocalTransport(
          new LocalControlClient({
            paths: getCliControlPaths({ env }),
            timeoutMs,
            interruptSignal: io.interruptSignal,
          })
        );
    const context = {
      transport,
      options,
      io: resolvedIo,
      warnings,
      onProgress: wantsJson
        ? null
        : progress => {
            if (progress?.message) stderr.write(`… ${progress.message}\n`);
          },
    };

    try {
      await transport.open();
      return emit(await commands[command]());
    } finally {
      transport.close();
    }
  } catch (error) {
    const cliError =
      error instanceof CliError ? error : new CliError('PROTOCOL_ERROR', error?.message || String(error));
    return emit(null, cliError);
  }
}

module.exports = {
  main,
  McpHttpClient,
  LocalControlClient,
  CliError,
  EXIT_CODES,
  CLI_VERSION,
  buildToolArguments,
  coerceParamValue,
  decodeToolResult,
  classifyToolError,
  resolveServerUrl,
};
