import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const UIManager = require('../../src/renderer/modules/UIManager.js');
const ChatWindowCommands = require('../../src/renderer/modules/chat/services/ChatWindowCommands.js');
const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration.js');
const ChatRequestLanguage = require('../../src/renderer/modules/chat/services/RequestLanguage.js');
const UtilityTools = require('../../src/mcp-tools/utility/UtilityTools.js');
const ToolCapabilityPolicy = require('../../src/renderer/modules/chat/services/ToolCapabilityPolicy.js');
const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects.js');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');

describe('set_panel_layout', () => {
  let chat;
  let config;

  beforeEach(() => {
    document.body.innerHTML = `
      <div class="main-content"><aside id="sidebar" class="collapsed">
        <button id="switchSidebarSideBtn"><i></i></button></aside></div>
      <div id="viewerContainer"><div id="sequenceDisplaySection"></div><div id="splitter"></div></div>
    `;
    config = new Map();
    const browser = {
      visibleTracks: new Set(),
      configManager: { get: key => config.get(key), set: vi.fn(async (key, value) => config.set(key, value)) },
    };
    browser.uiManager = Object.assign(Object.create(UIManager.prototype), { genomeBrowser: browser });
    chat = { app: browser, configManager: browser.configManager };
  });

  afterEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
    delete window.ipcRenderer;
  });

  it('moves a collapsed sidebar without revealing it and shares the same implementation as the button', async () => {
    chat.app.uiManager.initializeSidebarPlacement();
    for (let i = 0; i < 2; i++) {
      expect(await ChatWindowCommands.setPanelLayout(chat, { panel: 'sidebar', position: 'right' })).toMatchObject({
        success: true,
        panel: 'sidebar',
        position: 'right',
      });
    }
    expect(document.querySelector('.main-content').dataset.sidebarSide).toBe('right');
    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(true);
    expect(localStorage.getItem('sidebarSide')).toBe('right');
    document.getElementById('switchSidebarSideBtn').click();
    expect(document.querySelector('.main-content').dataset.sidebarSide).toBe('left');
  });

  it('moves a hidden sequence track and updates the actual splitter orientation', async () => {
    for (const [dock, orientation] of [
      ['right', 'vertical'],
      ['bottom', 'horizontal'],
    ]) {
      expect(await ChatWindowCommands.setPanelLayout(chat, { panel: 'sequence_track', position: dock })).toMatchObject({
        success: true,
        position: dock,
      });
      expect(config.get('ui.sequencePanelDock')).toBe(dock);
      expect(document.getElementById('viewerContainer').dataset.sequenceDock).toBe(dock);
      expect(document.getElementById('splitter').getAttribute('aria-orientation')).toBe(orientation);
      expect(document.getElementById('sequenceDisplaySection').style.display).toBe('none');
    }
  });

  it('uses the actual Electron result before reporting and saving ChatBox placement', async () => {
    chat.isWorkspaceChatMode = () => true;
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ success: true, chatSide: 'right', chatDetached: true })
      .mockResolvedValueOnce({ success: true, chatSide: 'left', chatDetached: false });
    window.ipcRenderer = { invoke };
    const request = { panel: 'chatbox', position: 'left' };
    expect(await ChatWindowCommands.setPanelLayout(chat, request)).toMatchObject({ success: false });
    expect(config.has('chat.dockSide')).toBe(false);
    expect(await ChatWindowCommands.setPanelLayout(chat, request)).toMatchObject({ success: true, position: 'left' });
    expect(invoke).toHaveBeenLastCalledWith('workspace-chat:set-side', 'left', { dock: true });
    expect(config.get('chat.dockSide')).toBe('left');
  });

  it('rejects invalid pairings, unavailable panels, and aborted requests without applying settings', async () => {
    expect(await ChatWindowCommands.setPanelLayout(chat, { panel: 'sequence_track', position: 'left' })).toMatchObject({
      success: false,
    });
    expect(await ChatWindowCommands.setPanelLayout(chat, { panel: 'chatbox', position: 'bottom' })).toMatchObject({
      success: false,
    });
    document.getElementById('splitter').remove();
    expect(await ChatWindowCommands.setPanelLayout(chat, { panel: 'sequence_track', position: 'right' })).toMatchObject(
      {
        success: false,
      }
    );
    const signal = AbortSignal.abort();
    await expect(
      ChatWindowCommands.setPanelLayout(chat, {
        panel: 'sidebar',
        position: 'right',
        __executionContext: { signal },
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(chat.configManager.set).not.toHaveBeenCalled();
  });

  it('is discoverable in English and Chinese, with the same registry and MCP schema', () => {
    const name = 'set_panel_layout';
    const builtIn = new BuiltInToolsIntegration();
    for (const query of ['Move the sidebar to the left', '把 ChatBox 放到右侧，把序列轨道移到底部', 'ChatBox dock right']) {
      expect(builtIn.analyzeBuiltInToolRelevance(query).map(result => result.name)).toContain(name);
    }
    expect(builtIn.analyzeBuiltInToolRelevance('ChatBox dock right').map(result => result.name)).not.toContain(
      'set_chatbox_layout'
    );
    expect(ChatRequestLanguage.panelPlacementRequests('ChatBox dock right')).toEqual([
      { panel: 'chatbox', position: 'right' },
    ]);
    expect(ChatRequestLanguage.panelPlacementRequests('ChatBox dock left')).toEqual([
      { panel: 'chatbox', position: 'left' },
    ]);
    expect(builtIn.builtInToolsMap.get(name).method).toBe('setPanelLayout');
    expect(new UtilityTools({}).getTools()[name].parameters).toEqual(manifest.toolsByName[name].parameters);
    expect(new ToolCapabilityPolicy().getPolicyForTool(name).name).toBe('system_utility');
    expect(isReadOnlyToolName(name)).toBe(false);
  });
});
