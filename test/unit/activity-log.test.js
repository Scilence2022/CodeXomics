import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const ActivityLog = require('../../src/renderer/modules/ActivityLog');
const Execution = require('../../src/renderer/modules/chat/services/ToolExecutionService');
const I18n = require('../../src/renderer/modules/I18nManager');

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Activity Log', () => {
  it('limits in-memory fallback to 500 summaries and strips directory names', () => {
    const log = new ActivityLog();
    for (let i = 0; i < 501; i++) log.file('/private/' + i, 'success');
    log.file('C:\\private\\test.gbk', 'warning');
    expect(log.entries).toHaveLength(500);
    expect(log.entries[0].detail).toBe('test.gbk');
    expect(log.entries.at(-1).detail).toBe('2');
    expect(JSON.stringify(log.entries)).not.toContain('private');
    expect(new ActivityLog().entries).toEqual([]);
  });

  it('preserves tool outcomes without storing inputs, outputs, exceptions or background calls', async () => {
    const activityLog = new ActivityLog();
    const service = new Execution({ activityLog }, {});
    const error = new DOMException('private', 'AbortError');
    service._dispatch = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'private' })
      .mockRejectedValueOnce(error)
      .mockResolvedValue({ success: true, value: 'private' });
    await service.execute('first', { key: 'private' }, { executionContext: { source: 'cli' } });
    await expect(service.execute('second', {})).rejects.toBe(error);
    await service.execute('third', {}, { executionContext: { source: 'mcp' } });
    await service.execute('context', {}, { executionContext: { internalContextFetch: true } });
    service.chatManager.benchmarkAutomationActive = true;
    await service.execute('benchmark', {});
    expect(activityLog.entries.map(e => [e.status, e.detail])).toEqual([
      ['success', 'MCP · third'],
      ['cancelled', 'ChatBox · second'],
      ['failed', 'CLI · first'],
    ]);
    expect(JSON.stringify(activityLog.entries)).not.toContain('private');
  });

  it('filters live entries, exports just the matches and confirms before clearing the whole log', async () => {
    const html = readFileSync(require.resolve('../../src/renderer/index.html'), 'utf8');
    const page = new DOMParser().parseFromString(html, 'text/html');
    document.body.append(page.getElementById('activityLogBtn'), page.getElementById('activityLogDialog'));
    const dialog = document.querySelector('dialog');
    dialog.showModal = () => {
      dialog.open = true;
    };
    const manager = new I18n();
    manager.catalog = { common: require('../../src/locales/zh-CN/common.json') };
    vi.stubGlobal('i18nManager', manager);
    manager.updateDOM();
    const log = new ActivityLog();
    document.getElementById('activityLogBtn').click();
    expect(log.list.textContent).toContain('暂无活动');
    expect(dialog.querySelector('[role="alert"]').hidden).toBe(false);
    log.file('/private/<img>.gbk', 'failed');
    log.file('another.gbk', 'success');
    log.record('edit', 'success', { total: 2 });
    await vi.waitFor(() => expect(log.list.children).toHaveLength(3));
    expect(log.list.textContent).toContain('共 2 项');
    expect(log.list.querySelector('img')).toBeNull();
    log.category.value = 'import';
    log.search.value = 'GBK';
    log.status.value = 'failed';
    log.search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(log.list.children).toHaveLength(1);
    const create = vi.fn(() => 'blob:activity');
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    log.exportButton.click();
    const reader = new FileReader();
    const json = new Promise(resolve => {
      reader.onload = () => resolve(reader.result);
    });
    reader.readAsText(create.mock.calls[0][0]);
    expect(JSON.parse(await json)).toEqual([log.entries[2]]);
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    log.clearButton.click();
    expect(log.entries).toHaveLength(3);
    log.clearButton.click();
    expect(log.entries).toHaveLength(0);
    expect(log.exportButton.disabled).toBe(true);
  });
});

describe('Activity sources', () => {
  it('coalesces navigation and skips unchanged tracks and benchmark events', () => {
    vi.useFakeTimers();
    try {
      const browser = { windowId: 'win_2_123', chatManager: { isBenchmarkMode: () => false } };
      const log = new ActivityLog(browser);
      log.position('zoom', 'chr1', 1, 100);
      log.position('zoom', 'C:\\private\\chr1', 20, 80);
      log.tracks(new Set(['genes']), new Set(['genes']));
      vi.advanceTimersByTime(400);
      expect(log.entries).toHaveLength(1);
      expect(log.entries[0]).toMatchObject({
        windowId: browser.windowId,
        category: 'navigation',
        detail: { action: 'zoom', region: 'chr1:20-80' },
      });
      log.tracks(new Set(['genes']), new Set(['reads', 'variants']));
      expect(log.entries[0].detail).toEqual({ action: 'visibility', shown: 2, hidden: 1 });
      browser.chatManager.isBenchmarkMode = () => true;
      log.record('chat', 'success', { action: 'turn' });
      log.position('drag', 'chr1', 2, 50);
      vi.advanceTimersByTime(500);
      expect(log.entries).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports tab failures without storing IPC errors and translates source and destination', async () => {
    require('../../src/renderer/modules/GenomeTabManager');
    const log = new ActivityLog({ windowId: 'win_2_123' });
    const tabs = Object.create(window.GenomeTabManager.prototype);
    tabs.genomeBrowser = { activityLog: log };
    tabs.showError = vi.fn();
    vi.stubGlobal('electronAPI', {
      switchWindowTab: vi.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValue({ success: true }),
    });
    await tabs.switchToGenomeTab('win_3_456');
    await tabs.switchToGenomeTab('win_4_789');
    expect(log.entries.map(entry => entry.status)).toEqual(['success', 'failed']);
    expect(JSON.stringify(log.entries)).not.toContain('private');
    const manager = new I18n();
    vi.stubGlobal('i18nManager', manager);
    manager.catalog = { common: require('../../src/locales/en/common.json') };
    expect(log.describe(log.entries[0])).toBe('Tab 2 · Switch to tab 4');
    manager.catalog = { common: require('../../src/locales/zh-CN/common.json') };
    expect(log.describe(log.entries[1])).toBe('标签页 2 · 切换至标签页 3');
  });
});
