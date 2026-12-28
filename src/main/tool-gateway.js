'use strict';
// @ts-check

/**
 * ToolGateway: the main-process half of tool execution in a genome window.
 *
 * Every out-of-renderer entry point (the MCP server, the CLI control socket)
 * reaches a genome window through here: pick the target window, send
 * `mcp-tool-call` to its renderer, match the `mcp-tool-response`, and enforce
 * the deadline and cancellation. The renderer side is InternalMCPServer, which
 * delegates to ChatManager.executeToolByName() — the same executor ChatBox uses.
 */

const { querySummary } = require('./genome-summaries');
const { randomUUID } = require('node:crypto');
const ToolResult = require('../shared/tool-result');
const { isReadOnlyToolCall } = require('../shared/tool-side-effects');

const WINDOW_AGNOSTIC_TOOLS = new Set(['ping', 'list_genome_tabs', 'switch_genome_tab', 'run_on_tabs']);

function isFanoutSafeTool(name, parameters = null) {
  if (!name || typeof name !== 'string') return false;
  if (WINDOW_AGNOSTIC_TOOLS.has(name) || name === 'codexomics_chat') return false;
  return isReadOnlyToolCall(name, parameters);
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const workers = new Array(workerCount).fill(0).map(async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function toMethodName(toolName) {
  return String(toolName).replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase());
}

function windowOf(entry) {
  return entry && (entry.window || entry);
}

function isLive(win) {
  return Boolean(win && typeof win.isDestroyed === 'function' && !win.isDestroyed());
}

/**
 * Resolve which genome window should run a tool. Shared by MCP and the CLI so
 * both follow the same rules: an explicit windowId must exist; otherwise the
 * focused window, else the only live window, else the caller's active window.
 * Several live windows with none focused is an error for genome tools, rather
 * than a silent guess that could answer from the wrong genome.
 *
 * @param {Map<string, any>} registry windowId -> { window, genomeName }
 * @param {string} toolName
 * @param {string|null} windowId
 * @param {{ activeWindowId?: string|null, fallbackWindow?: any }} [options]
 */
function resolveWindowTarget(registry, toolName, windowId, { activeWindowId = null, fallbackWindow = null } = {}) {
  if (windowId) {
    if (registry.has(windowId)) {
      const entry = registry.get(windowId);
      return { window: windowOf(entry), windowId, genomeName: entry.genomeName || null };
    }
    throw new Error(
      `Requested windowId '${windowId}' is not a registered CodeXomics window. ` +
        `Available: [${Array.from(registry.keys()).join(', ')}]. Call list_genome_tabs to refresh.`
    );
  }

  if (registry.size > 0) {
    for (const [wid, entry] of registry.entries()) {
      const win = windowOf(entry);
      if (isLive(win) && typeof win.isFocused === 'function' && win.isFocused()) {
        return { window: win, windowId: wid, genomeName: entry.genomeName || null };
      }
    }
    const live = [];
    for (const [wid, entry] of registry.entries()) {
      const win = windowOf(entry);
      if (isLive(win)) live.push([wid, entry, win]);
    }
    if (live.length > 1 && !WINDOW_AGNOSTIC_TOOLS.has(toolName)) {
      if (activeWindowId && registry.has(activeWindowId)) {
        const entry = registry.get(activeWindowId);
        const win = windowOf(entry);
        if (isLive(win)) return { window: win, windowId: activeWindowId, genomeName: entry.genomeName || null };
      }
      const names = live.map(([wid, entry]) => `${wid}${entry.genomeName ? ` (${entry.genomeName})` : ''}`).join(', ');
      throw new Error(
        `Ambiguous target: ${live.length} CodeXomics windows are open and none is focused. ` +
          `Pass an explicit windowId (call list_genome_tabs), or call switch_genome_tab first. Available: [${names}]`
      );
    }
    if (live.length >= 1) {
      const [wid, entry, win] = live[0];
      return { window: win, windowId: wid, genomeName: entry.genomeName || null };
    }
  }

  if (isLive(fallbackWindow)) return { window: fallbackWindow, windowId: 'legacy', genomeName: null };
  return { window: null, windowId: windowId || 'focused', genomeName: null };
}

/** Merge routing metadata into a result so callers can check which window answered. */
function attachRoutingMeta(result, windowId, genomeName) {
  const meta = { windowId: windowId || null, genomeName: genomeName || null };
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const existing = result._meta && typeof result._meta === 'object' ? result._meta : {};
    return { ...result, _meta: { ...existing, ...meta } };
  }
  return { _meta: meta, result };
}

class ToolGateway {
  /**
   * @param {{ getWindowRegistry: () => Map<string, any>, getFallbackWindow?: () => any,
   *   headlessGenomeService?: any, logger?: { warn: Function, info?: Function } }} options
   */
  constructor({ getWindowRegistry, getFallbackWindow = () => null, headlessGenomeService = null, logger = console }) {
    this.getWindowRegistry = getWindowRegistry;
    this.getFallbackWindow = getFallbackWindow;
    this.headlessGenomeService = headlessGenomeService;
    this.logger = logger;
    /** @type {Map<string, any>} */
    this.pending = new Map();
    this.targetCalls = new WeakMap();
    this.workspaceTurns = new Map();
    /** Progress for requests that did not ask for it (MCP forwards these to its clients). */
    this.onUnroutedProgress = null;
    this.ipcMain = null;
    this._onResponse = (event, response) => this.handleResponse(response, event?.sender || null);
    this._onProgress = (_event, progress) => this.handleProgress(progress);
  }

  // A workspace turn belongs to its chat renderer but protects the target
  // renderers. Multiple workspaces can independently read the same tab.
  reserveWorkspaceTurn(sender, turnId, ids) {
    const targets = new Set();
    for (const id of ids) {
      const contents = windowOf(this.getWindowRegistry().get(id))?.webContents;
      if (contents) targets.add(contents);
    }
    for (const call of this.pending.values()) {
      if (call.cliMutation && targets.has(call.owner)) return false;
    }
    this.workspaceTurns.get(sender)?.release();
    const release = () => {
      if (this.workspaceTurns.get(sender)?.turnId !== turnId) return;
      this.workspaceTurns.delete(sender);
      for (const name of events) sender.removeListener?.(name, release);
    };
    const events = ['destroyed', 'render-process-gone', 'did-start-loading'];
    this.workspaceTurns.set(sender, { targets, turnId, release });
    for (const name of events) sender.once?.(name, release);
    return true;
  }

  addWorkspaceTurnTargets(sender, turnId, ids) {
    const turn = this.workspaceTurns.get(sender);
    if (!turn || turn.turnId !== turnId) return false;
    const additions = new Set();
    for (const id of ids) {
      const contents = windowOf(this.getWindowRegistry().get(id))?.webContents;
      if (contents && !turn.targets.has(contents)) additions.add(contents);
    }
    for (const call of this.pending.values()) {
      if (call.cliMutation && additions.has(call.owner)) return false;
    }
    for (const contents of additions) turn.targets.add(contents);
    return true;
  }

  releaseWorkspaceTurn(sender, turnId) {
    const turn = this.workspaceTurns.get(sender);
    if (turn?.turnId === turnId) turn?.release();
  }

  /** Own the renderer reply channels. Call once per process. */
  attachIpc(ipcMain) {
    if (this.ipcMain) return;
    this.ipcMain = ipcMain;
    ipcMain.on('mcp-tool-response', this._onResponse);
    ipcMain.on('mcp-agent-progress', this._onProgress);
  }

  detachIpc() {
    if (!this.ipcMain) return;
    this.ipcMain.removeListener('mcp-tool-response', this._onResponse);
    this.ipcMain.removeListener('mcp-agent-progress', this._onProgress);
    this.ipcMain = null;
  }

  resolveTarget(toolName, windowId, options = {}) {
    return resolveWindowTarget(this.getWindowRegistry(), toolName, windowId, {
      fallbackWindow: this.getFallbackWindow(),
      ...options,
    });
  }

  listWindows() {
    const windows = [];
    for (const [windowId, entry] of this.getWindowRegistry().entries()) {
      const win = windowOf(entry);
      if (!isLive(win)) continue;
      windows.push({
        windowId,
        genomeName: entry.genomeName || null,
        isFocused: typeof win.isFocused === 'function' ? win.isFocused() : false,
        isVisible: typeof win.isVisible === 'function' ? win.isVisible() : true,
      });
    }
    return windows;
  }

  /**
   * Resolve the target window and run a tool there.
   *
   * @param {{ toolName: string, parameters?: object, windowId?: string|null, method?: string,
   *   clientId?: string|null, executionContext?: object|null, timeoutMs: number,
   *   summaries?: Map<string, any>, signal?: AbortSignal, onProgress?: (progress: object) => void, activeWindowId?: string|null }} request
   */
  async execute(request) {
    const summary = request.summaries?.get(request.windowId);
    if (summary) {
      request.signal?.throwIfAborted();
      return attachRoutingMeta(
        querySummary(summary, request.toolName, request.parameters),
        summary.windowId,
        summary.genomeName
      );
    }
    const headlessService = request.headlessGenomeService || this.headlessGenomeService;
    const headlessDataset = request.windowId ? headlessService?.get(request.windowId) : null;
    if (headlessDataset) {
      request.signal?.throwIfAborted();
      const expectedLoadId = request.executionContext?.expectedGenomeLoadId;
      if (expectedLoadId && headlessDataset.loadId !== expectedLoadId) {
        throw new Error('Genome changed during this turn. Check the selection and submit again.');
      }
      return attachRoutingMeta(
        await headlessService.query(headlessDataset.windowId, request.toolName, request.parameters, {
          signal: request.signal,
          timeoutMs: request.timeoutMs,
        }),
        headlessDataset.windowId,
        headlessDataset.genomeName
      );
    }
    const target = this.resolveTarget(request.toolName, request.windowId || null, {
      activeWindowId: request.activeWindowId || null,
    });
    if (!isLive(target.window)) {
      throw new Error(`Tool '${request.toolName}' requires an open CodeXomics genome window, and none is available.`);
    }
    const result = await this.sendToWindow(target.window, {
      ...request,
      timeoutMessage: `Tool execution timeout for ${request.toolName} (window: ${target.windowId})`,
    });
    return attachRoutingMeta(result, target.windowId, target.genomeName);
  }

  /**
   * Fan a single read-only tool out across multiple open genome windows with
   * bounded concurrency. Each window executes independently so one failure does
   * not abort the others, and every entry is labeled with windowId + genomeName.
   *
   * @param {{ toolName: string, parameters?: object, windowIds?: string[]|null,
   *   clientId?: string|null, executionContext?: object|null, timeoutMs?: number,
   *   summaries?: Map<string, any>, expectedLoads?: Map<string, string|null>, signal?: AbortSignal, concurrency?: number }} request
   */
  async executeOnWindows(request) {
    const {
      toolName,
      parameters = {},
      windowIds = null,
      clientId = null,
      executionContext = null,
      timeoutMs = 30000,
      signal,
      concurrency = 4,
    } = request || {};

    signal?.throwIfAborted();

    if (!toolName || typeof toolName !== 'string') {
      return { success: false, error: 'Parameter "tool" is required (the read-only tool to run in each window).' };
    }

    if (!isFanoutSafeTool(toolName, parameters)) {
      return {
        success: false,
        error:
          `Tool '${toolName}' cannot be fanned out across windows. Only read-only tools ` +
          `(get_/list_/search_/compute_/analyze_/...) are allowed; mutating, navigation, and export tools ` +
          `are rejected to avoid changing multiple genomes at once. ` +
          `To target a single genome tab, call '${toolName}' directly with its windowId.`,
      };
    }

    const registry = this.getWindowRegistry();
    const liveWindows = [];
    for (const [windowId, entry] of registry.entries()) {
      const win = windowOf(entry);
      if (!isLive(win)) continue;
      liveWindows.push({
        windowId,
        window: win,
        genomeName: entry.genomeName || null,
      });
    }

    for (const summary of request.summaries?.values() || []) {
      liveWindows.push({ windowId: summary.windowId, genomeName: summary.genomeName, window: null, summary });
    }
    const headlessService = request.headlessGenomeService || this.headlessGenomeService;
    for (const descriptor of headlessService?.list?.() || []) {
      liveWindows.push({
        windowId: descriptor.windowId,
        genomeName: descriptor.genomeName,
        window: null,
        headlessDataset: descriptor,
      });
    }
    let targets = liveWindows;
    if (Array.isArray(windowIds) && windowIds.length > 0) {
      const wanted = new Set(windowIds);
      targets = liveWindows.filter(w => wanted.has(w.windowId));
      const found = new Set(targets.map(w => w.windowId));
      const missing = windowIds.filter(id => !found.has(id));
      if (missing.length > 0) {
        return {
          success: false,
          error: `Unknown windowId(s): [${missing.join(', ')}]. Call list_genome_tabs.`,
        };
      }
    }

    if (targets.length === 0) {
      return { success: false, error: 'No open genome windows to run on.' };
    }

    const innerParams = { ...(parameters || {}) };
    delete innerParams.windowId;
    delete innerParams.expected_genome;

    const results = await mapWithConcurrency(targets, concurrency, async target => {
      try {
        signal?.throwIfAborted();
        let result;
        if (target.summary) {
          result = querySummary(target.summary, toolName, innerParams);
        } else if (target.headlessDataset) {
          const expectedLoadId = request.expectedLoads?.get(target.windowId);
          const current = headlessService?.get(target.windowId);
          if (!current || (expectedLoadId && current.loadId !== expectedLoadId)) {
            throw new Error('Genome changed during this turn. Check the selection and submit again.');
          }
          result = await headlessService.query(target.windowId, toolName, innerParams, { signal, timeoutMs });
        } else {
          result = await this.sendToWindow(target.window, {
            toolName,
            parameters: innerParams,
            clientId,
            executionContext: request.expectedLoads
              ? { ...executionContext, expectedGenomeLoadId: request.expectedLoads.get(target.windowId) }
              : executionContext,
            timeoutMs,
            timeoutMessage: `Tool execution timeout for ${toolName} (window: ${target.windowId})`,
            signal,
          });
        }
        return {
          windowId: target.windowId,
          genomeName: target.genomeName || null,
          success: ToolResult.status(result) === 'success',
          ...(target.headlessDataset && typeof result?.result?.found === 'boolean' && { found: result.result.found }),
          result,
        };
      } catch (error) {
        return {
          windowId: target.windowId,
          genomeName: target.genomeName || null,
          success: false,
          error: error?.message || String(error),
        };
      }
    });

    const succeeded = results.filter(r => r.success).length;
    const failed = results.length - succeeded;
    return {
      success: failed === 0,
      executionStatus: failed === 0 ? 'success' : succeeded ? 'partial' : 'failed',
      ...(failed && { error: `${failed} of ${results.length} tabs failed` }),
      tool: toolName,
      tabCount: results.length,
      ...(results.some(row => typeof row.found === 'boolean') && {
        found: results.filter(row => row.success && row.found === true).length,
        notFound: results.filter(row => row.success && row.found === false).length,
      }),
      succeeded,
      failed,
      results,
    };
  }

  // Share listeners across concurrent requests, not across renderer lifetimes.
  watchTarget(owner, requestId) {
    if (!owner.once || !owner.removeListener) return () => {};
    let group = this.targetCalls.get(owner);
    if (!group) {
      const ids = new Set();
      const events = ['destroyed', 'render-process-gone'];
      const close = () => {
        for (const id of ids) {
          const pending = this.pending.get(id);
          if (pending) {
            pending.reject(
              Object.assign(new Error('Target window closed or reloaded. Check its state before retrying changes.'), {
                code: 'WINDOW_TARGET_UNAVAILABLE',
              })
            );
          }
        }
      };
      // Loading a subframe or changing a fragment does not replace the
      // renderer that owns a request. Only a new main document does.
      const navigate = (details, _url, inPlace, mainFrame) => {
        if ((details?.isMainFrame ?? mainFrame) && !(details?.isSameDocument ?? inPlace)) close();
      };
      group = { ids, events, close, navigate };
      this.targetCalls.set(owner, group);
      for (const event of events) owner.once(event, close);
      owner.on?.('did-start-navigation', navigate);
    }
    group.ids.add(requestId);
    return () => {
      group.ids.delete(requestId);
      if (!group.ids.size) {
        for (const event of group.events) owner.removeListener(event, group.close);
        owner.removeListener('did-start-navigation', group.navigate);
        this.targetCalls.delete(owner);
      }
    };
  }

  /**
   * Send one tool call to a known window and wait for its reply.
   *
   * @param {any} targetWindow BrowserWindow
   * @param {{ toolName: string, parameters?: object, method?: string, clientId?: string|null,
   *   executionContext?: object|null, timeoutMs: number, timeoutMessage?: string,
   *   signal?: AbortSignal, onProgress?: (progress: object) => void }} request
   */
  sendToWindow(targetWindow, request) {
    const {
      toolName,
      parameters = {},
      clientId = null,
      executionContext = null,
      timeoutMs,
      signal,
      onProgress,
    } = request;
    signal?.throwIfAborted();
    const requestId = `gw_${Date.now()}_${randomUUID().slice(0, 8)}`;
    const webContents = targetWindow.webContents;
    const cliMutation = executionContext?.source === 'cli' && executionContext.mutating;
    if (cliMutation && [...this.workspaceTurns.values()].some(turn => turn.targets.has(webContents))) {
      return Promise.reject(new Error('CODEXOMICS_BUSY: Workspace Chat is using this genome tab.'));
    }
    const timeoutMessage = request.timeoutMessage || `Tool execution timeout for ${toolName}`;

    return new Promise((resolve, reject) => {
      const unwatch = this.watchTarget(webContents, requestId);
      const cleanup = () => {
        unwatch();
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.pending.delete(requestId);
      };
      const cancel = error => {
        cleanup();
        try {
          if (isLive(targetWindow)) webContents.send('mcp-tool-cancel', { requestId });
        } catch (sendError) {
          this.logger.warn?.(`[ToolGateway] Could not forward cancellation: ${sendError.message}`);
        }
        reject(error);
      };
      const onAbort = () => cancel(signal.reason);
      const timer = setTimeout(() => cancel(new Error(timeoutMessage)), timeoutMs);

      this.pending.set(requestId, {
        owner: webContents,
        cliMutation,
        toolName,
        onProgress: typeof onProgress === 'function' ? onProgress : null,
        resolve: value => {
          cleanup();
          resolve(value);
        },
        reject: error => {
          cleanup();
          reject(error);
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        webContents.send('mcp-tool-call', {
          requestId,
          method: request.method || toMethodName(toolName),
          toolName,
          parameters,
          clientId,
          executionContext,
        });
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  /** @returns {boolean} whether the response belonged to a gateway request */
  handleResponse(response, sender = null) {
    const pending = response && this.pending.get(response.requestId);
    if (!pending) return false;
    if (sender && pending.owner !== sender) {
      this.logger.warn?.(`[ToolGateway] Ignoring a response for ${response.requestId} from another window`);
      return true;
    }
    if (response.success) pending.resolve(response.result);
    else {
      const error = new Error(response.error || 'Unknown tool execution error');
      if (response.errorCode) error.errorCode = response.errorCode;
      if (response.phase) error.phase = response.phase;
      if (response.sideEffectsOccurred === false) error.sideEffectsOccurred = false;
      pending.reject(error);
    }
    return true;
  }

  handleProgress(progress) {
    const pending = progress && this.pending.get(progress.requestId);
    try {
      if (pending?.onProgress) pending.onProgress(progress);
      else this.onUnroutedProgress?.(progress);
    } catch (error) {
      // Progress is advisory; a failing listener must never break the tool call.
      this.logger.warn?.(`[ToolGateway] Progress listener failed: ${error.message}`);
    }
  }
}

module.exports = {
  ToolGateway,
  resolveWindowTarget,
  attachRoutingMeta,
  toMethodName,
  isFanoutSafeTool,
  WINDOW_AGNOSTIC_TOOLS,
};
