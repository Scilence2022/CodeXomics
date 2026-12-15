/* eslint-disable no-new-func */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';

const BASE_EVALUATOR_PATH = path.join(process.cwd(), 'src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js');
const AUTOMATIC_SIMPLE_PATH = path.join(process.cwd(), 'src/renderer/modules/benchmark-suites/AutomaticSimpleSuite.js');

function loadAutomaticSimpleSuite() {
  const baseCode = fs.readFileSync(BASE_EVALUATOR_PATH, 'utf-8');
  const suiteCode = fs.readFileSync(AUTOMATIC_SIMPLE_PATH, 'utf-8');

  // Define window globally for script execution context
  global.window = {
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
});
