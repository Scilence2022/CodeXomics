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
