import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Evidence = require('../../src/renderer/modules/actions/workspace/ActionEvidenceIndex');

describe('local evidence index', () => {
  const inaccessible = {
    size: 43,
    get name() {
      throw Error('filename is private');
    },
    get text() {
      throw Error('file body is private');
    },
    get arrayBuffer() {
      throw Error('file body is private');
    },
  };

  it('uses only stored topic, id, format and byte metadata', () => {
    const rows = Evidence.rows(new Map([['R1', { id: 'topic-a', format: 'txt', file: inaccessible }]]));
    expect(rows).toEqual([
      {
        key: 'R1',
        topic: 'topic-a',
        format: 'txt',
        bytes: 43,
        metadataStatus: 'recorded',
        referenceStatus: 'not_recorded',
        reviewStatus: 'not_recorded',
      },
    ]);
    expect(Evidence.rows(new Map([['R2', { id: 'topic-b', format: 'zip' }]]))[0]).toMatchObject({
      metadataStatus: 'unavailable',
      referenceStatus: 'not_recorded',
      reviewStatus: 'not_recorded',
    });
  });

  it('distinguishes local notebook save states conservatively', () => {
    expect(Evidence.saveState({})).toBe('session_only');
    expect(Evidence.saveState({ name: 'a', revision: 2, dirty: true })).toBe('pending');
    expect(Evidence.saveState({ name: 'a', revision: 2, lastStatus: 'Saving…' })).toBe('pending');
    expect(Evidence.saveState({ name: 'a', revision: 2, failed: true })).toBe('save_failed');
    expect(Evidence.saveState({ name: 'a', revision: 2, lastStatus: 'Local storage unavailable' })).toBe('unknown');
    expect(Evidence.saveState({ name: 'a', revision: 0 })).toBe('unknown');
    expect(Evidence.saveState({ name: 'a', revision: 2, lastStatus: 'Saved', saving: true })).toBe('saved_revision');
  });

  it('opens the existing viewer only when explicitly selected, not on index rendering', () => {
    const dialog = document.createElement('div');
    dialog.innerHTML = '<section data-panel="library"></section>';
    const jump = vi.fn();
    const workspace = {
      q: selector => dialog.querySelector(selector),
      title: id => id,
      t: value => value,
      reports: new Map(),
      jump,
      button: (host, label, onclick) => {
        const button = document.createElement('button');
        button.textContent = label;
        button.onclick = onclick;
        host.append(button);
      },
    };
    const index = new Evidence(workspace);
    index.renderReports();
    expect(dialog.textContent).toContain('No existing reports to review');
    workspace.reports.set('R1', { id: 'topic-a', format: 'txt', file: inaccessible });
    index.setSource({ status: 'verified' });
    index.renderReports();
    expect(jump).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain('Not a recorded source for these reports');
    expect(dialog.textContent).toContain('Source, run and version not recorded. Review not recorded.');
    expect(dialog.textContent).toContain('TXT · 43 B');
    expect(dialog.querySelector('.aw-evidence-storage').dataset.storageStatus).toBe('session_only');
    dialog.querySelector('.aw-evidence-row button').click();
    expect(jump).toHaveBeenCalledWith('topic-a', 'reports', 'R1');
    expect(dialog.querySelector('.aw-evidence-row').dataset.reviewStatus).toBe('not_recorded');
  });
});
