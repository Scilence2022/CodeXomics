import { describe, it, expect, vi } from 'vitest';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const PrimerLibraryUI = require(path.join(process.cwd(), 'src/renderer/modules/PrimerLibraryUI.js'));

function makeUi(primers = []) {
  const ui = Object.create(PrimerLibraryUI.prototype);
  ui.gb = { primerManager: { listPrimers: () => primers } };
  return ui;
}

function makeEditor() {
  const host = document.createElement('div');
  host.innerHTML = `
    <input type="hidden" data-role="f-id" />
    <input type="text" data-role="f-name" />
    <div data-role="edit-stats"></div>
    <input type="color" data-role="f-color" />
    <div data-role="seq-bases"></div>
    <input type="text" data-role="f-seq" />
    <input type="checkbox" data-role="f-phos" />
    <input type="text" data-role="f-tail" />
    <input type="text" data-role="f-tags" />
    <textarea data-role="f-notes"></textarea>
    <div data-role="binding-preview"></div>
    <span data-role="edit-title"></span>`;
  return host;
}

describe('PrimerLibraryUI default primer name', () => {
  it('proposes primer_1 when no primers exist', () => {
    expect(makeUi()._defaultPrimerName()).toBe('primer_1');
  });

  it('skips names already taken by existing primers', () => {
    expect(makeUi([{ name: 'primer_1' }, { name: 'primer_2' }])._defaultPrimerName()).toBe('primer_3');
  });

  it('reuses a freed lower number and ignores name casing', () => {
    expect(makeUi([{ name: 'Primer_1' }, { name: 'primer_3' }])._defaultPrimerName()).toBe('primer_2');
  });

  it('prefills the name field when opening the Add primer dialog', () => {
    const ui = makeUi([{ name: 'primer_1' }]);
    ui.gb.currentSequence = {};
    ui.gb.currentFile = { name: 'pUC19' };
    ui.gb.currentChromosome = 'pUC19';
    ui._refreshEditPreview = vi.fn();
    const editor = makeEditor();
    ui._populateEditorFields(editor, null);
    expect(editor.querySelector('[data-role="f-name"]').value).toBe('primer_2');
  });

  it('keeps the stored name and never prefills when editing a primer', () => {
    const ui = makeUi();
    ui.gb.currentSequence = {};
    ui.gb.currentFile = { name: 'pUC19' };
    ui.gb.currentChromosome = 'pUC19';
    ui._refreshEditPreview = vi.fn();
    const editor = makeEditor();
    ui._populateEditorFields(editor, { id: 'p1', name: 'lacZ_F' });
    expect(editor.querySelector('[data-role="f-name"]').value).toBe('lacZ_F');
  });
});
