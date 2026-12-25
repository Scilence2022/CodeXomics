import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Source = require('../../src/renderer/modules/actions/workspace/ActionSourceContext');

function fixture() {
  return {
    windowId: 'window-a',
    viewManager: { activeViewId: 'view-a' },
    genomeLoadId: 'load-a',
    loadedGenomeSourceSha256: 'a'.repeat(64),
    currentChromosome: 'opaque-record',
    currentSequence: { 'opaque-record': 'opaque display payload' },
    currentAnnotations: { 'opaque-record': [] },
    fileManager: { currentFile: { name: 'hidden-file', path: '/private/path' } },
    chatManager: { getBoundProjectId: () => 'project-a' },
  };
}

describe('read-only source identity for action previews', () => {
  it('returns frozen metadata only, stable within the same observed context', () => {
    const browser = fixture();
    const snapshot = Source.capture(browser);
    expect(snapshot).toMatchObject({
      status: 'verified',
      windowId: 'window-a',
      viewId: 'view-a',
      projectId: 'project-a',
      loadId: 'load-a',
    });
    expect(Source.capture(browser)).toBe(snapshot);
    expect(snapshot.recordId).toMatch(/^record-/);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(JSON.stringify(snapshot)).not.toMatch(/opaque display payload|private\/path|hidden-file|opaque-record/);
    expect(Source.matches(snapshot, browser)).toBe(true);
    expect(Source.matches(snapshot, fixture())).toBe(false);
  });

  it('rejects same-name reload and in-place display changes, window, project, view and selection switches', () => {
    const browser = fixture();
    const updates = [
      () => {
        browser.genomeLoadId = 'load-b';
      },
      () => {
        browser.windowId = 'window-b';
      },
      () => {
        browser.viewManager.activeViewId = 'view-b';
      },
      () => {
        browser.chatManager.getBoundProjectId = () => 'project-b';
      },
      () => {
        browser.currentSequenceSelection = { active: true, start: 1, end: 2 };
      },
    ];
    for (const update of updates) {
      const old = Source.capture(browser);
      update();
      expect(Source.matches(old, browser)).toBe(false);
      expect(Source.capture(browser).status).toBe('verified');
    }
    const before = Source.capture(browser);
    browser.currentSequence['opaque-record'] = 'another opaque display value';
    expect(Source.matches(before, browser)).toBe(false);
    expect(Source.capture(browser).status).toBe('unverified');
    browser.genomeLoadId = 'load-c';
    expect(Source.capture(browser).status).toBe('verified');
  });

  it('distinguishes loading, missing and unknown file identity without inventing credentials', () => {
    const browser = fixture();
    browser.loadedGenomeSourceSha256 = null;
    expect(Source.capture(browser).status).toBe('unverified');
    const current = Source.capture(browser);
    browser.fileManager.isLoadingFile = true;
    expect(Source.matches(current, browser)).toBe(false);
    expect(Source.capture(browser).status).toBe('loading');
    browser.fileManager.isLoadingFile = false;
    browser.currentSequence = {};
    expect(Source.capture(browser).status).toBe('unavailable');
  });
});

describe('recorded display references', () => {
  it('cannot match two absent or loading identities', () => {
    const absent = Source.capture(null);
    expect(Source.matches(absent, null)).toBe(false);
    expect(Source.referenceStatus(absent, absent)).toBe('unverified_reference');
    const browser = fixture();
    browser.fileManager.isLoadingFile = true;
    const loading = Source.capture(browser);
    expect(Source.matches(loading, browser)).toBe(false);
  });

  it('labels reference comparisons without inferring a report origin', () => {
    const referenced = {
      contextId: 'context-a',
      recordId: 'record-a',
      status: 'verified',
      windowId: 'window-a',
      viewId: 'view-a',
      projectId: null,
      loadId: 'load-a',
    };
    expect(Source.referenceStatus(undefined, referenced)).toBe('not_recorded');
    expect(Source.referenceStatus(referenced, { ...referenced })).toBe('current_reference');
    expect(Source.referenceStatus(referenced, { ...referenced, status: 'loading' })).toBe('source_loading');
    expect(Source.referenceStatus(referenced, null)).toBe('source_unavailable');
    expect(Source.referenceStatus(referenced, { ...referenced, contextId: 'context-b' })).toBe('expired_reference');
    expect(Source.referenceStatus(referenced, { ...referenced, loadId: 'load-b' })).toBe('expired_reference');
    expect(Source.referenceStatus(referenced, { ...referenced, status: 'unverified' })).toBe('unverified_reference');
    expect(Source.referenceStatus({ status: 'verified' }, referenced)).toBe('unverified_reference');
  });
});
