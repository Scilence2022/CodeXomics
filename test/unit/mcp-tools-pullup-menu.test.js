import { describe, it, expect, beforeEach, vi } from 'vitest';
import ChatManager from '../../src/renderer/modules/ChatManager.js';

function buildMockMcpServerManager(initialServers = []) {
  const servers = new Map();
  const activeServers = new Set();
  const serverTools = new Map();

  for (const s of initialServers) {
    servers.set(s.id, {
      id: s.id,
      name: s.name,
      url: s.url,
      enabled: s.enabled !== false,
    });
    if (s.connected) activeServers.add(s.id);
    if (s.toolCount) serverTools.set(s.id, Array.from({ length: s.toolCount }, (_, i) => ({ name: `tool_${i}` })));
  }

  return {
    servers,
    activeServers,
    getServer: id => servers.get(id),
    getConnectedServersCount: () => activeServers.size,
    getServerStatus: () =>
      Array.from(servers.values()).map(s => ({
        ...s,
        connected: activeServers.has(s.id),
        toolCount: (serverTools.get(s.id) || []).length,
      })),
    connectToServer: vi.fn(async id => {
      activeServers.add(id);
    }),
    disconnectFromServer: vi.fn(async id => {
      activeServers.delete(id);
    }),
    updateServer: vi.fn((id, updates) => {
      const existing = servers.get(id);
      if (existing) servers.set(id, { ...existing, ...updates });
    }),
  };
}

describe('MCP Tools pull-up multi-select menu', () => {
  let chatManager;
  let mcpServerManager;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="llmChatPanel">
        <div class="chat-actions">
          <div class="mcp-tools-menu-container" id="mcpToolsMenuContainer">
            <button type="button" id="mcpToggleBtn" class="btn btn-sm btn-secondary mcp-tools-btn"
                    data-connected="false" aria-haspopup="menu" aria-expanded="false" aria-controls="mcpToolsMenu">
              <i class="fas fa-microchip" aria-hidden="true"></i>
              <span class="mcp-tools-btn-label">MCP Tools</span>
              <span class="mcp-tools-count-badge" id="mcpToolsCountBadge" hidden></span>
              <i class="fas fa-chevron-up mcp-tools-chevron" aria-hidden="true"></i>
            </button>
            <div class="mcp-tools-menu" id="mcpToolsMenu" role="menu" hidden></div>
          </div>
          <div class="chat-more-menu-container">
            <button id="chatMoreBtn"></button>
            <div class="dropdown-menu chat-more-menu" id="chatMoreMenu">
              <button class="dropdown-item" id="mcpServerMgmtBtn">MCP Servers</button>
            </div>
          </div>
        </div>
      </div>
    `;

    mcpServerManager = buildMockMcpServerManager([
      { id: 'dgr', name: 'Deep Gene Research', url: 'http://localhost:3000/api/mcp', connected: false },
      { id: 'blast', name: 'BLAST Server', url: 'ws://localhost:3004', connected: true, toolCount: 5 },
    ]);

    chatManager = Object.create(ChatManager.prototype);
    chatManager.mcpServerManager = mcpServerManager;
    chatManager.showNotification = vi.fn();
    chatManager.escapeHtml = str => String(str);
  });

  it('opens and closes the pull-up menu instead of creating a modal overlay', async () => {
    await chatManager.toggleMCPConnection();

    expect(document.getElementById('mcpServerListPopup')).toBeNull();
    const menu = document.getElementById('mcpToolsMenu');
    const trigger = document.getElementById('mcpToggleBtn');
    const container = document.getElementById('mcpToolsMenuContainer');

    expect(menu.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(container.classList.contains('open')).toBe(true);

    const items = menu.querySelectorAll('[role="menuitemcheckbox"]');
    expect(items.length).toBe(2);
    expect(items[0].getAttribute('aria-checked')).toBe('false');
    expect(items[1].getAttribute('aria-checked')).toBe('true');
    expect(menu.querySelector('.mcp-tools-menu-count').textContent).toBe('1/2');

    // Toggle again closes it
    await chatManager.toggleMCPConnection();
    expect(menu.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container.classList.contains('open')).toBe(false);
  });

  it('supports multi-select toggling of connect and disconnect while keeping the menu open', async () => {
    chatManager.openMCPToolsMenu();

    // Connect first server
    await chatManager.toggleMCPServerConnection('dgr');
    expect(mcpServerManager.connectToServer).toHaveBeenCalledWith('dgr');
    expect(chatManager.isMCPToolsMenuOpen()).toBe(true);

    const badge = document.getElementById('mcpToolsCountBadge');
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('2');
    expect(document.getElementById('mcpToggleBtn').dataset.connected).toBe('true');

    // Disconnect second server (verifies activeServers-based state detection)
    await chatManager.toggleMCPServerConnection('blast');
    expect(mcpServerManager.disconnectFromServer).toHaveBeenCalledWith('blast');
    expect(chatManager.isMCPToolsMenuOpen()).toBe(true);
    expect(badge.textContent).toBe('1');
    expect(document.querySelector('.mcp-tools-menu-count').textContent).toBe('1/2');
  });

  it('closes the menu and forwards to #mcpServerMgmtBtn when clicking the footer action', () => {
    const mgmtClick = vi.fn();
    document.getElementById('mcpServerMgmtBtn').addEventListener('click', mgmtClick);

    chatManager.openMCPToolsMenu();
    const footerBtn = document.querySelector('.mcp-tools-menu-footer-btn');
    expect(footerBtn).not.toBeNull();

    footerBtn.click();
    expect(chatManager.isMCPToolsMenuOpen()).toBe(false);
    expect(mgmtClick).toHaveBeenCalledTimes(1);
  });

  it('shows an empty state when no MCP servers are configured', () => {
    chatManager.mcpServerManager = buildMockMcpServerManager([]);
    chatManager.openMCPToolsMenu();

    expect(document.querySelectorAll('[role="menuitemcheckbox"]').length).toBe(0);
    expect(document.querySelector('.mcp-tools-menu-empty')?.textContent).toBe('No MCP servers configured');
  });
});
