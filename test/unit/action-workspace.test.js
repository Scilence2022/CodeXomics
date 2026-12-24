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
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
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

  it('hosts Molecular Actions in a workspace tab when available and falls back to floating modal', () => {
    api.close();
    expect(api.isOpen()).toBe(false);
    const openPanel = vi.fn(() => true);
    window.openWorkspacePanel = openPanel;
    try {
      api.open({ id: 'pcr' });
      expect(api.isOpen()).toBe(true);
      expect(openPanel).toHaveBeenCalledTimes(1);
      expect(openPanel).toHaveBeenCalledWith(document.querySelector('#actionReferenceModal'), 'actions');

      // Re-opening from menu/tool focuses the existing workspace tab
      api.open({ id: 'mutagenesis' });
      expect(openPanel).toHaveBeenCalledTimes(2);

      // Internal sidebar navigation does not re-invoke focus-panel
      q('.topic-list button[data-topic="gibson"]').click();
      expect(openPanel).toHaveBeenCalledTimes(2);
    } finally {
      delete window.openWorkspacePanel;
    }

    // Fallback when workspace panel hosting is unavailable
    api.close();
    expect(api.isOpen()).toBe(false);
    api.open({ id: 'pcr' });
    expect(api.isOpen()).toBe(true);
  });

  it('refuses a stale inspector selection after a same-name, same-length source change', () => {
    const navigateToPosition = vi.fn();
    const browser = {
      windowId: 'fixture-window',
      viewManager: { activeViewId: 'fixture-view' },
      genomeLoadId: 'fixture-load-1',
      loadedGenomeSourceSha256: 'a'.repeat(64),
      currentChromosome: 'opaque-record',
      currentSequence: { 'opaque-record': 'opaque display' },
      currentAnnotations: { 'opaque-record': [{ name: 'Marker', start: 1, end: 2 }] },
      currentPosition: { start: 0, end: 10 },
      navigationManager: { navigateToPosition },
      fileManager: { currentFile: { name: 'fixture' } },
    };
    vi.stubGlobal('genomeBrowser', browser);
    try {
      api.open({ id: 'rna' });
      if (q('.aw-inspector').hidden) q('.aw-toggle').click();
      const button = q('.aw-features button');
      expect(button).not.toBeNull();
      browser.genomeLoadId = 'fixture-load-2';
      browser.loadedGenomeSourceSha256 = 'b'.repeat(64);
      button.click();
      expect(navigateToPosition).not.toHaveBeenCalled();
      expect(q('.aw-save').textContent).toContain('Source context changed');
      q('.aw-toggle').click();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('updates global heading for Library/History, toggles sidebar, shows bound genome, and reorders tabs', () => {
    const browser = {
      currentChromosome: 'pUC19',
      currentSequence: { pUC19: 'ACGT'.repeat(671) },
      fileManager: { currentFile: { name: 'pUC19.gbk' } },
    };
    vi.stubGlobal('genomeBrowser', browser);
    try {
      api.open({ id: 'pcr' });
      api.open({ id: 'mutagenesis' });
      expect(q('.action-workspace').dataset.view).toBe('topic');
      expect(q('.topic-heading').textContent).toContain('Mutagenesis');
      expect(q('.aw-genome').dataset.bound).toBe('true');
      expect(q('.aw-genome').textContent).toContain('pUC19.gbk');
      expect(q('.aw-genome').textContent).toContain('2,684 bp');

      // Global Library & History views replace the topic title
      q('[data-pane=library]').click();
      expect(q('.action-workspace').dataset.view).toBe('global');
      expect(q('.topic-heading').textContent).toBe('Library');

      q('[data-pane=history]').click();
      expect(q('.action-workspace').dataset.view).toBe('global');
      expect(q('.topic-heading').textContent).toBe('History');

      // Returning to a topic pane restores the topic title
      q('[data-pane=overview]').click();
      expect(q('.action-workspace').dataset.view).toBe('topic');
      expect(q('.topic-heading').textContent).toContain('Mutagenesis');

      // Collapsible sidebar toggle
      const toggle = q('.aw-sidebar-toggle');
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      toggle.click();
      expect(q('.action-reference-layout').classList.contains('sidebar-collapsed')).toBe(true);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      toggle.click();
      expect(q('.action-reference-layout').classList.contains('sidebar-collapsed')).toBe(false);

      // Drag-and-drop reorder of internal operation tabs
      const tabEls = () => [...q('.aw-tabs').children].map(el => el.dataset.tabId);
      const before = tabEls();
      expect(before.length).toBeGreaterThanOrEqual(2);
      const first = q('.aw-tabs').children[0];
      const second = q('.aw-tabs').children[1];
      first.dispatchEvent(new Event('dragstart', { bubbles: true }));
      second.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }));
      second.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
      first.dispatchEvent(new Event('dragend', { bubbles: true }));
      const after = tabEls();
      expect(after[0]).toBe(before[1]);
      expect(after[1]).toBe(before[0]);

      // Escape in workspace-panel mode does not close the workspace tab
      document.body.classList.add('workspace-panel');
      try {
        document.querySelector('#actionReferenceModal').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
        expect(api.isOpen()).toBe(true);
      } finally {
        document.body.classList.remove('workspace-panel');
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
