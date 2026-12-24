/** Canonical execution settings for the ChatBox agent loop.
 * llm.* is authoritative; chatboxSettings is accepted only as legacy input.
 * This module normalizes restored/imported settings as well as live UI inputs.
 */
class AgentExecutionSettings {
  static fields = Object.freeze({
    responseTimeout: { key: 'requestTimeoutMs', default: 180000, min: 5000, max: 600000, step: 1000 },
    functionCallRounds: { key: 'functionCallRounds', default: 10, min: 1, max: 100 },
    enableEarlyCompletion: { key: 'enableEarlyCompletion', default: true },
    maxTotalToolCalls: { key: 'maxTotalToolCalls', default: 200, min: 1, max: 2000 },
    maxSameToolDifferentParams: { key: 'maxSameToolDifferentParams', default: 20, min: 1, max: 100 },
    maxSameToolIdenticalParams: { key: 'maxSameToolIdenticalParams', default: 2, min: 1, max: 100 },
    maxFailedToolAttempts: { key: 'maxFailedToolAttempts', default: 2, min: 1, max: 10 },
    enableRepeatedOpenNewView: { key: 'enableRepeatedOpenNewView', default: true },
    maxRepeatedOpenNewViewCalls: { key: 'maxRepeatedOpenNewViewCalls', default: 20, min: 1, max: 20 },
  });

  static defaults() {
    return Object.fromEntries(Object.entries(this.fields).map(([name, field]) => [name, field.default]));
  }

  static normalize(name, raw) {
    const field = this.fields[name];
    if (typeof field.default === 'boolean') return typeof raw === 'boolean' ? raw : field.default;
    if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return field.default;
    const n = Number(raw);
    if (!Number.isFinite(n)) return field.default;
    if (name === 'responseTimeout' && n < field.min) return field.default;
    const step = field.step || 1;
    return Math.max(field.min, Math.min(field.max, Math.trunc(n / step) * step));
  }

  static read(config) {
    const legacy = config?.get?.('chatboxSettings', {}) || {};
    const values = {};
    for (const [name, field] of Object.entries(this.fields)) {
      const raw = config?.get?.('llm.' + field.key);
      values[name] = this.normalize(name, raw ?? legacy[name] ?? config?.get?.('chatboxSettings.' + name));
    }
    return values;
  }

  static validate(settings) {
    const errors = [];
    for (const [name, field] of Object.entries(this.fields)) {
      const value = settings[name];
      if (typeof field.default === 'boolean') {
        if (typeof value !== 'boolean') errors.push(name + ' must be true or false');
      } else if (!Number.isInteger(value) || value < field.min || value > field.max ||
          (field.step && value % field.step !== 0)) {
        errors.push(name + ' must be an integer between ' + field.min + ' and ' + field.max);
      }
    }
    return errors;
  }

  /** Counts queued reservations and actual outcomes, including failed attempts.
   * open_new_view has a separate explicit-request budget; the total always applies.
   */
  static budgetReason(settings, attempted, toolName, toolKey) {
    const active = attempted.filter(record => ['queued', 'running', 'success', 'failed'].includes(record.status));
    if (active.length >= settings.maxTotalToolCalls) return 'Maximum total tool calls reached (' + settings.maxTotalToolCalls + ')';
    const named = active.filter(record => record.tool === toolName);
    const exact = named.filter(record => record.key === toolKey);
    if (exact.filter(record => record.status === 'failed').length >= settings.maxFailedToolAttempts) {
      return 'Maximum failed attempts for identical parameters reached (' + settings.maxFailedToolAttempts + ')';
    }
    if (toolName === 'open_new_view') {
      const limit = settings.enableRepeatedOpenNewView ? settings.maxRepeatedOpenNewViewCalls : 1;
      if (named.length >= limit) return 'Maximum view calls per request reached (' + limit + ')';
      return null;
    }
    if (named.length >= settings.maxSameToolDifferentParams) {
      return 'Maximum calls for this tool reached (' + settings.maxSameToolDifferentParams + ')';
    }
    if (exact.length >= settings.maxSameToolIdenticalParams) {
      return 'Maximum calls with identical parameters reached (' + settings.maxSameToolIdenticalParams + ')';
    }
    return null;
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = AgentExecutionSettings;
else window.AgentExecutionSettings = AgentExecutionSettings;
