// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { registerRegistryIpcHandlers } = require('../../src/main/ipc-registry');

function setup(config) {
  const handlers = new Map();
  const loadProtocolSettings = vi.fn(async () => ({ config }));
  registerRegistryIpcHandlers({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    protocolRegistryService: {},
    loadProtocolSettings,
  });
  const frame = { url: pathToFileURL('src/protocol-manager.html').href + '?tab=import' };
  const event = { senderFrame: frame, sender: { mainFrame: frame } };
  const invoke = () => handlers.get('protocol-registry:ai-extract')(event, { text: 'sample', draft: {} });
  return { invoke, event, loadProtocolSettings };
}

afterEach(() => vi.unstubAllGlobals());

it('reads the latest ChatBox selection per request and returns only the response text', async () => {
  const provider = { enabled: true, apiKey: 'test-key', model: 'default', baseUrl: 'https://example.invalid' };
  const config = {
    llm: {
      providers: { openai: { ...provider }, deepseek: { ...provider, baseUrl: 'https://deepseek.invalid' } },
      modelTypes: { main: { provider: 'openai', model: 'global' } },
    },
    chatboxSettings: { chatboxLLMProvider: 'deepseek', chatboxLLMModel: 'selected' },
  };
  const { invoke } = setup(config);
  const request = vi.fn(async () => Response.json({ choices: [{ message: { content: 'answer' } }] }));
  vi.stubGlobal('fetch', request);
  expect(await invoke()).toEqual({ configured: true, text: 'answer' });
  config.chatboxSettings = { chatboxLLMProvider: 'auto', chatboxLLMModel: 'auto' };
  await invoke();
  expect(request.mock.calls.map(([url, options]) => [new URL(url).host, JSON.parse(options.body).model])).toEqual([
    ['deepseek.invalid', 'selected'],
    ['example.invalid', 'global'],
  ]);
});

it('rejects subframes before reading settings and distinguishes missing from unreadable settings', async () => {
  const { invoke, event, loadProtocolSettings } = setup({});
  const frame = event.senderFrame;
  event.senderFrame = { ...frame };
  await expect(invoke()).rejects.toThrow('Untrusted');
  expect(loadProtocolSettings).not.toHaveBeenCalled();
  event.senderFrame = frame;
  expect(await invoke()).toEqual({ configured: false });
  loadProtocolSettings.mockResolvedValueOnce({ config: {}, diagnostics: [{ section: 'llm' }] });
  await expect(invoke()).rejects.toThrow('Could not load ChatBox model settings');
});

it('keeps provider error bodies out of the document and does not switch providers', async () => {
  const provider = { enabled: true, apiKey: 'test-key', model: 'default', baseUrl: 'https://example.invalid' };
  const { invoke } = setup({
    llm: { providers: { openai: { ...provider }, deepseek: { ...provider } } },
    chatboxSettings: { chatboxLLMProvider: 'deepseek' },
  });
  const request = vi.fn(async () => new Response('private details', { status: 401 }));
  vi.stubGlobal('fetch', request);
  await expect(invoke()).rejects.toThrow(/^ChatBox model request failed \(HTTP 401\)\. Check the selected model and provider settings\.$/);
  expect(request).toHaveBeenCalledOnce();
});
