import { beforeAll, describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const topics = require('../../src/renderer/modules/ActionReference');
const buildMenu = require('../../src/main/menus/genome');
const Integration = require('../../tools_registry/builtin_tools_integration');

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
});

describe('Actions reference', () => {
  it('routes every native menu entry to its own topic', () => {
    const sendToCurrentMainWindow = vi.fn();
    const menu = buildMenu([], { sendToCurrentMainWindow }, { buildRecentProjectsSubmenu: () => [] });
    const items = menu.find(item => item.label === 'Actions').submenu.filter(item => item.click);
    expect(items).toHaveLength(17);
    expect(new Set(topics.map(topic => topic.id)).size).toBe(17);
    items.forEach(item => item.click());
    expect(sendToCurrentMainWindow.mock.calls).toEqual(topics.map(topic => ['open-action-reference', topic.id]));
  });

  it('supports bilingual discovery and rejects invalid ids', () => {
    const reference = window.actionReference;
    expect(reference.list({ query: '诱变' }).count).toBe(2);
    expect(reference.list({ query: 'Gibson assembly' }).topics[0].id).toBe('gibson');
    expect(reference.open({ id: 'unknown' }).success).toBe(false);
    const matches = new Integration().analyzeBuiltInToolRelevance('打开克隆概览');
    expect(matches.map(match => match.name)).toEqual(
      expect.arrayContaining(['list_action_topics', 'open_action_topic'])
    );
  });

  it('keeps notes separate and out of both tool results', () => {
    const reference = window.actionReference;
    reference.open({ id: 'pcr' });
    const field = document.querySelector('.action-reference textarea');
    field.value = 'private note';
    field.dispatchEvent(new Event('input'));
    reference.open({ id: 'protein' });
    expect(field.value).toBe('');
    expect(JSON.stringify(reference.open({ id: 'pcr' }))).not.toContain('private note');
    expect(field.value).toBe('private note');
    expect(JSON.stringify(reference.list())).not.toContain('private note');
  });
});

describe('Actions local report viewer', () => {
  it('isolates all topic inventories, treats markup as text and keeps file content private', async () => {
    const ref = window.actionReference;
    for (const topic of topics) {
      ref.open({ id: topic.id });
      const input = document.querySelector('.action-reference input[type=file]');
      const file = new File(['<img>'], 'secret.txt');
      file.text = async () => '<img>';
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await input.onchange();
      const result = ref.listReports({ id: topic.id });
      expect(result.count).toBe(1);
      expect(result.reports[0]).toEqual({ key: expect.any(String), id: topic.id, format: 'txt', bytes: 5 });
      expect(document.querySelector('.report-preview img')).toBeNull();
      expect(document.querySelector('.report-preview').textContent).toBe('<img>');
    }
    expect(ref.listReports().count).toBe(17);
    const key = ref.listReports({ id: 'pcr' }).reports[0].key;
    expect(ref.open({ id: 'protein', report_key: key }).success).toBe(false);
    expect(ref.open({ id: 'pcr', report_key: key }).success).toBe(true);
    document.querySelector('.remove-report').click();
    expect(ref.listReports({ id: 'pcr' }).count).toBe(0);
    expect(ref.open({ id: 'pcr', report_key: key }).success).toBe(false);
    expect(ref.listReports({ id: 'invalid' }).success).toBe(false);
  });

  it('rejects videos outside the tutorial and releases local video URLs on topic changes', async () => {
    const ref = window.actionReference;
    ref.open({ id: 'rna' });
    const input = document.querySelector('.action-reference input[type=file]');
    Object.defineProperty(input, 'files', { value: [new File(['local'], 'demo.mp4')], configurable: true });
    await input.onchange();
    expect(document.querySelector('.report-status').textContent).toContain('Unsupported');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:local', revokeObjectURL });
    try {
      ref.open({ id: 'pcr_overview' });
      await input.onchange();
      const player = document.querySelector('.report-preview video');
      expect(player.controls).toBe(true);
      player.pause = vi.fn();
      ref.open({ id: 'rna' });
      expect(player.pause).toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:local');
      ref.open({ id: 'pcr_overview' });
      document.querySelector('.report-preview video').pause = vi.fn();
      document.querySelector('.remove-report').click();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('advertises inventory and viewing tools for report requests', () => {
    const integration = new Integration();
    for (const query of ['查看导入的报告', 'open imported reports']) {
      const names = integration.analyzeBuiltInToolRelevance(query).map(item => item.name);
      expect(names).toEqual(expect.arrayContaining(['list_action_reports', 'open_action_topic']));
    }
  });
});

describe('Actions discovery and navigation', () => {
  it('resolves every English and Chinese menu title and exposes the viewer limits', () => {
    const integration = new Integration();
    const ref = window.actionReference;
    for (const topic of topics) {
      for (const query of [topic.title, topic.zh]) {
        const result = ref.list({ query });
        expect(
          result.topics.map(item => item.id),
          query
        ).toContain(topic.id);
        const names = integration.analyzeBuiltInToolRelevance('打开 ' + query).map(tool => tool.name);
        expect(names, query).toContain('list_action_topics');
        expect(
          names.filter(name => name === 'open_action_topic'),
          query
        ).toHaveLength(1);
      }
      const { capabilities } = ref.open({ id: topic.id }).topic;
      expect(capabilities.sequenceExecution).toBe(false);
      expect(capabilities.localVideo).toBe(topic.id === 'pcr_overview');
      expect(document.querySelector('.video-hint').hidden).toBe(!capabilities.localVideo);
    }
    for (const query of ['PCR and Mutagenesis · Local Video', '本地视频', 'tutorial video']) {
      expect(ref.list({ query }).topics.map(t => t.id)).toEqual(['pcr_overview']);
    }
  });

  it('remembers the selected report per topic and falls back after removal', async () => {
    const ref = window.actionReference;
    ref.open({ id: 'pcr' });
    const input = document.querySelector('.action-reference input[type=file]');
    const list = document.querySelector('.report-list');
    for (const name of ['one.txt', 'two.txt']) {
      const file = new File([name], name);
      file.text = async () => name;
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await input.onchange();
    }
    const key = list.value;
    ref.open({ id: 'protein' });
    ref.open({ id: 'pcr' });
    expect(list.value).toBe(key);
    expect(document.querySelector('.action-topic').selectedOptions[0].text).toContain('2 📎');
    document.querySelector('.remove-report').click();
    expect(list.value).not.toBe(key);
    expect(list.selectedOptions[0].text).toContain('one.txt');
    document.querySelector('.remove-report').click();
    expect(document.querySelector('.report-details').hidden).toBe(true);
  });
});
