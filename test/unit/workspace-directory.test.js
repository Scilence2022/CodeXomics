import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ChatManager = require('../../src/renderer/modules/ChatManager');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const snapshot = require('../../tools_registry/generated/tool-registry-manifest.json');
const Files = require('../../src/renderer/modules/chat/services/WorkspaceFileService');
const Execution = require('../../src/renderer/modules/chat/services/ToolExecutionService');
const Queue = require('../../src/renderer/modules/chat/services/ToolExecutionQueue');
const Recovery = require('../../src/renderer/modules/chat/services/TurnRecovery');

describe('workspace directories', () => {
  const previous = window.electronAPI;
  afterEach(() => {
    window.electronAPI = previous;
  });

  it.each(['work dir?', 'workdir', 'cwd', 'pwd', '当前目录是什么', '保存路径', '下载到哪里了'])(
    'advertises a local read-only query in document scope for %s',
    async query => {
      const windows = [{ windowId: 'doc', documentKind: 'citation' }, { windowId: 'genome' }];
      const chat = Object.assign(Object.create(ChatManager.prototype), {
        app: { __isWorkspaceChat: true },
        services: { execution: Object.create(Execution.prototype) },
        activeTurnTarget: { windows, scope: { mode: 'active' }, activeWindowId: 'doc' },
      });
      const prompt = await new Adapter(snapshot, {}).generateDynamicSystemPrompt(
        query,
        {
          isWorkspaceChat: true,
          applicationTools: chat.getDocumentScopeTools(),
          previousDownloadFailure: true,
          workspaceWindows: windows,
          activeWindowId: 'doc',
        },
        { nativeFunctionCalling: true, selectionLimit: 1 }
      );
      const names = prompt.nativeTools.map(tool => tool.function.name);
      expect(names).toEqual(
        expect.arrayContaining(['get_working_directory', 'set_working_directory', 'download_internet_file'])
      );
      expect(names).not.toContain('get_current_state');
      expect(names).not.toContain('get_genome_info');
      expect(prompt.systemPrompt).toContain('previous download failed');
    }
  );

  it.each(['/', 'C:\\', '/missing', null])('recovers from %s without changing preferences', async saved => {
    let ready = false;
    const chat = {
      configManager: {
        waitForInit: async () => {
          ready = true;
        },
        get: () => {
          expect(ready).toBe(true);
          return saved;
        },
        set: vi.fn(),
      },
    };
    window.electronAPI = {
      getAppPaths: async () => ({ paths: { downloads: '/Downloads' } }),
      approveWorkingDirectory: vi.fn(async path => ({
        success: path === '/Downloads',
        path,
        permissions: { writable: true },
      })),
      downloadInternetFile: vi.fn(async () => ({ success: true, filePath: '/Downloads/paper.pdf' })),
    };
    chat.workingDirectoryReady = Files.initializeWorkingDirectory(chat);
    expect(await Files.inspect(chat)).toMatchObject({
      configuredDirectory: saved,
      currentDirectory: '/Downloads',
      valid: true,
    });
    expect(window.electronAPI.approveWorkingDirectory.mock.calls.every(([, options]) => options.inspectOnly)).toBe(
      true
    );
    expect(
      await Files.downloadInternetFile(chat, { url: 'https://example.org/paper.pdf', destinationPath: '.' })
    ).toMatchObject({ success: true });
    expect(window.electronAPI.downloadInternetFile).toHaveBeenCalledWith(
      expect.objectContaining({ destinationPath: '/Downloads' })
    );
    expect(chat.configManager.set).not.toHaveBeenCalled();
  });

  it('does not redirect an explicit denied destination and preserves structured diagnostics', async () => {
    window.electronAPI = { approveWorkingDirectory: async () => ({ success: false }), downloadInternetFile: vi.fn() };
    const result = await Files.downloadInternetFile(
      { defaultDownloadDirectory: '/Downloads' },
      {
        url: 'https://example.org/paper.pdf',
        destinationPath: '/private',
      }
    );
    expect(result).toMatchObject({
      success: false,
      resolvedPath: '/private',
      sideEffectsOccurred: false,
      errorCode: 'INVALID_WORKING_DIRECTORY',
    });
    expect(window.electronAPI.downloadInternetFile).not.toHaveBeenCalled();
    expect(Recovery.canAutomaticallyRetryToolFailures({}, [{ ...result, diagnostic: result }])).toBe(true);
    expect(Recovery.canAutomaticallyRetryToolFailures({}, [{ tool: result.tool, error: 'disk full' }])).toBe(false);
  });

  it.each([
    [null, 1],
    ['INVALID_WORKING_DIRECTORY', 1],
    ['DOWNLOAD_SOURCE_FAILED', 2],
  ])('tries the mirror only on source failure (%s)', async (errorCode, calls) => {
    const executeToolByName = vi.fn().mockResolvedValue({ success: true, filePath: '/Downloads/paper.pdf' });
    if (errorCode) executeToolByName.mockResolvedValueOnce({ success: false, error: 'failed', errorCode });
    const chat = {
      throwIfConversationAborted() {},
      cloneToolParameters: args => args,
      resolveToolParameterReferences: args => args,
      executeToolByName,
    };
    const queue = [
      'https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC3133076&blobtype=pdf',
      'https://pmc.ncbi.nlm.nih.gov/articles/PMC3133076/pdf/',
    ].map((url, index) => ({
      tool_name: 'download_internet_file',
      tool_call_id: String(index),
      parameters: { url, filename: index + '.pdf' },
    }));
    const results = await Queue.executePendingToolExecutionQueue(chat, queue);
    expect(executeToolByName).toHaveBeenCalledTimes(calls);
    expect(results.map(item => item.tool_call_id)).toEqual(['0', '1']);
    expect(results[1].success).toBe(errorCode !== 'INVALID_WORKING_DIRECTORY');
  });
});
