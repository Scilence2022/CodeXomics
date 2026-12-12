class StreamingMessageView {
  // ---------------------------------------------------------------------------
  // Live token streaming
  //
  // Tokens arrive faster than the display refreshes, so writes are coalesced
  // into one DOM update per animation frame. Text lands in a single Text node
  // via appendData(), which appends in place rather than re-parsing the whole
  // message the way `innerHTML +=` would.
  //
  // Two independent streams run per round: visible answer text into the preview
  // bubble, and reasoning into a live block inside the thinking panel.
  // ---------------------------------------------------------------------------

  /** rAF when available; a timer fallback keeps this working outside a browser. */
  static scheduleStreamFrame(callback) {
    const schedule =
      typeof requestAnimationFrame === 'function' ? requestAnimationFrame : handler => setTimeout(handler, 16);
    return schedule(callback);
  }
  static cancelStreamFrame(handle) {
    if (handle === null || handle === undefined) return;
    const cancel = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
    cancel(handle);
  }

  /** Keep the transcript pinned to the newest output when auto-scroll is on. */
  static scrollMessagesToBottom(chat) {
    if (!chat.autoScrollToBottom) return;
    const messagesContainer = document.getElementById('chatMessages');
    if (messagesContainer) messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  /**
   * Create (or reuse) the live response bubble for the current request.
   * The bubble is a preview only — the final message is still rendered by the
   * normal path once the round completes.
   */
  static beginStreamingResponse(chat) {
    const messagesContainer = document.getElementById('chatMessages');
    if (!messagesContainer) return;

    // A new round streams its own reasoning. Any block left over from a previous
    // round has already been settled in the DOM, so the handle is simply dropped.
    chat.reasoningStreamState = null;

    if (chat.streamingState?.container?.isConnected) return;

    const streamingId = `streamingResponse_${chat.conversationState.currentRequestId || Date.now()}`;
    document.getElementById(streamingId)?.remove();

    const streamingDiv = document.createElement('div');
    streamingDiv.className = 'message assistant-message streaming-message';
    streamingDiv.id = streamingId;

    const content = document.createElement('div');
    content.className = 'message-content';

    const text = document.createElement('div');
    text.className = 'message-text streaming-text';
    text.setAttribute('data-selectable-text', '');
    text.tabIndex = 0;

    const textNode = document.createTextNode('');
    text.appendChild(textNode);

    const cursor = document.createElement('span');
    cursor.className = 'streaming-cursor';
    text.appendChild(cursor);

    content.appendChild(text);
    streamingDiv.appendChild(content);
    messagesContainer.appendChild(streamingDiv);

    chat.streamingState = {
      container: streamingDiv,
      textNode,
      pending: '',
      frameHandle: null,
      hasContent: false,
      // Inline-reasoning routing state (see routeStreamedToken)
      inReasoningTag: false,
      carry: '',
    };
  }

  /**
   * Route one streamed token to the answer bubble or the reasoning block.
   *
   * Providers split into two camps: those that stream reasoning on a separate
   * channel (handled by onReasoningToken) and those that inline it as
   * <think>…</think> inside the content. Without this split the inline camp
   * streams raw tags into the answer bubble, then has them stripped when the
   * finished message renders — reasoning that never reaches the thinking panel
   * while it is being produced.
   *
   * Tags can straddle token boundaries, so a trailing partial tag is carried
   * over to the next token rather than emitted.
   */
  static appendStreamingToken(chat, ChatManager, token) {
    if (!token || !chat.streamingState) return;

    const state = chat.streamingState;
    let buffer = state.carry + token;
    state.carry = '';

    while (buffer) {
      if (state.inReasoningTag) {
        const close = buffer.match(ChatManager.REASONING_CLOSE_TAG);
        if (!close) {
          buffer = chat.holdPartialTag(buffer, text => chat.appendStreamingReasoningToken(text));
          return;
        }
        if (close.index > 0) chat.appendStreamingReasoningToken(buffer.slice(0, close.index));
        buffer = buffer.slice(close.index + close[0].length);
        state.inReasoningTag = false;
      } else {
        const open = buffer.match(ChatManager.REASONING_OPEN_TAG);
        if (!open) {
          buffer = chat.holdPartialTag(buffer, text => chat.writeStreamingText(text));
          return;
        }
        if (open.index > 0) chat.writeStreamingText(buffer.slice(0, open.index));
        buffer = buffer.slice(open.index + open[0].length);
        state.inReasoningTag = true;
      }
    }
  }

  /**
   * Emit everything in `buffer` except a trailing fragment that could still turn
   * out to be a reasoning tag, which is held for the next token.
   */
  static holdPartialTag(chat, buffer, emit) {
    const cut = chat.findPartialTagStart(buffer);
    if (cut > 0) emit(buffer.slice(0, cut));
    chat.streamingState.carry = buffer.slice(cut);
    return '';
  }

  /**
   * Index where a trailing fragment could still grow into a reasoning tag, or
   * `buffer.length` when nothing needs holding back.
   *
   * Held text is invisible until the next token arrives, so the test is kept
   * narrow: prose like `a < b` or `x <threshold` can never become one of these
   * tags and must not be stalled waiting for a `>` that never comes.
   */
  static findPartialTagStart(ChatManager, buffer) {
    const start = buffer.lastIndexOf('<');
    if (start === -1) return buffer.length;

    const tail = buffer.slice(start).toLowerCase();
    if (tail.includes('>')) return buffer.length; // a complete tag, and not one of ours
    const name = tail.startsWith('</') ? tail.slice(2) : tail.slice(1);
    return ChatManager.REASONING_TAG_NAMES.some(tag => tag.startsWith(name)) ? start : buffer.length;
  }

  /** Buffer answer text and schedule a single coalesced DOM write for this frame. */
  static writeStreamingText(chat, text) {
    if (!text || !chat.streamingState?.textNode) return;

    chat.streamingState.pending += text;
    chat.streamingState.hasContent = true;

    if (chat.streamingState.frameHandle !== null) return;

    chat.streamingState.frameHandle = chat.scheduleStreamFrame(() => {
      chat.flushStreamingTokens();
    });
  }

  /** Write all buffered tokens in one operation. */
  static flushStreamingTokens(chat) {
    const state = chat.streamingState;
    if (!state) return;

    state.frameHandle = null;
    if (!state.pending || !state.textNode) return;

    // appendData mutates the existing text node in place — no markup re-parse.
    state.textNode.appendData(state.pending);
    state.pending = '';

    chat.scrollMessagesToBottom();
  }

  /**
   * Discard streamed text without removing the bubble. Used when a provider
   * stream fails partway and the request is retried, so partial text is not
   * duplicated by the retry.
   */
  static resetStreamingResponse(chat) {
    // A retry regenerates the reasoning too, so the live block goes with it.
    chat.resetStreamingReasoning();

    const state = chat.streamingState;
    if (!state) return;

    chat.cancelStreamFrame(state.frameHandle);
    state.frameHandle = null;

    state.pending = '';
    state.hasContent = false;
    // The retry restarts the response from scratch, so tag routing restarts too.
    state.inReasoningTag = false;
    state.carry = '';
    if (state.textNode) state.textNode.data = '';
  }

  /** Tear down the live bubble; the completed message renders through the normal path. */
  static endStreamingResponse(chat) {
    // Runs from a `finally`, so it is also the stop signal on error and abort:
    // stop the reasoning block animating even when no final render follows.
    chat.settleStreamingReasoning();

    const state = chat.streamingState;
    if (!state) return;

    chat.cancelStreamFrame(state.frameHandle);

    state.container?.remove();
    chat.streamingState = null;
  }

  // ---------------------------------------------------------------------------
  // Live reasoning streaming
  //
  // Reasoning models emit their chain of thought before (and alongside) the
  // answer. It renders into the thinking panel as it arrives, then displayLLMThinking()
  // finalizes the same block once the round resolves — so the reasoning is never
  // rendered twice.
  // ---------------------------------------------------------------------------

  /**
   * Create the live reasoning block on first token. Returns the render state, or
   * null when the thinking panel is hidden or unavailable.
   */
  static beginStreamingReasoning(chat) {
    if (!chat.showThinkingProcess) return null;
    if (chat.reasoningStreamState?.body?.isConnected) return chat.reasoningStreamState;

    // The round's own progress lines create the panel before the request goes
    // out; create it here too so reasoning is never dropped for want of one.
    let thinkingContent = chat.findThinkingContentElement();
    if (!thinkingContent) {
      chat.addThinkingMessage('');
      thinkingContent = chat.findThinkingContentElement();
      if (!thinkingContent) return null;
    }

    const details = document.createElement('details');
    details.className = 'reasoning-stream';
    details.open = true;

    const summary = document.createElement('summary');
    summary.textContent = '💭 Model reasoning';
    details.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'reasoning-stream-body';
    body.style.paddingTop = '8px';
    body.style.fontFamily = 'inherit';
    body.style.fontSize = 'inherit';
    body.style.whiteSpace = 'pre-wrap';

    const textNode = document.createTextNode('');
    body.appendChild(textNode);

    const cursor = document.createElement('span');
    cursor.className = 'streaming-cursor';
    body.appendChild(cursor);

    details.appendChild(body);

    // Inserted directly rather than through updateThinkingMessage: Evolution
    // records the finalized reasoning text once the round resolves, which is
    // more useful than an entry holding a still-empty DOM node.
    const wrapper = chat.appendThinkingStepElement(thinkingContent, details);

    chat.reasoningStreamState = {
      wrapper,
      details,
      body,
      textNode,
      cursor,
      pending: '',
      text: '',
      frameHandle: null,
    };
    return chat.reasoningStreamState;
  }

  /** Buffer a reasoning token and schedule a single coalesced DOM write. */
  static appendStreamingReasoningToken(chat, token) {
    if (!token) return;

    const state = chat.beginStreamingReasoning();
    if (!state) return;

    state.pending += token;
    state.text += token;

    if (state.frameHandle !== null) return;

    state.frameHandle = chat.scheduleStreamFrame(() => {
      chat.flushStreamingReasoningTokens();
    });
  }

  /** Write all buffered reasoning tokens in one operation. */
  static flushStreamingReasoningTokens(chat) {
    const state = chat.reasoningStreamState;
    if (!state) return;

    state.frameHandle = null;
    if (!state.pending || !state.textNode) return;

    state.textNode.appendData(state.pending);
    state.pending = '';

    // The body is height-capped while streaming, so keep its own view on the
    // newest text in addition to scrolling the transcript.
    if (state.body) state.body.scrollTop = state.body.scrollHeight;
    chat.scrollMessagesToBottom();
  }

  /**
   * Discard streamed reasoning entirely. Used when a provider stream fails
   * partway: the retry regenerates the reasoning from scratch, so a partial
   * block must not survive to be appended to.
   */
  static resetStreamingReasoning(chat) {
    const state = chat.reasoningStreamState;
    if (!state) return;

    chat.cancelStreamFrame(state.frameHandle);
    // Remove the whole step, not just the block, so no empty wrapper is left.
    (state.wrapper || state.details).remove();
    chat.reasoningStreamState = null;
  }

  /**
   * Stop the live block animating and commit any buffered text, while keeping
   * the handle so the round's final render can still format it. Safe to call
   * when nothing streamed.
   */
  static settleStreamingReasoning(chat) {
    const state = chat.reasoningStreamState;
    if (!state) return;

    chat.cancelStreamFrame(state.frameHandle);
    state.frameHandle = null;
    chat.flushStreamingReasoningTokens();
    state.cursor?.remove();
    state.cursor = null;
  }

  /**
   * Replace the streamed raw text with the round's formatted reasoning and
   * collapse the block, matching how a non-streamed round renders.
   *
   * @param {string} finalText Normalized reasoning for the round; falls back to
   *   the streamed text when the normalizer produced nothing.
   * @returns {boolean} True when a live block was finalized, so the caller
   *   should not render a second one.
   */
  static finalizeStreamingReasoning(chat, finalText = '') {
    const state = chat.reasoningStreamState;
    if (!state) return false;

    chat.settleStreamingReasoning();
    chat.reasoningStreamState = null;

    const streamedText = state.text.trim();
    if (!streamedText) {
      // Only whitespace arrived — drop the block so an empty one is not shown.
      (state.wrapper || state.details).remove();
      return false;
    }

    const resolvedText = String(finalText || '').trim() || streamedText;
    const formatted = chat.formatThinkingContent(resolvedText);
    state.body.textContent = formatted;
    state.body.style.whiteSpace = 'pre-line';
    state.details.open = false;

    // Recorded here rather than at creation time so the entry holds the
    // reasoning text instead of a DOM node that was still empty.
    chat.addToEvolutionData({
      type: 'thinking_process',
      timestamp: new Date().toISOString(),
      content: formatted,
      visible: true,
      metadata: {
        source: 'ai_thinking',
        requestId: chat.conversationState.currentRequestId,
        step: 'model_reasoning',
      },
    });

    return true;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = StreamingMessageView;
} else {
  window.StreamingMessageView = StreamingMessageView;
}
