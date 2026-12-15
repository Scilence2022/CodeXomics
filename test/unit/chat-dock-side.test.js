import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChatPanelLayout from '../../src/renderer/modules/chat/services/ChatPanelLayout.js';
import WorkspaceChatHost from '../../src/renderer/modules/WorkspaceChatHost.js';

beforeEach(() => {
  document.body.innerHTML = `
    <div id="app">
      <div id="llmChatPanel"><button id="switchChatSideBtn"><i></i></button></div>
      <main class="main-content"><div id="chatDockSplitter"></div><div id="chatDockContainer"></div></main>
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

it('docks a floating panel on the left and preserves its width and floating geometry when switching', () => {
  const config = new Map();
  const chat = {
    configManager: config,
    dockChat: side => ChatPanelLayout.dockChat(chat, side),
    hideDockIndicator: vi.fn(),
    hideUndockIndicator: vi.fn(),
    setupDockSplitterDragging: () => ChatPanelLayout.setupDockSplitterDragging(chat),
    notifyDockLayoutChanged: vi.fn(),
    getDefaultChatPosition: () => ({ x: 0, y: 0 }),
  };
  config.set('chat.dockWidth', 400);
  const panel = document.getElementById('llmChatPanel');
  const container = document.getElementById('chatDockContainer');
  panel.style.left = '120px';
  Object.defineProperty(document.querySelector('main'), 'offsetWidth', { value: 1200 });
  ChatPanelLayout.switchDockSide(chat);
  expect(container.dataset.side).toBe('left');
  const splitter = document.getElementById('chatDockSplitter');
  const drag = (from, to) => {
    splitter.dispatchEvent(new MouseEvent('mousedown', { clientX: from }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: to }));
    document.dispatchEvent(new MouseEvent('mouseup'));
  };
  drag(400, 450);
  ChatPanelLayout.switchDockSide(chat);
  expect(container.style.width).toBe('450px');
  expect(config.get('chat.dockSide')).toBe('right');
  drag(750, 800);
  expect(container.style.width).toBe('400px');
  ChatPanelLayout.undockChat(chat);
  expect(panel.style.left).toBe('120px');
  expect(panel.parentElement.id).toBe('app');
});
