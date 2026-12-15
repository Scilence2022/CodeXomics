class ChatActivityPanel {
  // ---------------------------------------------------------------------------
  // Activity panel
  //
  // One panel per request, holding a collapsible group per round. Steps land in
  // the round group that is currently open, so the panel reads as a short list
  // of rounds rather than one flat wall of progress lines. The panel collapses
  // to a single summary line when the request finishes.
  // ---------------------------------------------------------------------------

  /** Resolve the activity panel for this request, or the newest one on screen. */
  static findActivityPanelElement(chat) {
    const requestId = chat.conversationState?.currentRequestId;
    if (requestId) {
      const scoped = document.getElementById(`thinkingProcess_${requestId}`);
      if (scoped) return scoped;
    }

    // No request id to scope by: the benchmark runner calls sendToLLM() without
    // going through startConversation(), so currentRequestId stays null for the
    // whole run. Fall back to the panel we last opened, then to the newest one
    // in the transcript — never the oldest. Resolving with querySelector() sent
    // every step to the first panel in the chat while addThinkingMessage() kept
    // appending new panels at the bottom, so the log read out of order.
    if (chat.activityPanelElement?.isConnected) return chat.activityPanelElement;

    const live = document.querySelectorAll('.thinking-process:not(.thinking-completed)');
    if (live.length) return live[live.length - 1];

    const all = document.querySelectorAll('.thinking-process');
    return all.length ? all[all.length - 1] : null;
  }

  /**
   * Resolve the container the next step should be appended to: the open round
   * group when there is one, otherwise the panel body (pre-round preamble).
   * Returns null when no panel exists yet.
   */
  static findThinkingContentElement(chat) {
    const roundBody = chat.activityRoundState?.body;
    if (roundBody?.isConnected) return roundBody;
    return chat.findActivityPanelElement()?.querySelector('.thinking-content') || null;
  }

  /** Wire the header so clicking (or Enter/Space on) it collapses the panel. */
  static bindActivityHeaderToggle(chat, panel) {
    const header = panel?.querySelector('.thinking-header');
    if (!header || header.dataset.activityToggleBound === 'true') return;
    header.dataset.activityToggleBound = 'true';

    const toggle = () => {
      const collapsed = !panel.classList.contains('activity-collapsed');
      chat.setActivityPanelCollapsed(panel, collapsed);
      // A manual toggle on a finished panel is a standing preference: the next
      // request's panel opens the same way instead of snapping back.
      if (panel.classList.contains('thinking-completed')) {
        chat.activityAutoCollapse = collapsed;
        chat.chatBoxSettingsManager?.setSetting?.('activityAutoCollapse', collapsed);
      }
    };

    header.addEventListener('click', toggle);
    header.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      toggle();
    });
  }

  /** Collapse or expand a panel, keeping the chevron and ARIA state in step. */
  static setActivityPanelCollapsed(panel, collapsed) {
    if (!panel) return;
    panel.classList.toggle('activity-collapsed', collapsed);

    const header = panel.querySelector('.thinking-header');
    header?.setAttribute('aria-expanded', String(!collapsed));

    const chevron = panel.querySelector('.activity-chevron');
    chevron?.classList.toggle('fa-chevron-down', !collapsed);
    chevron?.classList.toggle('fa-chevron-right', collapsed);
  }

  /** Format a duration the way the panel summaries want it: 940ms, 12.4s, 2m 05s. */
  static formatActivityDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    if (ms < 1000) return `${Math.round(ms)}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    // Round to whole seconds first, then split. Splitting before rounding lets a
    // remainder above 59.5s round up to "60s" and print as "1m 60s".
    const totalSeconds = Math.round(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  }

  /**
   * Open a collapsible group for a round. Closes the previous one first, so at
   * most one round is open at a time and finished rounds sit collapsed above.
   */
  static beginActivityRound(chat, round, maxRounds) {
    if (!chat.showThinkingProcess) return null;
    chat.closeActivityRound();

    // The preamble normally creates the panel before round 1; create it here
    // too so a round is never dropped for want of one.
    let panelBody = chat.findActivityPanelElement()?.querySelector('.thinking-content');
    if (!panelBody) {
      chat.addThinkingMessage('');
      panelBody = chat.findActivityPanelElement()?.querySelector('.thinking-content');
      if (!panelBody) return null;
    }

    const details = document.createElement('details');
    details.className = 'activity-round';
    details.open = true;

    const summary = document.createElement('summary');
    summary.className = 'activity-round-summary';
    summary.textContent = `Round ${round}/${maxRounds}`;
    details.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'activity-round-body';
    details.appendChild(body);

    panelBody.appendChild(details);

    if (chat.activityTotals) chat.activityTotals.rounds = round;

    chat.activityRoundState = {
      details,
      summary,
      body,
      round,
      maxRounds,
      startedAt: Date.now(),
      tools: [],
      failures: 0,
    };
    return chat.activityRoundState;
  }

  /** Record the tools a round is about to run, for its collapsed summary. */
  static noteActivityRoundTools(chat, toolNames) {
    const state = chat.activityRoundState;
    if (!state || !Array.isArray(toolNames)) return;
    for (const name of toolNames) {
      if (name) state.tools.push(name);
    }
    if (chat.activityTotals) chat.activityTotals.tools += toolNames.filter(Boolean).length;
  }

  /** Record how a round's tool batch resolved. */
  static noteActivityRoundOutcome(chat, successCount, failureCount) {
    const state = chat.activityRoundState;
    const failures = Number(failureCount) || 0;
    if (state) state.failures += failures;
    if (chat.activityTotals) chat.activityTotals.failures += failures;
  }

  /**
   * Collapse the open round into a one-line summary. Rounds that had a failing
   * tool stay open — that is the one case where hiding the detail is wrong.
   */
  static closeActivityRound(chat) {
    const state = chat.activityRoundState;
    chat.activityRoundState = null;
    if (!state?.details?.isConnected) return;

    const parts = [`Round ${state.round}`];
    if (state.tools.length) {
      const shown = state.tools.slice(0, 3).join(', ');
      parts.push(state.tools.length > 3 ? `${shown} +${state.tools.length - 3} more` : shown);
    } else {
      parts.push('no tools');
    }
    if (state.failures > 0) parts.push(`${state.failures} failed ❌`);
    else if (state.tools.length) parts.push('✅');

    const elapsed = chat.formatActivityDuration(Date.now() - state.startedAt);
    if (elapsed) parts.push(elapsed);

    state.summary.textContent = parts.join(' · ');
    state.details.classList.toggle('activity-round-failed', state.failures > 0);
    state.details.open = state.failures > 0;
  }

  /**
   * Update the thinking-process message
   */
  static updateThinkingMessage(chat, message, options = {}) {
    // `verbose` steps are transport-level narration — sending, receiving,
    // history size, parameter-key echoes. They stay out of the panel at the
    // compact detail level, but are still recorded below, so Evolution export
    // and the settings toggle both see the complete trace either way.
    const isVerboseStep = options.verbose === true;

    // Add to Evolution data first (regardless of visibility)
    chat.addToEvolutionData({
      type: 'thinking_process',
      timestamp: new Date().toISOString(),
      content: message,
      visible: chat.showThinkingProcess && !(isVerboseStep && chat.activityDetailLevel === 'compact'),
      metadata: {
        source: 'ai_thinking',
        requestId: chat.conversationState.currentRequestId,
        step: 'update_thinking',
        verbose: isVerboseStep,
      },
    });

    // Check whether thinking-process display is enabled
    if (!chat.showThinkingProcess) {
      return;
    }

    if (isVerboseStep && chat.activityDetailLevel === 'compact') {
      return;
    }

    const thinkingContent = chat.findThinkingContentElement();
    if (thinkingContent) {
      if (message instanceof HTMLElement) {
        chat.appendThinkingStepElement(thinkingContent, message);
      } else {
        // Parse only the new fragment and append it, rather than
        // `innerHTML +=`, which re-serializes and re-parses the entire
        // accumulated thinking log on every step — quadratic over a round
        // that appends dozens of times.
        //
        // Parsing into a detached holder keeps the previous security
        // behaviour: script elements created by innerHTML never execute, and
        // moving those nodes does not re-enable them.
        const holder = document.createElement('div');
        holder.innerHTML =
          '\n' +
          (thinkingContent.closest('[data-workspace-benchmark]')
            ? window.SanitizeService.sanitizeChatActivity(message)
            : message);
        while (holder.firstChild) {
          thinkingContent.appendChild(holder.firstChild);
        }
      }
    } else {
      chat.addThinkingMessage(message);
    }

    // Decide whether to auto-scroll based on the settings
    const messagesContainer = document.getElementById('chatMessages');
    if (chat.autoScrollToBottom && messagesContainer) {
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
  }

  /** Append a pre-built element to the thinking log as its own step. */
  static appendThinkingStepElement(thinkingContent, element) {
    const wrapper = document.createElement('div');
    wrapper.className = 'thinking-step-dom';
    wrapper.style.marginTop = '8px';
    wrapper.style.marginBottom = '8px';
    wrapper.appendChild(element);
    thinkingContent.appendChild(wrapper);
    return wrapper;
  }

  /**
   * Show the LLM's thinking process
   */
  static displayLLMThinking(chat, response, normalizedReasoning = '', normalizedToolCalls = null) {
    const responseText = typeof response === 'string' ? response : String(response?.content || '');
    // Check whether the response contains thinking tags
    const thinkingMatch = responseText.match(/<think>([\s\S]*?)<\/think>/);
    const thinkingContent = String(normalizedReasoning || thinkingMatch?.[1] || '').trim();

    // Reasoning that streamed live is already on screen: finalize that block in
    // place rather than appending a duplicate. Runs unconditionally so a live
    // block is always closed out, even when the round yielded no final reasoning.
    const finalizedLiveReasoning = chat.finalizeStreamingReasoning(thinkingContent);

    if (thinkingContent && !finalizedLiveReasoning) {
      // Format the thinking content to make it more readable
      const formattedThinking = chat.formatThinkingContent(thinkingContent);

      // Render as a collapsible block using standard HTML details/summary
      const detailsHtml = `
<details>
  <summary>💭 Model reasoning</summary>
  <div style="padding-top: 8px; font-family: inherit; font-size: inherit; white-space: pre-line;">${formattedThinking}</div>
</details>
      `.trim();
      chat.updateThinkingMessage(detailsHtml);
    }

    // Check for tool calls and show the parameter-extraction process
    const detectedTools = Array.isArray(normalizedToolCalls)
      ? normalizedToolCalls
      : chat.parseMultipleToolCalls(response);
    if (detectedTools.length > 0) {
      chat.updateThinkingMessage(`🔧 Analyzing tool call structure...`, { verbose: true });

      // Extract and display parameter information
      try {
        const toolCall = detectedTools[0];
        if (toolCall) {
          const paramCount = Object.keys(toolCall.parameters || {}).length;
          chat.updateThinkingMessage(`&nbsp;&nbsp;✅ Tool identified: <strong>${toolCall.tool_name}</strong>`, {
            verbose: true,
          });
          chat.updateThinkingMessage(`&nbsp;&nbsp;📊 Parameters extracted: ${paramCount} parameter(s)`, {
            verbose: true,
          });

          // Display parameter details
          if (paramCount > 0) {
            const paramKeys = Object.keys(toolCall.parameters);
            chat.updateThinkingMessage(`&nbsp;&nbsp;🔑 Keys: ${paramKeys.join(', ')}`, { verbose: true });
          }
        }
      } catch (e) {
        console.warn('Error analyzing tool call:', e);
      }
    } else if (responseText.length > 0) {
      // No tool call - this is a conversational response
      chat.updateThinkingMessage(`💬 Conversational response generated`, { verbose: true });
      if (responseText.length > 100) {
        chat.updateThinkingMessage(`&nbsp;&nbsp;📝 Response preview: "${responseText.substring(0, 100)}..."`, {
          verbose: true,
        });
      }
    }
  }

  /**
   * Format the thinking content to make it more readable
   */
  static formatThinkingContent(thinkingContent) {
    // Clean up and format the thinking content
    let formatted = thinkingContent
      .replace(/\n\s*\n/g, '\n') // remove extra blank lines
      .trim();

    // If the content is long, apply appropriate line wrapping
    if (formatted.length > 200) {
      // Add a line break after periods, question marks, and exclamation marks (if not already followed by one)
      formatted = formatted.replace(/([.!?])\s+(?=[A-Z])/g, '$1\n\n');
    }

    // Ensure the content ends with appropriate formatting
    if (!formatted.endsWith('.') && !formatted.endsWith('!') && !formatted.endsWith('?')) {
      formatted += '...';
    }

    return formatted;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatActivityPanel;
} else {
  window.ChatActivityPanel = ChatActivityPanel;
}
