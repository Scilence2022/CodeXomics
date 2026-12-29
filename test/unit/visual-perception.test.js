// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const ProviderModelCatalog = require('../../src/renderer/modules/llm/ProviderModelCatalog.js');
const ProviderTranscript = require('../../src/renderer/modules/llm/ProviderTranscript.js');
const ConversationTranscriptService = require('../../src/renderer/modules/chat/services/ConversationTranscriptService.js');
const VisualPerceptionService = require('../../src/renderer/modules/chat/services/VisualPerceptionService.js');
const ChatManager = require('../../src/renderer/modules/ChatManager.js');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService.js');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter.js');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const ToolCapabilityPolicy = require('../../src/renderer/modules/chat/services/ToolCapabilityPolicy.js');
const ToolExecutionPolicy = require('../../src/renderer/modules/chat/services/ToolExecutionPolicy.js');
const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration.js');
const FunctionCallsOrganizer = require('../../src/renderer/modules/FunctionCallsOrganizer.js');
const { ToolRegistryService, toolSurfaces } = require('../../src/main/tool-registry-service.js');
const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects.js');

const SAMPLE_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SAMPLE_DATA_URL = `data:image/jpeg;base64,${SAMPLE_BASE64}`;

describe('Phase 1 Visual Perception (observe_ui)', () => {
  describe('ProviderModelCatalog.supportsVision', () => {
    it('recognizes Flash vision deployments without overriding advertised text-only endpoints', () => {
      const supports = (model, provider = 'deepseek', config) =>
        ProviderModelCatalog.supportsVision({}, provider, model, config);
      expect(supports('deepseek-v4.1-flash-1214')).toBe(true);
      expect(supports('deepseek-ai/DeepSeek-V4.1-Flash-1017', 'local')).toBe(true);
      expect(supports('deepseek-flash')).toBe(true);
      expect(supports('deepseek-v4-flash', 'deepseek', { baseUrl: 'https://api.deepseek.com/v1' })).toBe(true);
      expect(supports('deepseek-v4-flash', 'deepseek', { baseUrl: 'https://example.invalid' })).toBe(false);
      expect(supports('deepseek-v4-flash-0731')).toBe(false);
      expect(supports('deepseek-v4-pro')).toBe(false);
      const model = 'deepseek-v4.1-flash-1214';
      const manager = {
        providers: { deepseek: { modelVisionCapabilities: { [model]: false }, modelsFingerprint: 'current' } },
        getProviderCredentialFingerprint: () => 'current',
      };
      expect(ProviderModelCatalog.supportsVision(manager, 'deepseek', model)).toBe(false);
    });

    it('identifies vision-capable and text-only models across major providers', () => {
      const mockManager = {
        providers: {},
        getProviderCredentialFingerprint: () => 'fp',
      };

      // Vision-capable
      expect(ProviderModelCatalog.supportsVision(mockManager, 'anthropic', 'claude-sonnet-4-6')).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'anthropic', 'claude-3-5-sonnet-20241022')).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'google', 'gemini-3.5-flash')).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'google', 'gemini-2.5-pro')).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'openai', 'gpt-4o')).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'openai', 'gpt-5.5')).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'openai', 'o4-mini')).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'openrouter', 'qwen/qwen2.5-vl-72b-instruct')).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'local', 'llava-1.6-34b')).toBe(true);

      // Text-only
      expect(ProviderModelCatalog.supportsVision(mockManager, 'deepseek', 'deepseek-chat')).toBe(false);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'deepseek', 'deepseek-reasoner')).toBe(false);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'openai', 'gpt-3.5-turbo')).toBe(false);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'openai', 'o1-mini')).toBe(false);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'local', 'qwen2.5-coder-7b')).toBe(false);
    });

    it('prefers fresh provider-advertised modality metadata when available', () => {
      const mockManager = {
        providers: {
          openrouter: {
            modelsFingerprint: 'fp-1',
            modelVisionCapabilities: {
              'custom/vision-model': true,
              'custom/text-only': false,
            },
          },
        },
        getProviderCredentialFingerprint: () => 'fp-1',
      };

      expect(ProviderModelCatalog.supportsVision(mockManager, 'openrouter', 'custom/vision-model', {})).toBe(true);
      expect(ProviderModelCatalog.supportsVision(mockManager, 'openrouter', 'custom/text-only', {})).toBe(false);
    });

    it('extracts vision capabilities from OpenRouter-style model listings', () => {
      const caps = ProviderModelCatalog.extractVisionCapabilities('openrouter', {
        data: [
          { id: 'org/vlm', architecture: { modality: 'text+image->text' } },
          { id: 'org/llm', architecture: { modality: 'text->text' } },
          { id: 'org/mm', architecture: { input_modalities: ['text', 'image'] } },
        ],
      });
      expect(caps.get('org/vlm')).toBe(true);
      expect(caps.get('org/llm')).toBe(false);
      expect(caps.get('org/mm')).toBe(true);
    });
  });

  describe('ConversationTranscriptService & ProviderTranscript multimodal tool results', () => {
    it.each(['active', 'all'])('delivers preview pixels to the next DeepSeek request in %s scope', async mode => {
      const id = 'document-preview';
      const windows = [{ windowId: id, documentKind: 'svg', metadataOnly: true }];
      if (mode === 'all') windows.push({ windowId: 'genome-1' }, { windowId: 'genome-2' });
      const chat = Object.assign(Object.create(ChatManager.prototype), {
        app: { __isWorkspaceChat: true },
        services: {},
        configManager: { get: (_key, fallback) => fallback },
        activeTurnTarget: {
          turnId: 'pinned',
          activeWindowId: id,
          previewDocumentId: id,
          scope: { mode },
          targetIds: windows.map(w => w.windowId),
          windows,
          documentContext: [{ id, kind: 'svg', metadataOnly: true }],
        },
        llmConfigManager: {
          getRequestModelSelection: () => ({ providerKey: 'deepseek', model: 'deepseek-v4.1-flash-1214' }),
          supportsVision: (provider, model) => ProviderModelCatalog.supportsVision({}, provider, model),
        },
      });
      chat.services.execution = new ToolExecutionService(chat.app, chat);
      const adapter = new Adapter(manifest, chat);
      const context = chat.getToolAvailabilityContext();
      const prompt = await adapter.generateDynamicSystemPrompt('can you see the picture?', context);
      expect(prompt.toolsUsed).toContain('observe_ui');
      const call = { tool_name: 'observe_ui', tool_call_id: 'call_p', parameters: {} };
      expect(ToolExecutionService.workspaceTargetBlocks(chat, [call])).toBeNull();
      expect(ToolExecutionService.isWindowTool('observe_ui', { windowId: 'genome-1' }, chat)).toBe(true);
      const invoke = vi.fn().mockResolvedValue({ success: true, imageData: SAMPLE_BASE64, mimeType: 'image/jpeg' });
      const original = window.ipcRenderer;
      window.ipcRenderer = { invoke };
      try {
        const visual = chat.getVisualPerceptionService();
        vi.spyOn(visual, 'compressObservationImage').mockResolvedValue({ dataUrl: SAMPLE_DATA_URL });
        const result = await chat.executeToolByName('observe_ui', {});
        expect(invoke).toHaveBeenCalledWith('workspace-chat:observe-preview', 'pinned');
        expect(result.resolvedTarget).toBe('image_preview');
        const transcript = chat.getTranscriptService();
        const history = [transcript.createTurnStartMessage('can you see the picture?')];
        expect(history[0].content).toContain('SVG viewer');
        transcript.appendToolRoundToHistory(history, {
          assistantText: '',
          toolsToExecute: [call],
          toolResults: [{ tool: 'observe_ui', tool_call_id: 'call_p', success: true, result, parameters: {} }],
        });
        const messages = ProviderTranscript.toOpenAICompatibleMessages({}, {}, 'deepseek', history);
        expect(messages.at(-1).content[1].image_url.url).toBe(SAMPLE_DATA_URL);
        expect(JSON.stringify(history)).not.toContain(SAMPLE_BASE64);
        // An unsupported active document must never fall through to a
        // different genome just because the turn includes All Open.
        chat.activeTurnTarget.previewDocumentId = null;
        windows[0].documentKind = 'project';
        await expect(chat.executeToolByName('observe_ui', {})).rejects.toThrow('active tab');
        expect(invoke).toHaveBeenCalledTimes(1);
      } finally {
        window.ipcRenderer = original;
      }
    });

    const createMockChat = () => ({
      sanitizeResultForLLM: res => {
        const copy = { ...res };
        delete copy.imageData;
        delete copy.dataUrl;
        return copy;
      },
      normalizeToolParams: (_name, params) => params || {},
      configManager: { get: () => null },
    });

    const createVisualResult = (callId, target = 'current_view', detail = 'auto') => {
      const payload = {
        success: true,
        tool: 'observe_ui',
        target,
        resolvedTarget: target,
        detail,
        visionAttached: true,
        image: { width: 1280, height: 720, mimeType: 'image/jpeg', sizeBytes: 12345, detail },
      };
      Object.defineProperty(payload, '__codexomicsVisualObservation', {
        value: {
          dataUrl: SAMPLE_DATA_URL,
          mimeType: 'image/jpeg',
          width: 1280,
          height: 720,
          detail,
          target,
          reason: 'Check label overlap',
          sizeBytes: 12345,
        },
        enumerable: false,
        configurable: true,
        writable: true,
      });
      return {
        tool: 'observe_ui',
        tool_call_id: callId,
        parameters: { target, detail },
        success: true,
        result: payload,
      };
    };

    it('attaches images non-enumerably so JSON and persisted history never store base64', () => {
      const transcript = new ConversationTranscriptService({}, createMockChat());
      const history = [];
      const savedTurn = {};

      transcript.appendToolRoundToHistory(history, {
        savedTurn,
        assistantText: '',
        toolsToExecute: [{ tool_name: 'observe_ui', tool_call_id: 'call_1', parameters: { target: 'current_view' } }],
        toolResults: [createVisualResult('call_1', 'current_view', 'auto')],
      });

      const toolMsg = history.find(m => m.role === 'tool');
      expect(toolMsg).toBeDefined();
      expect(JSON.stringify(toolMsg)).not.toContain(SAMPLE_BASE64);
      expect(transcript.getMessageToolImages(toolMsg)).toHaveLength(1);
      expect(transcript.estimateMessageTokens(toolMsg)).toBeGreaterThan(700);

      // Saved turn cloned with structuredClone must not carry the image bytes.
      const savedToolMsg = savedTurn.toolRounds[0].find(m => m.role === 'tool');
      expect(savedToolMsg.__codexomicsToolImages).toBeUndefined();
      expect(JSON.stringify(savedTurn)).not.toContain(SAMPLE_BASE64);
    });

    it('prunes stale visual observation images beyond the retention window', () => {
      const transcript = new ConversationTranscriptService({}, createMockChat());
      const history = [];

      for (let i = 1; i <= 3; i++) {
        transcript.appendToolRoundToHistory(history, {
          assistantText: '',
          toolsToExecute: [{ tool_name: 'observe_ui', tool_call_id: `call_${i}`, parameters: { target: `t${i}` } }],
          toolResults: [createVisualResult(`call_${i}`, `t${i}`, 'low')],
        });
      }

      const toolMessages = history.filter(m => m.role === 'tool');
      expect(toolMessages).toHaveLength(3);
      // Oldest image evicted, latest 2 retained.
      expect(transcript.getMessageToolImages(toolMessages[0])).toBeNull();
      expect(transcript.getMessageToolImages(toolMessages[1])).toHaveLength(1);
      expect(transcript.getMessageToolImages(toolMessages[2])).toHaveLength(1);
      // Structured metadata on the oldest message remains intact.
      expect(JSON.parse(toolMessages[0].content).target).toBe('t1');
    });

    it('clears attached tool images when compactResultMessageContent runs', () => {
      const transcript = new ConversationTranscriptService({}, createMockChat());
      const history = [];
      transcript.appendToolRoundToHistory(history, {
        assistantText: '',
        toolsToExecute: [{ tool_name: 'observe_ui', tool_call_id: 'call_c', parameters: {} }],
        toolResults: [createVisualResult('call_c', 'current_view', 'high')],
      });
      const toolMsg = history.find(m => m.role === 'tool');
      expect(transcript.getMessageToolImages(toolMsg)).toHaveLength(1);
      const compacted = transcript.compactResultMessageContent(toolMsg);
      expect(compacted).toBe(true);
      expect(transcript.getMessageToolImages(toolMsg)).toBeNull();
    });

    it('translates visual tool results for OpenAI-compatible, Anthropic, and Google providers', () => {
      const transcript = new ConversationTranscriptService({}, createMockChat());
      const history = [{ role: 'user', content: 'Check the view' }];
      transcript.appendToolRoundToHistory(history, {
        assistantText: '',
        toolsToExecute: [{ tool_name: 'observe_ui', tool_call_id: 'call_v1', parameters: { target: 'current_view' } }],
        toolResults: [createVisualResult('call_v1', 'current_view', 'high')],
      });

      const mockManager = {
        getCurrentTurnStart: h => ProviderTranscript.getCurrentTurnStart(h),
        getReasoningReplay: (m, f) => ProviderTranscript.getReasoningReplay(m, f),
        parseToolArguments: a => ProviderTranscript.parseToolArguments(a),
        parseToolResponsePayload: c => ProviderTranscript.parseToolResponsePayload(c),
        applyGoogleThoughtSignatures: () => {},
      };

      // 1. OpenAI-compatible: keeps role=tool JSON + appends transient user message with image_url
      const openaiMessages = ProviderTranscript.toOpenAICompatibleMessages(
        mockManager,
        { openai: { label: 'OpenAI' } },
        'openai',
        history
      );
      expect(openaiMessages[openaiMessages.length - 2].role).toBe('tool');
      const injectedUserMsg = openaiMessages[openaiMessages.length - 1];
      expect(injectedUserMsg.role).toBe('user');
      expect(Array.isArray(injectedUserMsg.content)).toBe(true);
      expect(injectedUserMsg.content[1]).toEqual({
        type: 'image_url',
        image_url: { url: SAMPLE_DATA_URL, detail: 'high' },
      });

      // 2. Anthropic: embeds image block natively inside tool_result.content array
      const anthropicMessages = ProviderTranscript.toAnthropicMessages(mockManager, history);
      const anthropicToolUserMsg = anthropicMessages[anthropicMessages.length - 1];
      expect(anthropicToolUserMsg.role).toBe('user');
      const toolResultBlock = anthropicToolUserMsg.content[0];
      expect(toolResultBlock.type).toBe('tool_result');
      expect(Array.isArray(toolResultBlock.content)).toBe(true);
      expect(toolResultBlock.content[0].type).toBe('text');
      expect(toolResultBlock.content[1]).toEqual({
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: SAMPLE_BASE64 },
      });

      // 3. Google Gemini: appends inlineData in the same user turn as functionResponse
      const googleContents = ProviderTranscript.toGoogleContents(mockManager, history, { model: 'gemini-3.5-flash' });
      const googleToolTurn = googleContents[googleContents.length - 1];
      expect(googleToolTurn.role).toBe('user');
      expect(googleToolTurn.parts.some(p => p.functionResponse?.name === 'observe_ui')).toBe(true);
      expect(
        googleToolTurn.parts.some(
          p => p.inlineData?.mimeType === 'image/jpeg' && p.inlineData?.data === SAMPLE_BASE64
        )
      ).toBe(true);
    });
  });

  describe('VisualPerceptionService.observeUi', () => {
    beforeEach(() => {
      document.body.innerHTML = '';
      Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    });

    afterEach(() => {
      document.body.innerHTML = '';
      vi.restoreAllMocks();
    });

    it('gracefully skips pixel capture and returns structured UI context for non-vision models', async () => {
      const captureSpy = vi.fn();
      const service = new VisualPerceptionService(
        {
          currentChromosome: 'chr1',
          currentPosition: { start: 100, end: 2100 },
          plasmidView: { active: false },
          screenshotManager: { captureScreenshot: captureSpy },
        },
        {
          llmConfigManager: { supportsVision: () => false },
          getChatboxModelSelection: () => ({ providerKey: 'deepseek', model: 'deepseek-chat' }),
        }
      );

      const res = await service.observeUi({ target: 'current_view', reason: 'Check labels' });
      expect(captureSpy).not.toHaveBeenCalled();
      expect(res.success).toBe(true);
      expect(res.visionAttached).toBe(false);
      expect(res.visionUnavailableReason).toContain('deepseek/deepseek-chat');
      expect(res.uiContext.chromosome).toBe('chr1');
      expect(res.uiContext.position).toEqual({ start: 100, end: 2100, length: 2000 });
      expect(res.__codexomicsVisualObservation).toBeUndefined();
    });

    it('captures current_view in memory (save=false, notify=false) and attaches non-enumerable observation', async () => {
      const captureScreenshot = vi.fn().mockResolvedValue({
        success: true,
        target: 'visible_tracks',
        format: 'jpeg',
        mimeType: 'image/jpeg',
        width: 1200,
        height: 700,
        imageData: SAMPLE_BASE64,
      });

      const service = new VisualPerceptionService(
        {
          currentChromosome: 'U00096',
          currentPosition: { start: 0, end: 5000 },
          plasmidView: { active: false },
          screenshotManager: { captureScreenshot },
        },
        {
          llmConfigManager: { supportsVision: () => true },
          getChatboxModelSelection: () => ({ providerKey: 'anthropic', model: 'claude-sonnet-4-6' }),
        }
      );
      // Avoid jsdom Image decode hanging by stubbing compression
      vi.spyOn(service, 'compressObservationImage').mockResolvedValue({
        dataUrl: SAMPLE_DATA_URL,
        mimeType: 'image/jpeg',
        width: 1200,
        height: 700,
        originalWidth: 1200,
        originalHeight: 700,
        sizeBytes: 4096,
      });

      const res = await service.observeUi({ target: 'current_view', detail: 'auto', reason: 'Inspect gene labels' });
      expect(captureScreenshot).toHaveBeenCalledWith(
        expect.objectContaining({
          target: 'current_view',
          mode: 'visible',
          save: false,
          returnImageData: true,
          copyToClipboard: false,
          autoOpen: false,
          notify: false,
        })
      );
      expect(res.success).toBe(true);
      expect(res.visionAttached).toBe(true);
      expect(res.reason).toBe('Inspect gene labels');
      expect(JSON.stringify(res)).not.toContain(SAMPLE_BASE64);
      expect(res.__codexomicsVisualObservation.dataUrl).toBe(SAMPLE_DATA_URL);
    });

    it('redacts sensitive inputs and chatMessages during full_application capture and restores styles afterward', async () => {
      document.body.innerHTML = `
        <input id="openaiApiKey" type="password" value="sk-secret" style="width:100px;height:20px;" />
        <div id="chatMessages" style="width:300px;height:400px;">Private chat</div>
      `;
      const apiKeyInput = document.getElementById('openaiApiKey');
      const chatMessages = document.getElementById('chatMessages');
      apiKeyInput.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 });
      chatMessages.getBoundingClientRect = () => ({ left: 0, top: 20, right: 300, bottom: 420, width: 300, height: 400 });

      let filterDuringCapture = '';
      const invokeCapture = vi.fn().mockImplementation(async () => {
        filterDuringCapture = apiKeyInput.style.filter;
        return {
          success: true,
          format: 'jpeg',
          mimeType: 'image/jpeg',
          width: 1440,
          height: 900,
          imageData: SAMPLE_BASE64,
        };
      });

      const service = new VisualPerceptionService(
        {
          screenshotManager: { invokeCapture, waitForPaint: async () => {} },
        },
        {
          llmConfigManager: { supportsVision: () => true },
          getChatboxModelSelection: () => ({ providerKey: 'openai', model: 'gpt-4o' }),
        }
      );
      vi.spyOn(service, 'compressObservationImage').mockResolvedValue({
        dataUrl: SAMPLE_DATA_URL,
        mimeType: 'image/jpeg',
        width: 1280,
        height: 800,
        originalWidth: 1440,
        originalHeight: 900,
        sizeBytes: 8192,
      });

      const res = await service.observeUi({ target: 'full_application', detail: 'low' });
      expect(filterDuringCapture).toBe('blur(12px)');
      expect(apiKeyInput.style.filter).toBe('');
      expect(chatMessages.style.filter).toBe('');
      expect(res.uiContext.redactedSensitiveFields).toBe(2);
    });
  });

  describe('ToolExecutionPolicy bounded_visual_observation', () => {
    it('enforces per-turn visual observation cap and blocks identical back-to-back calls without view changes', () => {
      const capabilityPolicy = new ToolCapabilityPolicy();
      expect(capabilityPolicy.getPolicyForTool('observe_ui')).toEqual({
        name: 'visual_observation',
        policy: { tools: ['observe_ui'], policy: 'bounded_visual_observation' },
      });

      const chatManager = {
        configManager: { get: (_key, fallback) => fallback },
        findExistingExecution: (toolKey, history) => {
          for (let i = history.length - 1; i >= 0; i--) {
            const execs = history[i]?.__codexomicsToolExecutions || [];
            const match = execs.find(e => `${e.tool}:${JSON.stringify(e.parameters)}` === toolKey);
            if (match) return match;
          }
          return null;
        },
      };
      const policy = new ToolExecutionPolicy({ chatManager, capabilityPolicy });

      const turnStart = { role: 'user', content: 'Optimize the view' };
      Object.defineProperty(turnStart, '__codexomicsTurnStart', { value: true, enumerable: false });

      const makeToolMsg = (tool, parameters) => {
        const msg = { role: 'tool', name: tool, content: '{}' };
        Object.defineProperty(msg, '__codexomicsToolExecutions', {
          value: [{ tool, parameters, success: true }],
          enumerable: false,
        });
        return msg;
      };

      const history = [turnStart];
      const obsCall = { tool_name: 'observe_ui', parameters: { target: 'current_view' } };

      // 1st call allowed
      expect(policy.shouldAllowToolExecution(obsCall, history, 1, [])).toBe(true);
      history.push(makeToolMsg('observe_ui', { target: 'current_view' }));

      // Identical back-to-back call blocked (no view change)
      expect(policy.shouldAllowToolExecution(obsCall, history, 2, [])).toBe(false);

      // After a view-changing tool (zoom_in), refreshed observation is allowed
      history.push(makeToolMsg('zoom_in', { factor: 2 }));
      expect(policy.shouldAllowToolExecution(obsCall, history, 3, [])).toBe(true);
      history.push(makeToolMsg('observe_ui', { target: 'current_view' }));

      // Reach cap of 4 observations in the turn
      history.push(makeToolMsg('observe_ui', { target: 'tracks' }));
      history.push(makeToolMsg('observe_ui', { target: 'plasmid_view' }));
      expect(
        policy.shouldAllowToolExecution({ tool_name: 'observe_ui', parameters: { target: 'sidebar' } }, history, 5, [])
      ).toBe(false);
    });
  });

  describe('Tool registry, surfaces, and read-only classification', () => {
    it('registers observe_ui as a ChatBox-only read-only built-in tool', async () => {
      const builtIn = new BuiltInToolsIntegration({});
      expect(builtIn.builtInToolsMap.get('observe_ui')?.method).toBe('observeUi');

      const organizer = new FunctionCallsOrganizer({ app: {} });
      expect(organizer.getFunctionCategory('observe_ui')).toBeTruthy();

      const snapshot = await new ToolRegistryService({ userRegistryRoot: null }).getSnapshot({ force: true });
      const tool = snapshot.tools.find(t => t.name === 'observe_ui');
      expect(tool).toBeDefined();
      expect(toolSurfaces(tool)).toEqual(['chatbox']);
      expect(isReadOnlyToolName('observe_ui')).toBe(true);
    });
  });

  describe('Phase 2: Visual diagnostics, before/after diffing, and self-correction guidance', () => {
    const makeSolidProbe = (r, g, b, size = 16) => {
      const data = new Uint8ClampedArray(size * size * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
      return { width: size, height: size, data };
    };

    const makeStripedProbe = (size = 16) => {
      const data = new Uint8ClampedArray(size * size * 4);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const idx = (y * size + x) * 4;
          const dark = (x + y) % 2 === 0;
          data[idx] = dark ? 20 : 240;
          data[idx + 1] = dark ? 40 : 240;
          data[idx + 2] = dark ? 80 : 240;
          data[idx + 3] = 255;
        }
      }
      return { width: size, height: size, data };
    };

    beforeEach(() => {
      document.body.innerHTML = '';
    });

    it('detects blank/uniform renders vs rich rendered content', () => {
      const service = new VisualPerceptionService({}, {});
      const blankMetrics = service.analyzeProbePixels(makeSolidProbe(255, 255, 255));
      expect(blankMetrics.blankRatio).toBe(1);
      expect(blankMetrics.luminanceStdDev).toBe(0);

      const blankDiag = service.collectVisualDiagnostics('current_view', null, blankMetrics, {});
      expect(blankDiag.status).toBe('issue');
      expect(blankDiag.issues.some(i => i.code === 'blank_or_uniform_render')).toBe(true);

      const richMetrics = service.analyzeProbePixels(makeStripedProbe());
      expect(richMetrics.blankRatio).toBeLessThan(0.6);
      expect(richMetrics.luminanceStdDev).toBeGreaterThan(50);

      const richDiag = service.collectVisualDiagnostics('current_view', null, richMetrics, {});
      expect(richDiag.status).toBe('ok');
      expect(richDiag.issues).toHaveLength(0);
    });

    it('detects overlay occlusion, collapsed tracks, and off-screen tracks', () => {
      document.body.innerHTML = `
        <div id="genomeViewer" style="width:1000px;height:400px;">
          <div data-track-type="genes" style="width:1000px;height:2px;"></div>
          <div data-track-type="reads" style="width:1000px;height:120px;"></div>
        </div>
        <div id="floatingModal" class="modal show" style="width:500px;height:300px;"></div>
      `;
      const viewer = document.getElementById('genomeViewer');
      const genesTrack = viewer.querySelector('[data-track-type="genes"]');
      const readsTrack = viewer.querySelector('[data-track-type="reads"]');
      const modal = document.getElementById('floatingModal');

      viewer.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 400, width: 1000, height: 400 });
      genesTrack.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 2, width: 1000, height: 2 });
      readsTrack.getBoundingClientRect = () => ({ left: 0, top: 450, right: 1000, bottom: 570, width: 1000, height: 120 });
      modal.getBoundingClientRect = () => ({ left: 0, top: 0, right: 500, bottom: 300, width: 500, height: 300 });

      const service = new VisualPerceptionService(
        {
          trackRenderer: {
            trackSettings: {
              genes: { visible: true },
              reads: { visible: true },
              gc: { visible: true },
            },
          },
        },
        {}
      );

      const diag = service.collectVisualDiagnostics('current_view', viewer, { blankRatio: 0.4, luminanceStdDev: 40, edgeDensity: 0.2 }, { activeView: 'genome' });
      const codes = diag.issues.map(i => i.code);
      expect(diag.status).toBe('issue');
      expect(diag.metrics.occludedRatio).toBeCloseTo(0.375, 2);
      expect(codes).toContain('occluded_by_overlay');
      expect(codes).toContain('collapsed_track');
      expect(codes).toContain('scrolled_out_of_view');
      expect(codes).toContain('missing_rendered_track');
    });

    it('tracks observationId and computes before/after visualDiff across sequential observations', async () => {
      const captureScreenshot = vi.fn().mockResolvedValue({
        success: true,
        target: 'visible_tracks',
        format: 'jpeg',
        mimeType: 'image/jpeg',
        width: 1200,
        height: 700,
        imageData: SAMPLE_BASE64,
      });

      const app = {
        currentChromosome: 'chr1',
        currentPosition: { start: 0, end: 10000 },
        plasmidView: { active: false },
        screenshotManager: { captureScreenshot },
      };
      const service = new VisualPerceptionService(app, {
        llmConfigManager: { supportsVision: () => true },
        getChatboxModelSelection: () => ({ providerKey: 'anthropic', model: 'claude-sonnet-4-6' }),
      });

      const probeBefore = makeSolidProbe(240, 240, 240);
      const probeAfter = makeStripedProbe();

      const compressSpy = vi
        .spyOn(service, 'compressObservationImage')
        .mockResolvedValueOnce({
          dataUrl: SAMPLE_DATA_URL,
          mimeType: 'image/jpeg',
          width: 1200,
          height: 700,
          originalWidth: 1200,
          originalHeight: 700,
          sizeBytes: 4096,
          probe: probeBefore,
        })
        .mockResolvedValueOnce({
          dataUrl: SAMPLE_DATA_URL,
          mimeType: 'image/jpeg',
          width: 1200,
          height: 700,
          originalWidth: 1200,
          originalHeight: 700,
          sizeBytes: 5120,
          probe: probeAfter,
        });

      const first = await service.observeUi({ target: 'current_view', reason: 'Baseline check' });
      expect(first.observationId).toBe('obs_1');
      expect(first.guidance).toContain('visualDiagnostics');
      expect(first.visualDiff).toBeUndefined();
      expect(first.visualDiagnostics.status).toBe('issue');

      // Simulate zooming in before re-observing
      app.currentPosition = { start: 1000, end: 4000 };
      const second = await service.observeUi({ target: 'current_view', reason: 'Verify after zoom' });
      expect(second.observationId).toBe('obs_2');
      expect(second.guidance).toBeUndefined();
      expect(second.visualDiff).toBeDefined();
      expect(second.visualDiff.comparedToObservationId).toBe('obs_1');
      expect(second.visualDiff.changed).toBe(true);
      expect(second.visualDiff.changedPixelRatio).toBeGreaterThan(0.4);
      expect(second.visualDiff.stateChanges.position).toEqual({
        from: { start: 0, end: 10000, length: 10000 },
        to: { start: 1000, end: 4000, length: 3000 },
      });
      expect(second.visualDiagnostics.status).toBe('ok');

      // Resetting turn clears observation history
      service.beginTurn();
      expect(service.observationHistory).toHaveLength(0);
      expect(compressSpy).toHaveBeenCalledTimes(2);
    });

    it('emits visual self-correction prompt guidance only for vision-capable non-benchmark turns', () => {
      const visionService = new VisualPerceptionService(
        {},
        {
          isBenchmarkMode: () => false,
          llmConfigManager: { supportsVision: () => true },
          getChatboxModelSelection: () => ({ providerKey: 'google', model: 'gemini-3.5-flash' }),
        }
      );
      const guidance = visionService.getVisualPerceptionGuidance();
      expect(guidance).toContain('[Visual Perception, Self-Correction & Visual-Assisted Interaction]');
      expect(guidance).toContain('visualDiagnostics');
      expect(guidance).toContain('visualDiff');
      expect(guidance).toContain('interact_ui');

      const benchmarkService = new VisualPerceptionService(
        {},
        {
          isBenchmarkMode: () => true,
          llmConfigManager: { supportsVision: () => true },
          getChatboxModelSelection: () => ({ providerKey: 'google', model: 'gemini-3.5-flash' }),
        }
      );
      expect(benchmarkService.getVisualPerceptionGuidance()).toBe('');

      const textOnlyService = new VisualPerceptionService(
        {},
        {
          isBenchmarkMode: () => false,
          llmConfigManager: { supportsVision: () => false },
          getChatboxModelSelection: () => ({ providerKey: 'deepseek', model: 'deepseek-chat' }),
        }
      );
      expect(textOnlyService.getVisualPerceptionGuidance()).toBe('');
    });
  });

  describe('Phase 3: Element discovery, Set-of-Mark, and controlled visual interaction (interact_ui)', () => {
    beforeEach(() => {
      document.body.innerHTML = '';
      Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    });

    it('discovers interactive plugin/UI elements while excluding sensitive and ChatBox self-control elements', () => {
      document.body.innerHTML = `
        <div id="pluginHost" class="plugin-panel" data-plugin-id="heatmap-plugin" style="width:400px;height:300px;">
          <button id="pluginExportBtn" style="width:120px;height:32px;">Export SVG</button>
          <input id="pluginThreshold" type="text" value="0.05" style="width:80px;height:24px;" />
          <input id="pluginCheck" type="checkbox" style="width:18px;height:18px;" />
          <select id="pluginPalette" style="width:120px;height:28px;">
            <option value="viridis">Viridis</option>
            <option value="plasma">Plasma</option>
          </select>
        </div>
        <input id="openaiApiKey" type="password" value="sk-secret" style="width:150px;height:24px;" />
        <textarea id="chatInput" style="width:200px;height:40px;"></textarea>
      `;

      const setRect = (id, left, top, width, height) => {
        const el = document.getElementById(id);
        el.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height, width, height });
      };
      setRect('pluginHost', 10, 10, 400, 300);
      setRect('pluginExportBtn', 20, 20, 120, 32);
      setRect('pluginThreshold', 20, 60, 80, 24);
      setRect('pluginCheck', 20, 95, 18, 18);
      setRect('pluginPalette', 20, 125, 120, 28);
      setRect('openaiApiKey', 500, 20, 150, 24);
      setRect('chatInput', 500, 60, 200, 40);

      const service = new VisualPerceptionService({}, {});
      const elements = service.discoverInteractiveElements('full_application', document.body, {
        x: 0,
        y: 0,
        width: 1440,
        height: 900,
      });

      const labels = elements.map(e => e.label);
      expect(labels).toContain('Export SVG');
      expect(elements.find(e => e.label === 'Export SVG').inPlugin).toBe(true);
      expect(elements.some(e => e.label === 'openaiApiKey')).toBe(false);
      expect(elements.some(e => e.label === 'chatInput')).toBe(false);
      expect(service.discoveredElements.size).toBe(4);
    });

    it('executes click, set_value, toggle, select_option, and scroll via elementId and coordinates', async () => {
      document.body.innerHTML = `
        <div id="pluginPanel" class="plugin-panel" style="width:400px;height:300px;">
          <button id="runPluginBtn" style="width:100px;height:30px;">Run Analysis</button>
          <input id="thresholdInput" type="text" value="10" style="width:80px;height:24px;" />
          <input id="showLabelsChk" type="checkbox" style="width:18px;height:18px;" />
          <select id="colorSelect" style="width:100px;height:24px;">
            <option value="blue">Blue</option>
            <option value="red">Red</option>
          </select>
        </div>
      `;

      const setRect = (id, left, top, width, height) => {
        const el = document.getElementById(id);
        el.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height, width, height });
      };
      setRect('pluginPanel', 0, 0, 400, 300);
      setRect('runPluginBtn', 10, 10, 100, 30);
      setRect('thresholdInput', 10, 50, 80, 24);
      setRect('showLabelsChk', 10, 85, 18, 18);
      setRect('colorSelect', 10, 115, 100, 24);

      const service = new VisualPerceptionService({}, { llmConfigManager: { supportsVision: () => false } });
      const elements = service.discoverInteractiveElements('full_application', document.body, {
        x: 0,
        y: 0,
        width: 1440,
        height: 900,
      });

      const btnId = elements.find(e => e.label === 'Run Analysis').id;
      const inputId = elements.find(e => e.tag === 'input' && e.checked === undefined).id;
      const chkId = elements.find(e => e.checked !== undefined).id;
      const selId = elements.find(e => e.tag === 'select').id;

      let clicked = false;
      document.getElementById('runPluginBtn').addEventListener('click', () => {
        clicked = true;
      });

      const clickRes = await service.interactUi({ action: 'click', elementId: btnId, reason: 'Run plugin' });
      expect(clickRes.success).toBe(true);
      expect(clickRes.target.inPlugin).toBe(true);
      expect(clicked).toBe(true);

      const valRes = await service.interactUi({ action: 'set_value', elementId: inputId, value: '42' });
      expect(valRes.afterState.value).toBe('42');
      expect(valRes.stateChanged).toBe(true);

      const togRes = await service.interactUi({ action: 'toggle', elementId: chkId });
      expect(togRes.afterState.checked).toBe(true);
      expect(togRes.stateChanged).toBe(true);

      const selRes = await service.interactUi({ action: 'select_option', elementId: selId, value: 'Red' });
      expect(selRes.afterState.value).toBe('red');
      expect(selRes.stateChanged).toBe(true);

      // Coordinate-based fallback via document.elementFromPoint
      const origElemFromPoint = document.elementFromPoint;
      document.elementFromPoint = vi.fn(() => document.getElementById('runPluginBtn'));
      try {
        const coordRes = await service.interactUi({ action: 'hover', x: 50, y: 25 });
        expect(coordRes.success).toBe(true);
        expect(coordRes.target.label).toBe('Run Analysis');
      } finally {
        document.elementFromPoint = origElemFromPoint;
      }
    });

    it('blocks sensitive inputs and requires confirmDestructive=true for destructive controls', async () => {
      document.body.innerHTML = `
        <input id="secretKey" type="password" value="secret" style="width:120px;height:24px;" />
        <button id="wipeBtn" style="width:120px;height:30px;">Delete All Data</button>
      `;
      const secretKey = document.getElementById('secretKey');
      const wipeBtn = document.getElementById('wipeBtn');
      secretKey.getBoundingClientRect = () => ({ left: 10, top: 10, right: 130, bottom: 34, width: 120, height: 24 });
      wipeBtn.getBoundingClientRect = () => ({ left: 10, top: 50, right: 130, bottom: 80, width: 120, height: 30 });

      const service = new VisualPerceptionService({}, {});
      const origElemFromPoint = document.elementFromPoint;
      document.elementFromPoint = vi.fn((x, y) => (y < 40 ? secretKey : wipeBtn));

      try {
        await expect(service.interactUi({ action: 'set_value', x: 50, y: 20, value: 'hacked' })).rejects.toThrow(
          /privacy\/security guardrail/i
        );
        await expect(service.interactUi({ action: 'click', x: 50, y: 60 })).rejects.toThrow(/destructive-action guard/i);
        const confirmed = await service.interactUi({
          action: 'click',
          x: 50,
          y: 60,
          confirmDestructive: true,
        });
        expect(confirmed.success).toBe(true);
      } finally {
        document.elementFromPoint = origElemFromPoint;
      }
    });

    it('registers interact_ui as ChatBox-only mutating tool with bounded_visual_interaction policy', async () => {
      const builtIn = new BuiltInToolsIntegration({});
      expect(builtIn.builtInToolsMap.get('interact_ui')?.method).toBe('interactUi');

      const organizer = new FunctionCallsOrganizer({ app: {} });
      expect(organizer.getFunctionCategory('interact_ui')).toBeTruthy();

      const snapshot = await new ToolRegistryService({ userRegistryRoot: null }).getSnapshot({ force: true });
      const tool = snapshot.tools.find(t => t.name === 'interact_ui');
      expect(tool).toBeDefined();
      expect(toolSurfaces(tool)).toEqual(['chatbox']);
      expect(isReadOnlyToolName('interact_ui')).toBe(false);

      const capabilityPolicy = new ToolCapabilityPolicy();
      expect(capabilityPolicy.getPolicyForTool('interact_ui')).toEqual({
        name: 'visual_interaction',
        policy: { tools: ['interact_ui'], policy: 'bounded_visual_interaction' },
      });

      // Verify per-turn interaction cap
      const policy = new ToolExecutionPolicy({
        chatManager: { configManager: { get: (_k, fb) => fb } },
        capabilityPolicy,
      });
      const turnStart = { role: 'user', content: 'Click plugin buttons' };
      Object.defineProperty(turnStart, '__codexomicsTurnStart', { value: true, enumerable: false });
      const history = [turnStart];
      for (let i = 0; i < 8; i++) {
        const msg = { role: 'tool', name: 'interact_ui', content: '{}' };
        Object.defineProperty(msg, '__codexomicsToolExecutions', {
          value: [{ tool: 'interact_ui', parameters: { action: 'click', elementId: `el_${i}` }, success: true }],
          enumerable: false,
        });
        history.push(msg);
      }
      expect(
        policy.shouldAllowToolExecution({ tool_name: 'interact_ui', parameters: { action: 'click', elementId: 'el_9' } }, history, 9, [])
      ).toBe(false);
    });
  });
});
