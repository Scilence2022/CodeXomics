'use strict';

// Inspect only synthetic traffic. This process never contacts any provider.
const { setTimeout: delay } = require('node:timers/promises');
const { JSDOM } = require('jsdom');
const Manager = require('../../src/renderer/modules/LLMConfigManager');
const dom = new JSDOM('', { url: 'https://example.invalid' });
global.document = dom.window.document;
global.window = dom.window;
global.localStorage = dom.window.localStorage;
console.log = () => {};
console.warn = () => {};
global.fetch = async () => {
  throw Error('Unexpected request');
};
const manager = () => new Manager({}, { get: (_, fallback) => fallback });
const history = [
  { role: 'system', content: 'Test' },
  { role: 'user', content: 'Hello' },
];
const gemini = { candidates: [{ content: { parts: [{ text: 'ok' }] } }] };
const completion = { choices: [{ message: { role: 'assistant', content: 'ok' } }] };
const models = data => Response.json({ data });
const opts = { silent: true, persist: false };

async function paths() {
  const m = manager();
  const results = [];
  let simple;
  for (const [id, p] of Object.entries(m.providers)) {
    Object.assign(p, { enabled: true, apiKey: 'fixture', baseUrl: 'https://example.invalid', model: 'demo' });
    const events = [];
    global.fetch = async (url, init) => {
      events.push({
        signal: Boolean(init.signal),
        keyParam: new URL(url).searchParams.has('key'),
        googleHeader: new Headers(init.headers).has('x-goog-api-key'),
      });
      return Response.json(id === 'google' ? gemini : completion);
    };
    const response = await m.sendMessageWithProvider(id, history, null, null, { disableFallback: true });
    // An HTTP 200 that contains no model list or completion.
    global.fetch = async (url, init) => {
      events.push({
        signal: Boolean(init.signal),
        keyParam: new URL(url).searchParams.has('key'),
        googleHeader: new Headers(init.headers).has('x-goog-api-key'),
      });
      return Response.json({});
    };
    const result = await m.makeTestRequest(id, p);
    if (events.length !== 2) throw Error('Unexpected request count for ' + id);
    const [chat, test] = events;
    results.push({ id, ok: response === 'ok', chat, test, acceptsEmpty: result.success });
    if (id === 'google') {
      const listing = m.buildModelListRequest(id, p);
      const googleList = {
        keyParam: new URL(listing.url).searchParams.has('key'),
        googleHeader: new Headers(listing.headers).has('x-goog-api-key'),
      };
      global.fetch = async (url, init) => {
        simple = {
          signal: Boolean(init.signal),
          keyParam: new URL(url).searchParams.has('key'),
          googleHeader: new Headers(init.headers).has('x-goog-api-key'),
        };
        return Response.json(gemini);
      };
      await m.sendGoogleMessage(p, 'Hello', null);
      Object.assign(results.at(-1), { googleList, simple });
    }
  }
  return {
    providers: results.map(r => r.id),
    normalReplies: results.filter(r => r.ok).length,
    chatWithSignal: results.filter(r => r.chat.signal).length,
    connectionTestWithSignal: results.filter(r => r.test.signal).length,
    connectionTestAcceptsEmptyObject200: results.filter(r => r.acceptsEmpty).length,
    google: results.find(r => r.id === 'google'),
  };
}

async function delayedBody() {
  const m = manager();
  m.modelRefreshTimeoutMs = 10;
  const config = { baseUrl: 'https://example.invalid' };
  let aborted;
  global.fetch = async (_, init) => ({
    ok: true,
    status: 200,
    async json() {
      await delay(60);
      aborted = init.signal.aborted;
      init.signal.throwIfAborted();
      return { data: [{ id: 'demo' }] };
    },
  });
  let outcome;
  try {
    outcome = await m.fetchProviderModels('local', config);
  } catch (error) {
    outcome = error.name;
  }
  return { timeoutMs: m.modelRefreshTimeoutMs, bodyDelayMs: 60, aborted, outcome };
}

async function overlappingRefresh() {
  const m = manager();
  const p = m.providers.local;
  const calls = [];
  let release;
  const gate = new Promise(resolve => {
    release = resolve;
  });
  global.fetch = async url => {
    const host = new URL(url).hostname;
    calls.push(host);
    if (host === 'a.invalid') await gate;
    return models([{ id: 'model-' + host[0], context_length: 8192 }]);
  };
  Object.assign(p, { enabled: true, model: 'custom', baseUrl: 'https://a.invalid' });
  const first = m.refreshProviderModels('local', opts);
  p.baseUrl = 'https://b.invalid';
  const second = m.refreshProviderModels('local', opts);
  release();
  const outcomes = await Promise.all([first, second]);
  const stale = m.isModelListStale('local');
  const passive = await m.maybeAutoRefreshProviderModels('local');
  const catalog = m.getModelCatalog().find(group => group.providerKey === 'local');
  return {
    calls,
    reported: outcomes.map(r => r.models),
    active: new URL(p.baseUrl).hostname,
    stale,
    passive,
    visible: catalog.models.map(item => item.id),
    contextForA: m.getModelContextWindow('local', 'model-a'),
  };
}

async function capabilityChange() {
  const m = manager();
  const p = m.providers.local;
  Object.assign(p, { enabled: true, model: 'demo', baseUrl: 'https://a.invalid' });
  const answers = [];
  for (const [host, info] of [
    ['a', { input_modalities: ['image', 'text'] }],
    ['b', {}],
    ['b', { input_modalities: ['text'] }],
  ]) {
    p.baseUrl = 'https://' + host + '.invalid';
    global.fetch = async () => models([{ id: 'demo', ...info }]);
    const result = await m.refreshProviderModels('local', opts);
    if (!result.success) throw Error(result.error);
    answers.push({ host, advertised: info.input_modalities ?? null, acceptsImage: m.supportsVision('local', 'demo') });
  }
  const fresh = manager();
  Object.assign(fresh.providers.local, { baseUrl: 'https://b.invalid', model: 'demo' });
  global.fetch = async () => models([{ id: 'demo' }]);
  const result = await fresh.refreshProviderModels('local', opts);
  if (!result.success) throw Error(result.error);
  return { answers, freshBWithoutMetadata: fresh.supportsVision('local', 'demo') };
}

async function main() {
  return {
    paths: await paths(),
    delayedBody: await delayedBody(),
    overlappingRefresh: await overlappingRefresh(),
    capabilityChange: await capabilityChange(),
  };
}
main()
  .then(data => process.stdout.write(JSON.stringify(data, null, 2) + '\n'))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => dom.window.close());
