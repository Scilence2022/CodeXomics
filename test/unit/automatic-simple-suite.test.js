/* eslint-disable no-new-func */
import StrictAutomaticEvaluator from '../../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js';
import ChatWindowCommands from '../../src/renderer/modules/chat/services/ChatWindowCommands.js';
import ToolResult from '../../src/shared/tool-result.js';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const BASE_EVALUATOR_PATH = path.join(process.cwd(), 'src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js');
const AUTOMATIC_SIMPLE_PATH = path.join(process.cwd(), 'src/renderer/modules/benchmark-suites/AutomaticSimpleSuite.js');

function loadAutomaticSimpleSuite() {
  const baseCode = fs.readFileSync(BASE_EVALUATOR_PATH, 'utf-8');
  const suiteCode = fs.readFileSync(AUTOMATIC_SIMPLE_PATH, 'utf-8');

  // Define window globally for script execution context
  global.window = {
    ToolResult,
    songBenchmarkDebug: { detectedTools: [] },
    chatManager: {
      toolExecutionTracker: {
        getSessionExecutions() {
          return [];
        },
      },
    },
  };

  // Run the base evaluator code
  const runBase = new Function('window', `${baseCode}; return window.BenchmarkEvaluatorBase;`);
  global.BenchmarkEvaluatorBase = runBase(global.window);

  // Run the suite evaluator code
  const runSuite = new Function(
    'window',
    'BenchmarkEvaluatorBase',
    `${suiteCode}; return window.AutomaticSimpleSuite;`
  );
  return runSuite(global.window, global.BenchmarkEvaluatorBase);
}

describe('AutomaticSimpleSuite', () => {
  let AutomaticSimpleSuiteClass;
  let suite;

  beforeAll(() => {
    AutomaticSimpleSuiteClass = loadAutomaticSimpleSuite();
    suite = new AutomaticSimpleSuiteClass();
  });

  it('reveals an already displayed section and accepts only an explicit expand followup', async () => {
    const uiManager = { showPanel: vi.fn(), closePanel: vi.fn() };
    const panel = document.createElement('section');
    panel.id = 'tracksSection';
    document.body.append(panel);
    const test = suite.getTests().find(item => item.id === 'ui_control_auto_05');
    const parameters = test.expectedResult.parameters;
    try {
      await ChatWindowCommands.toggleSidebarPanel({ app: { uiManager } }, parameters);
      expect(uiManager.showPanel).toHaveBeenCalledWith(panel.id);
    } finally {
      panel.remove();
    }
    const evaluator = new StrictAutomaticEvaluator({ assessmentMode: 'execution', validateToolCall: () => ({ valid: true }) });
    const run = action => {
      const calls = [{ tool_name: 'toggle_sidebar_panel', parameters, call_id: 'one' }];
      if (action) calls.push({ tool_name: 'toggle_sidebar', parameters: { action }, call_id: 'two' });
      return evaluator.evaluate(test, {
        actualResult: { nativeFunctionCalls: calls },
        llmInteractionData: { response: { toolExecutions: calls.map(call => ({ ...call, success: true })) } },
      });
    };
    expect(run().success).toBe(true);
    expect(run('expand').success).toBe(true);
    expect(run('collapse').success).toBe(false);
  });

  it('restores the original sidebar and section after the tracks benchmark', async () => {
    const sidebar = document.createElement('aside');
    sidebar.id = 'sidebar';
    sidebar.className = 'collapsed';
    sidebar.innerHTML = '<section id="tracksSection" class="section-collapsed" style="display:none"></section>';
    document.body.append(sidebar);
    const uiManager = {
      getActiveSidebarView: () => 'inspect',
      setActiveSidebarView: vi.fn(),
      toggleSidebarSectionCollapsed: vi.fn(),
    };
    const chatManager = { app: { uiManager }, toggleSidebar: vi.fn(), toggleSidebarPanel: vi.fn() };
    const cleanup = [];
    try {
      const test = suite.getTests().find(item => item.id === 'ui_control_auto_05');
      await test.setup({ chatManager, deferCleanup: fn => cleanup.push(fn) });
      sidebar.firstChild.classList.remove('section-collapsed');
      for (const restore of cleanup.reverse()) await restore();
      expect(chatManager.toggleSidebarPanel).toHaveBeenCalledWith({ panel_name: 'tracks', action: 'hide' });
      expect(chatManager.toggleSidebar).toHaveBeenCalledWith({ action: 'collapse' });
      expect(uiManager.setActiveSidebarView).toHaveBeenCalledWith('inspect');
      expect(uiManager.toggleSidebarSectionCollapsed).toHaveBeenCalledWith('tracksSection');
    } finally {
      sidebar.remove();
    }
  });

  it('prepares an isolated edit queue for individual runs and restores it after setup failure', async () => {
    const actions = [{ id: 'original' }];
    const clipboard = { source: 'previous' };
    const manager = {
      actions,
      clipboard,
      genomeBrowser: { currentChromosome: 'fixture' },
      async copySequence() {
        this.actions.push({ id: 'copy' });
        this.clipboard = { source: 'test' };
        return { success: true };
      },
      updateActionListUI() {},
      updateStats() {},
      notifyActionsTrackUpdate() {},
    };
    window.actionManager = manager;
    try {
      for (const id of ['edit_auto_02', 'edit_auto_07', 'edit_auto_09']) {
        const test = suite.getTests().find(item => item.id === id);
        const cleanups = [];
        await test.setup({ deferCleanup: fn => cleanups.push(fn) });
        expect(manager.actions).toHaveLength(id === 'edit_auto_02' ? 0 : 1);
        expect(manager.clipboard.source).toBe('test');
        if (id === 'edit_auto_07') expect(test.assertCallOnly).toBe(true);
        manager.actions.length = 0;
        cleanups[0]();
        expect(manager.actions).toBe(actions);
        expect(manager.clipboard).toBe(clipboard);
        expect(actions).toEqual([{ id: 'original' }]);
      }
      manager.copySequence = async () => {
        throw new Error('fixture unavailable');
      };
      const cleanups = [];
      await expect(suite.prepareEditQueue({ deferCleanup: fn => cleanups.push(fn) }, { queued: true })).rejects.toThrow(
        'fixture unavailable'
      );
      cleanups[0]();
      expect(manager.actions).toBe(actions);
      expect(manager.clipboard).toBe(clipboard);
    } finally {
      delete window.actionManager;
    }
  });

  it('only cleans up views created by the test and returns to the starting view', () => {
    const views = new Map([
      ['first', {}],
      ['active', {}],
    ]);
    const manager = {
      views,
      activeViewId: 'active',
      createNewView() {
        views.set('seed', {});
        return 'seed';
      },
      switchToView(id) {
        this.activeViewId = id;
      },
      closeView(id) {
        views.delete(id);
      },
    };
    const cleanups = [];
    suite.prepareViews(
      {
        chatManager: {
          app: { viewManager: manager },
          getLastExecutionData: () => ({
            toolResults: [{ tool: 'open_new_view', success: true, result: { viewId: 'opened' } }],
          }),
        },
        deferCleanup: fn => cleanups.push(fn),
      },
      { seed: true, startOnFirst: true }
    );
    expect(manager.activeViewId).toBe('first');
    views.set('opened', {});
    views.set('unrelated', {});
    cleanups[0]();
    expect(manager.activeViewId).toBe('active');
    expect([...views.keys()]).toEqual(['first', 'active', 'unrelated']);
  });

  it('isolates tasks and highlights when clearing either collection', async () => {
    const tasks = [{ title: 'original' }];
    const highlights = [{ start: 3, end: 5 }];
    const task = {
      tasks,
      isCollapsed: true,
      panelVisibilityOverride: false,
      updateUI() {},
      async addTask(item) {
        this.tasks.push(item);
        this.isCollapsed = false;
        return { success: true };
      },
    };
    const app = {
      highlights,
      highlightManager: {
        addHighlight(item) {
          app.highlights.push(item);
        },
        renderHighlights() {},
      },
    };
    const cleanups = [];
    const context = { chatManager: { app, services: { task } }, deferCleanup: fn => cleanups.push(fn) };
    for (const id of ['task_auto_03', 'nav_auto_17']) {
      await suite
        .getTests()
        .find(item => item.id === id)
        .setup(context);
    }
    expect(task.tasks[0].title).toBe('Benchmark checklist fixture');
    expect(app.highlights[0].label).toBe('benchmark_focus');
    task.tasks.length = app.highlights.length = 0;
    for (const cleanup of cleanups.reverse()) cleanup();
    expect(task.tasks).toBe(tasks);
    expect(task.isCollapsed).toBe(true);
    expect(tasks).toHaveLength(1);
    expect(app.highlights).toBe(highlights);
    expect(highlights).toHaveLength(1);
  });

  describe('Initialization and Config', () => {
    it('should initialize suite metadata correctly', () => {
      expect(suite.getName()).toBe('Automatic Simple Tests');
      expect(suite.suiteId).toBe('automatic_simple');
      expect(suite.getTests()).toBeInstanceOf(Array);
    });

    it('should contain the new UI style switching test cases', () => {
      const tests = suite.getTests();
      const testIds = tests.map(t => t.id);

      // Verify the new style switching test cases exist
      expect(testIds).toContain('settings_auto_05');
      expect(testIds).toContain('settings_auto_06');
      expect(testIds).toContain('nav_auto_19');

      // Verify details of settings_auto_05 (Switch UI Style Theme)
      const test05 = tests.find(t => t.id === 'settings_auto_05');
      expect(test05.type).toBe('function_call');
      expect(test05.category).toBe('system');
      expect(test05.complexity).toBe('simple');
      expect(test05.evaluation).toBe('automatic');
      expect(test05.expectedResult.tool_name).toBe('switch_ui_style');
      expect(test05.expectedResult.parameters.style_name).toBe('professional');

      // Verify details of settings_auto_06 (Switch to Midnight Mode)
      const test06 = tests.find(t => t.id === 'settings_auto_06');
      expect(test06.type).toBe('function_call');
      expect(test06.category).toBe('system');
      expect(test06.complexity).toBe('simple');
      expect(test06.evaluation).toBe('automatic');
      expect(test06.expectedResult.tool_name).toBe('switch_ui_style');
      expect(test06.expectedResult.parameters.style_name).toBe('midnight');
      expect(test06.expectedResult.parameters).not.toHaveProperty('dark_mode');

      const restoreViewStateTest = tests.find(t => t.id === 'nav_auto_19');
      expect(restoreViewStateTest.name).toBe('Restore View State');
      expect(restoreViewStateTest.expectedResult.tool_name).toBe('restore_view_state');
      expect(restoreViewStateTest.expectedResult.parameters.name).toBe('benchmark smoke view');
    });

    it('should resolve default directory fallback and build paths correctly', () => {
      // Custom default directory fallback check
      expect(suite.getDefaultDirectory()).toBe('./test_data/');
      expect(suite.buildFilePath('ECOLI.gbk')).toBe('./test_data/ECOLI.gbk');

      // Set custom directory
      suite.setConfiguration({ defaultDirectory: '/custom/dir' });
      expect(suite.getDefaultDirectory()).toBe('/custom/dir');
      expect(suite.buildFilePath('ECOLI.gbk')).toBe('/custom/dir/ECOLI.gbk');
    });
  });

  describe('Evaluation Logic', () => {
    it('evaluateBasicFunctionCall should successfully evaluate matching tool and params', async () => {
      const testResult = {
        testId: 'settings_auto_05',
        testName: 'Switch UI Style Theme',
        maxScore: 5,
        bonusScore: 1,
      };

      const expectedResult = {
        tool_name: 'switch_ui_style',
        parameters: {
          style_name: 'professional',
        },
      };

      const actualResult = {
        tool_name: 'switch_ui_style',
        parameters: {
          style_name: 'professional',
        },
      };

      const evalResult = await suite.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);
      expect(evalResult.success).toBe(true);
      expect(evalResult.score).toBe(5);
    });

    it('evaluateBasicFunctionCall should deduct score on incorrect parameters', async () => {
      const testResult = {
        testId: 'settings_auto_05',
        testName: 'Switch UI Style Theme',
        maxScore: 5,
        bonusScore: 1,
      };

      const expectedResult = {
        tool_name: 'switch_ui_style',
        parameters: {
          style_name: 'professional',
        },
      };

      const actualResult = {
        tool_name: 'switch_ui_style',
        parameters: {
          style_name: 'midnight', // Incorrect theme
        },
      };

      const evalResult = await suite.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);
      expect(evalResult.score).toBeLessThan(5);
    });

    it('evaluateBasicFunctionCall should fail evaluation on wrong tool name', async () => {
      const testResult = {
        testId: 'settings_auto_05',
        testName: 'Switch UI Style Theme',
        maxScore: 5,
        bonusScore: 1,
      };

      const expectedResult = {
        tool_name: 'switch_ui_style',
        parameters: {
          style_name: 'professional',
        },
      };

      const actualResult = {
        tool_name: 'toggle_settings_modal', // Incorrect tool
        parameters: {
          action: 'open',
        },
      };

      const evalResult = await suite.evaluateBasicFunctionCall(actualResult, expectedResult, testResult);
      expect(evalResult.success).toBe(false);
      expect(evalResult.score).toBe(0);
    });
  });

  describe('Isolation helpers and execution ordering', () => {
    it('lists every test explicitly in getPreferredTestOrder and places exports/snapshots before mutations', () => {
      const tests = suite.getTests();
      const order = suite.getPreferredTestOrder();
      expect(new Set(order).size).toBe(tests.length);
      expect(tests.map(t => t.id)).toEqual(order);

      const indexOf = id => order.indexOf(id);
      // Clean-state exports and track snapshots must precede track toggles, annotations, edits, and UI overlays.
      expect(indexOf('export_auto_01')).toBeLessThan(indexOf('track_auto_02'));
      expect(indexOf('fileop_auto_01')).toBeLessThan(indexOf('settings_auto_04'));
      expect(indexOf('fileop_auto_03')).toBeLessThan(indexOf('edit_auto_11'));
      expect(indexOf('fileop_auto_03')).toBeLessThan(indexOf('annot_auto_01'));
      // Sequence edits stay late, with call-only execute_actions last among them.
      expect(indexOf('edit_auto_01')).toBeGreaterThan(indexOf('annot_auto_06'));
      expect(indexOf('edit_auto_07')).toBeGreaterThan(indexOf('edit_auto_09'));
      expect(indexOf('edit_auto_07')).toBeGreaterThan(indexOf('edit_auto_11'));
      // Queue-only edit instructions must not mention "execute" (which could trigger TurnRequirements execute_actions).
      for (const id of ['edit_auto_02', 'edit_auto_03', 'edit_auto_04', 'edit_auto_05', 'edit_auto_06']) {
        const test = tests.find(item => item.id === id);
        expect(test.instruction).not.toMatch(/\bexecute\b/i);
        expect(test.instruction).not.toMatch(/without user confirmation/i);
      }
    });

    it('suspends draftKey persistence in prepareEditQueue and restores audit/history state', async () => {
      const originalHistory = [{ id: 'hist-1' }];
      const originalAudit = [{ outcome: 'Saved' }];
      const manager = {
        actions: [{ id: 'orig' }],
        actionHistory: originalHistory,
        queueAudit: originalAudit,
        clipboard: null,
        nextActionId: 7,
        draftKey: 'editQueue.v2.test',
        draftName: 'user-draft',
        draftRevision: 3,
        genomeBrowser: { currentChromosome: 'U00096' },
        updateActionListUI() {},
        updateStats() {},
        notifyActionsTrackUpdate() {},
      };
      window.actionManager = manager;
      try {
        const cleanups = [];
        await suite.prepareEditQueue({ deferCleanup: fn => cleanups.push(fn) });
        expect(manager.draftKey).toBeNull();
        manager.actionHistory.push({ id: 'temp' });
        manager.queueAudit.push({ outcome: 'Cancelled' });
        cleanups[0]();
        expect(manager.draftKey).toBe('editQueue.v2.test');
        expect(manager.actionHistory).toBe(originalHistory);
        expect(manager.queueAudit).toBe(originalAudit);
        expect(originalHistory).toEqual([{ id: 'hist-1' }]);
        expect(originalAudit).toEqual([{ outcome: 'Saved' }]);
      } finally {
        delete window.actionManager;
      }
    });

    it.each(['finish', 'abort'])('discards annotation proposals without a curator dialog on %s', async mode => {
      for (const name of ['AnnotationChangeSetService', 'AnnotationService', 'ToolExecutionService']) {
        const source = fs.readFileSync(
          path.join(process.cwd(), 'src/renderer/modules/chat/services', name + '.js'),
          'utf8'
        );
        new Function('window', source)(window);
      }
      const existing = { id: 'lacZ', type: 'gene', qualifiers: { gene: 'lacZ' } };
      const original = { U00096: [existing] };
      const app = {
        loadedGenomePath: '/tmp/test.gbk',
        currentChromosome: 'U00096',
        currentAnnotations: original,
        userDefinedFeatures: { U00096: [] },
        sidecarManager: { get: vi.fn(async () => ({})), setAndForceSave: vi.fn() },
        confirmAnnotationChangeSet: vi.fn(),
      };
      const chatManager = { app, benchmarkAutomationActive: true, services: { file: {} } };
      const live = new window.AnnotationService(app, chatManager);
      chatManager.services.annotation = live;
      const executor = new window.ToolExecutionService(app, chatManager);
      const controller = new AbortController();
      const cleanups = [];
      await suite.prepareAnnotations(
        { chatManager, deferCleanup: fn => cleanups.push(fn), signal: controller.signal },
        { seed: { name: 'fakG', type: 'gene', start: 500000, end: 501500 } }
      );
      app.userDefinedFeatures.U00096.push({ id: 'temporary' });
      const proposal = await executor.execute('update_annotation', { identifier: 'fakG', updates: { note: 'test' } });
      expect(proposal).toMatchObject({ success: true, applied: false, changeSet: { status: 'awaiting_approval' } });
      const bulk = await executor.execute('bulk_update_annotations', {
        updates: [{ identifier: 'fakG', updates: { note: 'bulk test' } }],
      });
      expect(bulk).toMatchObject({
        success: true,
        applied: false,
        changeSets: [{ changeSet: { status: 'awaiting_approval' } }],
      });
      const changeSetId = proposal.changeSet.id;
      expect((await executor.execute('get_annotation_changeset', { changeSetId })).changeSet.id).toBe(changeSetId);
      await expect(chatManager.benchmarkAnnotationService.deleteAnnotationChangeset({ changeSetId })).rejects.toThrow(
        'durable'
      );
      chatManager.getLastExecutionData = () => ({ toolResults: [{ result: proposal }, { result: bulk }] });
      if (mode === 'abort') controller.abort();
      else await cleanups[0]();
      expect(chatManager.benchmarkAnnotationService).toBeUndefined();
      expect(app.currentAnnotations).toBe(original);
      expect(original.U00096).toEqual([existing]);
      expect(app.userDefinedFeatures.U00096).toEqual([]);
      await cleanups[0]();
      expect(app.confirmAnnotationChangeSet).not.toHaveBeenCalled();
      expect(app.sidecarManager.get).not.toHaveBeenCalled();
      expect(app.sidecarManager.setAndForceSave).not.toHaveBeenCalled();
      expect(chatManager.services.annotation).toBe(live);
      await expect(live.getAnnotationChangeset({ changeSetId })).rejects.toThrow('not found');
    });

    it('isolates saved view states and bookmarks and seeds restore targets', async () => {
      const store = { bookmarks: [{ name: 'user-bm' }], viewStates: [{ name: 'user-vs' }] };
      let savedCalls = 0;
      const chatManager = {
        app: {},
        configManager: {
          get: (k, d) => store[k] ?? d,
          set: async (k, v) => {
            store[k] = v;
          },
          save: async () => {},
        },
        getAllStoredViewStates: () => store.viewStates,
        setStoredViewStates: v => {
          store.viewStates = v;
        },
        findSavedViewState: ({ name }) => ({ viewState: store.viewStates.find(s => s.name === name) || null }),
        saveViewState: async ({ name }) => {
          savedCalls += 1;
          store.viewStates = [...store.viewStates, { name }];
          return { success: true };
        },
      };
      const cleanups = [];
      await suite.prepareSavedViewsAndBookmarks(
        { chatManager, deferCleanup: fn => cleanups.push(fn) },
        { seedViewState: 'benchmark smoke view' }
      );
      expect(savedCalls).toBe(1);
      expect(store.viewStates.some(s => s.name === 'benchmark smoke view')).toBe(true);
      store.bookmarks.push({ name: 'Test bookmark' });
      await cleanups[0]();
      expect(store.bookmarks).toEqual([{ name: 'user-bm' }]);
      expect(store.viewStates).toEqual([{ name: 'user-vs' }]);
    });

    it('restores modified track visibility after a toggle test', async () => {
      const visible = new Set(['genes', 'gc']);
      const chatManager = {
        getTrackStatus: () => ({ visibleTracks: [...visible] }),
        toggleTrack: async ({ track_name, visible: v }) => {
          if (v) visible.add(track_name);
          else visible.delete(track_name);
          return { success: true };
        },
      };
      const cleanups = [];
      await suite.prepareTrackVisibility({ chatManager, deferCleanup: fn => cleanups.push(fn) });
      await chatManager.toggleTrack({ track_name: 'genes', visible: false });
      expect(visible.has('genes')).toBe(false);
      await cleanups[0]();
      expect(visible.has('genes')).toBe(true);
      expect(visible.has('gc')).toBe(true);
    });
  });
});
