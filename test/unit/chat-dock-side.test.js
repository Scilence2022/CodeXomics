import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChatPanelLayout from '../../src/renderer/modules/chat/services/ChatPanelLayout.js';
import WorkspaceChatHost from '../../src/renderer/modules/WorkspaceChatHost.js';

beforeEach(() => {
  document.body.innerHTML = `
    <div id="app">
      <div id="llmChatPanel"><button id="switchChatSideBtn"><i></i></button></div>
    </div>`;
});

afterEach(() => {
  document.body.innerHTML = '';
  delete document.body.dataset.side;
  vi.unstubAllGlobals();
});

it('restores the workspace side and switches back from the header button', async () => {
  vi.stubGlobal('ChatPanelLayout', ChatPanelLayout);
  const host = new WorkspaceChatHost();
  host.configManager = { get: () => 'left', set: vi.fn() };
  host.ipc = { invoke: vi.fn().mockResolvedValue({ success: true }) };
  host.wireWorkspaceControls();
  const button = document.getElementById('switchChatSideBtn');
  await vi.waitFor(() => expect(button.title).toBe('Dock to right side'));
  expect(host.ipc.invoke).toHaveBeenCalledWith('workspace-chat:set-side', 'left');
  expect(host.configManager.set).not.toHaveBeenCalled();
  button.click();
  await vi.waitFor(() => expect(button.title).toBe('Dock to left side'));
  expect(host.ipc.invoke).toHaveBeenCalledWith('workspace-chat:set-side', 'right');
  expect(host.configManager.set).toHaveBeenCalledWith('chat.dockSide', 'right');
});

it('forwards programmatic show and hide from a genome without a local panel', () => {
  document.body.innerHTML = '';
  const invoke = vi.fn().mockResolvedValue({ success: true });
  vi.stubGlobal('ipcRenderer', { invoke });
  const chat = {
    isEmbeddedWorkspaceGenomeView: () => true,
    setChatVisibility: visible => ChatPanelLayout.setChatVisibility(chat, visible),
  };
  ChatPanelLayout.showChatBox(chat);
  ChatPanelLayout.hideChatBox(chat);
  expect(invoke.mock.calls).toEqual([
    ['workspace-chat:set-visible', { visible: true }],
    ['workspace-chat:set-visible', { visible: false }],
  ]);
});

it('auto-opens the workspace chat dock on the first tab per the saved visibility preference', async () => {
  document.body.innerHTML = '';
  const flush = () => new Promise(resolve => setTimeout(resolve));
  let state = { success: true, chatVisible: false, windows: [{ inCurrentWorkspace: true }] };
  const invoke = vi.fn(async method => (method === 'workspace-chat:get-state' ? state : { success: true }));
  const config = { chat: { visible: true, dockWidth: 480 } };
  vi.stubGlobal('ipcRenderer', { invoke });
  const chat = {
    isEmbeddedWorkspaceGenomeView: () => true,
    configManager: {
      waitForInit: () => Promise.resolve(),
      get: (key, fallback) => {
        const value = key.split('.').reduce((acc, part) => acc?.[part], config);
        return value === undefined ? fallback : value;
      },
    },
  };

  ChatPanelLayout.autoOpenWorkspaceChat(chat);
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('workspace-chat:set-visible', { visible: true, width: 480, focus: false })
  );

  const notOpened = () =>
    expect(invoke).not.toHaveBeenCalledWith('workspace-chat:set-visible', expect.anything());

  invoke.mockClear();
  config.chat.visible = false;
  ChatPanelLayout.autoOpenWorkspaceChat(chat);
  await flush();
  notOpened();

  invoke.mockClear();
  config.chat.visible = true;
  state = { ...state, chatVisible: true };
  ChatPanelLayout.autoOpenWorkspaceChat(chat);
  await flush();
  notOpened();

  invoke.mockClear();
  state = { success: true, chatVisible: false, windows: [{ inCurrentWorkspace: true }, { inCurrentWorkspace: true }] };
  ChatPanelLayout.autoOpenWorkspaceChat(chat);
  await flush();
  notOpened();

  invoke.mockClear();
  ChatPanelLayout.autoOpenWorkspaceChat({ ...chat, isEmbeddedWorkspaceGenomeView: () => false });
  await flush();
  notOpened();
});
