import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Cloning = require('../../src/renderer/modules/CloningOperations');
require('../../src/renderer/modules/ActionReference');
const api = window.actionReference;
const q = selector => document.querySelector('.action-reference ' + selector);

beforeAll(() => {
  HTMLDialogElement.prototype.show = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

let preview;
let run;
beforeEach(() => {
  preview = vi.fn();
  vi.stubGlobal('genomeBrowser', {
    currentChromosome: 'fixture',
    genomeLoadId: 'load-fixture',
    loadedGenomeSourceSha256: 'a'.repeat(64),
    windowId: 'window-fixture',
    currentSequence: { fixture: '....' },
    currentAnnotations: { fixture: [] },
    sourceFeatures: { fixture: { topology: 'linear' } },
    plasmidView: { showProductPreview: preview },
  });
  // Inert UI fixture: do not execute any simulation or process actual sequences.
  run = vi.spyOn(Cloning, 'run').mockReturnValue({
    name: 'display-only fixture',
    sequence: '....',
    topology: 'linear',
    summary: ['fixture result'],
    features: [],
  });
});

afterEach(() => {
  api.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Action workspace presentation and transient result isolation', () => {
  it('restores topic-specific scroll position without restoring raw form contents', () => {
    api.open({ id: 'gibson' });
    q('[data-field="fragments"]').value = 'not bio data';
    q('.action-body').scrollTop = 133;
    api.open({ id: 'rna' });
    q('.action-body').scrollTop = 61;
    api.open({ id: 'gibson' });
    expect(q('.action-body').scrollTop).toBe(133);
    expect(q('[data-field="fragments"]').value).toBe('');
    api.open({ id: 'rna' });
    expect(q('.action-body').scrollTop).toBe(61);
  });

  it('clears an outdated result and its duplicate preview immediately on field edits', () => {
    api.open({ id: 'gibson' });
    q('.action-sim-run').click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(q('.action-product-preview').textContent).toContain('Read-only preview');
    expect(q('.action-sim-export').hidden).toBe(false);
    q('[data-field="fragments"]').value = 'edited display fixture';
    q('[data-field="fragments"]').dispatchEvent(new Event('input', { bubbles: true }));
    expect(q('.action-product-preview')).toBeNull();
    expect(q('.action-sim-export').hidden).toBe(true);
    expect(q('.action-sim-sequence').hidden).toBe(true);
    expect(q('.action-sim-status').textContent).toContain('Result cleared because inputs changed.');
    expect(preview).toHaveBeenLastCalledWith(null);
  });

  it('does not let a reordered cache point an existing picker option at a different result', () => {
    api.open({ id: 'gibson' });
    q('.action-sim-run').click();
    api.open({ id: 'gibson' });
    const previous = q('[data-action-recent-results] option').value;
    run.mockReturnValueOnce({ name: 'other fixture', sequence: '????', topology: 'linear', features: [] });
    q('.action-sim-run').click();
    const picker = q('[data-action-recent-results]').parentElement;
    picker.value = previous;
    picker.onchange();
    expect(q('[data-field="fragments"]').value).toBe('>display-only fixture\n....');
  });

  it('removes cached prior results when starting a new notebook session or closing the window', async () => {
    api.open({ id: 'gibson' });
    q('.action-sim-run').click();
    api.open({ id: 'gibson' });
    expect(q('[data-action-recent-results]').textContent).toContain('display-only fixture');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    q('[data-pane="library"]').click();
    q('.aw-blank').click();
    await vi.waitFor(() => expect(q('[data-action-recent-results]')).toBeNull());
    api.open({ id: 'gibson' });
    expect(q('[data-action-recent-results]')).toBeNull();
    q('.action-sim-run').click();
    api.close();
    expect(q('.action-sim-fields').childElementCount).toBe(0);
    api.open({ id: 'gibson' });
    expect(q('[data-action-recent-results]')).toBeNull();
    expect(preview).toHaveBeenCalledWith(null);
  });
});
