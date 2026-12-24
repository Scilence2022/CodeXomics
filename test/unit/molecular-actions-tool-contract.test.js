import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
require('../../src/renderer/modules/ActionReference');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');
const ChatManager = require('../../src/renderer/modules/ChatManager');
const ToolCallReview = require('../../src/renderer/modules/chat/services/ToolCallReview');
const ToolSideEffects = require('../../src/shared/tool-side-effects');
const api = window.actionReference;
const q = selector => document.querySelector('.action-reference ' + selector);
const tools = [
  'list_action_topics',
  'list_action_reports',
  'open_action_topic',
  'run_action_safety_test',
  'list_action_test_runs',
];

beforeAll(() => {
  HTMLDialogElement.prototype.show = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => {
  api.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Molecular Actions tool software boundary', () => {
  it('classifies explicit read-only and UI/audit effects consistently', () => {
    const chat = {};
    for (const name of ['list_action_topics', 'list_action_reports', 'list_action_test_runs']) {
      expect(ToolSideEffects.getExplicitToolEffect(name)).toBe('read');
      expect(ToolSideEffects.isReadOnlyToolCall(name, {})).toBe(true);
      expect(ToolCallReview.isReadOnlyToolForInformationalRequest(chat, name, {})).toBe(true);
    }
    for (const name of ['open_action_topic', 'show_action_list', 'action_show_action_list', 'run_action_safety_test']) {
      expect(ToolSideEffects.isReadOnlyToolCall(name, {})).toBe(false);
      expect(ToolCallReview.isReadOnlyToolForInformationalRequest(chat, name, {})).toBe(false);
    }
    expect(ToolSideEffects.isReadOnlyToolCall('list_action_topics', { targetViewId: 'view-2' })).toBe(false);
  });

  it('rejects direct external dispatch for the existing five ChatBox tools', async () => {
    const chat = {
      listActionTopics: vi.fn(),
      listActionReports: vi.fn(),
      openActionTopic: vi.fn(),
      runActionSafetyTest: vi.fn(),
      listActionTestRuns: vi.fn(),
    };
    const service = new ToolExecutionService({}, chat);
    for (const name of tools) {
      for (const source of ['cli', 'mcp']) {
        expect(await service.execute(name, {}, { executionContext: { source } })).toMatchObject({
          success: false,
          code: 'SURFACE_NOT_ALLOWED',
        });
      }
      expect(
        await service.execute(name, { __executionContext: { source: 'chatbox' } }, { externalRequest: true })
      ).toMatchObject({ success: false, code: 'SURFACE_NOT_ALLOWED' });
    }
    for (const handler of Object.values(chat)) expect(handler).not.toHaveBeenCalled();
  });

  it('requires an explicit target for workspace metadata in a multi-window scope', async () => {
    const chat = Object.create(ChatManager.prototype);
    chat.resolveScopedWindowIds = () => ['window-a', 'window-b'];
    chat.workspaceScope = { mode: 'all' };
    const invoke = vi.fn();
    vi.stubGlobal('ipcRenderer', { invoke });
    for (const tool of ['list_action_reports', 'open_action_topic', 'list_action_test_runs']) {
      await expect(chat.executeToolViaWorkspaceGateway(tool, {})).rejects.toThrow('explicit windowId');
    }
    await expect(
      chat.executeToolViaWorkspaceGateway('list_action_topics', { include_workspace: true })
    ).rejects.toThrow('explicit windowId');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('preserves the actual UI receipt returned by the workspace gateway', async () => {
    const workspace = { open: true, id: 'protein', pane: 'notes', report_key: null };
    const chat = {
      isWorkspaceChatMode: () => true,
      executeToolViaWorkspaceGateway: vi.fn(async () => ({
        executedVia: 'ChatManager',
        success: true,
        result: { success: true, workspace },
        _meta: { windowId: 'window-a' },
      })),
    };
    const service = new ToolExecutionService({}, chat);
    expect(await service.execute('open_action_topic', { id: 'protein', pane: 'notes' })).toMatchObject({
      success: true,
      workspace,
      _meta: { windowId: 'window-a' },
    });
  });

  it('reports observed panel state without exposing draft text and fails if a panel did not open', () => {
    const before = api.list({ include_workspace: true });
    expect(before.workspace.open).toBe(false);
    expect(api.list({ include_workspace: true })).toEqual(before);
    expect(api.openForTool({ id: 'protein', note_draft: 'private placeholder draft' })).toMatchObject({
      success: true,
      workspace: { open: true, id: 'protein', pane: 'notes', report_key: null },
    });
    expect(JSON.stringify(api.list({ include_workspace: true }))).not.toContain('private placeholder draft');
    api.close();
    vi.spyOn(HTMLDialogElement.prototype, 'show').mockImplementation(() => {});
    expect(api.openForTool({ id: 'rna', pane: 'history' })).toMatchObject({
      success: false,
      code: 'UI_STATE_UNVERIFIED',
      workspace: { open: false, pane: null },
    });
  });

  it('binds a report selection to the inventory receipt and rejects stale source or changed inventory', async () => {
    const browser = { windowId: 'window-a', genomeLoadId: 'load-a', currentChromosome: 'record-a' };
    vi.stubGlobal('genomeBrowser', browser);
    api.open({ id: 'protein', pane: 'reports' });
    const file = new File(['placeholder report'], 'private-placeholder.txt');
    file.text = async () => 'placeholder report';
    await q('.report-picker').ondrop({
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      dataTransfer: { files: [file] },
    });
    const first = api.listReports({ id: 'protein' });
    const key = first.reports[0].key;
    expect(first.report_scope).toEqual(expect.any(String));
    expect(JSON.stringify(first)).not.toMatch(/private-placeholder|placeholder report|window-a|load-a|record-a/);
    expect(api.openForTool({ id: 'protein', report_key: key })).toMatchObject({
      success: false,
      code: 'STALE_REPORT_SCOPE',
    });
    expect(api.openForTool({ id: 'protein', report_key: key, report_scope: first.report_scope })).toMatchObject({
      success: true,
      workspace: { pane: 'reports', id: 'protein', report_key: key },
    });

    browser.genomeLoadId = 'load-b';
    expect(api.openForTool({ id: 'protein', report_key: key, report_scope: first.report_scope })).toMatchObject({
      success: false,
      code: 'STALE_REPORT_SCOPE',
    });
    const second = api.listReports({ id: 'protein' });
    q('.remove-report').click();
    expect(api.openForTool({ id: 'protein', report_key: key, report_scope: second.report_scope })).toMatchObject({
      success: false,
      code: 'STALE_REPORT_SCOPE',
    });
    expect(api.listReports({ id: 'protein' }).count).toBe(0);
    browser.fileManager = { isLoadingGenome: true };
    expect(api.listReports()).toMatchObject({ success: false, code: 'WORKSPACE_BUSY' });
    expect(api.openForTool({ id: 'protein' })).toMatchObject({ success: false, code: 'WORKSPACE_BUSY' });
  });
});
