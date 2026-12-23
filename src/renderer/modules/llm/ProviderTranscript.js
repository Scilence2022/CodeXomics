/**
 * Openings of user-role messages the ChatBox round loop writes itself — the
 * prose tool-result envelope (ConversationTranscriptService) and the execution
 * state digest (ChatManager.buildToolExecutionStateMessage). They are not user
 * turns; only a transcript without a turn-start marker needs this list.
 */
const LOOP_MESSAGE_PREFIXES = ['[CodeXomics automated tool-execution record.', '[Tool Execution State]'];

/**
 * The value Google documents for a Gemini 3 function call whose real thought
 * signature is unavailable, such as a turn another model produced.
 */
const GOOGLE_THOUGHT_SIGNATURE_BYPASS = 'skip_thought_signature_validator';

class ProviderTranscript {
  // ==========================================
  // Reasoning replay across a tool loop
  // ==========================================

  /**
   * Index of the first message of the turn in progress. Reasoning state is only
   * ever replayed inside this span: providers want it back within a turn, and
   * some reject it from earlier ones.
   *
   * The ChatBox marks the user message that opened the turn
   * (ConversationTranscriptService.createTurnStartMessage), because the round
   * loop writes user-role messages of its own. Without the marker, the last user
   * message that is not one of those loop messages is the boundary.
   */
  static getCurrentTurnStart(conversationHistory = []) {
    for (let index = conversationHistory.length - 1; index >= 0; index--) {
      if (conversationHistory[index]?.__codexomicsTurnStart === true) return index + 1;
    }
    for (let index = conversationHistory.length - 1; index >= 0; index--) {
      const message = conversationHistory[index];
      if (message?.role !== 'user' || message.__codexomicsToolFeedback === true) continue;
      const content = typeof message.content === 'string' ? message.content : '';
      if (LOOP_MESSAGE_PREFIXES.some(prefix => content.startsWith(prefix))) continue;
      return index + 1;
    }
    return 0;
  }

  /**
   * The reasoning state ConversationTranscriptService attached to an assistant
   * tool-call message, when it came from the given provider family.
   * @param {object} message
   * @param {'anthropic'|'google'|'openai-compatible'} family
   */
  static getReasoningReplay(message, family) {
    const state = message?.__codexomicsReasoning;
    return state && typeof state === 'object' && state.family === family ? state : null;
  }
  static historyHasReasoningReplay(manager, conversationHistory = [], family) {
    const turnStart = manager.getCurrentTurnStart(conversationHistory);
    return conversationHistory.slice(turnStart).some(message => manager.getReasoningReplay(message, family));
  }

  /**
   * Pull the provider-native reasoning state out of a normalized tool-call
   * response, for the transcript to carry into the next round:
   * - Anthropic: `thinking` / `redacted_thinking` blocks with their signatures.
   * - Gemini: the `thoughtSignature` on each functionCall part.
   * - OpenAI-compatible: the raw `reasoning_content` string.
   * Returns null when there is nothing a provider needs back.
   */
  static extractReasoningReplayState(OPENAI_COMPATIBLE_PROVIDERS, response) {
    if (!response || typeof response !== 'object') return null;
    const provider = response.provider;

    if (provider === 'anthropic' && Array.isArray(response.content)) {
      const blocks = [];
      for (const block of response.content) {
        if (block?.type === 'thinking' && typeof block.signature === 'string' && block.signature) {
          // The text may be empty (display "omitted"); the signature is what counts.
          blocks.push({
            type: 'thinking',
            thinking: typeof block.thinking === 'string' ? block.thinking : '',
            signature: block.signature,
          });
        } else if (block?.type === 'redacted_thinking' && typeof block.data === 'string' && block.data) {
          blocks.push({ type: 'redacted_thinking', data: block.data });
        }
      }
      return blocks.length > 0 ? { family: 'anthropic', blocks } : null;
    }

    if (provider === 'google') {
      const parts = Array.isArray(response.content?.parts) ? response.content.parts : [];
      const functionCalls = parts
        .filter(part => part?.functionCall)
        .map(part => ({
          name: part.functionCall.name,
          thoughtSignature: typeof part.thoughtSignature === 'string' ? part.thoughtSignature : null,
        }));
      return functionCalls.some(call => call.thoughtSignature) ? { family: 'google', functionCalls } : null;
    }

    if (OPENAI_COMPATIBLE_PROVIDERS[provider]) {
      const reasoning = response.reasoning_content;
      return typeof reasoning === 'string' && reasoning
        ? { family: 'openai-compatible', provider, reasoningContent: reasoning }
        : null;
    }

    return null;
  }

  /**
   * Run a provider request, and if the provider rejects the replayed reasoning
   * state (a signature from an edited history, a model that does not accept
   * reasoning_content), run it once more without it rather than failing the
   * turn. Losing the thinking costs the model some context; failing costs the
   * user the answer.
   */
  static async withReasoningReplayFallback(manager, family, conversationHistory, options, send) {
    try {
      return await send(options);
    } catch (error) {
      const message = String(error?.message || '');
      const rejectedReplay =
        !options?.omitReasoningReplay &&
        error?.status === 400 &&
        /thinking|signature|reasoning/i.test(message) &&
        manager.historyHasReasoningReplay(conversationHistory, family);
      if (!rejectedReplay) throw error;
      console.warn(`[LLM] The provider rejected the replayed reasoning state; retrying without it: ${message}`);
      options?.onStreamReset?.();
      return await send({ ...options, omitReasoningReplay: true });
    }
  }

  /**
   * Valid in-memory visual observation images attached to a canonical tool-result
   * message by ConversationTranscriptService.
   */
  static getToolImages(message) {
    const images = message?.__codexomicsToolImages;
    if (!Array.isArray(images) || images.length === 0) return [];
    return images.filter(img => typeof img?.dataUrl === 'string' && img.dataUrl.startsWith('data:image/'));
  }

  static formatToolImageLabel(images = []) {
    const summaries = images.map(img => {
      const dims = img.width && img.height ? `, ${img.width}x${img.height}` : '';
      const detail = img.detail ? `, detail=${img.detail}` : '';
      const reason = img.reason ? `, reason="${img.reason}"` : '';
      return `target=${img.target || 'current_view'}${dims}${detail}${reason}`;
    });
    return (
      `[CodeXomics visual observation image attached from observe_ui (${summaries.join('; ')}). ` +
      'Inspect this rendered UI image directly alongside the structured metadata in the tool result above. ' +
      'This is an automated visual observation, not a new user request.]'
    );
  }

  /**
   * The canonical transcript as an OpenAI-compatible provider receives it. For a
   * provider that wants reasoning back within a turn (DeepSeek), the turn's
   * assistant tool-call messages gain `reasoning_content`; when any tool result
   * carries in-memory visual observation images, a transient multimodal user
   * message is inserted immediately after that tool-result batch (OpenAI's
   * Chat Completions API does not accept image_url blocks inside `role: "tool"`).
   */
  static toOpenAICompatibleMessages(
    manager,
    OPENAI_COMPATIBLE_PROVIDERS,
    providerKey,
    conversationHistory = [],
    options = {}
  ) {
    const spec = OPENAI_COMPATIBLE_PROVIDERS[providerKey];
    const shouldReplayReasoning = Boolean(spec?.replayReasoningContent && !options.omitReasoningReplay);
    const hasToolImages = conversationHistory.some(msg => ProviderTranscript.getToolImages(msg).length > 0);
    if (!shouldReplayReasoning && !hasToolImages) return conversationHistory;

    const turnStart = shouldReplayReasoning ? manager.getCurrentTurnStart(conversationHistory) : Infinity;
    let changed = false;
    const output = [];
    let pendingToolImages = [];

    const flushPendingToolImages = () => {
      if (pendingToolImages.length === 0) return;
      changed = true;
      output.push({
        role: 'user',
        content: [
          { type: 'text', text: ProviderTranscript.formatToolImageLabel(pendingToolImages) },
          ...pendingToolImages.map(img => ({
            type: 'image_url',
            image_url: {
              url: img.dataUrl,
              ...(img.detail ? { detail: img.detail } : {}),
            },
          })),
        ],
      });
      pendingToolImages = [];
    };

    for (let index = 0; index < conversationHistory.length; index++) {
      const message = conversationHistory[index];
      const toolImages = ProviderTranscript.getToolImages(message);

      if (message?.role === 'tool') {
        output.push(message);
        if (toolImages.length > 0) {
          pendingToolImages.push(...toolImages);
        }
        continue;
      }

      flushPendingToolImages();

      if (message?.role === 'user' && toolImages.length > 0 && typeof message.content === 'string') {
        changed = true;
        output.push({
          ...message,
          content: [
            { type: 'text', text: message.content },
            ...toolImages.map(img => ({
              type: 'image_url',
              image_url: {
                url: img.dataUrl,
                ...(img.detail ? { detail: img.detail } : {}),
              },
            })),
          ],
        });
        continue;
      }

      if (shouldReplayReasoning && index >= turnStart && message?.role === 'assistant') {
        const replay = manager.getReasoningReplay(message, 'openai-compatible');
        if (replay && replay.provider === providerKey) {
          changed = true;
          output.push({ ...message, reasoning_content: replay.reasoningContent });
          continue;
        }
      }

      output.push(message);
    }

    flushPendingToolImages();
    return changed ? output : conversationHistory;
  }

  /** Gemini 3 and later validate thought signatures on function calls. */
  static requiresGoogleThoughtSignatures(model) {
    const match = /gemini-(\d+)/i.exec(String(model || ''));
    return Boolean(match) && Number(match[1]) >= 3;
  }

  /**
   * Put each function call's thought signature back on the part it came from,
   * matched by name in order. Gemini 3 rejects a current-turn function call
   * whose step carries no signature at all; when the real one is gone (another
   * provider produced the round, or the replay was refused) the first call of
   * the step gets the validator bypass value Google documents for that case.
   */
  static applyGoogleThoughtSignatures(manager, message, functionCallParts, options = {}) {
    const replay = options.omitReasoningReplay ? null : manager.getReasoningReplay(message, 'google');
    const pending = (replay?.functionCalls || []).filter(call => call.thoughtSignature).map(call => ({ ...call }));
    for (const part of functionCallParts) {
      const matchIndex = pending.findIndex(call => call.name === part.functionCall.name);
      if (matchIndex === -1) continue;
      part.thoughtSignature = pending[matchIndex].thoughtSignature;
      pending.splice(matchIndex, 1);
    }
    // A signature whose call was not replayed (the loop rejected that call)
    // still belongs to this step; the first replayed call carries it.
    if (pending.length > 0 && functionCallParts.length > 0 && !functionCallParts[0].thoughtSignature) {
      functionCallParts[0].thoughtSignature = pending[0].thoughtSignature;
    }
    const hasSignature = functionCallParts.some(part => part.thoughtSignature);
    if (!hasSignature && functionCallParts.length > 0 && manager.requiresGoogleThoughtSignatures(options.model)) {
      functionCallParts[0].thoughtSignature = GOOGLE_THOUGHT_SIGNATURE_BYPASS;
    }
  }

  /**
   * Translate the canonical transcript into Anthropic content blocks.
   *
   * The loop keeps one transcript in the OpenAI shape — assistant turns carry
   * `tool_calls`, results come back as `tool` messages bound to a
   * `tool_call_id`. Anthropic expresses the same protocol as `tool_use` /
   * `tool_result` blocks, and it requires every tool_result for a turn to sit in
   * one user message, ahead of any other content.
   * @param {Array<object>} conversationHistory
   * @returns {Array<object>} Anthropic messages (system excluded)
   */
  static toAnthropicMessages(manager, conversationHistory = [], options = {}) {
    const messages = [];
    let pendingToolResults = null;
    const turnStart = options.omitReasoningReplay ? Infinity : manager.getCurrentTurnStart(conversationHistory);

    const flushToolResults = () => {
      if (pendingToolResults) {
        messages.push({ role: 'user', content: pendingToolResults });
        pendingToolResults = null;
      }
    };

    for (const [index, message] of conversationHistory.entries()) {
      if (message.role === 'system') continue;

      if (message.role === 'tool') {
        const toolImages = ProviderTranscript.getToolImages(message);
        let toolContent = String(message.content ?? '');
        if (toolImages.length > 0) {
          const blocks = [{ type: 'text', text: toolContent }];
          for (const img of toolImages) {
            const parsed = ProviderTranscript.parseDataUrl(img.dataUrl);
            if (parsed) {
              blocks.push({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: parsed.mediaType,
                  data: parsed.data,
                },
              });
            }
          }
          if (blocks.length > 1) toolContent = blocks;
        }
        const block = {
          type: 'tool_result',
          tool_use_id: message.tool_call_id,
          content: toolContent,
        };
        if (pendingToolResults) pendingToolResults.push(block);
        else pendingToolResults = [block];
        continue;
      }

      flushToolResults();

      if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        // Thinking blocks go back first and byte-for-byte: Anthropic verifies
        // the signature, and a tool loop with thinking on needs them returned.
        const replay = index >= turnStart ? manager.getReasoningReplay(message, 'anthropic') : null;
        const blocks = replay ? replay.blocks.map(block => ({ ...block })) : [];
        if (typeof message.content === 'string' && message.content.trim()) {
          blocks.push({ type: 'text', text: message.content });
        }
        for (const call of message.tool_calls) {
          blocks.push({
            type: 'tool_use',
            id: call.id,
            name: call.function?.name,
            input: manager.parseToolArguments(call.function?.arguments),
          });
        }
        messages.push({ role: 'assistant', content: blocks });
        continue;
      }

      if (Array.isArray(message.content)) {
        const blocks = [];
        for (const part of message.content) {
          if (part?.type === 'text' && typeof part.text === 'string') {
            if (part.text) blocks.push({ type: 'text', text: part.text });
          } else if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
            const parsed = ProviderTranscript.parseDataUrl(part.image_url.url);
            if (parsed) {
              blocks.push({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: parsed.mediaType,
                  data: parsed.data,
                },
              });
            }
          }
        }
        if (blocks.length > 0) {
          messages.push({ role: message.role, content: blocks });
        }
        continue;
      }

      const attachedImages = ProviderTranscript.getToolImages(message);
      if (attachedImages.length > 0 && typeof message.content === 'string') {
        const blocks = [{ type: 'text', text: message.content }];
        for (const img of attachedImages) {
          const parsed = ProviderTranscript.parseDataUrl(img.dataUrl);
          if (parsed) {
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: parsed.mediaType,
                data: parsed.data,
              },
            });
          }
        }
        messages.push({ role: message.role, content: blocks });
        continue;
      }

      messages.push(message);
    }

    flushToolResults();
    return messages;
  }

  /**
   * Translate the canonical transcript into Gemini `contents`.
   * Native calls become functionCall parts and results become functionResponse
   * parts; Gemini also wants the responses for one turn grouped together.
   * @param {Array<object>} conversationHistory
   * @returns {Array<object>} Gemini contents (system excluded)
   */
  static toGoogleContents(manager, conversationHistory = [], options = {}) {
    const contents = [];
    let pendingResponses = null;
    let pendingToolImages = [];
    const turnStart = manager.getCurrentTurnStart(conversationHistory);

    const flushResponses = () => {
      if (pendingResponses) {
        if (pendingToolImages.length > 0) {
          pendingResponses.push({ text: ProviderTranscript.formatToolImageLabel(pendingToolImages) });
          for (const img of pendingToolImages) {
            const parsed = ProviderTranscript.parseDataUrl(img.dataUrl);
            if (parsed) {
              pendingResponses.push({
                inlineData: {
                  mimeType: parsed.mediaType,
                  data: parsed.data,
                },
              });
            }
          }
          pendingToolImages = [];
        }
        contents.push({ role: 'user', parts: pendingResponses });
        pendingResponses = null;
      }
    };

    for (const [index, message] of conversationHistory.entries()) {
      if (message.role === 'system') continue;

      if (message.role === 'tool') {
        const part = {
          functionResponse: {
            name: message.name,
            // Gemini requires an object here; tool content is a JSON string.
            response: manager.parseToolResponsePayload(message.content),
          },
        };
        if (pendingResponses) pendingResponses.push(part);
        else pendingResponses = [part];
        const toolImages = ProviderTranscript.getToolImages(message);
        if (toolImages.length > 0) {
          pendingToolImages.push(...toolImages);
        }
        continue;
      }

      flushResponses();

      if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        const parts = [];
        if (typeof message.content === 'string' && message.content.trim()) {
          parts.push({ text: message.content });
        }
        const functionCallParts = message.tool_calls.map(call => ({
          functionCall: { name: call.function?.name, args: manager.parseToolArguments(call.function?.arguments) },
        }));
        if (index >= turnStart) manager.applyGoogleThoughtSignatures(message, functionCallParts, options);
        parts.push(...functionCallParts);
        contents.push({ role: 'model', parts });
        continue;
      }

      if (Array.isArray(message.content)) {
        const parts = [];
        for (const part of message.content) {
          if (part?.type === 'text' && typeof part.text === 'string') {
            if (part.text) parts.push({ text: part.text });
          } else if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
            const parsed = ProviderTranscript.parseDataUrl(part.image_url.url);
            if (parsed) {
              parts.push({
                inlineData: {
                  mimeType: parsed.mediaType,
                  data: parsed.data,
                },
              });
            }
          }
        }
        if (parts.length > 0) {
          contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts });
        }
        continue;
      }

      // A null-content assistant turn would produce an invalid empty part.
      const text = typeof message.content === 'string' ? message.content : '';
      const attachedImages = ProviderTranscript.getToolImages(message);
      if (attachedImages.length > 0) {
        const parts = [];
        if (text) parts.push({ text });
        for (const img of attachedImages) {
          const parsed = ProviderTranscript.parseDataUrl(img.dataUrl);
          if (parsed) {
            parts.push({
              inlineData: {
                mimeType: parsed.mediaType,
                data: parsed.data,
              },
            });
          }
        }
        if (parts.length > 0) {
          contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts });
        }
        continue;
      }
      if (!text) continue;
      contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text }] });
    }

    flushResponses();
    return contents;
  }

  /** Parse a base64 data URL into `{ mediaType, data }`, or null if invalid. */
  static parseDataUrl(url) {
    if (typeof url !== 'string') return null;
    const match = /^data:([^;,]+);base64,(.+)$/s.exec(url);
    if (!match) return null;
    return { mediaType: match[1].trim(), data: match[2].trim() };
  }

  /** @returns {object} tool-call arguments, tolerating a malformed JSON string */
  static parseToolArguments(argumentsValue) {
    if (argumentsValue && typeof argumentsValue === 'object') return argumentsValue;
    try {
      const parsed = JSON.parse(argumentsValue || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  /** @returns {object} tool-result payload as the object Gemini requires */
  static parseToolResponsePayload(content) {
    const text = String(content ?? '');
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      return { result: parsed };
    } catch (error) {
      return { result: text };
    }
  }
  static buildAnthropicTools(manager, options = {}) {
    return manager.getNativeFunctionTools(options).map(tool => ({
      name: tool.function.name,
      description: tool.function.description,
      input_schema: tool.function.parameters,
    }));
  }
  static buildGoogleFunctionDeclarations(manager, options = {}) {
    const toGoogleSchema = value => {
      if (Array.isArray(value)) return value.map(toGoogleSchema);
      if (!value || typeof value !== 'object') return value;
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => !['additionalProperties', '$schema', '$id'].includes(key))
          .map(([key, child]) => [key, toGoogleSchema(child)])
      );
    };
    return manager.getNativeFunctionTools(options).map(tool => ({
      name: tool.function.name,
      description: tool.function.description,
      parameters: toGoogleSchema(tool.function.parameters),
    }));
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProviderTranscript;
} else {
  window.ProviderTranscript = ProviderTranscript;
}
