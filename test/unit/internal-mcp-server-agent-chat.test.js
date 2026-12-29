import { createRequire } from 'module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const modulePath = require.resolve('../../src/renderer/modules/InternalMCPServer.js');

describe('InternalMCPServer agent chat routing', () => {
  let originalIpcRenderer;
  let ipcRenderer;

  beforeEach(() => {
    originalIpcRenderer = window.ipcRenderer;
    ipcRenderer = {
      on: vi.fn(),
      send: vi.fn(),
    };
    window.ipcRenderer = ipcRenderer;
    delete require.cache[modulePath];
  });

  afterEach(() => {
    delete require.cache[modulePath];
    window.ipcRenderer = originalIpcRenderer;
    delete window.chatManager;
  });

  it('transports observation pixels only for a vision-enabled Workspace Chat and restores a private result', async () => {
    const InternalMCPServer = require(modulePath);
    const ChatManager = require('../../src/renderer/modules/ChatManager');
    const image = { dataUrl: 'data:image/jpeg;base64,private-frame' };
    const server = new InternalMCPServer();
    server.initialize({
      chatManager: {
        executeToolByName: async () => Object.defineProperty(
          { success: true, executionStatus: 'success', visionAttached: true },
          '__codexomicsVisualObservation',
          { value: image }
        ),
      },
    });
    const receive = ipcRenderer.on.mock.calls.find(([name]) => name === 'mcp-tool-call')[1];
    const relay = async executionContext => {
      await receive(null, { method: 'observeUi', toolName: 'observe_ui', requestId: 'frame', executionContext });
      return structuredClone(ipcRenderer.send.mock.calls.at(-1)[1]);
    };
    expect(JSON.stringify(await relay({ source: 'mcp', workspaceVision: true }))).not.toContain('private-frame');
    expect(JSON.stringify(await relay({ source: 'workspace-chat' }))).not.toContain('private-frame');

    ipcRenderer.invoke = vi.fn((_channel, request) =>
      relay({ source: 'workspace-chat', workspaceVision: request.requestImage })
    );
    const chat = Object.assign(Object.create(ChatManager.prototype), {
      app: { __isWorkspaceChat: true },
      activeTurnTarget: {
        turnId: 'live', scope: { mode: 'active' }, windows: [{ windowId: 'w' }], targetIds: ['w'],
      },
      isCurrentModelVisionCapable: () => true,
    });
    const result = await chat.executeToolViaWorkspaceGateway('observe_ui');
    expect(result.__codexomicsVisualObservation).toEqual(image);
    expect(JSON.stringify(result)).not.toContain('private-frame');
    chat.isCurrentModelVisionCapable = () => false;
    await expect(chat.executeToolViaWorkspaceGateway('observe_ui')).rejects.toThrow('did not reach');
  });

  it('routes codexomicsChat directly to processAgentPrompt', async () => {
    const InternalMCPServer = require(modulePath);
    const executeToolByName = vi.fn(async () => {
      throw new Error('Unknown tool: codexomics_chat');
    });
    const processAgentPrompt = vi.fn(async () => ({ success: true }));
    const server = new InternalMCPServer();

    server.initialize({
      chatManager: {
        executeToolByName,
        processAgentPrompt,
      },
    });

    const result = await server.executeMethod('codexomicsChat', {
      prompt: 'navigate to 3M',
      activate_multi_agent: false,
      context: {
        window_id: 'win_1',
      },
    });

    expect(result).toEqual({ success: true });
    expect(executeToolByName).not.toHaveBeenCalled();
    expect(processAgentPrompt).toHaveBeenCalledWith(
      'navigate to 3M',
      expect.objectContaining({
        activateMultiAgent: false,
        context: {
          window_id: 'win_1',
        },
        onProgress: expect.any(Function),
      })
    );
  });

  it('delivers cancellation to the tool running under the matching IPC request ID', async () => {
    const InternalMCPServer = require(modulePath);
    const server = new InternalMCPServer();
    const executeToolByName = vi.fn(
      async (_tool, _params, { signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        })
    );
    server.initialize({ chatManager: { executeToolByName } });
    const request = server.executeRequest({ requestId: 'tool-1', method: 'searchFeatures', parameters: {} });
    const cancellationHandler = ipcRenderer.on.mock.calls.find(([name]) => name === 'mcp-tool-cancel')[1];
    cancellationHandler(null, { requestId: 'different' });
    expect(server.pendingExecutions.get('tool-1').signal.aborted).toBe(false);
    cancellationHandler(null, { requestId: 'tool-1' });
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(server.pendingExecutions.size).toBe(0);
  });

  it('keeps a delegated tool failure separate from successful IPC delivery', async () => {
    const InternalMCPServer = require(modulePath);
    const server = new InternalMCPServer();
    const failure = { success: false, status: 'failed', error: 'Invalid operon JSON' };
    const executeToolByName = vi.fn(async () => failure);
    server.initialize({ chatManager: { executeToolByName } });
    const [, handleCall] = ipcRenderer.on.mock.calls.find(([name]) => name === 'mcp-tool-call');

    await handleCall(null, { requestId: 'failed-tool', method: 'loadOperonFile', parameters: {} });
    expect(ipcRenderer.send).toHaveBeenCalledWith('mcp-tool-response', {
      requestId: 'failed-tool',
      success: true,
      result: { success: false, result: failure, executedVia: 'ChatManager' },
    });
  });

  it('preserves the trusted MCP execution context across agent-chat delegation', async () => {
    const AgentChatTools = require('../../src/mcp-tools/utility/AgentChatTools.js');
    const executeToolOnClient = vi.fn(async () => ({ success: true }));
    const tools = new AgentChatTools({ executeToolOnClient });
    const executionContext = Object.freeze({
      authenticated: true,
      sessionId: 'auth-session-1',
      principal: 'agent-1',
      isAdmin: true,
    });

    await tools.executeClientTool('codexomics_chat', { prompt: 'research b0001' }, 'window-1', executionContext);

    expect(executeToolOnClient).toHaveBeenCalledWith(
      'codexomics_chat',
      { prompt: 'research b0001' },
      'window-1',
      executionContext
    );
  });

  it('forwards agent progress without letting IPC callback errors escape', async () => {
    const InternalMCPServer = require(modulePath);
    const sendError = new Error('renderer IPC unavailable');
    ipcRenderer.send.mockImplementation(() => {
      throw sendError;
    });
    const processAgentPrompt = vi.fn(async (_prompt, options) => {
      expect(() => {
        options.onProgress({
          type: 'status',
          message: 'Navigating',
          data: { target: '3M' },
        });
      }).not.toThrow();

      return { success: true };
    });
    const server = new InternalMCPServer();

    server.initialize({
      chatManager: {
        processAgentPrompt,
      },
    });

    await expect(
      server.executeMethod(
        'codexomicsChat',
        {
          prompt: 'navigate to 3M',
        },
        {
          authenticated: true,
          sessionId: 'auth-session-1',
          transportSessionId: 'sse-session-1',
          principal: 'agent-1',
        },
        'request-1'
      )
    ).resolves.toEqual({ success: true });
    expect(ipcRenderer.send).toHaveBeenCalledWith(
      'mcp-agent-progress',
      expect.objectContaining({
        type: 'status',
        message: 'Navigating',
        data: { target: '3M' },
        sessionId: 'auth-session-1',
        transportSessionId: 'sse-session-1',
        requestId: 'request-1',
      })
    );
  });
});

describe('InternalMCPServer CLI busy guard', () => {
  let originalIpcRenderer;

  beforeEach(() => {
    originalIpcRenderer = window.ipcRenderer;
    window.ipcRenderer = { on: vi.fn(), send: vi.fn() };
    delete require.cache[modulePath];
  });

  afterEach(() => {
    delete require.cache[modulePath];
    window.ipcRenderer = originalIpcRenderer;
  });

  function serverWith(isProcessing) {
    const InternalMCPServer = require(modulePath);
    const executeToolByName = vi.fn(async () => ({ success: true }));
    const server = new InternalMCPServer();
    server.initialize({ chatManager: { executeToolByName, conversationState: { isProcessing } } });
    return { server, executeToolByName };
  }

  it('refuses a mutating CLI call while a ChatBox turn runs', async () => {
    const { server, executeToolByName } = serverWith(true);
    await expect(
      server.executeRequest({
        requestId: 'r1',
        method: 'navigateToPosition',
        toolName: 'navigate_to_position',
        parameters: {},
        executionContext: { source: 'cli', mutating: true },
      })
    ).rejects.toThrow(/^CODEXOMICS_BUSY:/);
    expect(executeToolByName).not.toHaveBeenCalled();
  });

  it('still runs read-only CLI calls and every MCP call during a turn', async () => {
    const { server, executeToolByName } = serverWith(true);
    await server.executeRequest({
      requestId: 'r2',
      method: 'getCurrentState',
      toolName: 'get_current_state',
      parameters: {},
      executionContext: { source: 'cli', mutating: false },
    });
    await server.executeRequest({
      requestId: 'r3',
      method: 'navigateToPosition',
      parameters: {},
      executionContext: { source: 'mcp' },
    });
    expect(executeToolByName).toHaveBeenCalledTimes(2);
  });

  it('runs the exact tool name it was sent', async () => {
    const { server, executeToolByName } = serverWith(false);
    await server.executeRequest({
      requestId: 'r4',
      method: 'evo2Generate',
      toolName: 'evo2_generate',
      parameters: {},
      executionContext: null,
    });
    expect(executeToolByName.mock.calls[0][0]).toBe('evo2_generate');
  });
});

it('executes gateway requests with a genome executor and no conversation instance', async () => {
  const previous = window.ipcRenderer;
  window.ipcRenderer = { on: vi.fn(), send: vi.fn() };
  delete require.cache[modulePath];
  try {
    const InternalMCPServer = require(modulePath);
    const GenomeToolExecutor = require('../../src/renderer/modules/chat/services/GenomeToolExecutor');
    const browser = { windowId: 'A' };
    const received = vi.fn(() => ({ success: true, length: 5 }));
    const adapter = {};
    browser.toolExecutor = new GenomeToolExecutor(browser, adapter, {
      GenomeAnalysisService: class { getGenomeInfo = received; },
    });
    const server = new InternalMCPServer();
    server.initialize(browser);
    const result = await server.executeRequest({
      method: 'getGenomeInfo', requestId: 'external', parameters: { __executionContext: { source: 'spoof' } },
      executionContext: { source: 'cli' },
    });
    expect(result.result.length).toBe(5);
    expect(received.mock.calls[0][0].__executionContext.source).toBe('cli');
    expect(received.mock.calls[0][0].__executionContext.signal.aborted).toBe(false);
    expect(adapter.services.analysis).toBe(browser.toolExecutor.services.analysis);
  } finally {
    delete require.cache[modulePath];
    window.ipcRenderer = previous;
  }
});
