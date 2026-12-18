// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { audit, load } = require('../../reports/tool-business-audit/probes.cjs');

describe('business outcomes at the tool boundary', () => {
  it('rejects every false positive in the phase two audit', async () => {
    const rows = await audit();
    expect(rows).toHaveLength(16);
    expect(rows.filter(row => row.reported !== 'failed')).toEqual([]);
    expect(rows.find(row => row.tool === 'batch_set_track_settings').scenario).toContain('counted 1');
    expect(rows.find(row => row.tool === 'update_task').scenario).not.toContain('101');
  });

  it('retains mixed results and counts both thrown and returned failures', async () => {
    const tracks = load('chat/services/ChatTrackSettings');
    const chat = {
      setTrackSettings: vi
        .fn()
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({ success: false, error: 'rejected' })
        .mockRejectedValueOnce(new Error('missing')),
    };
    const result = await tracks.batchSetTrackSettings(chat, { settings_map: { genes: {}, reads: {}, bad: {} } });
    expect(result).toMatchObject({
      success: false,
      executionStatus: 'partial',
      successful_updates: 1,
      failed_updates: 2,
      results: { genes: { success: true } },
    });
  });

  it('validates task fields before changing existing values', async () => {
    const tasks = new (load('chat/services/TaskService'))({}, {});
    tasks.updateUI = vi.fn();
    tasks.tasks = [{ id: 'a', title: 'old', progress: 0 }];
    for (const input of [{ progress: NaN }, { progress: -1 }, { status: 'unknown' }]) {
      expect((await tasks.updateTask({ id: 'a', title: 'new', ...input })).success).toBe(false);
      expect((await tasks.addTask({ title: 'new', ...input })).success).toBe(false);
    }
    expect(tasks.tasks).toEqual([{ id: 'a', title: 'old', progress: 0 }]);
    expect(await tasks.updateTask({ id: 'a', progress: 100 })).toMatchObject({
      success: true,
      task: { status: 'completed' },
    });
  });

  it('does not confuse an unchanged boundary with movement', async () => {
    const commands = load('chat/services/ChatWindowCommands');
    const app = {
      currentPosition: { start: 0, end: 10 },
      navigationManager: {
        navigatePrevious() {},
        navigateNext() {
          app.currentPosition = { start: 10, end: 20 };
        },
      },
    };
    const chat = { app, getCurrentState: () => ({ viewingRegion: app.currentPosition }) };
    expect(await commands.panLeft(chat)).toMatchObject({ success: true, moved: false });
    expect(await commands.panRight(chat)).toMatchObject({ success: true, moved: true });
  });
});

describe('confirmed effects and valid negative data', () => {
  it('keeps a partial track read distinct from unavailable placeholders', async () => {
    const tracks = load('chat/services/ChatTrackSettings');
    expect(await tracks.getAllTrackSettings({})).toMatchObject({ success: false, placeholders: true });
    const trackRenderer = { getTrackSettings: type => (type === 'genes' ? undefined : { height: 12 }) };
    expect(await tracks.getAllTrackSettings({ genomeBrowser: { trackRenderer } })).toMatchObject({
      success: false,
      executionStatus: 'partial',
      settings: { reads: { height: 12 } },
    });
  });

  it('awaits persistence before applying a track update', async () => {
    const tracks = load('chat/services/ChatTrackSettings');
    const trackRenderer = {
      getTrackSettings: () => ({}),
      saveTrackSettings: async () => ({ success: false, error: 'disk' }),
      applySettingsToTrack: vi.fn(),
    };
    expect(
      await tracks.setTrackSettings(
        { genomeBrowser: { trackRenderer } },
        { track_type: 'genes', settings: { height: 10 } }
      )
    ).toMatchObject({ success: false, error: 'disk' });
    expect(trackRenderer.applySettingsToTrack).not.toHaveBeenCalled();
  });

  it('does not lose partial reset details', async () => {
    const tracks = load('chat/services/ChatTrackSettings');
    const trackRenderer = { getTrackSettings: () => ({}), applySettingsToTrack: type => type !== 'genes' };
    expect(await tracks.resetTrackSettings({ genomeBrowser: { trackRenderer } }, { track_type: 'all' })).toMatchObject({
      success: false,
      executionStatus: 'partial',
      failed_updates: 1,
      successful_updates: 9,
      results: { genes: { success: false } },
    });
  });

  it('rejects a bad batch before writing any items', async () => {
    const service = Object.create(load('chat/services/AnnotationService').prototype);
    service.app = { currentChromosome: 'test', currentAnnotations: { test: [] } };
    service._requireStructuralAnnotationPermission = vi.fn();
    for (const annotations of [[], [{ start: 1, end: 2 }, null]]) {
      await expect(service.batchCreateAnnotations({ annotations })).rejects.toThrow();
      expect(service.app.currentAnnotations.test).toEqual([]);
    }
    expect(await service.batchCreateAnnotations({ annotations: [{ start: 1, end: 2 }] })).toMatchObject({
      success: true,
      annotationsCreated: 1,
    });
  });

  it('distinguishes a cancelled file choice from a cancelled conversation', async () => {
    const Execution = require('../../src/renderer/modules/chat/services/ToolExecutionService');
    const service = new Execution({}, {});
    service._dispatch = async () => {
      throw Object.assign(new Error('dialog cancelled'), { cancelled: true });
    };
    expect(await service.execute('export_data', {})).toMatchObject({ success: false, executionStatus: 'cancelled' });
    service._dispatch = async () => {
      throw new DOMException('stop', 'AbortError');
    };
    await expect(service.execute('export_data', {})).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('accepts false as plugin data, preserves cancellation and rejects explicit lifecycle failure', async () => {
    const agent = Object.create(load('Agents/PluginAgent').prototype);
    agent.pluginManager = {
      executePluginFunction: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce({ cancelled: true }),
      enablePlugin: async () => ({ success: false, error: 'denied' }),
    };
    const params = { pluginId: 'test', functionName: 'check' };
    expect(await agent.executePlugin(params)).toMatchObject({ success: true, result: false });
    expect(await agent.callPluginFunction(params)).toMatchObject({ success: false, executionStatus: 'cancelled' });
    expect(await agent.enablePlugin(params)).toMatchObject({ success: false, error: 'denied' });
  });

  it('requires the framework to confirm benchmark state changes', async () => {
    const commands = load('chat/services/ChatBenchmarkCommands');
    const framework = {
      isRunning: true,
      isPaused: false,
      pauseBenchmark() {
        this.isPaused = true;
      },
      resumeBenchmark() {
        this.isPaused = false;
      },
      stopBenchmark() {
        this.isRunning = false;
      },
    };
    const chat = { _getBenchmarkManager: () => ({ framework }) };
    for (const action of ['pauseBenchmark', 'resumeBenchmark', 'stopBenchmark']) {
      expect((await commands[action](chat)).success).toBe(true);
    }
  });

  it('reports a rejected launch and confirms startup without waiting for completion', async () => {
    const commands = require('../../src/renderer/modules/chat/services/ChatBenchmarkCommands');
    vi.useFakeTimers();
    vi.stubGlobal('document', { getElementById: () => null });
    try {
      const framework = { isRunning: false };
      const startMainWindowBenchmark = vi
        .fn()
        .mockRejectedValueOnce(new Error('rejected'))
        .mockImplementationOnce(() => {
          framework.isRunning = true;
          return new Promise(() => {});
        });
      const bm = {
        framework,
        ui: { startMainWindowBenchmark },
        waitForInitialization: async () => {},
        showBenchmarkInterface: async () => {},
      };
      const chat = { _getBenchmarkManager: () => bm };
      const launch = async () => {
        const receipt = commands.startBenchmark(chat);
        await vi.advanceTimersByTimeAsync(250);
        return receipt;
      };
      expect(await launch()).toMatchObject({ success: false, error: 'rejected' });
      expect(await launch()).toMatchObject({ success: true, status: 'running' });
      expect((await launch()).success).toBe(false);
      expect(startMainWindowBenchmark).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('rejects a truncated read and accepts an exact range', async () => {
    const Service = load('chat/services/GenomeAnalysisService');
    const service = new Service({ getSequenceForRegion: async () => 'abc' });
    await expect(service.getSequence({ chromosome: 'test', start: 1, end: 4 })).rejects.toThrow(/range/);
    expect(await service.getSequence({ chromosome: 'test', start: 1, end: 3 })).toMatchObject({ length: 3 });
  });
});

describe('delegated receipts', () => {
  it('rejects missing and error-only child receipts and preserves valid zero values', async () => {
    const agent = Object.create(load('Agents/CoordinatorAgent').prototype);
    const executeFunction = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ isError: true })
      .mockResolvedValueOnce(0);
    agent.resolveTask = () => ({ executeFunction });
    const task = { type: 'example' };
    await expect(agent.executeTask(task)).rejects.toThrow();
    await expect(agent.executeTask(task)).rejects.toThrow();
    await expect(agent.executeTask(task)).resolves.toBe(0);
  });

  it('counts returned ChangeSet failures alongside confirmed receipts', async () => {
    const service = Object.create(load('chat/services/AnnotationService').prototype);
    service.createAnnotationChangeset = vi
      .fn()
      .mockResolvedValueOnce({ success: true, changeSet: { id: 'first' } })
      .mockResolvedValueOnce({ success: false, error: 'invalid' });
    service._describeNoOpUpdate = () => null;
    const result = await service.bulkUpdateAnnotations({ updates: [{ identifier: 'a' }, { identifier: 'b' }] });
    expect(result).toMatchObject({
      success: false,
      executionStatus: 'partial',
      errors: [{ identifier: 'b', error: 'invalid' }],
    });
    expect(result.changeSets).toHaveLength(1);
  });

  it('keeps a confirmed zero-record load distinct from cancellation', async () => {
    const files = Object.create(load('chat/services/FileOperationService').prototype);
    files.validateFilePath = async () => {};
    files.app = {
      fileManager: {
        loadFile: vi
          .fn()
          .mockResolvedValueOnce({ success: true, count: 0 })
          .mockResolvedValueOnce({ success: false, status: 'cancelled', error: 'cancelled' }),
      },
    };
    expect(await files.loadVariantFile({ filePath: 'fixture' })).toMatchObject({ success: true });
    expect(await files.loadVariantFile({ filePath: 'fixture' })).toMatchObject({ success: false, status: 'cancelled' });
  });
});
