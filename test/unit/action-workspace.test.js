import { beforeAll, describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const topics = require('../../src/renderer/modules/ActionReference');
const Workspace = require('../../src/renderer/modules/actions/workspace/ActionWorkspace');
const Viewer = require('../../src/renderer/modules/actions/workspace/ActionReportViewer');
const q = selector => document.querySelector('.action-reference ' + selector);
const api = window.actionReference;

beforeAll(() => {
  HTMLDialogElement.prototype.show = function () {
    this.open = true;
  };
  window.Papa = require('papaparse');
});

describe('Local action projects', () => {
  it('opens distinct topic tabs, pins a topic and restores the note pane', () => {
    api.open({ id: 'rna', pane: 'notes' });
    q('.aw-star').click();
    q('.action-notes').value = 'personal note';
    q('.action-notes').oninput();
    q('.aw-version').click();
    api.open({ id: 'protein' });
    q('.aw-tabs button').click();
    expect(q('[data-panel=notes]').hidden).toBe(false);
    expect(q('.action-notes').value).toBe('personal note');
    expect(q('.aw-star').getAttribute('aria-pressed')).toBe('true');
    q('[data-pane=history]').click();
    expect(q('.aw-events').textContent).toContain('Saved note version');
    q('[data-pane=library]').click();
    expect(q('[data-panel=library]').hidden).toBe(false);
  });

  it('keeps AI suggestions separate and shares only reviewed text without sending', () => {
    api.open({ id: 'rna', pane: 'notes' });
    q('.action-notes').value = 'personal note';
    q('.action-notes').oninput();
    expect(api.open({ id: 'rna', note_draft: 'review me' }).success).toBe(true);
    expect(q('.action-notes').value).toBe('personal note');
    q('.aw-append').click();
    expect(q('.action-notes').value).toBe('personal note\nreview me');
    const chat = document.createElement('textarea');
    chat.id = 'chatInput';
    document.body.append(chat);
    q('.aw-note-chat').click();
    expect(chat.value).toBe('');
    q('.aw-share textarea').value = 'excerpt';
    q('.aw-copy').click();
    expect(chat.value).toBe('excerpt');
    const result = api.list({ include_workspace: true });
    expect(result.workspace.pane).toBe('notes');
    expect(JSON.stringify(result)).not.toMatch(/review me|personal note|excerpt/);
    expect(api.list().workspace).toBeUndefined();
    api.open({ id: 'rna', pane: 'notes' });
    q('.action-notes').value = 'personal note';
    q('.action-notes').oninput();
    expect(api.open({ id: 'rna', note_draft: 'x'.repeat(8001) }).success).toBe(false);
    expect(api.open({ id: 'rna', pane: 'bogus' }).success).toBe(false);
    chat.remove();
  });

  it('restores removed files and supports metadata filtering', async () => {
    api.open({ id: 'protein', pane: 'reports' });
    const file = new File(['data'], 'private.txt');
    file.text = async () => 'data';
    await q('.report-picker').ondrop({
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      dataTransfer: { files: [file] },
    });
    q('.remove-report').click();
    expect(api.listReports().count).toBe(0);
    expect(q('.browse-project-reports').hidden).toBe(true);
    q('[data-pane=library]').click();
    q('.aw-trash button').click();
    expect(api.listReports({ format: 'txt' }).count).toBe(1);
    expect(api.listReports({ format: 'csv' }).count).toBe(0);
    expect(JSON.stringify(api.listReports())).not.toContain('private');
    api.open({ id: 'rna', pane: 'reports' });
    expect(q('.browse-project-reports').hidden).toBe(false);
    q('.browse-project-reports').click();
    const search = q('.aw-find');
    const press = key =>
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(search);
    search.value = 'missing';
    search.oninput();
    expect(q('.aw-files button')).toBeNull();
    press('Escape');
    expect(search.value).toBe('');
    expect(q('[data-panel=library]').hidden).toBe(false);
    search.value = '  TXT 蛋白质   PRIVATE ';
    search.oninput();
    press('ArrowDown');
    expect(document.activeElement).toBe(q('.aw-files button'));
    press('ArrowUp');
    expect(document.activeElement).toBe(search);
    press('Enter');
    expect(q('.action-topic').value).toBe('protein');
    expect(document.activeElement).toBe(q('.report-list'));
    expect(q('.report-list').selectedOptions[0].text).toContain('private.txt');
    expect(q('[data-panel=reports]').hidden).toBe(false);
  });

  it('validates archive identifiers, formats, file sizes and private notes', () => {
    const decode = data => Workspace.prototype.decode.call({ topics }, data);
    const archive = {
      schema: 1,
      id: 'rna',
      tabs: ['rna'],
      pins: [],
      versions: [],
      notes: [['rna', 'memo']],
      files: [{ id: 'rna', key: 'R4', format: 'txt', name: 'test.txt', content: 'YWJj' }],
    };
    expect(decode(archive).serial).toBe(4);
    const legacy = decode({
      ...archive,
      id: 'pcr_overview',
      tabs: ['pcr', 'pcr_overview'],
      pins: ['pcr_overview'],
      notes: [
        ['pcr', 'current'],
        ['pcr_overview', 'previous'],
      ],
      files: [{ ...archive.files[0], id: 'pcr_overview' }],
    });
    expect(legacy).toMatchObject({ id: 'pcr', tabs: ['pcr'], pins: ['pcr'] });
    expect(legacy.notes).toEqual(new Map([['pcr', 'current']]));
    expect(legacy.versions[0]).toMatchObject({ id: 'pcr', text: 'previous' });
    expect(legacy.reports.get('R4').id).toBe('pcr');
    for (const override of [
      { id: 'invalid' },
      { tabs: [] },
      { notes: [['rna', 'x'.repeat(8001)]] },
      { files: [{ ...archive.files[0], name: '../bad.txt' }] },
      { files: [{ ...archive.files[0], content: '' }] },
    ]) {
      expect(() => decode({ ...archive, ...override })).toThrow();
    }
  });

  it('sorts quoted table cells, filters rows and never renders active markup', () => {
    const viewer = new Viewer(text => text);
    const host = document.createElement('div');
    viewer.render(host, 'Name,Count\n"one, two",10\nother,2', 'csv');
    host.querySelectorAll('th button')[1].click();
    expect(host.querySelector('tbody td').textContent).toBe('other');
    const filter = host.querySelector('input');
    filter.value = 'one';
    filter.oninput();
    expect(host.querySelector('tbody td').textContent).toBe('one, two');
    viewer.render(host, '# Title\n**bold** <img src=x>', 'md');
    expect(host.querySelector('strong').textContent).toBe('bold');
    expect(host.querySelector('img')).toBeNull();
    viewer.render(host, '{"a":"<script>"}', 'json');
    expect(host.querySelector('summary').textContent).toBe('a');
    expect(host.querySelector('script')).toBeNull();
    viewer.render(host, '{invalid', 'json');
    expect(host.textContent).toBe('{invalid');
  });
});
