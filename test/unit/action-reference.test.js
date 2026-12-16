import { beforeAll, describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const topics = require('../../src/renderer/modules/ActionReference');
const buildMenu = require('../../src/main/menus/genome');
const Integration = require('../../tools_registry/builtin_tools_integration');
const ExportManager = require('../../src/renderer/modules/ExportManager');

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.show = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});

describe('Actions read-only genome views', () => {
  function openView(id) {
    const result = window.actionReference.open({ id });
    const dialog = document.querySelector('.action-reference');
    const button = dialog.querySelector('.action-local-button');
    const output = dialog.querySelector('.action-local-sequence');
    const status = dialog.querySelector('.action-local-status');
    expect(output.hidden).toBe(true);
    expect(button.closest('section').hidden).toBe(false);
    button.click();
    return { dialog, output, status, result };
  }

  it('requires a loaded sequence before switching off the plasmid view', () => {
    const browser = {
      currentChromosome: 'record',
      currentSequence: {},
      plasmidView: { setOpen: vi.fn() },
    };
    vi.stubGlobal('genomeBrowser', browser);
    try {
      expect(openView('linearize').status.textContent).toContain('Load a sequence record');
      expect(browser.plasmidView.setOpen).not.toHaveBeenCalled();
      browser.currentSequence = Object.freeze({ record: 'ATG' });
      const { dialog } = openView('linearize');
      expect(browser.plasmidView.setOpen).toHaveBeenCalledWith(false);
      expect(dialog.open).toBe(false);
      expect(browser.currentSequence.record).toBe('ATG');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the annotated strand and explicit joined location for DNA and RNA previews', () => {
    const feature = {
      type: 'mRNA',
      start: 1,
      end: 9,
      strand: -1,
      genbankLocation: 'complement(join(1..3,7..9))',
      genbankLocationBounds: [1, 9, -1],
    };
    const browser = {
      currentChromosome: 'record',
      currentSequence: Object.freeze({ record: 'TTTCCCCAT' }),
      currentAnnotations: { record: [feature] },
      selectedGene: { gene: feature },
    };
    browser.exportManager = Object.assign(Object.create(ExportManager.prototype), { genomeBrowser: browser });
    vi.stubGlobal('genomeBrowser', browser);
    try {
      const { output } = openView('single_stranded');
      expect(output.textContent).toBe('ATGAAA');
      const rna = openView('rna');
      expect(rna.output.textContent).toBe('AUGAAA');
      expect(rna.status.textContent).toContain('6 nt');
      expect(JSON.stringify(rna.result)).not.toContain('AUGAAA');
      rna.dialog.close();
      expect(output.textContent).toBe('');
      expect(output.hidden).toBe(true);
      browser.currentAnnotations.record = [];
      const stale = openView('rna');
      expect(stale.status.textContent).toContain('Select an RNA annotation');
      expect(stale.output.hidden).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('derives a CDS preview using the record translation table and codon offset', () => {
    const feature = { type: 'CDS', start: 1, end: 10, strand: 1, qualifiers: { codon_start: '2' } };
    const browser = {
      currentChromosome: 'record',
      currentSequence: Object.freeze({ record: 'AATGTGATAA' }),
      currentAnnotations: { record: [feature] },
      selectedGene: { gene: feature },
      getQualifierValue: (qualifiers, key) => qualifiers[key],
      getTranslationOptions: vi.fn(() => ({ geneticCode: 4 })),
    };
    browser.exportManager = Object.assign(Object.create(ExportManager.prototype), { genomeBrowser: browser });
    vi.stubGlobal('genomeBrowser', browser);
    try {
      expect(openView('protein').output.textContent).toBe('MW');
      expect(browser.getTranslationOptions).toHaveBeenCalledWith(feature, 'record');
      expect(openView('rna').status.textContent).toContain('Select an RNA annotation');
      feature.qualifiers.pseudo = true;
      const pseudo = openView('protein');
      expect(pseudo.output.hidden).toBe(true);
      expect(pseudo.status.textContent).toContain('Select a protein-coding CDS');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lets users pick matching features directly inside local views without prior track selection', () => {
    const rnaFeat = { type: 'mRNA', name: 'transcriptA', start: 1, end: 6, strand: 1 };
    const cdsFeat = { type: 'CDS', name: 'orf1', start: 1, end: 9, strand: 1, qualifiers: {} };
    const browser = {
      currentChromosome: 'chr1',
      currentSequence: Object.freeze({ chr1: 'ATGTTTTAA' }),
      currentAnnotations: { chr1: [rnaFeat, cdsFeat] },
      selectedGene: null,
      getQualifierValue: (qualifiers, key) => qualifiers[key],
      getTranslationOptions: () => ({ geneticCode: 11 }),
    };
    browser.exportManager = Object.assign(Object.create(ExportManager.prototype), { genomeBrowser: browser });
    vi.stubGlobal('genomeBrowser', browser);
    try {
      const rna = openView('rna');
      const select = rna.dialog.querySelector('.action-local-feature');
      expect(select.hidden).toBe(false);
      expect(select.options).toHaveLength(1);
      expect(select.options[0].text).toContain('transcriptA');
      expect(rna.output.textContent).toBe('AUGUUU');

      const protein = openView('protein');
      expect(select.hidden).toBe(false);
      expect(select.options).toHaveLength(1);
      expect(select.options[0].text).toContain('orf1');
      expect(protein.output.textContent).toBe('MF');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Actions reference', () => {
  it('routes every native menu entry to its own topic', () => {
    const sendToCurrentMainWindow = vi.fn();
    const menu = buildMenu([], { sendToCurrentMainWindow }, { buildRecentProjectsSubmenu: () => [] });
    const items = menu.find(item => item.label === 'Molecular Actions').submenu.filter(item => item.click);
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
      const nonSimIds = new Set(['pcr_overview', 'linearize', 'single_stranded', 'rna', 'protein']);
      expect(capabilities.sequenceExecution).toBe(!nonSimIds.has(topic.id));
      expect(document.querySelector('.action-simulation').hidden).toBe(nonSimIds.has(topic.id));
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

describe('Actions in-silico cloning simulations UI', () => {
  it('runs PCR in the dialog, previews the amplicon, and loads it into the browser', async () => {
    const template = 'ACGTTGCATGCAATGCTAGCTAGCTAGGCTAATGCTAGCTAGGCTAATGCTAGCTAGCTAGGCTAATGCTAGCTAGGCTA';
    const parseGenBank = vi.fn(async () => {});
    const browser = {
      currentChromosome: 'plasmid',
      currentSequence: { plasmid: template },
      currentAnnotations: { plasmid: [] },
      sourceFeatures: { plasmid: { topology: 'linear' } },
      fileManager: { currentFile: null, parseGenBank },
    };
    vi.stubGlobal('genomeBrowser', browser);
    try {
      const ref = window.actionReference;
      ref.open({ id: 'pcr' });
      const dialog = document.querySelector('.action-reference');
      dialog.querySelector('[data-field="forward"]').value = 'GGGG' + template.slice(5, 21);
      dialog.querySelector('[data-field="reverse"]').value =
        'AAAA' +
        template
          .slice(55, 71)
          .split('')
          .reverse()
          .map(b => ({ A: 'T', T: 'A', G: 'C', C: 'G' })[b])
          .join('');
      dialog.querySelector('.action-sim-run').click();
      expect(dialog.querySelector('.action-sim-status').classList.contains('error')).toBe(false);
      expect(dialog.querySelector('.action-sim-status').textContent).toContain('Amplicon');
      expect(dialog.querySelector('.action-product-preview svg path')).toBeTruthy();
      expect(dialog.querySelector('.action-product-preview').textContent).toContain('Linear');
      expect(dialog.querySelector('.action-sim-sequence').hidden).toBe(false);
      expect(dialog.querySelector('.action-sim-export').hidden).toBe(false);
      dialog.querySelector('.sim-load-browser').click();
      await Promise.resolve();
      expect(parseGenBank).toHaveBeenCalledTimes(1);
      expect(browser.fileManager.currentFile.path).toBeNull();
      expect(browser.fileManager.currentFile.data).toContain('LOCUS       pcr-product');
      expect(dialog.open).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('toggles conditional fields for mutagenesis modes and reports validation errors', () => {
    const browser = {
      currentChromosome: 'chr1',
      currentSequence: { chr1: 'ACGTACGTACGTACGTACGT' },
      currentAnnotations: { chr1: [] },
      sourceFeatures: { chr1: { topology: 'linear' } },
    };
    vi.stubGlobal('genomeBrowser', browser);
    try {
      const ref = window.actionReference;
      ref.open({ id: 'mutagenesis' });
      const dialog = document.querySelector('.action-reference');
      const mode = dialog.querySelector('[data-field="mode"]');
      expect(dialog.querySelector('[data-field="position"]').closest('label').hidden).toBe(false);
      expect(dialog.querySelector('[data-field="forward"]').closest('label').hidden).toBe(true);
      mode.value = 'primers';
      mode.dispatchEvent(new Event('change'));
      expect(dialog.querySelector('[data-field="position"]').closest('label').hidden).toBe(true);
      expect(dialog.querySelector('[data-field="forward"]').closest('label').hidden).toBe(false);
      dialog.querySelector('.action-sim-run').click();
      expect(dialog.querySelector('.action-sim-status').classList.contains('error')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('exposes runSimulation for all 12 sequence-simulation topics', () => {
    const ref = window.actionReference;
    const simIds = topics.filter(t => t.capabilities.sequenceExecution).map(t => t.id);
    expect(simIds).toHaveLength(12);
    expect(ref.runSimulation({ id: 'pcr_overview', inputs: {} }).success).toBe(false);
    const ligated = ref.runSimulation({
      id: 'linear_ligation',
      inputs: { fragments: '>a\nACGTACGTACGT\n>b\nTGCATGCATGCA', topology: 'linear' },
    });
    expect(ligated.success).toBe(true);
    expect(ligated.product.sequence).toBe('ACGTACGTACGTTGCATGCATGCA');
    const annealed = ref.runSimulation({
      id: 'anneal',
      inputs: { oligo1: 'ACGTACGTACGTACGT', oligo2: 'ACGTACGTACGTACGT' },
    });
    expect(annealed.success).toBe(true);
    expect(annealed.product.sequence).toBe('ACGTACGTACGTACGT');
  });

  it('selects primers and primer pairs from PrimerManager across pcr, mutagenesis and anneal', () => {
    const template = 'ACGTTGCATGCAATGCTAGCTAGCTAGGCTAATGCTAGCTAGGCTAATGCTAGCTAGCTAGGCTAATGCTAGCTAGGCTA';
    const fwdSeq = 'GGGG' + template.slice(5, 21);
    const revSeq =
      'AAAA' +
      template
        .slice(55, 71)
        .split('')
        .reverse()
        .map(b => ({ A: 'T', T: 'A', G: 'C', C: 'G' })[b])
        .join('');
    const openLibrary = vi.fn();
    const primers = [
      { id: 'p1', name: 'amp_F', sequence: fwdSeq },
      { id: 'p2', name: 'amp_R', sequence: revSeq },
    ];
    const pairs = [{ id: 'pair1', name: 'AmpPair', forwardId: 'p1', reverseId: 'p2' }];
    const browser = {
      currentChromosome: 'plasmid',
      currentSequence: { plasmid: template },
      currentAnnotations: { plasmid: [] },
      sourceFeatures: { plasmid: { topology: 'linear' } },
      primerManager: {
        listPrimers: () => primers,
        listPairs: () => pairs,
      },
      primerLibraryUI: { open: openLibrary },
    };
    vi.stubGlobal('genomeBrowser', browser);
    try {
      const ref = window.actionReference;
      ref.open({ id: 'pcr' });
      const dialog = document.querySelector('.action-reference');
      const pairSelect = dialog.querySelector('[data-picker="primer-pair"]');
      expect(pairSelect).not.toBeNull();
      pairSelect.value = 'pair1';
      pairSelect.onchange();
      expect(dialog.querySelector('[data-field="forward"]').value).toBe(fwdSeq);
      expect(dialog.querySelector('[data-field="reverse"]').value).toBe(revSeq);
      dialog.querySelector('.action-sim-run').click();
      expect(dialog.querySelector('.action-sim-status').classList.contains('error')).toBe(false);
      expect(dialog.querySelector('.action-sim-status').textContent).toContain('Amplicon');

      dialog.querySelector('[data-action="open-primer-library"]').click();
      expect(openLibrary).toHaveBeenCalledTimes(1);

      // Mutagenesis primers mode hides pickers in edit mode and exposes them in primers mode.
      ref.open({ id: 'mutagenesis' });
      expect(dialog.querySelector('[data-picker="primer-pair"]').closest('.action-sim-picker').hidden).toBe(true);
      const mode = dialog.querySelector('[data-field="mode"]');
      mode.value = 'primers';
      mode.dispatchEvent(new Event('change'));
      expect(dialog.querySelector('[data-picker="primer-pair"]').closest('.action-sim-picker').hidden).toBe(false);
      const fwdPicker = dialog.querySelector('[data-picker="primer"][data-target-field="forward"]');
      fwdPicker.value = 'p1';
      fwdPicker.onchange();
      expect(dialog.querySelector('[data-field="forward"]').value).toBe(fwdSeq);

      // Anneal Oligos also supports picking saved primer pairs and individual oligos.
      ref.open({ id: 'anneal' });
      const annealPair = dialog.querySelector('[data-picker="primer-pair"]');
      annealPair.value = 'pair1';
      annealPair.onchange();
      expect(dialog.querySelector('[data-field="oligo1"]').value).toBe(fwdSeq);
      expect(dialog.querySelector('[data-field="oligo2"]').value).toBe(revSeq);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('picks restriction enzymes, workspace sequences, fragments and mutagenesis feature coordinates', () => {
    const seq = 'AAAAAGAATTCGGGGGGCTCGAGTTTTTT';
    const feat = { type: 'gene', name: 'gfp', start: 6, end: 23, strand: 1, qualifiers: { gene: 'gfp' } };
    const browser = {
      currentChromosome: 'pTest',
      currentSequence: { pTest: seq },
      currentAnnotations: { pTest: [feat] },
      sourceFeatures: { pTest: { topology: 'circular' } },
      selectedGene: { gene: feat },
    };
    browser.exportManager = Object.assign(Object.create(ExportManager.prototype), { genomeBrowser: browser });
    vi.stubGlobal('genomeBrowser', browser);
    try {
      const ref = window.actionReference;
      ref.open({ id: 'restriction_insertion' });
      const dialog = document.querySelector('.action-reference');
      const enzymePicker = dialog.querySelector('[data-picker="enzyme"][data-target-field="enzymes"]');
      expect(enzymePicker).not.toBeNull();
      // EcoRI and XhoI are single cutters on pTest.
      enzymePicker.value = 'EcoRI';
      enzymePicker.onchange();
      enzymePicker.value = 'XhoI';
      enzymePicker.onchange();
      enzymePicker.value = 'EcoRI';
      enzymePicker.onchange();
      expect(dialog.querySelector('[data-field="enzymes"]').value).toBe('EcoRI, XhoI');

      // Single-sequence picker fills FASTA from annotated features.
      const seqPicker = dialog.querySelector('[data-picker="sequence"][data-target-field="insertSequence"]');
      expect(seqPicker).not.toBeNull();
      seqPicker.value = 'feat:0';
      seqPicker.onchange();
      expect(dialog.querySelector('[data-field="insertSequence"]').value).toContain('>gfp\nGAATTCGGGGGGCTCGAG');

      // Multi-fragment picker appends multiple fragments in assembly actions (e.g., Gibson).
      ref.open({ id: 'gibson' });
      const fragPicker = dialog.querySelector('[data-picker="fragment"][data-target-field="fragments"]');
      expect(fragPicker).not.toBeNull();
      fragPicker.value = 'rec:pTest';
      fragPicker.onchange();
      fragPicker.value = 'feat:0';
      fragPicker.onchange();
      const fragText = dialog.querySelector('[data-field="fragments"]').value;
      expect(fragText).toContain('>pTest\n' + seq);
      expect(fragText).toContain('>gfp\nGAATTCGGGGGGCTCGAG');

      // Feature coordinate picker fills position and length in mutagenesis edit mode.
      ref.open({ id: 'mutagenesis' });
      const regionPicker = dialog.querySelector('[data-picker="feature-region"]');
      expect(regionPicker).not.toBeNull();
      regionPicker.value = '0';
      regionPicker.onchange();
      expect(dialog.querySelector('[data-field="position"]').value).toBe('6');
      expect(dialog.querySelector('[data-field="length"]').value).toBe('18');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Actions interface language adherence', () => {
  const zhUi = JSON.parse(readFileSync(require.resolve('../../src/locales/zh-CN/ui.json'), 'utf8')).messages;
  const zhMenu = JSON.parse(readFileSync(require.resolve('../../src/locales/zh-CN/menu.json'), 'utf8')).genomeLabels;

  function collectAuthoredCopy() {
    const strings = [];
    for (const topic of topics) {
      strings.push(topic.title, topic.summary);
      const view = topics.actionLocalViews.get(topic.id);
      if (view) strings.push(view.label, view.help);
      const sim = topics.actionSimulations.get(topic.id);
      if (sim) {
        strings.push(sim.label, sim.help);
        for (const field of sim.fields) {
          strings.push(field.label);
          for (const [, text] of field.options || []) strings.push(text);
        }
      }
    }
    return strings;
  }

  it('keeps every authored Actions string translatable through the ui catalog', () => {
    const missing = collectAuthoredCopy().filter(text => !Object.hasOwn(zhUi, text));
    expect(missing).toEqual([]);
    expect(zhUi['Molecular Actions']).toBeTruthy();
    expect(zhMenu['Molecular Actions']).toBeTruthy();
    expect(zhMenu['Read-only views, reference and reports']).toBeTruthy();
    for (const topic of topics) {
      expect(zhMenu[topic.title + '…']).toBe(topic.zh + '…');
    }
  });

  it('ships the shared floating-tool-window frame', () => {
    const ref = window.actionReference;
    ref.open({ id: 'pcr' });
    const dialog = document.querySelector('.action-reference');
    expect(dialog.id).toBe('actionReferenceModal');
    expect(dialog.classList.contains('modal')).toBe(true);
    expect(dialog.classList.contains('floating-tool-window')).toBe(true);
    expect(dialog.getAttribute('aria-labelledby')).toBe('actionReferenceTitle');
    const content = dialog.querySelector('.modal-content');
    expect(content.classList.contains('resizable')).toBe(true);
    for (const dir of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
      expect(content.querySelector(`.resize-handle-${dir}`)).not.toBeNull();
    }
    const header = dialog.querySelector('.modal-header');
    expect(header.querySelector('h3').hasAttribute('data-i18n-copy')).toBe(true);
    expect(header.querySelector('.modal-close')).not.toBeNull();
    header.querySelector('.modal-close').click();
    expect(dialog.open).toBe(false);
    expect(dialog.classList.contains('show')).toBe(false);
  });

  it('renders one language at a time and follows language changes', () => {
    const ref = window.actionReference;
    // English: the dialog must not leak the authored Chinese metadata.
    ref.open({ id: 'restriction_insertion' });
    let dialog = document.querySelector('.action-reference');
    expect(dialog.querySelector('.action-summary').textContent).toBe(topics[0].summary);
    expect(/[\u4e00-\u9fff]/.test(dialog.textContent)).toBe(false);

    const stub = { copy: text => zhUi[text] ?? text, updateDOM: vi.fn() };
    vi.stubGlobal('i18nManager', stub);
    try {
      // A language-change broadcast re-renders the topic list and the open topic.
      window.dispatchEvent(new CustomEvent('app-language-changed', { detail: 'zh-CN' }));
      ref.open({ id: 'restriction_insertion' });
      dialog = document.querySelector('.action-reference');
      expect(dialog.querySelector('.action-sim-run').textContent).toBe(zhUi['Simulate restriction cloning']);
      expect(dialog.querySelector('.action-summary').textContent).toBe(zhUi[topics[0].summary]);
      const option = dialog.querySelector('.action-topic').selectedOptions[0];
      expect(option.dataset.label).toBe(zhUi[topics[0].title]);
      expect(dialog.querySelector('[data-field="enzymes"]').closest('label').textContent).toBe(zhUi['Vector enzymes']);
      expect(stub.updateDOM).toHaveBeenCalled();

      // Switching topics under zh keeps the rendered chrome in zh.
      ref.open({ id: 'gibson' });
      expect(dialog.querySelector('.action-sim-run').textContent).toBe(zhUi['Simulate Gibson Assembly®']);
      expect(dialog.querySelector('.action-capability-summary').textContent).toBe(
        zhUi['In-silico sequence simulation with GenBank/FASTA export, local reports and notes']
      );
    } finally {
      vi.unstubAllGlobals();
      // Return the singleton to its English default for the rest of the suite.
      window.dispatchEvent(new CustomEvent('app-language-changed', { detail: 'en' }));
    }
    ref.open({ id: 'protein' });
    dialog = document.querySelector('.action-reference');
    expect(/[\u4e00-\u9fff]/.test(dialog.textContent)).toBe(false);
    expect(dialog.querySelector('.action-local-button').textContent).toBe('Preview CDS translation');
  });
});

describe('Actions workspace', () => {
  function openWorkspace() {
    window.actionReference.open({ id: 'rna' });
    return document.querySelector('.action-reference');
  }

  it('filters grouped topics in either language and handles Escape before closing', () => {
    const dialog = openWorkspace();
    const search = dialog.querySelector('.topic-search');
    const press = key => search.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    expect(dialog.querySelectorAll('[data-group]')).toHaveLength(6);
    search.value = 'no matches';
    search.oninput();
    expect(dialog.querySelector('.topic-empty').hidden).toBe(false);
    press('Escape');
    expect(search.value).toBe('');
    expect(dialog.open).toBe(true);
    search.value = '蛋白质';
    search.oninput();
    expect(dialog.querySelectorAll('[data-group]:not([hidden])')).toHaveLength(1);
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
    expect(dialog.querySelector('[aria-current=true]').dataset.topic).toBe('rna');
    press('Enter');
    expect(dialog.querySelector('[aria-current=true]').dataset.topic).toBe('protein');
    expect(dialog.querySelector('.action-topic').value).toBe('protein');
    window.actionReference.open({ id: 'rna' });
    expect(search.value).toBe('');
    expect(dialog.querySelectorAll('[data-topic]:not([hidden])')).toHaveLength(17);
  });

  it('navigates every topic by keyboard and skips filtered entries', () => {
    const dialog = openWorkspace();
    const search = dialog.querySelector('.topic-search');
    const press = key =>
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    search.focus();
    for (const topic of topics) {
      press('ArrowDown');
      expect(document.activeElement.dataset.topic).toBe(topic.id);
    }
    search.focus();
    search.value = 'pcr';
    search.oninput();
    const matches = dialog.querySelectorAll('[data-topic]:not([hidden])');
    press('ArrowDown');
    press('End');
    expect(document.activeElement).toBe(matches[matches.length - 1]);
    press('Home');
    expect(document.activeElement).toBe(matches[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(search);
    press('Escape');
  });

  it('retains the notebook pane across topic switches and session notes across dialog close', () => {
    const dialog = openWorkspace();
    dialog.querySelector('[data-pane=notes]').click();
    const field = dialog.querySelector('.action-notes');
    field.value = 'memo';
    field.oninput();
    expect(dialog.querySelector('.note-count').textContent).toBe('4 / 8000');
    dialog.querySelector('[data-topic=protein]').click();
    expect(dialog.querySelector('[data-panel=notes]').hidden).toBe(false);
    expect(field.value).toBe('');
    expect(dialog.querySelector('.save-notes').disabled).toBe(true);
    dialog.close();
    openWorkspace();
    expect(field.value).toBe('memo');
    expect(dialog.querySelector('[data-pane=overview]').getAttribute('aria-pressed')).toBe('true');
  });

  it('handles local drops without passing them to the genome window', async () => {
    const dialog = openWorkspace();
    const picker = dialog.querySelector('.report-picker');
    const file = new File(['note'], 'note.txt');
    file.text = async () => 'note';
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [file] } });
    const onDrop = vi.fn();
    dialog.addEventListener('drop', onDrop);
    picker.dispatchEvent(drop);
    await Promise.resolve();
    expect(drop.defaultPrevented).toBe(true);
    expect(onDrop).not.toHaveBeenCalled();
    expect(dialog.querySelector('.report-preview').textContent).toBe('note');
    dialog.removeEventListener('drop', onDrop);
  });

  it('imports mixed batches once, links to the selected report and discards stale async previews', async () => {
    const dialog = openWorkspace();
    const input = dialog.querySelector('input[type=file]');
    const first = new File(['abc'], 'first.txt');
    first.text = async () => 'abc';
    const last = new File(['xyz'], 'last.csv');
    let finish;
    last.text = () =>
      new Promise(resolve => {
        finish = resolve;
      });
    const files = [first, new File(['x'], 'bad.exe'), new File([], 'empty.md'), last];
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    const before = window.actionReference.listReports({ id: 'rna' }).count;
    const pending = input.onchange();
    const result = window.actionReference.listReports({ id: 'rna' });
    expect(result.count).toBe(before + 2);
    expect(JSON.stringify(result)).not.toContain('first.txt');
    expect(dialog.querySelector('.report-status').textContent).toContain('bad.exe');
    expect(dialog.querySelector('.report-status').textContent).toContain('empty.md');
    window.actionReference.open({ id: 'rna', report_key: result.reports.at(-2).key });
    expect(dialog.querySelector('[data-panel=reports]').hidden).toBe(false);
    finish('xyz');
    await pending;
    expect(dialog.querySelector('.report-preview').textContent).toBe('abc');
    expect(dialog.querySelector('.report-meta').textContent).toBe('TXT · 3 B');
  });
});
