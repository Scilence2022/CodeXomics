// @vitest-environment node
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  readWorkspaceDocumentTab,
  getWorkspaceDocumentMetadata,
  INTERNAL_DOCUMENT_ERROR,
} = require('../../src/main/document-reader');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const { registerWindowsIpcHandlers } = require('../../src/main/ipc-windows');
const manager = require('../../src/main/workspace-host-manager');
const Transcript = require('../../src/renderer/modules/chat/services/ConversationTranscriptService');

const createdWorkspaces = [];

afterEach(() => {
  for (const id of createdWorkspaces.splice(0)) {
    manager.workspaces.delete(id);
  }
});

function createMarkdownDoc({
  id = 101,
  contextId = 'document-md-report-1',
  title = 'pBR322-dapA 分子克隆实验设计报告 (NEBuilder HiFi)',
  markdownContent = '# pBR322-dapA 分子克隆实验设计报告\n\n## 1. Executive Summary\nConstruct length: 5240 bp\n',
  filePath = '/tmp/MolecularCloning/reports/pBR322-dapA_cloning_report.md',
  source = null,
} = {}) {
  return {
    id,
    contextId,
    title,
    kind: 'markdown',
    markdownContent,
    filePath,
    fileName: 'pBR322-dapA_cloning_report.md',
    source,
    focus: vi.fn(),
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      getURL: vi.fn(() => 'file:///app/src/markdown-viewer.html?workspaceDocument=1'),
      executeJavaScript: vi.fn(),
      session: { fetch: vi.fn() },
    },
  };
}

function createInternalDoc(id, kind, title = 'Private internal title') {
  return {
    id,
    contextId: `document-${kind}-${id}`,
    title,
    kind,
    focus: vi.fn(),
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      getURL: vi.fn(() => 'file:///app/src/internal.html'),
      executeJavaScript: vi.fn(),
      session: { fetch: vi.fn() },
    },
  };
}

function registerHost(number, docs, activeDocumentId = docs[0]?.id ?? null) {
  const workspaceId = `workspace_host_${number}_md_fixture`;
  const sender = new EventEmitter();
  sender.isDestroyed = () => false;
  sender.send = vi.fn();
  const host = {
    workspaceId,
    agentReady: true,
    viewIds: [],
    activeViewId: null,
    chatView: { webContents: sender },
    window: { getTitle: () => 'CodeXomics', isDestroyed: () => false },
    documents: new Map(docs.map(doc => [doc.id, doc])),
    activeDocumentId,
    stripOrder: docs.map(doc => doc.id),
  };
  manager.workspaces.set(workspaceId, host);
  createdWorkspaces.push(workspaceId);
  return host;
}

function createWorkspaceChatCaller() {
  const calls = new Map();
  registerWorkspaceChatIpcHandlers({
    ipcMain: { handle: (name, fn) => calls.set(name, fn) },
    windowRegistry: new Map(),
    toolGateway: {},
    sessionStore: {},
  });
  return (host, channel, data) => calls.get(channel)({ sender: host.chatView.webContents }, data);
}

describe('Markdown experimental design report tabs in Workspace AI / ChatBox', () => {
  it('exposes real metadata and reads full markdown content with search, pagination, and base64 image stripping', async () => {
    const hugeBase64Svg = 'data:image/svg+xml;base64,' + 'A'.repeat(400);
    const mdContent = [
      '# pBR322-dapA 分子克隆实验设计报告 (NEBuilder HiFi)',
      '',
      '## 1. Executive Summary',
      'Construct Length: 5240 bp (circular)',
      '',
      '## 4. In-Silico Diagnostic Gel',
      `![Diagnostic Gel](${hugeBase64Svg})`,
      '',
      '## 5. Oligo Order Sheet',
      '| Name | Sequence | Tm |',
      '| dapA_clone_F | CACGAGGCCCTTTCGTCTTCAAGAATGTTCACGGGAAGTATTGTC | 58.14 |',
    ].join('\n');

    const doc = createMarkdownDoc({ markdownContent: mdContent });
    const meta = getWorkspaceDocumentMetadata(doc);
    expect(meta).toEqual({
      id: doc.contextId,
      title: 'pBR322-dapA 分子克隆实验设计报告 (NEBuilder HiFi)',
      kind: 'markdown',
      filePath: '/tmp/MolecularCloning/reports/pBR322-dapA_cloning_report.md',
    });
    expect(meta.metadataOnly).toBeUndefined();

    const full = await readWorkspaceDocumentTab(doc);
    expect(full.kind).toBe('markdown');
    expect(full.format).toBe('markdown');
    expect(full.metadataOnly).toBeUndefined();
    expect(full.text).toContain('Construct Length: 5240 bp');
    expect(full.text).toContain('dapA_clone_F');
    expect(full.text).toContain('[embedded-image-omitted]');
    expect(full.text).not.toContain('A'.repeat(200));
    expect(doc.webContents.executeJavaScript).not.toHaveBeenCalled();

    const found = await readWorkspaceDocumentTab(doc, { search: 'dapA_clone_F' });
    expect(found.matchCount).toBe(1);
    expect(found.text).toContain('CACGAGGCCCTTTCGTCTTCAAGAATGTTCACGGGAAGTATTGTC');

    const paged = await readWorkspaceDocumentTab(doc, { maxChars: 500, offset: 50 });
    expect(paged.offset).toBe(50);
    expect(paged.returnedChars).toBeGreaterThan(0);
  });

  it('allows selecting a markdown report as Active Tab, injects full excerpt in begin-turn, and serves read-document', async () => {
    const longBody = '# 实验设计报告\n\n' + 'Section content '.repeat(600);
    const mdDoc = createMarkdownDoc({ markdownContent: longBody });
    const projectDoc = createInternalDoc(201, 'project', 'Secret Project Title');
    const gelDoc = createInternalDoc(202, 'gel', 'Secret Gel Title');
    const host = registerHost(81, [projectDoc, gelDoc, mdDoc], mdDoc.id);
    const call = createWorkspaceChatCaller();

    const state = await call(host, 'workspace-chat:get-state');
    expect(state.activeWindowId).toBe(mdDoc.contextId);
    expect(state.activeContext).toMatchObject({
      contextId: mdDoc.contextId,
      kind: 'document',
      status: 'not_queried',
    });
    const mdTabEntry = state.windows.find(w => w.windowId === mdDoc.contextId);
    expect(mdTabEntry).toMatchObject({
      windowId: mdDoc.contextId,
      title: mdDoc.title,
      documentKind: 'markdown',
      isActiveInWorkspace: true,
    });
    expect(mdTabEntry.metadataOnly).toBeUndefined();

    // Active Tab mode: markdown tab is the sole target and gets full content
    const activeTurn = await call(host, 'workspace-chat:begin-turn', { mode: 'active' });
    expect(activeTurn.success).toBe(true);
    expect(activeTurn.targetIds).toEqual([mdDoc.contextId]);
    expect(activeTurn.documentContext).toHaveLength(1);
    expect(activeTurn.documentContext[0]).toMatchObject({
      id: mdDoc.contextId,
      kind: 'markdown',
      format: 'markdown',
      title: mdDoc.title,
    });
    expect(activeTurn.documentContext[0].text).toContain('实验设计报告');

    const readExplicit = await call(host, 'read-document', {
      documentId: mdDoc.contextId,
      search: 'Section content',
    });
    expect(readExplicit.success).toBe(true);
    expect(readExplicit.matchCount).toBeGreaterThan(0);
    await call(host, 'workspace-chat:end-turn', activeTurn.turnId);

    // All Open mode alongside metadata-only internal tabs:
    // metadata-only tabs do not shrink the markdown report's 16,000-char budget,
    // and omitting documentId resolves to the sole readable markdown tab.
    const allTurn = await call(host, 'workspace-chat:begin-turn', { mode: 'all' });
    expect(allTurn.success).toBe(true);
    const mdCtx = allTurn.documentContext.find(d => d.id === mdDoc.contextId);
    expect(mdCtx.text.length).toBe(longBody.trim().length);
    const projCtx = allTurn.documentContext.find(d => d.id === projectDoc.contextId);
    expect(projCtx).toMatchObject({ kind: 'project', metadataOnly: true });

    const readDefault = await call(host, 'read-document', { search: '实验设计报告' });
    expect(readDefault).toMatchObject({ success: true, id: mdDoc.contextId, kind: 'markdown' });

    const readInternal = await call(host, 'read-document', { documentId: projectDoc.contextId });
    expect(readInternal).toEqual({ success: false, error: INTERNAL_DOCUMENT_ERROR });

    await call(host, 'workspace-chat:end-turn', allTurn.turnId);
  });

  it('preserves markdown document context in ConversationTranscriptService while still sanitizing internal tabs', () => {
    const transcript = new Transcript(null, {
      activeTurnTarget: {
        windows: [
          { windowId: 'document-md-1', documentKind: 'markdown' },
          { windowId: 'document-internal-1', documentKind: 'project', metadataOnly: true },
        ],
        documentContext: [
          {
            id: 'document-md-1',
            kind: 'markdown',
            format: 'markdown',
            title: 'pBR322-dapA 分子克隆实验设计报告',
            text: 'Recommended PCR Ta: 61.8 C',
          },
          {
            id: 'document-internal-1',
            kind: 'project',
            title: 'PRIVATE_TITLE',
            text: 'PRIVATE_BODY',
          },
        ],
      },
    });
    const message = transcript.createTurnStartMessage('Summarize the cloning report.');
    expect(message.content).toContain('pBR322-dapA 分子克隆实验设计报告');
    expect(message.content).toContain('Recommended PCR Ta: 61.8 C');
    expect(message.content).toContain('Project Manager');
    expect(message.content).not.toContain('PRIVATE_TITLE');
    expect(message.content).not.toContain('PRIVATE_BODY');
  });

  it('allows focus-genome-window IPC to focus readable markdown tabs and rejects internal metadata-only tabs', async () => {
    const mdDoc = createMarkdownDoc();
    const projectDoc = createInternalDoc(205, 'project', 'Private Project');
    registerHost(82, [mdDoc, projectDoc], projectDoc.id);

    const handlers = new Map();
    registerWindowsIpcHandlers({
      ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on: vi.fn() },
      windowRegistry: new Map(),
      getWindowRegistryStatus: vi.fn(),
      syncWindowsWithMCPServer: vi.fn(),
      switchToWindowTab: vi.fn(),
      notifyWindowGenomeNameChanged: vi.fn(),
      BrowserWindow: { fromWebContents: vi.fn(), getAllWindows: () => [] },
      getMainGenomeTarget: vi.fn(),
      getConfigStore: () => ({ readGeneralSettings: () => ({}), persistAppearance: vi.fn() }),
    });

    const focusHandler = handlers.get('focus-genome-window');
    const ok = await focusHandler({}, mdDoc.contextId);
    expect(ok).toMatchObject({
      success: true,
      windowId: mdDoc.contextId,
      documentKind: 'markdown',
      title: mdDoc.title,
    });
    expect(mdDoc.focus).toHaveBeenCalledTimes(1);

    const denied = await focusHandler({}, projectDoc.contextId);
    expect(denied.success).toBe(false);
    expect(denied.error).not.toContain('Private Project');
    expect(projectDoc.focus).not.toHaveBeenCalled();
  });
});
