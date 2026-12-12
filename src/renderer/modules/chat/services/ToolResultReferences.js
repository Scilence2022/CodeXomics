class ToolResultReferences {
  static addToolResultsToReferenceContext(referenceContext, toolResults) {
    if (!Array.isArray(referenceContext) || !Array.isArray(toolResults)) {
      return;
    }

    for (const result of toolResults) {
      if (result && result.success && !referenceContext.includes(result)) {
        referenceContext.push(result);
      }
    }
  }
  static toolParametersContainReferences(chat, parameters) {
    if (parameters === null || parameters === undefined) {
      return false;
    }

    if (typeof parameters === 'string') {
      return chat.extractToolReferenceExpressions(parameters).length > 0;
    }

    if (Array.isArray(parameters)) {
      return parameters.some(value => chat.toolParametersContainReferences(value));
    }

    if (typeof parameters === 'object') {
      return Object.values(parameters).some(value => chat.toolParametersContainReferences(value));
    }

    return false;
  }
  static resolveToolParameterReferences(chat, parameters, referenceToolResults = []) {
    if (parameters === null || parameters === undefined) {
      return parameters;
    }

    if (typeof parameters === 'string') {
      return chat.resolveToolReferenceString(parameters, referenceToolResults);
    }

    if (Array.isArray(parameters)) {
      return parameters.map(value => chat.resolveToolParameterReferences(value, referenceToolResults));
    }

    if (typeof parameters === 'object') {
      const resolved = {};
      for (const [key, value] of Object.entries(parameters)) {
        resolved[key] = chat.resolveToolParameterReferences(value, referenceToolResults);
      }
      return resolved;
    }

    return parameters;
  }
  static resolveToolReferenceString(chat, value, referenceToolResults = []) {
    const references = chat.extractToolReferenceExpressions(value);
    if (references.length === 0) {
      return value;
    }

    const trimmed = value.trim();
    const fullReference = chat.extractWholeToolReferenceExpression(trimmed);
    if (fullReference) {
      return chat.resolveToolReferenceExpression(fullReference, referenceToolResults);
    }

    return value.replace(chat.getToolReferencePattern(), (match, doubleBracedReference, singleBracedReference) => {
      const reference = doubleBracedReference || singleBracedReference;
      const resolved = chat.resolveToolReferenceExpression(reference, referenceToolResults);
      if (resolved === null || resolved === undefined) {
        return '';
      }
      if (typeof resolved === 'object') {
        return JSON.stringify(resolved);
      }
      return String(resolved);
    });
  }
  static extractToolReferenceExpressions(chat, value) {
    if (typeof value !== 'string') {
      return [];
    }

    const references = [];
    const pattern = chat.getToolReferencePattern();
    let match;
    while ((match = pattern.exec(value)) !== null) {
      references.push(match[1] || match[2]);
    }
    return references;
  }
  static extractWholeToolReferenceExpression(value) {
    if (typeof value !== 'string') {
      return null;
    }

    const wholeReference = value.match(
      /^\{\{\s*([A-Za-z][\w.-]*(?:\[[^\]]+\])?(?:\.[A-Za-z_$][\w$-]*(?:\[[^\]]+\])?)*)\s*\}\}$/
    );
    if (wholeReference) {
      return wholeReference[1];
    }

    const singleBraceReference = value.match(
      /^\{\s*([A-Za-z][\w.-]*(?:\[[^\]]+\])?(?:\.[A-Za-z_$][\w$-]*(?:\[[^\]]+\])?)*)\s*\}$/
    );
    return singleBraceReference ? singleBraceReference[1] : null;
  }
  static getToolReferencePattern() {
    return /\{\{\s*([A-Za-z][\w.-]*(?:\[[^\]]+\])?(?:\.[A-Za-z_$][\w$-]*(?:\[[^\]]+\])?)*)\s*\}\}|\{\s*([A-Za-z][\w.-]*(?:\[[^\]]+\])?(?:\.[A-Za-z_$][\w$-]*(?:\[[^\]]+\])?)*)\s*\}/g;
  }
  static resolveToolReferenceExpression(chat, referenceExpression, referenceToolResults = []) {
    const reference = String(referenceExpression || '').trim();
    const match = chat.findToolResultForReference(reference, referenceToolResults);
    if (!match) {
      throw new Error(`Unresolved tool result reference: {${reference}}`);
    }

    const { toolResult, resultPath } = match;
    const resultData = Object.prototype.hasOwnProperty.call(toolResult, 'result') ? toolResult.result : toolResult;
    if (!resultPath) {
      return resultData;
    }

    const directValue = chat.getValueByReferencePath(resultData, resultPath);
    if (directValue !== undefined) {
      return directValue;
    }

    const wrapperValue = chat.getValueByReferencePath(toolResult, resultPath);
    if (wrapperValue !== undefined) {
      return wrapperValue;
    }

    throw new Error(`Unresolved tool result reference path: {${reference}}`);
  }
  static findToolResultForReference(reference, referenceToolResults = []) {
    if (!Array.isArray(referenceToolResults) || referenceToolResults.length === 0) {
      return null;
    }

    const successfulResults = referenceToolResults.filter(result => result && result.success !== false && result.tool);
    let bestMatch = null;

    for (let index = successfulResults.length - 1; index >= 0; index--) {
      const result = successfulResults[index];
      const toolName = result.tool;
      if (reference === toolName || reference.startsWith(`${toolName}.`)) {
        if (!bestMatch || toolName.length > bestMatch.toolResult.tool.length) {
          bestMatch = {
            toolResult: result,
            resultPath: reference === toolName ? '' : reference.substring(toolName.length + 1),
          };
        }
      }
    }

    return bestMatch;
  }
  static getValueByReferencePath(chat, source, pathExpression) {
    if (!pathExpression) {
      return source;
    }

    if (source === null || source === undefined) {
      return undefined;
    }

    const tokens = chat.parseReferencePath(pathExpression);
    let current = source;
    for (const token of tokens) {
      if (current === null || current === undefined) {
        return undefined;
      }
      current = current[token];
    }

    return current;
  }
  static parseReferencePath(pathExpression) {
    const tokens = [];
    const pattern = /([A-Za-z_$][\w$-]*)|\[([^\]]+)\]/g;
    let match;
    while ((match = pattern.exec(pathExpression)) !== null) {
      if (match[1] !== undefined) {
        tokens.push(match[1]);
      } else if (match[2] !== undefined) {
        const rawIndex = match[2].trim().replace(/^['"]|['"]$/g, '');
        const numericIndex = Number(rawIndex);
        tokens.push(Number.isInteger(numericIndex) && String(numericIndex) === rawIndex ? numericIndex : rawIndex);
      }
    }
    return tokens;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolResultReferences;
} else {
  window.ToolResultReferences = ToolResultReferences;
}
