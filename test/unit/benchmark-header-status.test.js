/**
 * Hiding the benchmark interface via the top banner button hides the progress
 * panel during long runs. These tests cover the status-bar digest shown in its
 * place: run state, progress, pass/fail/skip tally, elapsed time, current test
 * name, and full tooltip.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '../../src/renderer/modules/BenchmarkUI.js';

describe('benchmark status bar digest when panel is hidden', () => {
  let ui;

  beforeEach(() => {
    document.body.innerHTML =
      '<div id="benchmarkInterface" style="display: none;"></div>' +
      '<span id="benchmarkRunStatus" role="status" hidden></span>';

    ui = Object.create(window.BenchmarkUI.prototype);
    ui.runStats = ui.createEmptyRunStats();
    ui.framework = { totalTestCount: 0, getTotalTestCount: () => 40 };
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  const status = () => document.getElementById('benchmarkRunStatus');

  it('stays hidden while idle', () => {
    ui.updateHeaderStatus();
    expect(status().hidden).toBe(true);
  });

  it('stays hidden while the benchmark panel is visible', () => {
    document.getElementById('benchmarkInterface').style.display = 'block';
    ui.setRunState('running');
    expect(status().hidden).toBe(true);
  });

  it('counts a skip as completed without increasing failures', () => {
    ui.setRunState('running');
    ui.updateIndividualTestCount({ status: 'skipped', success: false });
    ui.updateHeaderStatus();
    expect(ui.runStats).toMatchObject({ completed: 1, skipped: 1, passed: 0, failed: 0 });
    expect(status().hidden).toBe(false);
    expect(status().textContent).toContain('↷ 1');
    const testResults = [{ status: 'skipped', success: false, metrics: {} }];
    expect(ui.extractAllLLMInteractionData({ testSuiteResults: [{ testResults }] }, { failedOnly: true })).toEqual([]);
  });

  it('shows progress, tally, elapsed time, current test and suite tooltip while running', () => {
    ui.framework.totalTestCount = 24;
    ui.startTime = Date.now() - 121_000;
    ui.setRunState('running');
    ui.runStats.currentSuite = 'automatic_simple';
    ui.runStats.currentTest = 'navigate_to_gene';
    ui.updateIndividualTestCount({ success: true });
    ui.updateIndividualTestCount({ success: true });
    ui.updateIndividualTestCount({ success: false });
    ui.updateHeaderStatus();

    const text = status().textContent;
    expect(status().hidden).toBe(false);
    expect(status().dataset.state).toBe('running');
    expect(text).toContain('Running');
    expect(text).toContain('3/24 (13%)');
    expect(text).toContain('✓ 2');
    expect(text).toContain('✗ 1');
    expect(text).toContain('02:01');
    expect(text).toContain('▶ navigate_to_gene');
    expect(status().title).toContain('Automatic Simple Tests');
    expect(status().title).toContain('navigate_to_gene');
  });

  it('drops the in-flight test once the run is no longer running', () => {
    ui.framework.totalTestCount = 2;
    ui.setRunState('running');
    ui.runStats.currentTest = 'navigate_to_gene';
    ui.updateIndividualTestCount({ success: true });
    ui.updateIndividualTestCount({ success: true });

    ui.setRunState('completed');

    const text = status().textContent;
    expect(text).toContain('Completed');
    expect(text).toContain('2/2 (100%)');
    expect(text).not.toContain('navigate_to_gene');
  });

  it('keeps the tally visible after a manual stop', () => {
    ui.framework.totalTestCount = 10;
    ui.setRunState('running');
    ui.updateIndividualTestCount({ success: false });

    ui.setRunState('stopped');

    expect(status().textContent).toContain('Stopped');
    expect(status().textContent).toContain('1/10 (10%)');
    expect(status().textContent).toContain('✗ 1');
  });

  it('renders the test id as plain text rather than injecting markup', () => {
    ui.framework.totalTestCount = 1;
    ui.setRunState('running');
    ui.runStats.currentTest = '<img src=x onerror=alert(1)>';
    ui.updateHeaderStatus();

    expect(status().querySelector('img')).toBeNull();
    expect(status().textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('repaints from the progress callback the framework actually drives', () => {
    ui.framework.totalTestCount = 4;
    ui.startTime = Date.now();
    ui.setRunState('running');

    ui.updateMainWindowTestProgress(0.25, 'load_genome', { status: 'passed', success: true }, 'automatic_simple');

    const text = status().textContent;
    expect(text).toContain('1/4 (25%)');
    expect(text).toContain('✓ 1');
    expect(text).toContain('load_genome');
  });

  it('survives a missing framework, reporting the run from its own tally', () => {
    ui.framework = null;
    ui.setRunState('running');
    ui.updateIndividualTestCount({ success: true });
    ui.updateHeaderStatus();

    expect(status().textContent).toContain('Running');
    expect(status().textContent).toContain('✓ 1');
  });

  it('does nothing when the status bar element is not on screen', () => {
    document.body.innerHTML = '';

    expect(() => ui.updateHeaderStatus()).not.toThrow();
  });

  it('omits the upward collapse button from the benchmark interface', () => {
    const el = ui.createBenchmarkInterface();
    expect(el.querySelector('.minimize-benchmark-btn')).toBeNull();
    expect(el.querySelector('#benchmarkHeaderStatus')).toBeNull();
    expect(el.querySelector('.close-benchmark-btn')).not.toBeNull();
  });
});
