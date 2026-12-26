'use strict';
// @ts-check

/**
 * Local control endpoint for the `codexomics` CLI.
 *
 * The CLI is an entry point of its own, next to ChatBox and the MCP server: it
 * works whenever the app runs, whatever the MCP server's state, mode or keys.
 * Requests arrive on a Unix socket (POSIX) or named pipe (Windows) as
 * newline-delimited JSON-RPC 2.0 and run through the shared ToolGateway, so a
 * CLI call executes the same code as the same call from ChatBox or MCP.
 *
 * Access control: the socket directory is 0700 and the socket 0600; on every
 * platform the first request must also present the per-launch token from
 * `<dir>/cli-token` (0600).
 */

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { getCliControlPaths, CLI_CONTROL_PROTOCOL } = require('../shared/cli-control-paths.js');
const { isReadOnlyToolName, isReadOnlyToolCall } = require('../shared/tool-side-effects.js');
const { toolSurfaces } = require('./tool-registry-service.js');

const MAX_LINE_BYTES = 8 * 1024 * 1024;
const DEFAULT_TOOL_TIMEOUT_MS = 120000;
const DEFAULT_CHAT_TIMEOUT_MS = 300000;
const MAX_TIMEOUT_MS = 30 * 60 * 1000;
const AGENT_TOOL = 'codexomics_chat';
/** Prefix the renderer uses when it refuses a mutating CLI call during a ChatBox turn. */
const BUSY_MARKER = 'CODEXOMICS_BUSY:';

const RPC_ERRORS = Object.freeze({
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  APPLICATION: -32000,
  UNAUTHENTICATED: -32001,
});

class RpcError extends Error {
  constructor(rpcCode, code, message) {
    super(message);
    this.rpcCode = rpcCode;
    this.code = code;
  }
}

function digest(value) {
  return createHash('sha256').update(String(value)).digest();
}

/** Map a gateway or renderer failure onto the CLI's error vocabulary. */
function classifyExecutionError(error) {
  const message = String(error?.message || error || 'Tool execution failed');
  if (message.includes(BUSY_MARKER)) {
    return new RpcError(RPC_ERRORS.APPLICATION, 'BUSY', message.replace(BUSY_MARKER, '').trim());
  }
  if (/requires an open CodeXomics genome window|internal MCP handler has not started/.test(message)) {
    return new RpcError(RPC_ERRORS.APPLICATION, 'CLIENT_UNAVAILABLE', message);
  }
  if (/Requested windowId .* is not a registered|Ambiguous target/.test(message)) {
    return new RpcError(RPC_ERRORS.INVALID_PARAMS, 'USAGE_ERROR', message);
  }
  if (/^Tool execution timeout/.test(message)) return new RpcError(RPC_ERRORS.APPLICATION, 'TIMEOUT', message);
  if (error?.name === 'AbortError' || /cancelled/i.test(message)) {
    return new RpcError(RPC_ERRORS.APPLICATION, 'INTERRUPTED', message);
  }
  return new RpcError(RPC_ERRORS.APPLICATION, 'TOOL_ERROR', message);
}

function boundedTimeout(requested, fallback) {
  const value = Number(requested);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), MAX_TIMEOUT_MS);
}

class CliControlServer {
  /**
   * @param {{ gateway: any, toolRegistryService: any, appVersion: string,
   *   getMcpStatus?: () => object, env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform,
   *   paths?: { dir: string, tokenPath: string, socketPath: string }, logger?: any }} options
   */
  constructor({
    gateway,
    toolRegistryService,
    appVersion,
    getMcpStatus = () => null,
    env = process.env,
    platform = process.platform,
    paths,
    logger = console,
  }) {
    this.gateway = gateway;
    this.toolRegistryService = toolRegistryService;
    this.appVersion = appVersion;
    this.getMcpStatus = getMcpStatus;
    this.env = env;
    this.platform = platform;
    this.paths = paths || getCliControlPaths({ env, platform });
    this.logger = logger;
    this.server = null;
    this.token = null;
    this.connections = new Set();
  }

  /** @returns {Promise<{ status: 'listening'|'disabled'|'in-use'|'failed', socketPath: string, error?: string }>} */
  async start() {
    const { socketPath } = this.paths;
    if (String(this.env.CODEXOMICS_CLI_CONTROL || '').toLowerCase() === 'off') {
      return { status: 'disabled', socketPath };
    }
    try {
      await this._prepareDirectory();
      const socketExists =
        this.platform !== 'win32' &&
        (await fs.promises.access(socketPath).then(
          () => true,
          () => false
        ));
      if (socketExists) {
        if (await this._isSocketLive(socketPath)) {
          this.logger.warn?.(
            `[CLI] Another CodeXomics instance already serves ${socketPath}; command-line control stays with it.`
          );
          return { status: 'in-use', socketPath };
        }
        await fs.promises.unlink(socketPath);
      }
      const token = randomBytes(32).toString('hex');
      this.server = net.createServer(socket => this._handleConnection(socket));
      await new Promise((resolve, reject) => {
        this.server.once('error', reject);
        this.server.listen(socketPath, () => {
          this.server.off('error', reject);
          resolve();
        });
      });
      this.server.on('error', error => this.logger.error?.('[CLI] Control socket error:', error));
      if (this.platform !== 'win32') await fs.promises.chmod(socketPath, 0o600);
      await this._writeToken(token);
      this.token = token;
      this.logger.info?.(`[CLI] Command-line control listening on ${socketPath}`);
      return { status: 'listening', socketPath };
    } catch (error) {
      if (error?.code === 'EADDRINUSE') {
        this.server = null;
        return { status: 'in-use', socketPath };
      }
      this.logger.error?.('[CLI] Could not start command-line control:', error);
      await this.stop().catch(() => undefined);
      return { status: 'failed', socketPath, error: error.message };
    }
  }

  async stop() {
    for (const connection of this.connections) connection.close();
    this.connections.clear();
    const server = this.server;
    this.server = null;
    if (server) await new Promise(resolve => server.close(() => resolve()));
    if (this.token) {
      // Leave the files alone if another instance has replaced them since.
      try {
        const current = await fs.promises.readFile(this.paths.tokenPath, 'utf8');
        if (current.trim() === this.token) {
          await fs.promises.unlink(this.paths.tokenPath);
          if (this.platform !== 'win32') await fs.promises.unlink(this.paths.socketPath).catch(() => undefined);
        }
      } catch {
        // Already gone.
      }
      this.token = null;
    }
  }

  async _prepareDirectory() {
    const { dir } = this.paths;
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    if (this.platform === 'win32') return;
    const stat = await fs.promises.stat(dir);
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
      throw new Error(`${dir} belongs to another user; refusing to place the control socket there`);
    }
    if ((stat.mode & 0o077) !== 0) await fs.promises.chmod(dir, 0o700);
  }

  async _writeToken(token) {
    const temporary = path.join(this.paths.dir, `.cli-token-${process.pid}`);
    await fs.promises.writeFile(temporary, `${token}\n`, { mode: 0o600 });
    await fs.promises.rename(temporary, this.paths.tokenPath);
  }

  _isSocketLive(socketPath) {
    return new Promise(resolve => {
      const probe = net.createConnection(socketPath);
      const finish = live => {
        probe.destroy();
        resolve(live);
      };
      probe.once('connect', () => finish(true));
      probe.once('error', () => finish(false));
      setTimeout(() => finish(false), 1000).unref?.();
    });
  }

  async getCatalog() {
    const snapshot = await this.toolRegistryService.getSnapshot();
    return (snapshot.tools || [])
      .filter(tool => tool.isBuiltIn && toolSurfaces(tool).includes('cli'))
      .map(tool => ({
        name: tool.name,
        description: tool.description || '',
        category: tool.category || null,
        readOnly: isReadOnlyToolName(tool.name),
        inputSchema: tool.parameters || { type: 'object', properties: {} },
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  _handleConnection(socket) {
    const connection = {
      id: randomBytes(8).toString('hex'),
      authenticated: false,
      inFlight: new Map(),
      send: message => {
        if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
      },
      close: () => {
        for (const controller of connection.inFlight.values()) controller.abort(new Error('CLI disconnected'));
        connection.inFlight.clear();
        socket.destroy();
      },
    };
    this.connections.add(connection);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > MAX_LINE_BYTES) {
        connection.send({
          jsonrpc: '2.0',
          id: null,
          error: { code: RPC_ERRORS.INVALID_REQUEST, message: 'Request too large' },
        });
        connection.close();
        return;
      }
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) this._handleLine(connection, line);
        newline = buffer.indexOf('\n');
      }
    });
    const forget = () => {
      for (const controller of connection.inFlight.values()) controller.abort(new Error('CLI disconnected'));
      connection.inFlight.clear();
      this.connections.delete(connection);
    };
    socket.on('close', forget);
    socket.on('error', forget);
  }

  async _handleLine(connection, line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      connection.send({ jsonrpc: '2.0', id: null, error: { code: RPC_ERRORS.PARSE, message: 'Invalid JSON' } });
      return;
    }
    const { id, method, params = {} } = message || {};
    const isNotification = id === undefined || id === null;
    try {
      if (message?.jsonrpc !== '2.0' || typeof method !== 'string') {
        throw new RpcError(RPC_ERRORS.INVALID_REQUEST, 'PROTOCOL_ERROR', 'Invalid JSON-RPC request');
      }
      if (method === 'initialize') {
        if (!this._tokenMatches(params.token)) {
          throw new RpcError(
            RPC_ERRORS.UNAUTHENTICATED,
            'AUTH_FAILED',
            'The CLI token does not match this CodeXomics instance'
          );
        }
        connection.authenticated = true;
        connection.send({
          jsonrpc: '2.0',
          id,
          result: { protocol: CLI_CONTROL_PROTOCOL, appVersion: this.appVersion },
        });
        return;
      }
      if (!connection.authenticated) {
        throw new RpcError(RPC_ERRORS.UNAUTHENTICATED, 'AUTH_FAILED', 'initialize with the CLI token first');
      }
      if (method === 'notifications/cancelled') {
        connection.inFlight.get(String(params.requestId))?.abort(new Error('Cancelled by the CLI'));
        return;
      }
      const result = await this._dispatch(connection, id, method, params);
      if (!isNotification) connection.send({ jsonrpc: '2.0', id, result });
    } catch (error) {
      const rpcError = error instanceof RpcError ? error : classifyExecutionError(error);
      if (!isNotification || method === 'initialize') {
        connection.send({
          jsonrpc: '2.0',
          id: isNotification ? null : id,
          error: { code: rpcError.rpcCode, message: rpcError.message, data: { code: rpcError.code } },
        });
      }
      if (rpcError.code === 'AUTH_FAILED') connection.close();
    }
  }

  _tokenMatches(candidate) {
    if (!this.token || typeof candidate !== 'string') return false;
    return timingSafeEqual(digest(candidate.trim()), digest(this.token));
  }

  async _dispatch(connection, rpcId, method, params) {
    switch (method) {
      case 'status':
        return {
          appVersion: this.appVersion,
          protocol: CLI_CONTROL_PROTOCOL,
          pid: process.pid,
          windows: this.gateway.listWindows(),
          toolCount: (await this.getCatalog()).length,
          mcp: this.getMcpStatus(),
        };
      case 'windows/list':
        return { windows: this.gateway.listWindows() };
      case 'tools/list':
        return { tools: await this.getCatalog() };
      case 'tools/call':
        return this._callTool(connection, rpcId, params);
      case 'chat':
        return this._chat(connection, rpcId, params);
      default:
        throw new RpcError(RPC_ERRORS.METHOD_NOT_FOUND, 'PROTOCOL_ERROR', `Unknown method: ${method}`);
    }
  }

  _executionContext(connection, toolName, timeoutMs, selectsView = false) {
    const startedAt = Date.now();
    return Object.freeze({
      source: 'cli',
      authenticated: true,
      principal: `cli:${os.userInfo().username}`,
      permissions: ['*'],
      isAdmin: true,
      sessionId: connection.id,
      mutating: selectsView || !isReadOnlyToolName(toolName),
      requestDeadline: startedAt + timeoutMs,
      commitNotAfter: startedAt + Math.max(0, timeoutMs - Math.min(2000, Math.floor(timeoutMs / 10))),
    });
  }

  async _run(connection, rpcId, request) {
    const controller = new AbortController();
    const key = String(rpcId);
    if (connection.inFlight.has(key)) {
      throw new RpcError(RPC_ERRORS.INVALID_REQUEST, 'PROTOCOL_ERROR', 'Duplicate in-flight request id');
    }
    connection.inFlight.set(key, controller);
    try {
      if (request.method !== 'codexomicsChat') {
        const catalog = await this.getCatalog();
        controller.signal.throwIfAborted();
        if (!catalog.some(tool => tool.name === request.toolName)) {
          throw new RpcError(
            RPC_ERRORS.INVALID_PARAMS,
            'TOOL_NOT_FOUND',
            `Tool "${request.toolName}" is not available to the CLI`
          );
        }
      }
      return await this.gateway.execute({ ...request, signal: controller.signal });
    } finally {
      connection.inFlight.delete(key);
    }
  }

  async _callTool(connection, rpcId, params) {
    const requestedName = typeof params.name === 'string' ? params.name : '';
    const name = requestedName === 'capture_screenshot' ? 'capture_snapshot' : requestedName;
    const args =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? params.arguments
        : {};
    const timeoutMs = boundedTimeout(params.timeoutMs, DEFAULT_TOOL_TIMEOUT_MS);
    const result = await this._run(connection, rpcId, {
      toolName: name,
      parameters: args,
      windowId: typeof params.windowId === 'string' ? params.windowId : null,
      clientId: `cli:${connection.id}`,
      executionContext: this._executionContext(connection, name, timeoutMs, !isReadOnlyToolCall(name, args)),
      timeoutMs,
    });
    return { result };
  }

  async _chat(connection, rpcId, params) {
    const prompt = typeof params.prompt === 'string' ? params.prompt.trim() : '';
    if (!prompt) throw new RpcError(RPC_ERRORS.INVALID_PARAMS, 'USAGE_ERROR', 'chat needs a prompt');
    const timeoutMs = boundedTimeout(params.timeoutMs, DEFAULT_CHAT_TIMEOUT_MS);
    const result = await this._run(connection, rpcId, {
      toolName: AGENT_TOOL,
      method: 'codexomicsChat',
      parameters: { prompt, activate_multi_agent: params.multiAgent === true },
      windowId: typeof params.windowId === 'string' ? params.windowId : null,
      clientId: `cli:${connection.id}`,
      executionContext: this._executionContext(connection, AGENT_TOOL, timeoutMs),
      timeoutMs,
      onProgress: progress =>
        connection.send({
          jsonrpc: '2.0',
          method: 'notifications/progress',
          params: { requestId: rpcId, type: progress.type || null, message: progress.message || '' },
        }),
    });
    return { result };
  }
}

module.exports = { CliControlServer, classifyExecutionError, BUSY_MARKER, RPC_ERRORS };
