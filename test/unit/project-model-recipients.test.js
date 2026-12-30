import { afterEach, describe, expect, it, vi } from 'vitest';
import LLMConfigManager from '../../src/renderer/modules/LLMConfigManager.js';
import { createAgentLoopHarness } from '../helpers/agent-loop-harness.js';
import ChatManager from '../../src/renderer/modules/ChatManager.js';

function fixture(ids = ['P']) {
  const manager = Object.create(LLMConfigManager.prototype);
  manager.providers = {
    local: { enabled: true, model: 'one', baseUrl: 'http://localhost:11434/v1' },
    openai: { enabled: true, model: 'two', baseUrl: 'https://example.org/v1' },
    anthropic: { enabled: true, model: 'three', baseUrl: 'https://another.example.org' },
  };
  manager.modelTypes = { main: { provider: 'local', model: 'one' } };
  manager.configManager = { config: { chat: { workspaceProjects: ids.map(id => ({ id })) } } };
  const controller = new AbortController();
  const { signal } = controller;
  manager.sendMessageWithProvider = vi.fn().mockResolvedValue('ok');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const bind = (providerKey = 'local') => manager.bindChatRecipient(signal, { providerKey });
  const send = (providerOverride = 'local', options = {}) =>
    manager.sendMessageWithHistory([{ role: 'user', content: 'private' }], null, null, {
      signal,
      providerOverride,
      ...options,
    });
  return { manager, controller, signal, confirm, bind, send };
}
afterEach(() => vi.restoreAllMocks());
describe('ChatBox model recipients', () => {
  it('pins the real ChatBox loop before any message and rechecks consent after revocation', async () => {
    const harness = createAgentLoopHarness();
    const chat = harness.chatManager;
    const { manager, confirm } = fixture(['P', 'Q']);
    chat.configManager.config = manager.configManager.config;
    manager.configManager = chat.configManager;
    manager.isConfigured = () => true;
    manager.modelTypes.main = { provider: 'openai', model: 'two' };
    chat.llmConfigManager = manager;
    await expect(harness.send('Hello')).resolves.toMatch(/recipient not authorized/);
    expect(manager.sendMessageWithProvider).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await expect(harness.send('Hello')).resolves.toBe('ok');
    await expect(harness.send('Hello again')).resolves.toBe('ok');
    expect(confirm).toHaveBeenCalledTimes(2);
    manager.revokeProjectRecipient('P');
    confirm.mockReturnValue(false);
    await expect(harness.send('Hello again')).resolves.toMatch(/recipient not authorized/);
    expect(manager.sendMessageWithProvider).toHaveBeenCalledTimes(2);
  });
  it('checks the actual URL before transport and disallows redirects', async () => {
    const { manager, bind, signal } = fixture();
    bind();
    manager.fetchWithGuards = vi.fn().mockResolvedValue({ ok: true });
    const request = url => manager.requestHistoryPayload(url, {}, 'local', 'one', {}, { signal }, false, () => {});
    await expect(request('https://other.example.org/chat/completions')).rejects.toThrow(/recipient/i);
    await request('http://localhost:11434/v1/chat/completions');
    expect(manager.fetchWithGuards).toHaveBeenCalledTimes(1);
    expect(manager.fetchWithGuards.mock.calls[0][1].redirect).toBe('error');
  });
  it.each([429, 502, 503, 504])('never forwards local history after HTTP %i', async status => {
    const { manager, send } = fixture([]);
    manager.sendMessageWithProvider.mockRejectedValueOnce(new Error('HTTP ' + status));
    await expect(send()).rejects.toThrow('HTTP ' + status);
    expect(manager.sendMessageWithProvider).toHaveBeenCalledTimes(1);
  });
  it('does not replace a disabled local default with an enabled cloud provider', async () => {
    const { manager, send } = fixture([]);
    manager.providers.local.enabled = false;
    await expect(send('auto')).rejects.toThrow(/local/i);
    expect(manager.sendMessageWithProvider).not.toHaveBeenCalled();
  });
  it('accepts loopback only by hostname, checks every project and rejects cancellation', async () => {
    const { manager, confirm, bind, send, signal, controller } = fixture(['P', 'Q']);
    bind();
    await expect(send()).resolves.toBe('ok');
    expect(confirm).not.toHaveBeenCalled();
    manager.providers.local.baseUrl = 'https://localhost.example.org/v1?key=secret';
    expect(() => manager.bindChatRecipient(new AbortController().signal, { providerKey: 'local' })).toThrow(
      /recipient/i
    );
    expect(confirm.mock.calls[0][0]).toContain('https://localhost.example.org');
    expect(confirm.mock.calls[0][0]).not.toContain('secret');
    await expect(send()).rejects.toThrow(/recipient/i);
    controller.abort();
    await expect(send('local', { turnSignal: signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(manager.sendMessageWithProvider).toHaveBeenCalledTimes(1);
  });
  it('does not send to other cloud providers, new scopes, revoked destinations or changed URLs', async () => {
    const { manager, confirm, bind, send, signal } = fixture(['P', 'Q']);
    confirm.mockReturnValue(true);
    bind('openai');
    expect(confirm).toHaveBeenCalledTimes(1);
    manager.sendMessageWithProvider.mockRejectedValueOnce(new Error('HTTP 503'));
    await expect(send('openai')).rejects.toThrow('HTTP 503');
    await expect(send('anthropic')).rejects.toThrow(/recipient/i);
    manager.configManager.config.chat.workspaceProjects.push({ id: 'R' });
    await expect(send('openai')).rejects.toThrow(/recipient/i);
    manager.configManager.config.chat.workspaceProjects.pop();
    manager.providers.openai.baseUrl = 'https://example.org/elsewhere';
    await expect(send('openai')).rejects.toThrow(/recipient/i);
    manager.providers.openai.baseUrl = 'https://example.org/v1';
    manager.revokeProjectRecipient('Q');
    await expect(send('openai', { signal: AbortSignal.timeout(5000), turnSignal: signal })).rejects.toThrow(
      /recipient/i
    );
    expect(manager.sendMessageWithProvider).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(false);
    expect(() => manager.bindChatRecipient(new AbortController().signal, { providerKey: 'openai' })).toThrow(
      /recipient/i
    );
  });
  it('restricts auxiliary requests and checks the destination again before transport', async () => {
    const { manager, signal, bind } = fixture();
    bind();
    delete manager.sendMessageWithProvider;
    manager.sendLocalMessageWithHistory = vi.fn();
    manager.providers.local.baseUrl = 'https://other.example.org';
    await expect(
      manager.classifyToolIntent({ providerKey: 'local' }, 'test', [], AbortSignal.timeout(1000), signal)
    ).rejects.toThrow(/recipient/i);
    const chat = Object.create(ChatManager.prototype);
    chat.llmConfigManager = manager;
    expect(await chat.translateQueryForToolRetrieval('问题', { signal })).toBe('');
    expect(manager.sendLocalMessageWithHistory).not.toHaveBeenCalled();
    manager.fetchWithGuards = vi.fn();
    await expect(
      manager.requestHistoryPayload(
        'https://other.example.org/chat/completions',
        {},
        'local',
        'one',
        {},
        { signal },
        false,
        () => {}
      )
    ).rejects.toThrow(/recipient/i);
    expect(manager.fetchWithGuards).not.toHaveBeenCalled();
  });
});
