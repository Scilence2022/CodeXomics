import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const modules = '../../src/renderer/modules/';
const Execution = require(modules + 'chat/services/ToolExecutionService');
const Search = require(modules + 'chat/services/FeatureSearchService');
const Navigation = require(modules + 'NavigationManager');
const Blast = require(modules + 'BlastManager');
const BlastTools = require(modules + 'BlastFunctionTools');
const Notifications = require(modules + 'core/NotificationService');
const Chat = require(modules + 'ChatManager');
require(modules + 'chat/services/FileOperationService');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('tool interaction boundaries', () => {
  it('does not use stale hits or read the UI query for a missing parameter', async () => {
    document.body.innerHTML = '<select id="chromosomeSelect"></select>';
    const navigationManager = Object.assign(Object.create(Navigation.prototype), {
      genomeBrowser: {},
      searchResults: [{ name: 'previous' }],
    });
    const chat = { app: { navigationManager } };
    vi.stubGlobal('alert', vi.fn());
    expect(await Search.searchFeatures(chat, {})).toMatchObject({ success: false, code: 'QUERY_REQUIRED' });
    expect(await Search.searchFeatures(chat, { query: 'new' })).toMatchObject({
      success: false,
      code: 'CHROMOSOME_REQUIRED',
      count: 0,
      results: [],
    });
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('rejects a missing BLAST region target before trying provider fallbacks', async () => {
    require(modules + 'chat/services/BlastService');
    const executeTool = vi.fn();
    const service = new window.BlastService({}, { blastFunctionTools: { executeTool } });
    expect(await service.blastSequenceFromRegion({ start: 1, end: 2 })).toMatchObject({
      success: false,
      code: 'CHROMOSOME_REQUIRED',
    });
    expect(executeTool).not.toHaveBeenCalled();
  });

  it('reports the final BLAST error even without a UI manager', async () => {
    vi.stubGlobal('alert', vi.fn());
    const manager = Object.assign(Object.create(Blast.prototype), {
      app: { showNotification: vi.fn() },
      submitNCBIBlastJobWithRetry: vi.fn().mockRejectedValue(new Error('offline')),
    });
    const result = await manager.executeNCBIBlast({ sequence: 'test' }, 3);
    expect(result).toMatchObject({ isError: true, errorMessage: 'offline' });
    expect(manager.app.showNotification).toHaveBeenCalledWith(expect.stringContaining('offline'), 'error');
    manager.app = {};
    await manager.createQuickDatabase('nucl');
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('does not accept directory approval from tool arguments or ask for a folder', async () => {
    const approveDatabaseDirectory = vi.fn().mockResolvedValue({ approved: false });
    const tools = Object.assign(Object.create(BlastTools.prototype), { blastManager: { approveDatabaseDirectory } });
    expect(
      await tools.createBlastDatabase({
        inputFile: 'file',
        dbName: 'test',
        dbType: 'nucl',
        outputDir: '/unapproved',
        requireApproval: false,
      })
    ).toMatchObject({ success: false });
    expect(approveDatabaseDirectory).toHaveBeenCalledWith('/unapproved', { promptIfNeeded: false });
  });

  it.each(['mcp', 'cli'])('returns before forwarding interactive requests from %s', async source => {
    const gateway = vi.fn();
    const execution = new Execution(
      {},
      {
        services: { file: new window.FileOperationService({}, {}) },
        isWorkspaceChatMode: () => true,
        executeToolViaWorkspaceGateway: gateway,
      }
    );
    for (const [tool, params, code] of [
      ['load_fasta', { showFileDialog: true }, 'INPUT_REQUIRED'],
      ['load_wig_tracks', {}, 'INPUT_REQUIRED'],
      ['create_genome_tab', { showFileDialog: true }, 'INPUT_REQUIRED'],
      ['export_data', {}, 'INPUT_REQUIRED'],
      ['export_plasmid_map', { format: 'svg' }, 'INPUT_REQUIRED'],
      ['capture_snapshot', { auto_save: false }, 'INPUT_REQUIRED'],
      ['close_genome_tab', { windowId: 'x' }, 'APPROVAL_REQUIRED'],
      ['manage_project', { action: 'remove_files' }, 'APPROVAL_REQUIRED'],
      ['manage_project', { action: 'preview_file', includeText: true }, 'APPROVAL_REQUIRED'],
      ['action_execute_actions', { auto_save: true }, 'APPROVAL_REQUIRED'],
      ['clear_actions', {}, 'APPROVAL_REQUIRED'],
    ]) {
      const result = await execution.execute(
        tool,
        { ...params, __executionContext: { source: 'chatbox' } },
        { executionContext: { source } }
      );
      expect(result, tool).toMatchObject({ success: false, code, executionStatus: 'failed' });
    }
    expect(gateway).not.toHaveBeenCalled();
  });

  it('limits unattended agent restrictions to the current request', async () => {
    const chat = Object.assign(Object.create(Chat.prototype), {
      conversationState: { currentRequestId: 'agent' },
      agentPromptRequestId: 'agent',
    });
    const execution = new Execution({}, chat);
    expect(await execution.execute('load_genome_file', { showFileDialog: true })).toMatchObject({
      code: 'INPUT_REQUIRED',
    });
    expect(chat.isUnattendedTurn()).toBe(true);
    chat.conversationState.currentRequestId = 'local';
    expect(execution.interactionBlock('load_genome_file', { showFileDialog: true }, {})).toBeNull();
  });

  it('expires, cancels and ignores synthetic approval clicks', async () => {
    vi.useFakeTimers();
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = vi.fn();
    try {
      const pending = Notifications.confirmAction('Review');
      const dialog = document.querySelector('dialog.tool-confirmation');
      expect(dialog.style.margin).toBe('auto');
      expect(dialog.style.padding).toBe('20px 24px');
      expect(dialog.querySelector('.tool-confirmation-actions').style.justifyContent).toBe('flex-end');
      document.querySelector('.tool-confirmation .btn-primary').click();
      await vi.advanceTimersByTimeAsync(30000);
      expect(await pending).toBe(false);
      const controller = new AbortController();
      const cancelled = Notifications.confirmAction('Review', { signal: controller.signal });
      controller.abort();
      expect(await cancelled).toBe(false);
      expect(document.querySelector('dialog')).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      if (original) HTMLDialogElement.prototype.showModal = original;
      else delete HTMLDialogElement.prototype.showModal;
    }
  });
});
