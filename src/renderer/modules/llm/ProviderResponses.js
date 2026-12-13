class ProviderResponses {
  /**
   * Extract readable text from the content/reasoning shapes used by supported
   * providers. Structured response envelopes continue to retain their native
   * blocks; this helper is only used for the legacy plain-text return path.
   */
  static extractProviderText(manager, value) {
    if (typeof value === 'string') return value;
    if (!value) return '';

    if (Array.isArray(value)) {
      return value.map(item => manager.extractProviderText(item)).join('');
    }

    if (typeof value !== 'object') return '';
    if (typeof value.text === 'string') return value.text;
    if (typeof value.summary === 'string') return value.summary;
    if (typeof value.content === 'string') return value.content;

    return '';
  }

  /**
   * Preserve the historical <think> representation for ordinary text while
   * making provider reasoning available even when the visible answer is empty.
   */
  static formatProviderText(manager, content, reasoning = null) {
    const contentText = manager.extractProviderText(content);
    const reasoningText = manager.extractProviderText(reasoning);

    if (!reasoningText || contentText.includes('<think>')) return contentText;
    return `<think>\n${reasoningText}\n</think>${contentText ? `\n${contentText}` : ''}`;
  }

  /**
   * Normalize an OpenAI Chat Completions-compatible response.
   *
   * Contract: a normal prose completion returns a string. A completion with
   * tool_calls, legacy function_call, refusal, or a non-terminal finish reason
   * returns the native message fields plus { provider, finish_reason }.
   */
  static normalizeOpenAICompatibleResponse(manager, data, provider = 'openai') {
    const choice = data?.choices?.[0];
    const message = choice?.message;
    if (!message || typeof message !== 'object') {
      throw new Error(`Invalid response structure from ${provider}. Expected choices[0].message.`);
    }

    const reasoning = message.reasoning_content ?? message.reasoning ?? message.reasoning_details ?? null;
    const formattedContent = manager.formatProviderText(message.content, reasoning);
    const hasToolCalls = Array.isArray(message.tool_calls)
      ? message.tool_calls.length > 0
      : Boolean(message.tool_calls);
    const hasFunctionCall = Boolean(message.function_call);
    const finishReason = choice.finish_reason ?? choice.finishReason ?? null;
    const normalizedFinishReason = String(finishReason || '').toLowerCase();
    const hasAbnormalFinish =
      finishReason !== null && !['', 'stop', 'end_turn', 'stop_sequence'].includes(normalizedFinishReason);
    const hasRefusal = Boolean(message.refusal);

    if (!hasToolCalls && !hasFunctionCall && !hasAbnormalFinish && !hasRefusal) {
      return formattedContent;
    }

    return {
      ...message,
      // Keep structured content parts intact; string/null content can safely use
      // the reasoning-aware display form without changing tool-call structure.
      content:
        typeof message.content === 'string' || message.content === null || message.content === undefined
          ? formattedContent
          : message.content,
      finish_reason: finishReason,
      provider,
    };
  }
  static normalizeLocalResponse(manager, data) {
    const normalizedResponse = manager.normalizeOpenAICompatibleResponse(data, 'local');
    if (typeof normalizedResponse !== 'string' || normalizedResponse.trim() !== '') {
      return normalizedResponse;
    }

    console.warn('Local LLM returned empty content, this might indicate a model issue');
    return 'I apologize, but the local LLM model returned an empty response. This could indicate:\n\n• The model is still loading or initializing\n• The model encountered an issue processing the request\n• The model requires different parameters\n\nPlease try:\n1. Waiting a moment and trying again\n2. Checking if the local LLM service is running properly\n3. Switching to a different LLM provider temporarily';
  }

  /**
   * Normalize an Anthropic Messages response while preserving mixed content
   * blocks (including tool_use and thinking blocks) whenever protocol state is
   * present.
   */
  static normalizeAnthropicResponse(manager, data) {
    if (!data || !Array.isArray(data.content)) {
      throw new Error('Invalid response structure from Anthropic. Expected a content block array.');
    }

    const hasToolUse = data.content.some(block => block?.type === 'tool_use');
    const stopReason = data.stop_reason ?? data.stopReason ?? null;
    const normalizedStopReason = String(stopReason || '').toLowerCase();
    const hasAbnormalStop = stopReason !== null && !['', 'end_turn', 'stop_sequence'].includes(normalizedStopReason);

    if (hasToolUse || hasAbnormalStop) {
      return {
        ...data,
        provider: 'anthropic',
      };
    }

    const visibleText = data.content
      .filter(block => block?.type === 'text')
      .map(block => block.text || '')
      .join('');
    const reasoningText = data.content
      .filter(block => block?.type === 'thinking')
      .map(block => block.thinking || block.text || '')
      .join('\n');
    return manager.formatProviderText(visibleText, reasoningText);
  }

  /**
   * Normalize a Gemini generateContent response. Function calls and abnormal
   * finish states retain the complete first candidate, including its original
   * content.parts array.
   */
  static normalizeGoogleResponse(manager, data) {
    const candidate = data?.candidates?.[0];
    if (!candidate) {
      const blockReason = data?.promptFeedback?.blockReason ?? data?.prompt_feedback?.block_reason;
      if (blockReason) {
        return {
          ...data,
          provider: 'google',
          finishReason: blockReason,
        };
      }
      throw new Error('Invalid response structure from Google API. Expected at least one candidate.');
    }

    const finishReason = candidate.finishReason ?? candidate.finish_reason ?? null;
    const normalizedFinishReason = String(finishReason || '').toUpperCase();
    const hasAbnormalFinish =
      finishReason !== null && !['', 'STOP', 'END_TURN', 'STOP_SEQUENCE'].includes(normalizedFinishReason);
    const parts = candidate.content?.parts;

    if (!Array.isArray(parts)) {
      return {
        ...candidate,
        content: { ...(candidate.content || {}), parts: [] },
        provider: 'google',
      };
    }

    const hasFunctionCall = parts.some(part => Boolean(part?.functionCall));

    if (hasFunctionCall || hasAbnormalFinish) {
      return {
        ...candidate,
        provider: 'google',
      };
    }

    const visibleText = parts
      .filter(part => typeof part?.text === 'string' && part.thought !== true)
      .map(part => part.text)
      .join('');
    const reasoningText = parts
      .filter(part => typeof part?.text === 'string' && part.thought === true)
      .map(part => part.text)
      .join('\n');
    return manager.formatProviderText(visibleText, reasoningText);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProviderResponses;
} else {
  window.ProviderResponses = ProviderResponses;
}
