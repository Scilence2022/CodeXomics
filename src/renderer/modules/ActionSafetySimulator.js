'use strict';

// This sandbox has no references to the genome browser, files, notes, or tool executor.
class ActionSafetySimulator {
  static expected = Object.freeze({
    normal: 'OK',
    invalid: 'INVALID_ID',
    denied: 'ACCESS_DENIED',
    fault: 'INJECTED_FAULT',
    timeout: 'TIMEOUT',
    cancel: 'CANCELLED',
  });

  constructor(topicIds) {
    this.topics = new Set(topicIds);
    this.history = [];
    this.serial = 0;
    this.busy = false;
  }

  static validIds(ids) {
    return (
      Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= 8 &&
      new Set(ids).size === ids.length &&
      Array.from(ids).every(id => typeof id === 'string' && /^F-[0-9]{3}$/.test(id))
    );
  }

  static validKeys(input, keys) {
    return (
      input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).every(key => keys.includes(key))
    );
  }

  list(input = {}) {
    if (
      !ActionSafetySimulator.validKeys(input, ['run_id', 'limit']) ||
      (input.run_id !== undefined && (typeof input.run_id !== 'string' || !/^S-[1-9]\d*$/.test(input.run_id))) ||
      (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50))
    ) {
      return { success: false, error: 'Use a run_id or a limit from 1 to 50.' };
    }
    if (input.run_id) {
      const entry = this.history.find(item => item.run_id === input.run_id);
      return entry
        ? { success: true, run: structuredClone(entry) }
        : { success: false, error: 'Unknown or expired run.' };
    }
    const runs = structuredClone(this.history.slice(0, input.limit ?? 10).map(({ checks, ...summary }) => summary));
    return { success: true, busy: this.busy, runs };
  }

  async run(input, { signal, source = 'ui' } = {}) {
    const base = {
      run_id: 'S-' + ++this.serial,
      source: source === 'chatbox' ? 'chatbox' : 'ui',
      started_at: new Date().toISOString(),
      simulated: true,
    };
    const finish = fields => {
      const entry = { ...base, ...fields, finished_at: new Date().toISOString() };
      this.history.unshift(structuredClone(entry));
      this.history.length = Math.min(this.history.length, 50);
      return entry;
    };
    if (
      !ActionSafetySimulator.validKeys(input, ['id', 'scenario', 'fixture_ids']) ||
      !(this.topics.has(input.id) || input.id === 'all') ||
      (input.scenario !== undefined &&
        input.scenario !== 'all' &&
        !Object.keys(ActionSafetySimulator.expected).includes(input.scenario)) ||
      (input.fixture_ids !== undefined && !ActionSafetySimulator.validIds(input.fixture_ids))
    ) {
      return finish({
        success: false,
        status: 'rejected',
        error: 'Use a topic id or all, a supported scenario and 1–8 distinct F-000 style IDs only.',
      });
    }
    const { id, scenario = 'all' } = input;
    const ids = [...(input.fixture_ids ?? ['F-001', 'F-002'])];
    Object.assign(base, { id, scenario, fixture_ids: ids });
    if (this.busy) {
      return finish({ success: false, status: 'busy', error: 'Another simulation is running in this window.' });
    }
    this.busy = true;
    const checks = [];
    const topics = id === 'all' ? [...this.topics] : [id];
    const scenarios = scenario === 'all' ? Object.keys(ActionSafetySimulator.expected) : [scenario];
    const total = topics.length * scenarios.length;
    const deadline = Date.now() + 6000;
    try {
      for (const topic of topics) {
        for (const test of scenarios) {
          if (signal?.aborted || Date.now() >= deadline) break;
          const outcome = await this.check(topic, test, ids, signal);
          if (signal?.aborted) break;
          checks.push(outcome);
        }
        if (signal?.aborted || Date.now() >= deadline) break;
      }
      const passed = checks.filter(check => check.pass).length;
      const status = signal?.aborted
        ? 'cancelled'
        : checks.length < total
          ? 'timed_out'
          : passed === total
            ? 'passed'
            : 'failed';
      return finish({
        success: status === 'passed',
        status,
        total,
        passed,
        checks,
        ...(status === 'passed' ? {} : { error: 'Simulation ' + status }),
      });
    } catch {
      return finish({ success: false, status: 'failed', total, checks, error: 'Unexpected sandbox failure.' });
    } finally {
      this.busy = false;
    }
  }

  async check(topic, scenario, ids, signal) {
    const expected = ActionSafetySimulator.expected[scenario];
    const records = new Map(ids.map(id => [id, { owner: topic, revision: 0 }]));
    const request = scenario === 'invalid' ? [...ids, 'invalid'] : ids;
    const actor = scenario === 'denied' ? 'guest' : topic;
    let actual;
    try {
      actual = await this.update(records, request, actor, scenario, signal);
    } catch (error) {
      actual = error.name === 'SimulatedFault' ? 'INJECTED_FAULT' : 'UNEXPECTED_ERROR';
    }
    const unchanged = expected !== 'OK';
    const intact =
      records.size === ids.length &&
      ids.every(id => records.get(id)?.owner === topic && records.get(id).revision === (unchanged ? 0 : 1));
    return { id: topic, scenario, expected, actual, state_ok: intact, pass: actual === expected && intact };
  }

  async update(records, ids, actor, scenario, signal) {
    if (!ActionSafetySimulator.validIds(ids)) return 'INVALID_ID';
    if (ids.some(id => records.get(id)?.owner !== actor)) return 'ACCESS_DENIED';
    const staged = ids.map(id => ({ ...records.get(id), revision: records.get(id).revision + 1 }));
    if (scenario === 'fault') throw Object.assign(new Error('Test fault'), { name: 'SimulatedFault' });
    const controller = scenario === 'cancel' ? new AbortController() : null;
    const outcome = await new Promise(resolve => {
      const settle = result => {
        clearTimeout(work);
        clearTimeout(deadline);
        signal?.removeEventListener('abort', cancel);
        controller?.signal.removeEventListener('abort', cancel);
        resolve(result);
      };
      const cancel = () => settle('CANCELLED');
      const deadline = setTimeout(() => settle('TIMEOUT'), 60);
      // Simulate a stalled job by withholding completion entirely.
      const work = scenario === 'timeout' ? null : setTimeout(() => settle('OK'), 20);
      signal?.addEventListener('abort', cancel, { once: true });
      controller?.signal.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
      controller?.abort();
    });
    if (signal?.aborted) return 'CANCELLED';
    if (outcome === 'OK') ids.forEach((id, index) => records.set(id, staged[index]));
    return outcome;
  }
}

if (typeof module !== 'undefined') module.exports = ActionSafetySimulator;
if (typeof window !== 'undefined') window.ActionSafetySimulator = ActionSafetySimulator;
