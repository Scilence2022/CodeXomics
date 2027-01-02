// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const hosts = require('../../src/main/workspace-host-manager');

function frame(file) {
  const senderFrame = { url: pathToFileURL(file).href + '?tab=import' };
  const sender = Object.assign(new EventEmitter(), { mainFrame: senderFrame, send: vi.fn(), isDestroyed: () => false });
  return { senderFrame, sender };
}

function setup() {
  const handlers = new Map();
  const source = frame('src/protocol-manager.html');
  const chat = frame('src/renderer/workspace-chat.html');
  const host = { activeDocumentId: 3, documents: new Map(), chatView: { webContents: chat.sender }, agentReady: true };
  const doc = { id: 3, kind: 'protocol', webContents: source.sender, workspace: host };
  host.documents.set(doc.id, doc);
  vi.spyOn(hosts, 'getToolDocuments').mockReturnValue([doc]);
  vi.spyOn(hosts, 'setWorkspaceChatVisible').mockReturnValue({ success: true });
  registerWorkspaceChatIpcHandlers({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    windowRegistry: new Map(),
    sessionStore: {},
  });
  const input = { text: 'private PDF contents', draft: { name: 'original' } };
  const start = event => handlers.get('protocol-registry:ai-extract')(event || source, input);
  const claim = (event, payload) => handlers.get('workspace-chat:accept')(event, payload);
  const reply = (event, payload) => handlers.get('workspace-chat:protocol-result')(event, payload);
  return { host, source, chat, start, claim, reply, input, handlers };
}

afterEach(() => vi.restoreAllMocks());

it('allows only the owning Workspace AI to claim a PDF once and return its draft', async () => {
  const { source, chat, start, claim, reply, input } = setup();
  expect(start({ ...source, senderFrame: { ...source.senderFrame } })).toHaveProperty('error');
  const pending = start();
  expect(hosts.setWorkspaceChatVisible).toHaveBeenCalledOnce();
  const [channel, ticket] = chat.sender.send.mock.calls[0];
  expect(channel).toBe('workspace-chat:delivery');
  expect(ticket).toEqual({ id: expect.any(String), kind: 'protocol-import' });
  const other = frame('src/renderer/workspace-chat.html');
  expect(claim(other, ticket)).toBeNull();
  expect(reply(chat, ticket)).toBe(false);
  expect(claim(chat, ticket).input).toEqual(input);
  expect(claim(chat, ticket)).toBeNull();
  const result = { protocol: { name: 'review' } };
  expect(reply(other, { ...ticket, result })).toBe(false);
  expect(reply(chat, { ...ticket, result })).toBe(true);
  expect(await pending).toEqual(result);
  expect(reply(chat, ticket)).toBe(false);
  expect(chat.sender.listenerCount('destroyed')).toBe(0);
});

it('rejects busy, cancelled and stale deliveries without rerouting them', async () => {
  const { source, chat, host, start, claim, reply, handlers } = setup();
  const ticket = () => chat.sender.send.mock.calls.at(-1)[1];
  const busy = start();
  claim(chat, { ...ticket(), error: 'Busy' });
  expect(await busy).toEqual({ error: 'Busy' });
  const cancelled = start();
  const request = ticket();
  claim(chat, request);
  handlers.get('protocol-registry:cancel-ai-extract')(source);
  expect(chat.sender.send).toHaveBeenLastCalledWith('workspace-chat:protocol-cancel', request.id);
  expect(await cancelled).toHaveProperty('error');
  expect(reply(chat, request)).toBe(false);
  const stale = start();
  claim(chat, ticket());
  host.documents.clear();
  expect(reply(chat, { ...ticket(), result: { protocol: {} } })).toBe(false);
  expect(await stale).toHaveProperty('error');
});
