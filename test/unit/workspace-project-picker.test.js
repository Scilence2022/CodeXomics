// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const WorkspaceProjectPicker = require('../../src/renderer/modules/chat/services/WorkspaceProjectPicker.js');

function buildDom() {
  document.body.innerHTML = `
    <div id="workspaceScopeBar">
      <div class="workspace-project-bar" id="workspaceProjectBar">
        <div class="workspace-project-row">
          <select id="workspaceActiveProjectSelect"></select>
          <button type="button" id="workspaceProjectHistoryBtn"></button>
        </div>
        <div class="workspace-project-meta-row">
          <div id="workspaceChatProjects" hidden></div>
          <button type="button" id="workspaceLoadProjectGenomesBtn" hidden></button>
        </div>
      </div>
    </div>
    <div id="workspaceSessionsDrawer">
      <select id="workspaceProjectFilter"></select>
      <button type="button" id="workspaceProjectLink" hidden></button>
      <button type="button" id="workspaceProjectLoadHeadless" hidden></button>
      <div id="workspaceProjectSummary"></div>
      <button type="button" id="newSessionFromDrawerBtn"><span>New Chat</span></button>
      <button type="button" id="clearAllSessionsBtn"></button>
    </div>
    <textarea id="chatInput"></textarea>
    <div id="newChatProjectMenu" hidden></div>
  `;
}

function createHost({ messages = [], windows = [], projects = [] } = {}) {
  let scope = { mode: 'active', windowIds: [], windows };
  const config = { chat: { genomeSummaries: [] } };
  const host = {
    conversation: null,
    get currentSessionId() {
      return this.conversation?.id || null;
    },
    ipc: {
      invoke: vi.fn(async channel => {
        if (channel === 'workspace-chat:projects:list') {
          return { success: true, projects };
        }
        if (channel === 'workspace-chat:load-project-headless-genomes') {
          return {
            success: true,
            loaded: [{ windowId: 'headless_1', genomeId: 'g2', sourceSha256: 'sha2' }],
            skippedAlreadyOpen: 0,
            skippedUnauthorized: 0,
          };
        }
        return { success: true };
      }),
    },
    configManager: {
      config,
      saveChatCheckpoint: vi.fn(),
    },
    chatManager: {
      getWorkspaceScope: vi.fn(() => ({ ...scope, windows })),
      setWorkspaceScope: vi.fn(next => {
        scope = { ...scope, ...next, windows };
      }),
      getTranscriptService: vi.fn(() => ({
        currentSessionMessages: () => messages,
      })),
      startNewChat: vi.fn(() => {
        host.conversation = null;
        scope = { mode: 'active', windowIds: [], windows };
      }),
    },
    canChangeSession: vi.fn(() => true),
    renderScopeBar: vi.fn(() => {
      host.projectPicker?.renderProjectBar();
    }),
    flushSessionSave: vi.fn(async () => {}),
    renderSessionsList: vi.fn(async () => {}),
    openSessionsDrawer: vi.fn(async () => {}),
    closeSessionsDrawer: vi.fn(),
    closeNewChatProjectMenu: vi.fn(),
    refreshWorkspaceState: vi.fn(async () => {}),
    showToast: vi.fn(),
    reportSaveError: vi.fn(),
  };

  window.WorkspaceConversation = class {
    constructor(id = 'ws_test', revision = 0, projs = []) {
      this.id = id;
      this.revision = revision;
      this.projects = projs;
    }
  };

  return { host, getScope: () => scope };
}

describe('WorkspaceProjectPicker autonomous project selection', () => {
  beforeEach(() => {
    buildDom();
  });

  it('populates the main ChatBox project selector via refreshProjects without opening History', async () => {
    const projects = [
      { id: 'p1', name: 'E. coli Study', genomeIds: ['g1', 'g2'] },
      { id: 'p2', name: 'Phage Screen', genomeIds: ['g3'] },
    ];
    const { host } = createHost({ projects });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;

    await picker.refreshProjects();

    const select = document.getElementById('workspaceActiveProjectSelect');
    expect(select.options.length).toBe(3);
    expect(select.options[0].value).toBe('');
    expect(select.options[1].value).toBe('p1');
    expect(select.options[1].textContent).toContain('E. coli Study');
    expect(select.options[2].value).toBe('p2');
  });

  it('binds project and sets genome scope when selecting a project on an empty chat', async () => {
    const projects = [{ id: 'p1', name: 'E. coli Study', genomeIds: ['g1', 'g2'] }];
    const windows = [{ windowId: 'win_1', genomeId: 'g1', sourceSha256: 'sha1' }];
    const { host, getScope } = createHost({ projects, windows });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();

    await picker.selectProjectForCurrentChat('p1');

    expect(host.conversation.projects).toEqual([{ id: 'p1', name: 'E. coli Study' }]);
    expect(getScope()).toMatchObject({ mode: 'selected', windowIds: ['win_1'] });
    expect(document.getElementById('workspaceChatProjects').hidden).toBe(false);
    expect(document.getElementById('workspaceChatProjects').textContent).toContain('E. coli Study');
    // 1 of 2 genomes is open, so the inline load button should be visible
    const loadBtn = document.getElementById('workspaceLoadProjectGenomesBtn');
    expect(loadBtn.hidden).toBe(false);
    expect(loadBtn.textContent).toContain('(1)');

    // Resetting to general chat on an empty conversation restores Active Tab scope
    await picker.selectProjectForCurrentChat('');
    expect(host.conversation.projects).toEqual([]);
    expect(getScope()).toMatchObject({ mode: 'active', windowIds: [] });
  });

  it('links project on an active chat without mutating its existing tool scope', async () => {
    const projects = [{ id: 'p1', name: 'E. coli Study', genomeIds: ['g1'] }];
    const windows = [
      { windowId: 'win_1', genomeId: 'g1', sourceSha256: 'sha1' },
      { windowId: 'win_2', genomeId: 'g9', sourceSha256: 'sha9' },
    ];
    const { host, getScope } = createHost({
      messages: [{ role: 'user', content: 'Analyze win_2' }],
      projects,
      windows,
    });
    host.chatManager.setWorkspaceScope({ mode: 'selected', windowIds: ['win_2'] });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();

    await picker.selectProjectForCurrentChat('p1');

    expect(host.conversation.projects).toEqual([{ id: 'p1', name: 'E. coli Study' }]);
    expect(getScope()).toMatchObject({ mode: 'selected', windowIds: ['win_2'] });
    expect(host.flushSessionSave).toHaveBeenCalledTimes(1);
    expect(host.showToast).toHaveBeenCalledWith(expect.stringContaining('E. coli Study'), 'info');
  });

  it('renders the New Chat project menu and launches a new project chat autonomously', async () => {
    const projects = [
      { id: 'p1', name: 'Alpha Project', genomeIds: ['g1'] },
      { id: 'p2', name: 'Beta Project', genomeIds: ['g2', 'g3'] },
    ];
    const windows = [{ windowId: 'win_1', genomeId: 'g1', sourceSha256: 'sha1' }];
    const { host, getScope } = createHost({ projects, windows });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();

    const menu = document.getElementById('newChatProjectMenu');
    picker.renderNewChatProjectMenu(menu);

    const alphaBtn = menu.querySelector('button[data-project-id="p1"]');
    expect(alphaBtn).not.toBeNull();
    expect(alphaBtn.textContent).toContain('Alpha Project');
    expect(alphaBtn.textContent).toContain('1/1');

    alphaBtn.click();

    expect(host.chatManager.startNewChat).toHaveBeenCalledTimes(1);
    expect(host.conversation.projects).toEqual([{ id: 'p1', name: 'Alpha Project' }]);
    expect(getScope()).toMatchObject({ mode: 'selected', windowIds: ['win_1'] });
    expect(host.closeNewChatProjectMenu).toHaveBeenCalledTimes(1);
  });

  it('unlinks a project when clicking its chip remove button', async () => {
    const projects = [{ id: 'p1', name: 'Alpha Project', genomeIds: ['g1'] }];
    const { host, getScope } = createHost({ projects });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();
    await picker.selectProjectForCurrentChat('p1');

    const removeBtn = document.querySelector('#workspaceChatProjects .workspace-project-chip-remove');
    expect(removeBtn).not.toBeNull();
    removeBtn.click();
    await Promise.resolve();

    expect(host.conversation.projects).toEqual([]);
    expect(getScope()).toMatchObject({ mode: 'active', windowIds: [] });
  });

  it('loads project genomes in background and adds them to the current chat scope', async () => {
    const projects = [{ id: 'p1', name: 'Alpha Project', genomeIds: ['g1', 'g2'] }];
    const windows = [{ windowId: 'win_1', genomeId: 'g1', sourceSha256: 'sha1' }];
    const { host, getScope } = createHost({ projects, windows });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();
    await picker.selectProjectForCurrentChat('p1');

    await picker.loadProjectGenomesInBackground('p1', { selectInScope: true });

    expect(host.ipc.invoke).toHaveBeenCalledWith('workspace-chat:load-project-headless-genomes', 'p1');
    expect(getScope().windowIds).toEqual(['win_1', 'headless_1']);
  });
});
