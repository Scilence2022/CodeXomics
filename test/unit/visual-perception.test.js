// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const ProviderModelCatalog = require('../../src/renderer/modules/llm/ProviderModelCatalog.js');
const ProviderTranscript = require('../../src/renderer/modules/llm/ProviderTranscript.js');
const ConversationTranscriptService = require('../../src/renderer/modules/chat/services/ConversationTranscriptService.js');
const VisualPerceptionService = require('../../src/renderer/modules/chat/services/VisualPerceptionService.js');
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
});
