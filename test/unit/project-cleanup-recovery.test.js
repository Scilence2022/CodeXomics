import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAgentLoopHarness, openAiToolCall, openAiToolCalls } = require('../helpers/agent-loop-harness');
const { describeProjectActions, validateProjectInput } = require('../../src/shared/project-tool');
const { dispatchProjectTool } = require('../../src/main/project-manager-dispatch');
const Artifacts = require('../../src/shared/project-artifacts');
const Review = require('../../src/renderer/modules/chat/services/ProjectCleanupReview');
const Receipt = require('../../src/renderer/modules/chat/services/RuntimeReceipt');
const ChatManager = require('../../src/renderer/modules/ChatManager');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');

const fullAccess = { 'chatboxSettings.toolPermissionMode': 'full_access', 'llm.enableEarlyCompletion': false };
const fileAction = (...fileIds) => ({ action: 'delete_file', projectId: 'p', fileIds });
const project = parameters => ({ name: 'manage_project', parameters });
const old = { id: 'old', name: 'report__cxv-1700000000000-abcdef12-job1__.md', folder: 'reports' };
const current = { id: 'new', name: 'report__cxv-1700000000001-abcdef12-job2__.md', folder: 'reports' };
const inventory = async () => ({ success: true, projectId: 'p', items: [old, current] });
const memory = { id: 'm', scope: 'project', projectIds: ['p'], title: 'Archive candidate', updatedAt: 'today' };
const mockChat = () => ({
  getBoundProjectId: () => 'p',
  manageProject: vi.fn(inventory),
  kbGet: vi.fn(async () => ({ success: true, memory })),
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('project action discovery and recovery', () => {
  it('rejects all ten targets before opening a window and classifies the failure', async () => {
    const input = fileAction(...Array.from({ length: 10 }, (_, i) => 'id' + i));
    const createProjectManagerWindow = vi.fn();
    await expect(dispatchProjectTool({ createProjectManagerWindow }, null, input)).rejects.toMatchObject({
      errorCode: 'INVALID_PROJECT_INPUT',
      phase: 'input_validation',
      sideEffectsOccurred: false,
    });
    expect(createProjectManagerWindow).not.toHaveBeenCalled();
    expect(
      Receipt.recordErrorCategory({ status: 'failed', errorCode: 'INVALID_PROJECT_INPUT' }, 'manage_project')
    ).toBe('invalid_project_input');
    expect(() => validateProjectInput({ ...input, action: 'remove_files' })).not.toThrow();
    expect(() => validateProjectInput({ ...input, action: 'remove_files', fileIds: ['a', 'a'] })).toThrow(/distinct/);
  });

  it.each(['delete_file', 'rename_file', 'duplicate_file', 'open_file', 'preview_file', 'open_external'])(
    'uses the same single-target constraint in discovery and execution for %s',
    operation => {
      const field = describeProjectActions({ operation }).items[0].fields.fileIds;
      expect(field).toMatchObject({ minItems: 1, maxItems: 1 });
      expect(() =>
        validateProjectInput({
          ...fileAction('x', 'y'),
          action: operation,
          ...(operation === 'rename_file' && { name: 'renamed' }),
        })
      ).toThrow(/exactly one/);
    }
  );

  it('withholds the malformed batch, then previews corrected targets even with Full Access', async () => {
    const approveActions = vi.fn(() => true);
    const harness = createAgentLoopHarness({
      config: fullAccess,
      approveActions,
      advertisedTools: ['manage_project', 'kb_archive'],
      responses: [
        openAiToolCalls([project(fileAction('old', 'new')), { name: 'kb_archive', parameters: { id: 'm' } }]),
        openAiToolCall('manage_project', fileAction('old')),
        'Done.',
      ],
      tools: { manage_project: () => ({ success: true }) },
    });
    Object.assign(harness.chatManager, mockChat());
    await harness.send('Clean up the old version, keep the current report.');
    expect(harness.toolCalls.map(t => t.parameters)).toEqual([fileAction('old')]);
    expect(approveActions).toHaveBeenCalledTimes(1);
    expect(approveActions.mock.calls[0][0][0].cleanupPreview).toMatchObject({
      selected: [{ name: old.name, status: 'historical' }],
      protectedFiles: [current.name],
    });
    expect(harness.requests[1].filter(m => m.role === 'tool')).toHaveLength(2);
    expect(JSON.stringify(harness.requests[1])).toContain('INVALID_PROJECT_INPUT');
  });

  it('does not retry a write with unknown outcome after a successful sibling read', async () => {
    const rename = { action: 'rename_file', fileIds: ['old'], name: 'updated.md' };
    const harness = createAgentLoopHarness({
      config: fullAccess,
      advertisedTools: ['manage_project'],
      responses: [
        openAiToolCalls([project({ action: 'state' }), project(rename)]),
        openAiToolCall('manage_project', rename),
      ],
      tools: {
        manage_project: args => (args.action === 'state' ? { success: true } : { success: false, error: 'timeout' }),
      },
    });
    expect(await harness.send('Check project state and rename old to updated.md')).toContain('timeout');
    expect(harness.toolCalls).toHaveLength(2);
    expect(harness.rounds).toBe(1);
  });

  it('stops the remainder of a reviewed cleanup after the project dialog is cancelled', async () => {
    const harness = createAgentLoopHarness({
      config: fullAccess,
      advertisedTools: ['manage_project', 'kb_archive'],
      responses: [openAiToolCalls([project(fileAction('old')), { name: 'kb_archive', parameters: { id: 'm' } }])],
      tools: { manage_project: () => ({ success: false, error: 'cancelled' }), kb_archive: () => ({ success: true }) },
    });
    Object.assign(harness.chatManager, mockChat());
    await harness.send('Clean up old reports and knowledge.');
    expect(harness.toolCalls.map(t => t.tool_name)).toEqual(['manage_project']);
  });

  it.each(['查找基因 lacZ', 'Find report.txt in the project', 'Search for the gene lacZ in the genome'])(
    'does not accept a recent project listing for %s',
    originalMessage => {
      const chat = createAgentLoopHarness().chatManager;
      const records = [{ tool: 'manage_project', parameters: { action: 'list_recent' }, status: 'success' }];
      expect(chat.hasSuccessfulExecutionForRequest({ originalMessage, records })).toBe(false);
    }
  );
});

describe('project file lineage and review', () => {
  it('gives each export a distinct identity, with a stable group and matching knowledge links', () => {
    const base = Artifacts.versionedBase('review', 'task_123');
    expect(Artifacts.versionedBase('review', 'task_123')).not.toBe(base);
    expect(Artifacts.identify(base + '_report.md')).toMatchObject({
      artifactId: 'task_123',
      family: 'review_report.md',
    });
    const index = Artifacts.index([old, current, { id: 'unrelated', name: 'other.md' }]);
    expect(index.get('old')).toMatchObject({ status: 'historical' });
    expect(Artifacts.linked(old, index.get('old'), { artifactId: 'job1' })).toBe(true);
    expect(index.get('new')).toMatchObject({ status: 'current', previousVersion: index.get('old').artifactVersion });
    expect(index.has('unrelated')).toBe(false);
  });

  it('shows related entry IDs without copying private paths or note bodies to the approval panel', async () => {
    const chat = mockChat();
    chat._checkKnowledgeBaseAvailable = () => ({ ok: true, settings: {} });
    const listLongTermMemories = vi.fn(async () => ({
      success: true,
      memories: [{ id: 'm1', provenance: { artifactId: 'job1' }, content: 'private-marker' }],
    }));
    vi.stubGlobal('electronAPI', { listLongTermMemories });
    const tool = { tool_name: 'manage_project', parameters: fileAction('old') };
    await Review.prepare(chat, [tool], 'Clean up old versions', new AbortController().signal);
    expect(listLongTermMemories).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p', artifactLinksOnly: true })
    );
    expect(tool.cleanupPreview.selected[0].linkedKnowledgeIds).toEqual(['m1']);
    expect(JSON.stringify(tool.cleanupPreview)).not.toContain('private-marker');
  });

  it('protects current files across pages and rejects cross-project file actions', async () => {
    const chat = mockChat();
    chat.manageProject
      .mockResolvedValueOnce({ success: true, projectId: 'p', items: [old], nextOffset: 1 })
      .mockResolvedValueOnce({ success: true, projectId: 'p', items: [current], nextOffset: null });
    const preview = parameters =>
      Review.prepare(
        chat,
        [{ tool_name: 'manage_project', parameters }],
        '清理老的方案，保留刚才的报告',
        new AbortController().signal
      );
    await expect(preview(fileAction('new'))).rejects.toThrow(/protected|current/);
    await expect(preview({ ...fileAction('old'), projectId: 'elsewhere' })).rejects.toThrow(/owns/);
    expect(chat.manageProject).toHaveBeenCalledTimes(2);
  });

  it('protects knowledge attached to current files, shared entries and entries outside the project', async () => {
    const chat = mockChat();
    for (const extension of [{ provenance: { artifactId: 'job2' } }, { projectIds: ['p', 'b'] }, { scope: 'global' }]) {
      chat.kbGet.mockResolvedValueOnce({ success: true, memory: { ...memory, ...extension } });
      await expect(
        Review.prepare(
          chat,
          [{ tool_name: 'kb_archive', parameters: { id: 'm' } }],
          'clean up old files and knowledge',
          new AbortController().signal
        )
      ).rejects.toThrow();
    }
  });
});

describe('knowledge search and archival', () => {
  function setup() {
    const chat = Object.create(ChatManager.prototype);
    chat.configManager = { get: () => ({ knowledgeBaseEnabled: true }) };
    chat.currentProjectId = 'p';
    chat.conversationState = { knowledgeQueries: new Map() };
    chat.isBenchmarkMode = () => false;
    const api = {
      upsertLongTermMemory: vi.fn(async () => ({ success: true })),
      searchLongTermMemories: vi.fn(),
      archiveLongTermMemory: vi.fn(async () => ({ success: true, archived: false })),
    };
    vi.stubGlobal('electronAPI', api);
    return { chat, api };
  }

  it('scopes, deduplicates, records pagination and clears turn caches on knowledge writes', async () => {
    const { chat, api } = setup();
    api.searchLongTermMemories.mockImplementation(async ({ query }) => ({
      success: true,
      memories: [{ id: 'shared' }, { id: query }],
    }));
    const args = { query: '  Notes ', queries: ['notes', 'Archived'], limit: 2 };
    const result = await chat.kbSearch(args);
    expect(result).toMatchObject({ success: true, scopeMode: 'project_only', projectId: 'p', count: 2, hasMore: true });
    expect(new Set(result.entries.map(item => item.id)).size).toBe(2);
    await chat.kbSearch(args);
    expect(api.searchLongTermMemories).toHaveBeenCalledTimes(2);
    await chat.kbUpsert({ content: 'Note', captureActiveContext: false, provenance: { filePath: current.name } });
    expect(api.upsertLongTermMemory).toHaveBeenCalledWith(
      expect.objectContaining({
        provenance: expect.objectContaining({ artifactId: 'job2', artifactVersion: '1700000000001-abcdef12' }),
      })
    );
    await chat.kbSearch(args);
    expect(api.searchLongTermMemories).toHaveBeenCalledTimes(4);
    expect((await chat.kbSearch({ query: 'notes', scopeMode: 'all' })).scopeMode).toBe('all');
  });

  it('passes the reviewed timestamp independently of model parameters and fails a stale archive', async () => {
    const { chat, api } = setup();
    chat.services = {};
    chat.isWorkspaceChatMode = () => true;
    const service = new ToolExecutionService({}, chat);
    const result = await service.execute(
      'kb_archive',
      { id: 'm', __executionContext: { reviewedAt: 'untrusted' } },
      { reviewedAt: 'today' }
    );
    expect(api.archiveLongTermMemory).toHaveBeenCalledWith({
      id: 'm',
      domain: 'knowledge',
      expectedUpdatedAt: 'today',
    });
    expect(result.success).toBe(false);
  });
});

it('refuses to dispatch an entire write batch again when the smart executor lost its report', async () => {
  const rename = { action: 'rename_file', fileIds: ['old'], name: 'updated.md' };
  const harness = createAgentLoopHarness({
    config: fullAccess,
    advertisedTools: ['manage_project'],
    responses: [openAiToolCall('manage_project', rename)],
    tools: { manage_project: () => ({ success: true }) },
  });
  const smartExecute = vi.fn(async () => ({ success: false, mayHaveDispatched: true, error: 'report failed' }));
  harness.chatManager.smartExecutor = { smartExecute };
  harness.chatManager.isSmartExecutionEnabled = true;
  await harness.send('Rename the old file to updated.md.');
  expect(smartExecute).toHaveBeenCalledTimes(1);
  expect(harness.toolCalls).toHaveLength(0);
  expect(harness.rounds).toBe(1);
});
