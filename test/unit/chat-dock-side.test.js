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
