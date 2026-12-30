// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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

function createHost({ messages = [], windows = [], projects = [], recentProjectId = null } = {}) {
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
          return { success: true, projects, recentProjectId };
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
  let prevWorkspaceConversation;
  beforeEach(() => {
    prevWorkspaceConversation = window.WorkspaceConversation;
    buildDom();
  });
  afterEach(() => {
    if (prevWorkspaceConversation === undefined) delete window.WorkspaceConversation;
    else window.WorkspaceConversation = prevWorkspaceConversation;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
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

  it('binds project without changing Active Tab when selecting a project on an empty chat', async () => {
    const projects = [{ id: 'p1', name: 'E. coli Study', genomeIds: ['g1', 'g2'] }];
    const windows = [{ windowId: 'win_1', genomeId: 'g1', sourceSha256: 'sha1' }];
    const { host, getScope } = createHost({ projects, windows });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();

    await picker.selectProjectForCurrentChat('p1');

    expect(host.conversation.projects).toEqual([{ id: 'p1', name: 'E. coli Study' }]);
    expect(getScope()).toMatchObject({ mode: 'active', windowIds: [] });
    expect(document.getElementById('workspaceChatProjects').hidden).toBe(false);
    expect(document.getElementById('workspaceChatProjects').textContent).toContain('E. coli Study');
    // 1 of 2 genomes is open, so the inline load button should be visible
    const loadBtn = document.getElementById('workspaceLoadProjectGenomesBtn');
    expect(loadBtn.hidden).toBe(false);
    expect(loadBtn.textContent).toContain('(1)');

    // Removing the project link leaves the default Active Tab scope unchanged
    await picker.selectProjectForCurrentChat('');
    expect(host.conversation.projects).toEqual([]);
    expect(getScope()).toMatchObject({ mode: 'active', windowIds: [] });
  });

  it('does not replace an explicit empty selection when linking a project to an empty chat', async () => {
    const projects = [{ id: 'p1', name: 'Fixture project', genomeIds: ['g1'] }];
    const windows = [{ windowId: 'opaque-1', genomeId: 'g1', sourceSha256: 'fixture' }];
    const { host, getScope } = createHost({ projects, windows });
    host.chatManager.setWorkspaceScope({ mode: 'selected', windowIds: [] });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();
    await picker.selectProjectForCurrentChat('p1');
    expect(host.conversation.projects[0].id).toBe('p1');
    expect(getScope()).toMatchObject({ mode: 'selected', windowIds: [] });
    await picker.selectProjectForCurrentChat('');
    expect(getScope()).toMatchObject({ mode: 'selected', windowIds: [] });
  });

  it('preserves an explicit All Open scope when linking and unlinking a project', async () => {
    const { host, getScope } = createHost({ projects: [{ id: 'p', name: 'Neutral project', genomeIds: [] }] });
    host.chatManager.setWorkspaceScope({ mode: 'all', windowIds: [] });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();
    await picker.selectProjectForCurrentChat('p');
    expect(getScope()).toMatchObject({ mode: 'all', windowIds: [] });
    await picker.unlinkProject('p');
    expect(getScope()).toMatchObject({ mode: 'all', windowIds: [] });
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

    // Even if the previous chat explicitly used All Open, a new project chat
    // starts fresh in Active Tab rather than inheriting or expanding it.
    host.chatManager.setWorkspaceScope({ mode: 'all', windowIds: [] });
    const alphaBtn = menu.querySelector('button[data-project-id="p1"]');
    expect(alphaBtn).not.toBeNull();
    expect(alphaBtn.textContent).toContain('Alpha Project');
    expect(alphaBtn.textContent).toContain('1/1');

    alphaBtn.click();

    expect(host.chatManager.startNewChat).toHaveBeenCalledTimes(1);
    expect(host.conversation.projects).toEqual([{ id: 'p1', name: 'Alpha Project' }]);
    expect(getScope()).toMatchObject({ mode: 'active', windowIds: [] });
    expect(host.closeNewChatProjectMenu).toHaveBeenCalledTimes(1);
  });

  it('revokes a remote recipient and stops the current turn without unlinking the project', async () => {
    const { host } = createHost({ projects: [{ id: 'p1', name: 'Alpha', genomeIds: [] }] });
    const picker = new WorkspaceProjectPicker(host);
    await picker.refreshProjects();
    await picker.selectProjectForCurrentChat('p1');
    const grants = new Map([['p1', { origin: 'https://model.example' }]]);
    host.chatManager.llmConfigManager = { projectRecipients: grants, revokeProjectRecipient: id => grants.delete(id) };
    host.chatManager.abortCurrentConversation = vi.fn();
    window.dispatchEvent(new Event('project-recipient-changed'));
    const revoke = document.querySelector('#workspaceChatProjects .workspace-project-revoke');
    expect(revoke.title).toContain('https://model.example');
    revoke.click();
    expect(grants.size).toBe(0);
    expect(host.chatManager.abortCurrentConversation).toHaveBeenCalledOnce();
    expect(host.conversation.projects.map(ref => ref.id)).toEqual(['p1']);
    expect(document.querySelector('.workspace-project-revoke')).toBeNull();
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

  it('does not merge simulated load results into a scope changed while waiting', async () => {
    const projects = [{ id: 'p1', name: 'Fixture', genomeIds: ['g1', 'g2'] }];
    const windows = [{ windowId: 'fixture-a', genomeId: 'g1', sourceSha256: 'fixture' }];
    const { host, getScope } = createHost({ projects, windows });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();
    await picker.selectProjectForCurrentChat('p1');
    host.refreshWorkspaceState.mockImplementationOnce(async () => {
      host.chatManager.setWorkspaceScope({ mode: 'selected', windowIds: [] });
    });
    await picker.loadProjectGenomesInBackground('p1', { selectInScope: true });
    expect(getScope()).toMatchObject({ mode: 'selected', windowIds: [] });
  });

  it('syncs Project Manager selection silently when a project is chosen in ChatBox', async () => {
    const projects = [{ id: 'p1', name: 'newProject', genomeIds: ['g1'] }];
    const { host } = createHost({ projects });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();

    await picker.selectProjectForCurrentChat('p1');
    expect(host.ipc.invoke).toHaveBeenCalledWith('project-manager-action', {
      action: 'selectProject',
      projectId: 'p1',
      openIfClosed: false,
    });
  });

  it('injects bound ChatBox projects into ConversationTranscriptService turn start message', () => {
    const ConversationTranscriptService = require('../../src/renderer/modules/chat/services/ConversationTranscriptService.js');
    const transcript = new ConversationTranscriptService(
      {},
      {
        configManager: {
          config: {
            chat: {
              workspaceProjects: [{ id: 'proj_new', name: 'newProject' }],
            },
          },
        },
        activeTurnTarget: null,
        services: {},
      }
    );

    const msg = transcript.createTurnStartMessage('你可以看到当前项目的内容吗？');
    expect(msg.content).toContain('Active project(s) bound to this ChatBox conversation');
    expect(msg.content).toContain('"id":"proj_new"');
    expect(msg.content).toContain('"name":"newProject"');
    expect(msg.content).toContain('你可以看到当前项目的内容吗？');
  });

  it('auto-activates defaultProjectId in ProjectManagerTool when no project is selected yet', async () => {
    const ProjectManagerTool = require('../../src/renderer/modules/ProjectManagerTool.js');
    const projA = { id: 'p1', name: 'newProject', files: [{ id: 'f1', name: 'a.gbk' }], folders: [] };
    const projB = { id: 'p2', name: 'otherProject', files: [], folders: [] };
    const manager = {
      ready: Promise.resolve(),
      persistence: { projectListLoadFailed: false },
      currentProject: null,
      projects: new Map([
        ['p1', projA],
        ['p2', projB],
      ]),
      selectProject: vi.fn(async id => {
        manager.currentProject = manager.projects.get(id) || null;
      }),
    };
    const tool = new ProjectManagerTool(manager);
    tool.run = vi.fn(async input => ({ ok: true, activeId: manager.currentProject?.id, action: input.action }));

    // When Project Manager has no active project, defaultProjectId is auto-selected
    const res1 = await tool.execute({ action: 'list_files' }, Infinity, 'p1');
    expect(manager.selectProject).toHaveBeenCalledWith('p1');
    expect(res1).toMatchObject({ success: true, projectId: 'p1', activeId: 'p1' });

    // When Project Manager already has a project selected, defaultProjectId does NOT override it
    manager.currentProject = projB;
    manager.selectProject.mockClear();
    const res2 = await tool.execute({ action: 'state' }, Infinity, 'p1');
    expect(manager.selectProject).not.toHaveBeenCalled();
    expect(res2).toMatchObject({ success: true, projectId: 'p2', activeId: 'p2' });
  });

  it('inherits current conversation project info when starting a new chat', async () => {
    const WorkspaceChatHost = require('../../src/renderer/modules/WorkspaceChatHost.js');
    let nextId = 1;
    window.WorkspaceConversation = class {
      constructor(id = `ws_conv_${nextId++}`, revision = 0, projs = []) {
        this.id = id;
        this.revision = revision;
        this.projects = projs;
      }

      static detach(checkpoint) {
        delete checkpoint.workspaceSessionId;
        delete checkpoint.sessionRevision;
        delete checkpoint.pendingCheckpointId;
        delete checkpoint.workspaceScope;
        delete checkpoint.workspaceProjects;
        delete checkpoint.genomeSummaries;
      }
    };

    const projects = [
      { id: 'p1', name: 'E. coli Study', genomeIds: ['g1'] },
      { id: 'p2', name: 'Phage Screen', genomeIds: ['g2'] },
    ];
    const windows = [
      { windowId: 'win_1', genomeId: 'g1', sourceSha256: 'sha1' },
      { windowId: 'win_2', genomeId: 'g2', sourceSha256: 'sha2' },
    ];
    let scope = { mode: 'selected', windowIds: ['win_1'], windows };
    const host = new WorkspaceChatHost();
    host.ipc = {
      invoke: vi.fn(async channel => {
        if (channel === 'workspace-chat:projects:list') return { success: true, projects };
        return { success: true };
      }),
    };
    host.configManager = {
      config: {
        chat: {
          workspaceSessionId: 'ws_old',
          sessionRevision: 3,
          workspaceProjects: [
            { id: 'p1', name: 'E. coli Study' },
            { id: 'p2', name: 'Phage Screen' },
          ],
          genomeSummaries: [],
        },
      },
      saveChatCheckpoint: vi.fn(),
    };
    host.workspaceApp = {};
    host.chatManager = {
      conversationState: { isProcessing: false },
      activeTurnTarget: null,
      getWorkspaceScope: vi.fn(() => ({ ...scope, windows })),
      setWorkspaceScope: vi.fn(next => {
        scope = { ...scope, ...next, windows };
      }),
      getTranscriptService: vi.fn(() => ({
        currentSessionMessages: () => [],
      })),
      startNewChat: vi.fn(options => {
        host.workspaceApp.beforeNewChat?.(options);
      }),
    };
    host.flushSessionSave = vi.fn(async () => {});
    host.renderScopeBar = vi.fn(() => {
      host.projectPicker?.renderProjectBar();
    });

    host.projectPicker = new WorkspaceProjectPicker(host);
    host.wireSessionPersistence();
    await host.projectPicker.refreshProjects();

    const oldConversation = host.conversation;
    expect(oldConversation.id).toBe('ws_old');

    // Standard "New Chat" inherits the current conversation's project info into a fresh conversation
    host.chatManager.startNewChat();

    expect(host.conversation).not.toBe(oldConversation);
    expect(host.conversation.id).not.toBe('ws_old');
    expect(host.conversation.revision).toBe(0);
    expect(host.conversation.projects).toEqual([
      { id: 'p1', name: 'E. coli Study' },
      { id: 'p2', name: 'Phage Screen' },
    ]);
    expect(host.configManager.config.chat.workspaceProjects).toEqual([
      { id: 'p1', name: 'E. coli Study' },
      { id: 'p2', name: 'Phage Screen' },
    ]);
    expect(scope).toMatchObject({ mode: 'active', windowIds: [] });
    // Inherited array is cloned so mutating the new conversation does not mutate the previous one
    expect(host.conversation.projects).not.toBe(oldConversation.projects);

    // Explicitly choosing "General Chat (No Project)" clears project info instead of inheriting
    host.projectPicker.startChatForProject('');

    expect(host.conversation).toBeNull();
    expect(host.configManager.config.chat.workspaceProjects).toBeUndefined();
    expect(scope).toMatchObject({ mode: 'active', windowIds: [] });
  });

  it('inherits current project from Sessions drawer New Chat when no project filter is active', async () => {
    const projects = [{ id: 'p1', name: 'Alpha Project', genomeIds: ['g1'] }];
    const { host } = createHost({ projects });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();

    picker.projectId = '';
    picker.startChat();
    expect(host.chatManager.startNewChat).toHaveBeenCalledWith();

    host.chatManager.startNewChat.mockClear();
    picker.projectId = 'p1';
    picker.startChat();
    expect(host.chatManager.startNewChat).toHaveBeenCalledWith({ inheritProject: false });
    expect(host.conversation.projects).toEqual([{ id: 'p1', name: 'Alpha Project' }]);
  });

  it('defaults Workspace AI to the most recent historical project on startup without altering scope', async () => {
    const projects = [
      { id: 'p1', name: 'Alpha Project', genomeIds: ['g1'] },
      { id: 'p2', name: 'Beta Project', genomeIds: ['g2'] },
    ];
    const windows = [{ windowId: 'win_1', genomeId: 'g1', sourceSha256: 'sha1' }];
    const { host, getScope } = createHost({ projects, windows, recentProjectId: 'p2' });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;

    await picker.refreshProjects({ applyDefaultProject: true });

    expect(host.conversation.projects).toEqual([{ id: 'p2', name: 'Beta Project' }]);
    expect(host.configManager.config.chat.workspaceProjects).toEqual([{ id: 'p2', name: 'Beta Project' }]);
    expect(document.getElementById('workspaceActiveProjectSelect').value).toBe('p2');
    expect(getScope()).toMatchObject({ mode: 'active', windowIds: [] });
    expect(host.ipc.invoke).not.toHaveBeenCalledWith('project-manager-action', expect.anything());

    // After the user explicitly clears the project, subsequent refreshes do not re-select it
    await picker.selectProjectForCurrentChat('');
    expect(host.conversation.projects).toEqual([]);
    await picker.refreshProjects();
    expect(host.conversation.projects).toEqual([]);
    expect(document.getElementById('workspaceActiveProjectSelect').value).toBe('');
  });

  it('does not override an existing project or non-empty chat when applying the default recent project', async () => {
    const projects = [
      { id: 'p1', name: 'Alpha Project', genomeIds: ['g1'] },
      { id: 'p2', name: 'Beta Project', genomeIds: ['g2'] },
    ];
    const { host } = createHost({
      messages: [{ role: 'user', content: 'Already chatting' }],
      projects,
      recentProjectId: 'p2',
    });
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;

    await picker.refreshProjects({ applyDefaultProject: true });
    expect(host.conversation).toBeNull();

    // Also ignores missing or unknown recentProjectId values
    const { host: emptyHost } = createHost({ projects, recentProjectId: 'missing_proj' });
    const emptyPicker = new WorkspaceProjectPicker(emptyHost);
    emptyHost.projectPicker = emptyPicker;
    await emptyPicker.refreshProjects({ applyDefaultProject: true });
    expect(emptyHost.conversation).toBeNull();
  });

  it('annotates project chip count and missing status for compact single-project header display', async () => {
    const projects = [
      { id: 'p1', name: 'Alpha Project', genomeIds: ['g1', 'g2'] },
      { id: 'p2', name: 'Beta Project', genomeIds: ['g3'] },
    ];
    const { host } = createHost({ projects });
    host.updateContextActionsBadge = vi.fn();
    const picker = new WorkspaceProjectPicker(host);
    host.projectPicker = picker;
    await picker.refreshProjects();

    await picker.selectProjectForCurrentChat('p1');
    const badge = document.getElementById('workspaceChatProjects');
    expect(badge.dataset.projectCount).toBe('1');
    expect(badge.classList.contains('has-missing')).toBe(false);
    expect(host.updateContextActionsBadge).toHaveBeenCalled();

    host.conversation.projects.push({ id: 'missing_p', name: 'Deleted Project' });
    picker.renderProjectBar();
    expect(badge.dataset.projectCount).toBe('2');
    expect(badge.classList.contains('has-missing')).toBe(true);
  });
});
