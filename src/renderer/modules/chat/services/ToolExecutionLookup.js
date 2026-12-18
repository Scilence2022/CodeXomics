class ToolExecutionLookup {
  static cloneToolParameters(parameters = {}) {
    if (!parameters || typeof parameters !== 'object') return {};
    try {
      return JSON.parse(JSON.stringify(parameters));
    } catch (error) {
      console.warn('[ChatManager] Failed to clone tool parameters, using shallow copy:', error);
      return { ...parameters };
    }
  }
  static normalizeToolParams(chat, toolName, parameters = {}) {
    const normalized = chat.normalizeParams(parameters);

    if (toolName === 'list_available_tools') {
      if (normalized.category === null) delete normalized.category;
      if (normalized.format === 'summary') delete normalized.format;
      if (normalized.include_details === false) delete normalized.include_details;
    }

    if (toolName === 'create_genome_tab' && normalized.showFileDialog === false) {
      delete normalized.showFileDialog;
    }

    if (toolName === 'download_internet_file') {
      // Explicit defaults identify the same download. Preserve other paths
      // and names so a correction or a second destination can still run.
      if (normalized.destinationPath === '.' || normalized.destinationPath === './') {
        delete normalized.destinationPath;
      }
      if (normalized.filename && URL.canParse(normalized.url)) {
        const basename = new URL(normalized.url).pathname.split('/').filter(Boolean).pop();
        if (normalized.filename === basename) delete normalized.filename;
      }
    }

    if (toolName === 'view_markdown_file') {
      // A different caption does not open a different document.
      delete normalized.title;
    }

    if (toolName === 'design_primers') {
      const hasResolvedTarget =
        normalized.geneName ||
        (normalized.chromosome && (normalized.start !== undefined || normalized.end !== undefined));
      if (hasResolvedTarget) {
        delete normalized.targetSequence;
        delete normalized.targetMetadata;
      }
    }

    if (toolName === 'find_primer_binding_sites') {
      const hasTemplateContext = normalized.chromosome || normalized.sequence || normalized.primerSequence;
      if (hasTemplateContext) {
        delete normalized.templateSequence;
      }
    }

    return normalized;
  }
  static getToolExecutionKey(chat, toolName, parameters = {}) {
    return `${toolName}:${JSON.stringify(chat.normalizeToolParams(toolName, parameters))}`;
  }
  static getRequestedToolExecutionLimit(chat, originalMessage, tool) {
    if (!tool || !tool.tool_name) return 1;

    let maximumRequestedExecutions = 20;
    if (tool.tool_name === 'open_new_view') {
      const chatboxSettings = chat.configManager?.get('chatboxSettings', {}) || {};
      if (chatboxSettings.enableRepeatedOpenNewView === false) {
        return 1;
      }
      const configuredLimit = Number(chatboxSettings.maxRepeatedOpenNewViewCalls);
      if (Number.isFinite(configuredLimit)) {
        maximumRequestedExecutions = Math.max(1, Math.min(Math.trunc(configuredLimit), 20));
      }
    }

    const requestPlan = chat.getSequentialActionRequirements(originalMessage);
    if (requestPlan.actionableClauseCount > 0) {
      const matchingRequirements = requestPlan.requirements.filter(requirement =>
        requirement.matcher(tool.tool_name, { tool: tool.tool_name, parameters: tool.parameters || {} })
      );
      if (matchingRequirements.length === 0) return 1;
      const requestedCount = matchingRequirements.reduce(
        (total, requirement) => total + Math.max(1, Number(requirement.count) || 1),
        0
      );
      return Math.min(requestedCount, maximumRequestedExecutions);
    }

    const message = String(originalMessage || '').toLowerCase();
    const numberWords = {
      once: 1,
      one: 1,
      twice: 2,
      two: 2,
      thrice: 3,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
    };

    const numericMatch = message.match(/\b(\d{1,2})\s*(?:x|times?|rounds?|steps?)\b/);
    if (numericMatch) {
      return Math.max(1, Math.min(parseInt(numericMatch[1], 10), maximumRequestedExecutions));
    }

    const repeatNounsByTool = {
      open_new_view: '(?:(?:new|additional|analysis|browser)\\s+)*views?',
    };
    const repeatNoun = repeatNounsByTool[tool.tool_name];
    if (repeatNoun) {
      const nounNumericMatch = message.match(new RegExp(`\\b(\\d{1,2})\\s+${repeatNoun}\\b`));
      if (nounNumericMatch) {
        return Math.max(1, Math.min(parseInt(nounNumericMatch[1], 10), maximumRequestedExecutions));
      }
    }

    for (const [word, count] of Object.entries(numberWords)) {
      const pattern =
        word === 'once' || word === 'twice' || word === 'thrice'
          ? new RegExp(`\\b${word}\\b`)
          : new RegExp(`\\b${word}\\s+(?:times?|rounds?|steps?)\\b`);
      if (pattern.test(message)) {
        return Math.min(count, maximumRequestedExecutions);
      }

      if (repeatNoun && new RegExp(`\\b${word}\\s+${repeatNoun}\\b`).test(message)) {
        return Math.min(count, maximumRequestedExecutions);
      }
    }

    return 1;
  }
  static normalizeParams(params) {
    const utils =
      typeof module !== 'undefined' && module.exports ? require('../../ParameterUtils') : window.ParameterUtils;
    return utils.normalizeParams(params);
  }
  static areParametersEqual(chat, params1, params2) {
    if (!params1 && !params2) return true;
    if (!params1 || !params2) return false;
    try {
      const norm1 = chat.normalizeParams(typeof params1 === 'string' ? JSON.parse(params1) : params1);
      const norm2 = chat.normalizeParams(typeof params2 === 'string' ? JSON.parse(params2) : params2);
      return JSON.stringify(norm1) === JSON.stringify(norm2);
    } catch (e) {
      return false;
    }
  }
  static areToolParametersEqual(chat, toolName, params1, params2) {
    if (!params1 && !params2) return true;
    if (!params1 || !params2) return false;
    try {
      const norm1 = chat.normalizeToolParams(toolName, typeof params1 === 'string' ? JSON.parse(params1) : params1);
      const norm2 = chat.normalizeToolParams(toolName, typeof params2 === 'string' ? JSON.parse(params2) : params2);
      return JSON.stringify(norm1) === JSON.stringify(norm2);
    } catch (e) {
      return false;
    }
  }
  static extractParametersFromExecutionMessage(content) {
    const marker = 'with parameters:';
    const markerIdx = content.indexOf(marker);
    if (markerIdx === -1) return null;

    const jsonStart = content.indexOf('{', markerIdx + marker.length);
    if (jsonStart === -1) return null;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = jsonStart; i < content.length; i++) {
      const char = content[i];

      if (escaped) {
        escaped = false;
        continue;
      }

      if (char === '\\') {
        escaped = true;
        continue;
      }

      if (char === '"') {
        inString = !inString;
        continue;
      }

      if (inString) continue;

      if (char === '{') {
        depth++;
      } else if (char === '}') {
        depth--;
        if (depth === 0) {
          return content.substring(jsonStart, i + 1);
        }
      }
    }

    return null;
  }

  /**
   * Split one execution-feedback message into a record per tool it reports on.
   *
   * A round that runs several tools joins every outcome into a single feedback
   * message, so reading only the first "with parameters:" block attributes those
   * parameters to every tool named in the message. Every tool after the first
   * then looks like it was never run, and the repeat guards let the model call it
   * again on each subsequent round.
   */
  static parseToolExecutionFeedbackEntries(chat, content) {
    if (typeof content !== 'string' || !content) {
      return [];
    }

    const entries = [];
    const headerPattern = /([A-Za-z_][A-Za-z0-9_]*) executed( successfully)?/g;
    const marker = ' with parameters:';
    let match;

    while ((match = headerPattern.exec(content)) !== null) {
      const entry = {
        toolName: match[1],
        success: Boolean(match[2]),
        parametersText: null,
      };

      if (content.startsWith(marker, headerPattern.lastIndex)) {
        const tail = content.slice(headerPattern.lastIndex);
        const parametersText = chat.extractParametersFromExecutionMessage(tail);
        if (parametersText) {
          entry.parametersText = parametersText;
          // Resume scanning after this tool's parameters so the next header match
          // belongs to the next tool rather than to text inside these parameters.
          headerPattern.lastIndex += tail.indexOf(parametersText) + parametersText.length;
        }
      }

      entries.push(entry);
    }

    return entries;
  }

  /**
   * Check whether a feedback entry's parameters describe the same call as a tool key
   */
  static doesFeedbackEntryMatchParameters(chat, toolName, parsedKeyParams, paramsStr, entry) {
    if (!entry.parametersText) {
      return false;
    }

    try {
      const parsedEntryParams = JSON.parse(entry.parametersText);
      if (parsedKeyParams) {
        return chat.areToolParametersEqual(toolName, parsedKeyParams, parsedEntryParams);
      }
    } catch (e) {}

    return entry.parametersText === paramsStr;
  }

  /**
   * Check if a tool with specific parameters was executed successfully in conversation history
   */
  static wasToolExecutedSuccessfully(chat, toolKey, conversationHistory) {
    // Look for legacy system feedback and provider-portable protocol feedback.
    const [toolName, ...paramsParts] = toolKey.split(':');
    const paramsStr = paramsParts.join(':');
    let parsedKeyParams = null;
    try {
      parsedKeyParams = JSON.parse(paramsStr);
    } catch (e) {}

    for (const msg of conversationHistory) {
      // Structured records are authoritative: they survive the native `tool`
      // role and cannot be forged by tool output that quotes the prose phrase.
      const executions = chat.getMessageToolExecutions(msg);
      if (executions) {
        const matched = executions.some(
          execution =>
            execution.success &&
            execution.tool === toolName &&
            chat.areParametersEqual(execution.parameters, parsedKeyParams)
        );
        if (matched) {
          console.log(`🔍 Found structured successful execution record for: ${toolName}`);
          return true;
        }
        continue;
      }

      const isExecutionFeedback = msg.role === 'system' || msg.__codexomicsToolFeedback === true;
      if (!isExecutionFeedback || !msg.content || !msg.content.includes(`${toolName} executed successfully`)) {
        continue;
      }

      if (!msg.content.includes('with parameters:')) {
        // Legacy support: if message doesn't have the "with parameters" part,
        // we fall back to name-only match to be safe
        console.log(`🔍 Found legacy successful execution record for: ${toolName}`);
        return true;
      }

      const matched = chat
        .parseToolExecutionFeedbackEntries(msg.content)
        .some(
          entry =>
            entry.success &&
            entry.toolName === toolName &&
            chat.doesFeedbackEntryMatchParameters(toolName, parsedKeyParams, paramsStr, entry)
        );

      if (matched) {
        console.log(`🔍 Found successful execution record for: ${toolName} with matching parameters (robust check)`);
        return true;
      }
    }
    return false;
  }

  /**
   * Find recent execution of a tool within a time window
   */
  static findRecentExecution(chat, toolName, conversationHistory, timeWindowMs = 5000) {
    const now = Date.now();

    // Look through conversation history for recent executions
    for (let i = conversationHistory.length - 1; i >= 0; i--) {
      const msg = conversationHistory[i];

      // Check the structured ledger first, then legacy system feedback and the
      // provider-portable prose envelope.
      const executions = chat.getMessageToolExecutions(msg);
      if (executions?.some(execution => execution.success && execution.tool === toolName)) {
        const estimatedTimestamp = now - (conversationHistory.length - 1 - i) * 1000;
        if (now - estimatedTimestamp < timeWindowMs) {
          console.log(`🔍 Found recent execution of ${toolName} within ${timeWindowMs}ms window`);
          return { toolName, timestamp: estimatedTimestamp, messageIndex: i };
        }
      }

      const isExecutionFeedback = msg.role === 'system' || msg.__codexomicsToolFeedback === true;
      if (isExecutionFeedback && msg.content) {
        if (msg.content.includes(`${toolName} executed successfully`)) {
          // Estimate message timestamp (conversations are usually recent)
          const estimatedTimestamp = now - (conversationHistory.length - 1 - i) * 1000;

          if (now - estimatedTimestamp < timeWindowMs) {
            console.log(`🔍 Found recent execution of ${toolName} within ${timeWindowMs}ms window`);
            return {
              toolName,
              timestamp: estimatedTimestamp,
              messageIndex: i,
            };
          }
        }
      }

      // Check assistant messages for tool calls
      if (msg.role === 'assistant' && msg.content) {
        try {
          // Try to parse as single tool call
          const parsed = JSON.parse(msg.content);
          if (parsed.tool_name === toolName) {
            const estimatedTimestamp = now - (conversationHistory.length - 1 - i) * 1000;

            if (now - estimatedTimestamp < timeWindowMs) {
              console.log(`🔍 Found recent tool call of ${toolName} within ${timeWindowMs}ms window`);
              return {
                toolName,
                timestamp: estimatedTimestamp,
                messageIndex: i,
                parameters: parsed.parameters,
              };
            }
          }
        } catch (e) {
          // Try to parse as multiple tool calls
          try {
            const multipleToolCalls = chat.parseMultipleToolCalls(msg.content);
            const matchingTool = multipleToolCalls.find(t => t.tool_name === toolName);
            if (matchingTool) {
              const estimatedTimestamp = now - (conversationHistory.length - 1 - i) * 1000;

              if (now - estimatedTimestamp < timeWindowMs) {
                return {
                  toolName,
                  timestamp: estimatedTimestamp,
                  messageIndex: i,
                  parameters: matchingTool.parameters,
                };
              }
            }
          } catch (e2) {
            // Not a tool call, continue
          }
        }
      }
    }

    return null;
  }

  /**
   * Count how many times a tool with specific parameters has been executed
   */
  static getToolExecutionCount(chat, toolKey, conversationHistory) {
    const [toolName, ...paramsParts] = toolKey.split(':');
    const paramsStr = paramsParts.join(':');
    let parsedKeyParams = null;
    try {
      parsedKeyParams = JSON.parse(paramsStr);
    } catch (e) {}
    let count = 0;

    for (const msg of conversationHistory) {
      const executions = chat.getMessageToolExecutions(msg);
      if (executions) {
        count += executions.filter(
          execution =>
            execution.success &&
            execution.tool === toolName &&
            chat.areParametersEqual(execution.parameters, parsedKeyParams)
        ).length;
        continue;
      }

      const isExecutionFeedback = msg.role === 'system' || msg.__codexomicsToolFeedback === true;
      if (!isExecutionFeedback || !msg.content || !msg.content.includes(`${toolName} executed successfully`)) {
        continue;
      }

      if (!msg.content.includes('with parameters:')) {
        // Legacy support
        count++;
        continue;
      }

      count += chat
        .parseToolExecutionFeedbackEntries(msg.content)
        .filter(
          entry =>
            entry.success &&
            entry.toolName === toolName &&
            chat.doesFeedbackEntryMatchParameters(toolName, parsedKeyParams, paramsStr, entry)
        ).length;
    }
    return count;
  }

  /**
   * Count how many times a tool name has been executed (any parameters)
   */
  static getToolExecutionCountByName(chat, toolName, conversationHistory) {
    let count = 0;
    for (const msg of conversationHistory) {
      const executions = chat.getMessageToolExecutions(msg);
      if (executions) {
        count += executions.filter(execution => execution.success && execution.tool === toolName).length;
        continue;
      }
      const isExecutionFeedback = msg.role === 'system' || msg.__codexomicsToolFeedback === true;
      if (isExecutionFeedback && msg.content && msg.content.includes(`${toolName} executed successfully`)) {
        count++;
      }
    }
    return count;
  }

  /**
   * Find existing execution of a tool with specific parameters
   */
  static findExistingExecution(chat, toolKey, conversationHistory) {
    const [toolName, ...paramsParts] = toolKey.split(':');
    const paramsStr = paramsParts.join(':');
    let parsedKeyParams = null;
    try {
      parsedKeyParams = JSON.parse(paramsStr);
    } catch (e) {}

    for (const msg of conversationHistory) {
      const executions = chat.getMessageToolExecutions(msg);
      if (executions) {
        const execution = executions.find(
          candidate => candidate.tool === toolName && chat.areParametersEqual(candidate.parameters, parsedKeyParams)
        );
        if (execution) {
          return { success: execution.success, timestamp: new Date().toISOString() };
        }
        continue;
      }

      const isExecutionFeedback = msg.role === 'system' || msg.__codexomicsToolFeedback === true;
      if (!isExecutionFeedback || !msg.content || !msg.content.includes(`${toolName} executed`)) {
        continue;
      }

      if (!msg.content.includes('with parameters:')) {
        return {
          success: msg.content.includes('successfully'),
          timestamp: new Date().toISOString(), // Approximate
        };
      }

      // Read the outcome off this tool's own entry: a multi-tool round reports
      // every tool in one message, so "successfully" anywhere in it says nothing
      // about the tool being looked up.
      const entry = chat
        .parseToolExecutionFeedbackEntries(msg.content)
        .find(
          candidate =>
            candidate.toolName === toolName &&
            chat.doesFeedbackEntryMatchParameters(toolName, parsedKeyParams, paramsStr, candidate)
        );

      if (entry) {
        return {
          success: entry.success,
          timestamp: new Date().toISOString(),
        };
      }
    }
    return null;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolExecutionLookup;
} else {
  window.ToolExecutionLookup = ToolExecutionLookup;
}
