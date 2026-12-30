'use strict';

const actionLocalViews = new Map([
  [
    'linearize',
    {
      label: 'Show linear genome view',
      help: 'Displays the current record in the genome tracks. The record keeps its original topology.',
    },
  ],
  [
    'single_stranded',
    {
      label: 'Preview selected strand',
      help: 'Select a feature to preview the strand and location recorded in its annotation.',
    },
  ],
  [
    'rna',
    {
      label: 'Preview annotated RNA',
      help: 'Select an RNA feature such as mRNA, tRNA, or rRNA. The preview follows the annotated strand and joins.',
    },
  ],
  [
    'protein',
    {
      label: 'Preview CDS translation',
      help: 'Select a CDS annotation. The preview uses its recorded translation or derives it using the genetic code and codon start.',
    },
  ],
]);

const actionSimulations = new Map([
  [
    'restriction_insertion',
    {
      label: 'Simulate restriction cloning',
      help: 'Digests the current record and insert with the specified enzymes, verifies sticky/blunt end compatibility, and builds a new derived construct.',
      fields: [
        { name: 'enzymes', type: 'text', label: 'Vector enzymes', placeholder: 'EcoRI, XhoI', picker: 'enzyme' },
        {
          name: 'insertEnzymes',
          type: 'text',
          label: 'Insert enzymes (optional)',
          placeholder: 'Same as vector',
          picker: 'enzyme',
        },
        {
          name: 'insertSequence',
          type: 'textarea',
          rows: 3,
          label: 'Insert DNA / FASTA (blank to use the selected feature)',
          placeholder: 'GAATTC...CTCGAG',
          picker: 'sequence',
        },
      ],
    },
  ],
  [
    'linear_ligation',
    {
      label: 'Simulate linear ligation',
      help: 'Joins pasted DNA fragments in order as blunt ends into a linear or circular product.',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one sequence per line)',
          placeholder: '>frag1\nATGC...\n>frag2\nGCTA...',
          picker: 'fragment',
        },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology',
          defaultValue: 'linear',
          options: [
            ['linear', 'Linear'],
            ['circular', 'Circular'],
          ],
        },
      ],
    },
  ],
  [
    'pcr',
    {
      label: 'Simulate PCR',
      help: 'Finds primer binding sites using the system binding predictor, carries 5′ primer tails, and produces a linear amplicon.',
      pairPicker: { fields: ['forward', 'reverse'] },
      fields: [
        {
          name: 'forward',
          type: 'text',
          label: 'Forward primer (5′→3′)',
          placeholder: 'At least 12 nt',
          picker: 'primer',
        },
        {
          name: 'reverse',
          type: 'text',
          label: 'Reverse primer (5′→3′)',
          placeholder: 'At least 12 nt',
          picker: 'primer',
        },
      ],
    },
  ],
  [
    'overlap_pcr',
    {
      label: 'Simulate Overlap Extension PCR',
      help: 'Stitches DNA fragments in order through unique terminal overlaps (auto-flipping antiparallel fragments).',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one sequence per line)',
          placeholder: '>part1\n...\n>part2\n...',
          picker: 'fragment',
        },
        { name: 'minOverlap', type: 'number', label: 'Minimum overlap (bp)', defaultValue: '15', min: '8', max: '80' },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology',
          defaultValue: 'linear',
          options: [
            ['linear', 'Linear'],
            ['circular', 'Circular'],
          ],
        },
      ],
    },
  ],
  [
    'mutagenesis',
    {
      label: 'Simulate mutagenesis',
      help: 'Introduces a site-directed edit (substitution, insertion, or deletion) or circularizes a whole-plasmid mutagenic PCR amplicon.',
      featureRegionPicker: { positionField: 'position', lengthField: 'length', when: { mode: 'edit' } },
      pairPicker: { fields: ['forward', 'reverse'], when: { mode: 'primers' } },
      fields: [
        {
          name: 'mode',
          type: 'select',
          label: 'Mode',
          defaultValue: 'edit',
          options: [
            ['edit', 'Site edit'],
            ['primers', 'Opposing primers'],
          ],
        },
        {
          name: 'position',
          type: 'number',
          label: 'Start position (1-based)',
          defaultValue: '1',
          min: '1',
          when: { mode: 'edit' },
        },
        {
          name: 'length',
          type: 'number',
          label: 'Bases to replace',
          defaultValue: '1',
          min: '1',
          when: { mode: 'edit' },
        },
        {
          name: 'replacement',
          type: 'text',
          label: 'Replacement bases (blank to delete)',
          placeholder: 'e.g. GGGG',
          when: { mode: 'edit' },
        },
        {
          name: 'forward',
          type: 'text',
          label: 'Forward primer (5′→3′)',
          placeholder: 'At least 12 nt',
          picker: 'primer',
          when: { mode: 'primers' },
        },
        {
          name: 'reverse',
          type: 'text',
          label: 'Reverse primer (5′→3′)',
          placeholder: 'At least 12 nt',
          picker: 'primer',
          when: { mode: 'primers' },
        },
        {
          name: 'circularize',
          type: 'select',
          label: 'Product topology',
          defaultValue: 'true',
          options: [
            ['true', 'Circular'],
            ['false', 'Linear'],
          ],
          when: { mode: 'primers' },
        },
      ],
    },
  ],
  [
    'gateway',
    {
      label: 'Simulate Gateway® recombination',
      help: 'Simulates BP (attB insert × Donor → Entry clone) or LR (Entry clone × Destination → Expression clone) recombination around att crossover cores.',
      fields: [
        {
          name: 'reaction',
          type: 'select',
          label: 'Reaction',
          defaultValue: 'BP',
          options: [
            ['BP', 'BP (attB × Donor → Entry)'],
            ['LR', 'LR (Entry × Destination → Expression)'],
          ],
        },
        {
          name: 'insertSequence',
          type: 'textarea',
          rows: 3,
          label: 'attB insert / Entry clone (blank to use the selected feature)',
          placeholder: 'ACAAGTTTGTACAAAAAAGCAGGCT...',
          picker: 'sequence',
        },
        {
          name: 'vectorSequence',
          type: 'textarea',
          rows: 3,
          label: 'Donor / Destination vector (blank to use the current record)',
          placeholder: 'Leave blank to use the current genome tab',
          picker: 'sequence',
        },
      ],
    },
  ],
  [
    'gibson',
    {
      label: 'Simulate Gibson Assembly®',
      help: 'Assembles overlapping DNA fragments seamlessly in order (default 20 bp overlap, circular product).',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one sequence per line)',
          placeholder: '>vector\n...\n>insert\n...',
          picker: 'fragment',
        },
        { name: 'minOverlap', type: 'number', label: 'Minimum overlap (bp)', defaultValue: '20', min: '8', max: '80' },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology',
          defaultValue: 'circular',
          options: [
            ['circular', 'Circular'],
            ['linear', 'Linear'],
          ],
        },
      ],
    },
  ],
  [
    'nebuilder',
    {
      label: 'Simulate NEBuilder® HiFi Assembly',
      help: 'Assembles overlapping DNA fragments seamlessly in order (default 20 bp overlap, circular product).',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one sequence per line)',
          placeholder: '>vector\n...\n>insert\n...',
          picker: 'fragment',
        },
        { name: 'minOverlap', type: 'number', label: 'Minimum overlap (bp)', defaultValue: '20', min: '8', max: '80' },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology',
          defaultValue: 'circular',
          options: [
            ['circular', 'Circular'],
            ['linear', 'Linear'],
          ],
        },
      ],
    },
  ],
  [
    'in_fusion',
    {
      label: 'Simulate In-Fusion® Cloning',
      help: 'Assembles overlapping DNA fragments seamlessly in order (default 15 bp overlap, circular product).',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one sequence per line)',
          placeholder: '>vector\n...\n>insert\n...',
          picker: 'fragment',
        },
        { name: 'minOverlap', type: 'number', label: 'Minimum overlap (bp)', defaultValue: '15', min: '8', max: '80' },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology',
          defaultValue: 'circular',
          options: [
            ['circular', 'Circular'],
            ['linear', 'Linear'],
          ],
        },
      ],
    },
  ],
  [
    'ta_gc',
    {
      label: 'Simulate TA / GC Cloning',
      help: 'Inserts a 3′-overhang PCR product into a complementary linear vector (T/A or G/C).',
      fields: [
        {
          name: 'vector',
          type: 'textarea',
          rows: 3,
          label: 'Linear vector sequence',
          placeholder: 'Paste linear vector DNA/FASTA',
          picker: 'sequence',
        },
        {
          name: 'insertSequence',
          type: 'textarea',
          rows: 3,
          label: 'Insert sequence (blank to use the current record or selected feature)',
          placeholder: 'Leave blank to use the current record or selected feature',
          picker: 'sequence',
        },
        {
          name: 'vectorEnd',
          type: 'select',
          label: 'Vector 3′ overhang',
          defaultValue: 'T',
          options: [
            ['T', '3′-T (T-vector)'],
            ['G', '3′-G'],
            ['C', '3′-C'],
            ['A', '3′-A'],
          ],
        },
        {
          name: 'insertEnd',
          type: 'select',
          label: 'Insert 3′ overhang',
          defaultValue: 'A',
          options: [
            ['A', '3′-A (Taq PCR)'],
            ['C', '3′-C'],
            ['G', '3′-G'],
            ['T', '3′-T'],
          ],
        },
      ],
    },
  ],
  [
    'topo',
    {
      label: 'Simulate TOPO® Cloning',
      help: 'Joins a blunt or 3′-A PCR product into a linear TOPO vector to form a circular construct.',
      fields: [
        {
          name: 'vector',
          type: 'textarea',
          rows: 3,
          label: 'Linear TOPO vector sequence',
          placeholder: 'Paste linear TOPO vector DNA/FASTA',
          picker: 'sequence',
        },
        {
          name: 'insertSequence',
          type: 'textarea',
          rows: 3,
          label: 'Insert sequence (blank to use the current record or selected feature)',
          placeholder: 'Leave blank to use the current record or selected feature',
          picker: 'sequence',
        },
        {
          name: 'vectorEnd',
          type: 'select',
          label: 'Vector end',
          defaultValue: 'blunt',
          options: [
            ['blunt', 'Blunt (Zero Blunt TOPO)'],
            ['T', '3′-T (TA TOPO)'],
          ],
        },
        {
          name: 'insertEnd',
          type: 'select',
          label: 'Insert end',
          defaultValue: 'blunt',
          options: [
            ['blunt', 'Blunt'],
            ['A', '3′-A (Taq PCR)'],
          ],
        },
      ],
    },
  ],
  [
    'anneal',
    {
      label: 'Simulate oligo annealing',
      help: 'Checks complementarity between two single-stranded oligos and constructs the annealed duplex.',
      pairPicker: { fields: ['oligo1', 'oligo2'] },
      fields: [
        {
          name: 'oligo1',
          type: 'text',
          label: 'Oligo 1 (5′→3′, top strand)',
          placeholder: 'At least 12 nt',
          picker: 'primer',
        },
        {
          name: 'oligo2',
          type: 'text',
          label: 'Oligo 2 (5′→3′, bottom strand)',
          placeholder: 'At least 12 nt',
          picker: 'primer',
        },
        {
          name: 'maxMismatches',
          type: 'number',
          label: 'Max allowed mismatches',
          defaultValue: '0',
          min: '0',
          max: '5',
        },
      ],
    },
  ],
]);

// The native menu and the renderer use the same stable topic ids.
const actionReferenceTopics = [
  [
    'restriction_insertion',
    'Restriction and Insertion Cloning',
    '限制性酶切与插入克隆',
    'A family of cloning methods involving DNA restriction and insertion.',
    'Cloning',
    '涉及 DNA 限制性酶切和插入的一类克隆方法。',
  ],
  [
    'linear_ligation',
    'Linear Ligation',
    '线性连接',
    'Ligation refers to the joining of nucleic acid ends.',
    'Cloning',
    '连接指核酸末端之间的结合。',
  ],
  [
    'pcr',
    'PCR',
    '聚合酶链式反应',
    'Polymerase chain reaction is a term for amplification of a DNA region.',
    'PCR and variation',
    '聚合酶链式反应指对 DNA 区域的扩增。',
  ],
  [
    'overlap_pcr',
    'Overlap Extension PCR',
    '重叠延伸 PCR',
    'A PCR variant associated with joining overlapping DNA regions.',
    'PCR and variation',
    '与重叠 DNA 区域连接有关的 PCR 方法。',
  ],
  [
    'mutagenesis',
    'Mutagenesis',
    '诱变',
    'A general term for the introduction of genetic changes.',
    'PCR and variation',
    '诱变是引入遗传变化的统称。',
  ],
  [
    'gateway',
    'Gateway® Cloning',
    'Gateway 克隆',
    'A name for a recombination-based cloning system.',
    'Assembly',
    '基于重组的克隆系统。',
  ],
  [
    'gibson',
    'Gibson Assembly®',
    'Gibson 组装',
    'A name for an overlap-based DNA assembly method.',
    'Assembly',
    '基于重叠区域的 DNA 组装方法。',
  ],
  [
    'nebuilder',
    'NEBuilder® HiFi DNA Assembly',
    'NEBuilder 高保真 DNA 组装',
    'A commercial DNA assembly system. HiFi stands for high fidelity.',
    'Assembly',
    '一种商业 DNA 组装系统，HiFi 表示高保真。',
  ],
  [
    'in_fusion',
    'In-Fusion® Cloning',
    'In-Fusion 克隆',
    'A commercial name for a seamless cloning system.',
    'Assembly',
    '一种无缝克隆系统的商品名。',
  ],
  [
    'ta_gc',
    'TA or GC Cloning',
    'TA 或 GC 克隆',
    'TA and GC refer to base pairs represented in the names of these cloning methods.',
    'Assembly',
    'TA 和 GC 表示这些方法名称中提及的碱基对。',
  ],
  [
    'topo',
    'TOPO® Cloning',
    'TOPO 克隆',
    'A cloning technology named for topoisomerase.',
    'Assembly',
    '以拓扑异构酶命名的克隆技术。',
  ],
  [
    'linearize',
    'Linearize',
    '线性化',
    'Linear and circular describe molecular topology. A linear record has two distinct ends.',
    'Topology',
    '线性和环状描述分子的拓扑结构，线性分子有两个末端。',
  ],
  [
    'single_stranded',
    'Convert to Single-Stranded',
    '转换为单链',
    'Strandedness describes the number of strands in a molecule, independently of its topology.',
    'Topology',
    '链数和分子的拓扑结构是两个独立属性。',
  ],
  [
    'anneal',
    'Anneal Oligos',
    '寡核苷酸退火',
    'Annealing describes the association of complementary nucleic acid strands.',
    'Oligos',
    '退火指互补核酸链之间的结合。',
  ],
  [
    'rna',
    'Make RNA',
    '生成 RNA',
    'Transcription is the term for RNA synthesis from a DNA template.',
    'Expression',
    '以 DNA 为模板合成 RNA 的过程称为转录。',
  ],
  [
    'protein',
    'Make Protein',
    '生成蛋白质',
    'Translation is the term for protein synthesis from messenger RNA.',
    'Expression',
    '根据信使 RNA 合成蛋白质的过程称为翻译。',
  ],
].map(([id, title, zh, summary, group, summaryZh]) => ({
  id,
  title,
  zh,
  summary,
  group,
  summaryZh,
  capabilities: {
    reference: true,
    localReports: true,
    notes: true,
    virtualTests: true,
    localView: actionLocalViews.get(id)?.label ?? null,
    sequenceExecution: actionSimulations.has(id),
  },
}));

function actionSearchText(value) {
  return value.toLowerCase().replace(/®/g, '').replace(/[_·-]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Resolve authored English interface copy through the app's ui.messages catalog. */
function translateCopy(text, values) {
  const manager = typeof window !== 'undefined' ? window.i18nManager : null;
  return manager?.copy && typeof text === 'string' ? manager.copy(text, values) : text;
}

function isRnaFeature(feature) {
  return /^(?:RNA|mRNA|tRNA|rRNA|ncRNA|tmRNA|misc_RNA|precursor_RNA|miRNA|lnc_RNA|scRNA|snRNA|snoRNA|transcript)$/i.test(
    feature?.type || ''
  );
}

function isCodingCdsFeature(feature) {
  const qualifiers = feature?.qualifiers || {};
  return feature?.type?.toUpperCase() === 'CDS' && !qualifiers.pseudo && !qualifiers.pseudogene;
}

function readSelectedAnnotation(id, browser, chromosome, sequence, feature) {
  if (id === 'single_stranded') {
    if (!feature) throw new Error('Select a feature in the current genome tab first.');
    return {
      sequence: browser.exportManager.extractFeatureSequence(sequence, feature),
      label: 'Annotated strand, 5′ → 3′',
    };
  }
  if (id === 'rna') {
    if (!isRnaFeature(feature)) {
      throw new Error('Select an RNA annotation in the current genome tab first.');
    }
    return {
      sequence: browser.exportManager.extractFeatureSequence(sequence, feature).replace(/t/gi, 'U'),
      label: 'Annotated RNA, 5′ → 3′',
    };
  }
  const qualifiers = feature?.qualifiers || {};
  if (!isCodingCdsFeature(feature)) {
    throw new Error('Select a protein-coding CDS in the current genome tab first.');
  }
  const annotation = String(browser.getQualifierValue(qualifiers, 'translation') || '').replace(/\s+/g, '');
  const useRecordTable =
    !/^[a-z*]+$/i.test(annotation) &&
    !qualifiers.transl_table &&
    !Object.hasOwn(feature, 'genbankCdsTranslationBeforeEdit');
  const table = useRecordTable ? browser.getTranslationOptions(feature, chromosome).geneticCode : undefined;
  return {
    sequence: browser.exportManager.extractFeatureProtein(sequence, feature, table),
    label: 'CDS protein',
    unit: 'aa',
  };
}

if (typeof module !== 'undefined') {
  module.exports = actionReferenceTopics;
  module.exports.actionLocalViews = actionLocalViews;
  module.exports.actionSimulations = actionSimulations;
}
if (typeof window !== 'undefined') window.actionReference = createActionReference();

function createActionReference() {
  const notes = new Map();
  const Simulator =
    typeof module !== 'undefined' && module.exports ? require('./ActionSafetySimulator') : window.ActionSafetySimulator;
  const Cloning =
    typeof module !== 'undefined' && module.exports ? require('./CloningOperations') : window.CloningOperations;
  const simulator = new Simulator(actionReferenceTopics.map(topic => topic.id));
  let uiController;
  let lastProduct = null;
  const simulatedProducts = [];
  let nextRecentResultId = 0;
  let localViewFeatures = [];
  const SourceContext =
    typeof module !== 'undefined' && module.exports
      ? require('./actions/workspace/ActionSourceContext')
      : window.ActionSourceContext;
  let localPickerSource = null;
  let simulationFormSource = null;
  let productSource = null;
  function rejectStaleSource(status) {
    // The caller is inspecting stale UI, not consenting to rebind or retry.
    resetTransientResults();
    clearLocalView();
    localViewFeatures = [];
    productSource = null;
    status.textContent = translateCopy('Source context changed. Reopen the topic to refresh its context.');
    status.classList.add('error');
  }
  function productContextCurrent() {
    if (!lastProduct) return false;
    if (SourceContext.matches(productSource, window.genomeBrowser) && productSource.status === 'verified') return true;
    rejectStaleSource(dialog.querySelector('.action-sim-status'));
    return false;
  }

  function showRun(entry) {
    const output = dialog.querySelector('.test-output');
    const lines = [entry.run_id + ' · ' + entry.status + ' · ' + (entry.id ?? 'Invalid request')];
    if (entry.error) lines.push(entry.error);
    if (entry.checks) {
      lines.push((entry.passed ?? 0) + '/' + entry.total + ' passed');
      for (const check of entry.checks) {
        lines.push(
          [
            check.pass ? '✓' : '×',
            check.id,
            check.scenario,
            check.actual,
            check.state_ok ? '' : 'state mismatch',
            check.actual === check.expected ? '' : 'expected ' + check.expected,
          ]
            .join(' ')
            .trim()
        );
      }
    }
    output.textContent = lines.join('\n');
  }

  function refreshHistory() {
    const history = dialog.querySelector('.test-history');
    const selected = history.value;
    const { runs } = simulator.list({ limit: 50 });
    history.replaceChildren(new Option(translateCopy('Session audit (last 50 runs)'), ''));
    for (const run of runs) {
      history.add(
        new Option([run.run_id, run.source, run.id, run.scenario, run.status, run.started_at].join(' · '), run.run_id)
      );
    }
    if (runs.some(run => run.run_id === selected)) history.value = selected;
    history.disabled = !runs.length;
  }

  async function runSafetyTest(input, options) {
    const result = await simulator.run(input, options);
    if (dialog) refreshHistory();
    return result;
  }

  function bindSafetyTests() {
    const panel = dialog.querySelector('.action-tests');
    const run = panel.querySelector('.run-tests');
    const cancel = panel.querySelector('.stop-tests');
    const audit = panel.querySelector('.test-history');
    const output = panel.querySelector('.test-output');
    audit.onchange = () => {
      if (audit.value) showRun(simulator.list({ run_id: audit.value }).run);
      else output.textContent = '';
    };
    cancel.onclick = () => uiController?.abort();
    run.onclick = async () => {
      const id = panel.querySelector('.test-scope').value === 'all' ? 'all' : activeId;
      const scenario = panel.querySelector('.test-scenario').value;
      const fixture_ids = panel
        .querySelector('.fixture-ids')
        .value.split(',')
        .map(id => id.trim());
      uiController = new AbortController();
      run.disabled = true;
      cancel.disabled = false;
      output.textContent = translateCopy('Running') + ' · ' + id;
      try {
        const entry = await runSafetyTest({ id, scenario, fixture_ids }, { signal: uiController.signal });
        showRun(entry);
        audit.value = entry.run_id;
      } finally {
        uiController = null;
        run.disabled = false;
        cancel.disabled = true;
      }
    };
    refreshHistory();
  }

  let dialog;
  let workspace;
  let resizableInitialized = false;
  let panelFocusCleanup = null;
  const reports = new Map();
  const lastReport = new Map();
  let serial = 0;
  let activeId;
  let previewVersion = 0;

  const topicButtons = new Map();
  let currentPane = 'overview';
  // Preserve only presentation state; never save input values or results in topic tabs.
  const viewScroll = new Map();
  let viewScrollKey = null;

  function rememberScroll() {
    if (viewScrollKey !== null && dialog) {
      viewScroll.set(viewScrollKey, dialog.querySelector('.action-body').scrollTop);
    }
  }

  function restoreScroll() {
    viewScrollKey = ['library', 'history'].includes(currentPane) ? currentPane : `${activeId}:${currentPane}`;
    dialog.querySelector('.action-body').scrollTop = viewScroll.get(viewScrollKey) || 0;
  }

  function updateHeading() {
    if (!dialog) return;
    const isGlobal = currentPane === 'library' || currentPane === 'history';
    const workspaceEl = dialog.querySelector('.action-workspace');
    if (workspaceEl) workspaceEl.dataset.view = isGlobal ? 'global' : 'topic';
    const heading = dialog.querySelector('.topic-heading');
    if (!heading) return;
    if (currentPane === 'library') heading.textContent = translateCopy('Library');
    else if (currentPane === 'history') heading.textContent = translateCopy('History');
    else heading.textContent = translateCopy(actionReferenceTopics.find(item => item.id === activeId)?.title || '');
  }

  function bindPanelFocusRefresh() {
    panelFocusCleanup?.();
    panelFocusCleanup = null;
    const hostDoc = dialog?.ownerDocument;
    const hostWin = hostDoc?.defaultView;
    if (!hostWin || hostDoc === document) return;
    const refresh = () => {
      if (!dialog?.open || !workspace) return;
      workspace.updateGenomeContext();
      if (!dialog.querySelector('.aw-inspector')?.hidden) workspace.inspect();
    };
    const onVisibility = () => {
      if (hostDoc.visibilityState === 'visible') refresh();
    };
    hostWin.addEventListener('focus', refresh);
    hostDoc.addEventListener('visibilitychange', onVisibility);
    panelFocusCleanup = () => {
      hostWin.removeEventListener('focus', refresh);
      hostDoc.removeEventListener('visibilitychange', onVisibility);
    };
  }

  function showPane(name) {
    rememberScroll();
    currentPane = name;
    workspace.pane(name);
    for (const button of dialog.querySelectorAll('[data-pane]')) {
      button.setAttribute('aria-pressed', String(button.dataset.pane === name));
    }
    for (const panel of dialog.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== name;
    updateHeading();
    restoreScroll();
  }

  function updateNotes() {
    const field = dialog.querySelector('.action-notes');
    dialog.querySelector('.note-count').textContent = field.value.length + ' / ' + field.maxLength;
    dialog.querySelector('.save-notes').disabled = !field.value.trim();
    topicButtons.get(activeId).classList.toggle('has-note', Boolean(field.value.trim()));
  }

  function bindSearchNavigation(search, results) {
    const selector = 'button:not([hidden])';
    search.onkeydown = event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'Escape' && search.value) {
        event.preventDefault();
        search.value = '';
        search.oninput();
      } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
        event.preventDefault();
        const first = results.querySelector(selector);
        first?.focus();
        if (event.key === 'Enter') first?.click();
      }
    };
    results.onkeydown = event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = [...results.querySelectorAll(selector)];
      const index = items.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      if (event.key === 'Home') items[0].focus();
      else if (event.key === 'End') items.at(-1).focus();
      else if (event.key === 'ArrowUp') (items[index - 1] || search).focus();
      else items[index + 1]?.focus();
    };
  }

  function bindNavigation(reference) {
    const search = dialog.querySelector('.topic-search');
    const nav = dialog.querySelector('.topic-list');
    const select = dialog.querySelector('.action-topic');
    let group;
    for (const topic of actionReferenceTopics) {
      if (group?.dataset.group !== topic.group) {
        group = document.createElement('div');
        group.dataset.group = topic.group;
        group.append(document.createElement('h4'));
        nav.append(group);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.topic = topic.id;
      button.append(document.createElement('span'), document.createElement('small'));
      button.onclick = () => {
        if (activeId !== topic.id) reference.open({ id: topic.id }, true);
      };
      group.append(button);
      topicButtons.set(topic.id, button);
      select.add(new Option('', topic.id));
    }
    select.onchange = () => reference.open({ id: select.value }, true);
    search.oninput = () => {
      const { topics } = reference.list({ query: search.value });
      const matches = new Set(topics.map(topic => topic.id));
      for (const [id, button] of topicButtons) button.hidden = !matches.has(id);
      for (const section of nav.children) section.hidden = !section.querySelector('button:not([hidden])');
      dialog.querySelector('.topic-empty').hidden = matches.size > 0;
    };
    bindSearchNavigation(search, nav);
    const reportSearch = dialog.querySelector('.aw-find');
    bindSearchNavigation(reportSearch, dialog.querySelector('.aw-files'));
    dialog.querySelector('.browse-project-reports').onclick = () => {
      reportSearch.value = '';
      showPane('library');
      reportSearch.focus();
    };
    for (const button of dialog.querySelectorAll('[data-pane]')) {
      button.onclick = () => showPane(button.dataset.pane);
    }
    const field = dialog.querySelector('.action-notes');
    field.oninput = () => {
      notes.set(activeId, field.value);
      workspace.noteChanged();
      workspace.changed();
      updateNotes();
    };
    translateNavigation();
  }

  function translateNavigation() {
    for (const section of dialog.querySelectorAll('[data-group]')) {
      section.firstChild.textContent = translateCopy(section.dataset.group);
    }
    const select = dialog.querySelector('.action-topic');
    actionReferenceTopics.forEach((topic, index) => {
      const title = translateCopy(topic.title);
      select.options[index].dataset.label = title;
      topicButtons.get(topic.id).firstChild.textContent = title;
    });
  }

  function clearLocalView() {
    dialog.querySelector('.action-local-status').textContent = '';
    dialog.querySelector('.action-local-status').classList.remove('error');
    const output = dialog.querySelector('.action-local-sequence');
    output.textContent = '';
    output.hidden = true;
  }

  function readBrowserContext() {
    const browser = typeof window !== 'undefined' ? window.genomeBrowser : null;
    const chromosome = browser?.currentChromosome || null;
    const sequence = chromosome ? browser?.currentSequence?.[chromosome] || null : null;
    const features = chromosome ? browser?.currentAnnotations?.[chromosome] || [] : [];
    const topology = browser?.sourceFeatures?.[chromosome]?.topology === 'circular' ? 'circular' : 'linear';
    const selected = browser?.selectedGene?.gene;
    const source = selected?._genbankSourceFeature || selected;
    const validFeature = source && features.includes(source) ? source : null;
    let feature = null;
    if (validFeature && sequence && browser?.exportManager?.extractFeatureSequence) {
      feature = {
        ...validFeature,
        sequence: browser.exportManager.extractFeatureSequence(sequence, validFeature),
      };
    }
    return {
      browser,
      chromosome,
      sequence,
      topology,
      features,
      feature,
      sourceContext: SourceContext.capture(browser),
    };
  }

  function clearSimulationOutput() {
    lastProduct = null;
    // The other view holds a cloned preview, not the same DOM node.
    window.genomeBrowser?.plasmidView?.showProductPreview?.(null);
    dialog.querySelector('.action-product-preview')?.remove();
    dialog.querySelector('.product-source-comparison')?.remove();
    const status = dialog.querySelector('.action-sim-status');
    status.textContent = '';
    status.classList.remove('error');
    const detail = dialog.querySelector('.action-sim-detail');
    detail.replaceChildren();
    detail.hidden = true;
    const seq = dialog.querySelector('.action-sim-sequence');
    seq.textContent = '';
    seq.hidden = true;
    dialog.querySelector('.action-sim-export').hidden = true;
  }

  function resetTransientResults() {
    simulatedProducts.length = 0;
    if (!dialog) return;
    for (const group of dialog.querySelectorAll('[data-action-recent-results]')) group.remove();
    clearSimulationOutput();
  }

  function resetNotebookUI() {
    resetTransientResults();
    viewScroll.clear();
    viewScrollKey = null;
    // Rebuild defaults, not the old notebook's input values.
    if (activeId) renderSimulationForm(actionSimulations.get(activeId));
    dialog.querySelector('.action-body').scrollTop = 0;
  }

  function inputChanged() {
    if (!lastProduct) return;
    clearSimulationOutput();
    dialog.querySelector('.action-sim-status').textContent = translateCopy('Result cleared because inputs changed.');
  }

  function updateConditionalFields() {
    const container = dialog.querySelector('.action-sim-fields');
    const values = {};
    for (const control of container.querySelectorAll('[data-field]')) {
      values[control.dataset.field] = control.value;
    }
    for (const wrapper of container.querySelectorAll('[data-when-field]')) {
      wrapper.hidden = values[wrapper.dataset.whenField] !== wrapper.dataset.whenValue;
    }
  }

  function readPrimerLibrary() {
    const browser = typeof window !== 'undefined' ? window.genomeBrowser : null;
    const manager = browser?.primerManager || null;
    const primers =
      typeof manager?.listPrimers === 'function'
        ? manager.listPrimers().filter(item => item && typeof item.sequence === 'string' && item.sequence.trim())
        : [];
    const pairs = typeof manager?.listPairs === 'function' ? manager.listPairs() : [];
    const canOpenLibrary = typeof browser?.primerLibraryUI?.open === 'function';
    return { manager, primers, pairs, canOpenLibrary };
  }

  function formatFeatureLabel(feature, index) {
    const q = feature?.qualifiers || {};
    const name =
      feature?.name || q.gene || q.label || q.locus_tag || q.product || feature?.type || `Feature ${index + 1}`;
    const type = feature?.type && feature.type !== name ? feature.type : '';
    const start = Number(feature?.start);
    const end = Number(feature?.end);
    const coords =
      Number.isFinite(start) && Number.isFinite(end) ? `${start.toLocaleString()}–${end.toLocaleString()}` : '';
    const strand = feature?.strand === -1 || feature?.strand === '-' ? '−' : '+';
    return [name, type, coords ? `${coords} (${strand})` : ''].filter(Boolean).join(' · ');
  }

  function applyWhenAttributes(element, when) {
    if (!when) return;
    const [whenKey, whenVal] = Object.entries(when)[0];
    element.dataset.whenField = whenKey;
    element.dataset.whenValue = whenVal;
  }

  function createPrimerPairPicker(pairConfig, controlsByField, primerSelectsByField, library) {
    const validPairs = library.pairs
      .map(pair => {
        const fwd = library.primers.find(item => item.id === pair.forwardId);
        const rev = library.primers.find(item => item.id === pair.reverseId);
        return fwd && rev ? { pair, fwd, rev } : null;
      })
      .filter(Boolean);
    if (!validPairs.length) return null;
    const row = document.createElement('div');
    row.className = 'action-sim-picker';
    applyWhenAttributes(row, pairConfig.when);
    const select = document.createElement('select');
    select.className = 'action-sim-picker-select';
    select.dataset.picker = 'primer-pair';
    select.setAttribute('aria-label', translateCopy('Select primer pair from library'));
    select.add(new Option(translateCopy('Select primer pair from library…'), ''));
    for (const { pair, fwd, rev } of validPairs) {
      const label = `${pair.name || `${fwd.name} / ${rev.name}`} (${fwd.name} · ${rev.name})`;
      select.add(new Option(label, pair.id));
    }
    const [firstField, secondField] = pairConfig.fields;
    select.onchange = () => {
      const match = validPairs.find(item => item.pair.id === select.value);
      if (!match) return;
      const firstControl = controlsByField.get(firstField);
      const secondControl = controlsByField.get(secondField);
      if (firstControl) {
        firstControl.value = match.fwd.sequence;
        firstControl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (secondControl) {
        secondControl.value = match.rev.sequence;
        secondControl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const firstSelect = primerSelectsByField.get(firstField);
      const secondSelect = primerSelectsByField.get(secondField);
      if (firstSelect) firstSelect.value = match.fwd.id;
      if (secondSelect) secondSelect.value = match.rev.id;
    };
    row.append(select);
    return row;
  }

  function createPrimerPicker(field, control, library, includeOpenButton) {
    const row = document.createElement('div');
    row.className = 'action-sim-picker';
    applyWhenAttributes(row, field.when);
    const select = document.createElement('select');
    select.className = 'action-sim-picker-select';
    select.dataset.picker = 'primer';
    select.dataset.targetField = field.name;
    select.setAttribute('aria-label', translateCopy('Select from primer library'));
    if (library.primers.length) {
      select.add(new Option(translateCopy('Select from primer library…'), ''));
      for (const primer of library.primers) {
        const seq = primer.sequence.trim();
        const preview = seq.length > 18 ? seq.slice(0, 18) + '…' : seq;
        select.add(new Option(`${primer.name} (${seq.length} nt) · ${preview}`, primer.id));
      }
      select.onchange = () => {
        const chosen = library.primers.find(item => item.id === select.value);
        if (!chosen) return;
        control.value = chosen.sequence;
        control.dispatchEvent(new Event('input', { bubbles: true }));
      };
      control.addEventListener('input', () => {
        if (!select.value) return;
        const chosen = library.primers.find(item => item.id === select.value);
        if (!chosen || control.value.trim().toUpperCase() !== chosen.sequence.trim().toUpperCase()) {
          select.value = '';
        }
      });
    } else {
      select.add(new Option(translateCopy('No primers in library'), ''));
      select.disabled = true;
    }
    row.append(select);
    if (includeOpenButton && library.canOpenLibrary) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary action-sim-picker-btn';
      btn.dataset.action = 'open-primer-library';
      btn.textContent = translateCopy('Primer library');
      btn.onclick = () => window.genomeBrowser?.primerLibraryUI?.open?.();
      row.append(btn);
    }
    return { row, select };
  }

  function createEnzymePicker(field, control, ctx) {
    let db;
    try {
      db = Cloning.enzymeDatabase();
    } catch {
      return null;
    }
    if (!db || typeof db.getAll !== 'function') return null;
    const allCutters = db.getAll().filter(enzyme => !enzyme.nicking);
    const commercial = allCutters.filter(enzyme => enzyme.commercial);
    const pool = (commercial.length ? commercial : allCutters).sort((a, b) => a.name.localeCompare(b.name));
    if (!pool.length) return null;

    const row = document.createElement('div');
    row.className = 'action-sim-picker';
    applyWhenAttributes(row, field.when);
    const select = document.createElement('select');
    select.className = 'action-sim-picker-select';
    select.dataset.picker = 'enzyme';
    select.dataset.targetField = field.name;
    select.setAttribute('aria-label', translateCopy('Add restriction enzyme'));
    select.add(new Option(translateCopy('Add restriction enzyme…'), ''));

    const upperSeq =
      field.name === 'enzymes' && ctx.sequence && ctx.sequence.length <= 200000 ? ctx.sequence.toUpperCase() : null;
    if (upperSeq) {
      const single = [];
      const multi = [];
      const other = [];
      for (const enzyme of pool) {
        const count = Cloning.findMotif(upperSeq, enzyme.recognition, db).length;
        if (count === 1) single.push({ enzyme, count });
        else if (count > 1) multi.push({ enzyme, count });
        else other.push({ enzyme, count });
      }
      const addGroup = (label, items, showCount) => {
        if (!items.length) return;
        const group = document.createElement('optgroup');
        group.label = translateCopy(label);
        for (const { enzyme, count } of items) {
          const text = showCount
            ? `${enzyme.name} (${enzyme.recognition}) · ${count}`
            : `${enzyme.name} (${enzyme.recognition})`;
          group.append(new Option(text, enzyme.name));
        }
        select.append(group);
      };
      addGroup('Single cutters on current record', single, false);
      addGroup('Multi-cutters on current record', multi, true);
      addGroup('Other restriction enzymes', other, false);
    } else {
      for (const enzyme of pool) {
        select.add(new Option(`${enzyme.name} (${enzyme.recognition})`, enzyme.name));
      }
    }

    select.onchange = () => {
      const chosen = select.value;
      if (!chosen) return;
      const existing = control.value
        .split(/[,\s]+/)
        .map(item => item.trim())
        .filter(Boolean);
      if (!existing.some(item => item.toLowerCase() === chosen.toLowerCase())) {
        existing.push(chosen);
        control.value = existing.join(', ');
        control.dispatchEvent(new Event('input', { bubbles: true }));
      }
      select.value = '';
    };
    row.append(select);
    return row;
  }

  function createSequencePicker(field, control, ctx) {
    const appendMode = field.picker === 'fragment';
    const recordEntries = Object.entries(ctx.browser?.currentSequence || {}).filter(
      ([, seq]) => typeof seq === 'string' && seq.length > 0
    );
    const canExtractFeature = Boolean(
      ctx.sequence && typeof ctx.browser?.exportManager?.extractFeatureSequence === 'function'
    );
    const orderedFeatures = [];
    if (canExtractFeature && ctx.features.length) {
      if (ctx.feature) orderedFeatures.push(ctx.feature);
      for (const feat of ctx.features) {
        if (orderedFeatures.length >= 200) break;
        if (
          ctx.feature &&
          feat === (ctx.browser?.selectedGene?.gene?._genbankSourceFeature || ctx.browser?.selectedGene?.gene)
        ) {
          continue;
        }
        orderedFeatures.push(feat);
      }
    }
    if (!simulatedProducts.length && !recordEntries.length && !orderedFeatures.length) return null;

    const row = document.createElement('div');
    row.className = 'action-sim-picker';
    applyWhenAttributes(row, field.when);
    const select = document.createElement('select');
    select.className = 'action-sim-picker-select';
    select.dataset.picker = field.picker;
    select.dataset.targetField = field.name;
    const placeholder = appendMode ? 'Add fragment from workspace…' : 'Fill sequence from workspace…';
    select.setAttribute(
      'aria-label',
      translateCopy(appendMode ? 'Add fragment from workspace' : 'Fill sequence from workspace')
    );
    select.add(new Option(translateCopy(placeholder), ''));

    if (simulatedProducts.length) {
      const group = document.createElement('optgroup');
      group.label = translateCopy('Recent simulations');
      group.dataset.actionRecentResults = 'true';
      simulatedProducts.forEach(item => {
        group.append(new Option(`${item.name} (${item.sequence.length.toLocaleString()} bp)`, `sim:${item.id}`));
      });
      select.append(group);
    }
    if (recordEntries.length) {
      const group = document.createElement('optgroup');
      group.label = translateCopy('Loaded records');
      for (const [name, seq] of recordEntries) {
        group.append(new Option(`${name} (${seq.length.toLocaleString()} bp)`, `rec:${name}`));
      }
      select.append(group);
    }
    if (orderedFeatures.length) {
      const group = document.createElement('optgroup');
      group.label = translateCopy('Annotated features');
      orderedFeatures.forEach((feat, index) => {
        group.append(new Option(formatFeatureLabel(feat, index), `feat:${index}`));
      });
      select.append(group);
    }

    select.onchange = () => {
      const token = select.value;
      if (!token) return;
      if (!SourceContext.matches(ctx.sourceContext, window.genomeBrowser)) {
        select.value = '';
        rejectStaleSource(dialog.querySelector('.action-sim-status'));
        return;
      }
      let header = '';
      let sequence = '';
      if (token.startsWith('sim:')) {
        // A newer result can reorder or evict the bounded cache. Never resolve by list index.
        const item = simulatedProducts.find(candidate => String(candidate.id) === token.slice(4));
        if (item) {
          header = item.name;
          sequence = item.sequence;
        }
      } else if (token.startsWith('rec:')) {
        const name = token.slice(4);
        header = name;
        sequence = ctx.browser?.currentSequence?.[name] || '';
      } else if (token.startsWith('feat:')) {
        const feat = orderedFeatures[Number(token.slice(5))];
        if (feat) {
          const q = feat.qualifiers || {};
          header = feat.name || q.gene || q.label || q.locus_tag || feat.type || 'feature';
          sequence = feat.sequence || ctx.browser.exportManager.extractFeatureSequence(ctx.sequence, feat) || '';
        }
      }
      if (sequence) {
        const safeHeader = String(header || 'sequence')
          .replace(/[\r\n]+/g, ' ')
          .trim();
        const fasta = `>${safeHeader}\n${sequence.toUpperCase()}`;
        if (appendMode && control.value.trim()) {
          control.value = `${control.value.trimEnd()}\n${fasta}`;
        } else {
          control.value = fasta;
        }
        control.dispatchEvent(new Event('input', { bubbles: true }));
      }
      select.value = '';
    };
    row.append(select);
    return row;
  }

  function createFeatureRegionPicker(config, controlsByField, ctx) {
    if (!ctx.features.length) return null;
    const ordered = [];
    const selectedRaw = ctx.browser?.selectedGene?.gene?._genbankSourceFeature || ctx.browser?.selectedGene?.gene;
    if (selectedRaw && ctx.features.includes(selectedRaw)) ordered.push(selectedRaw);
    for (const feat of ctx.features) {
      if (ordered.length >= 200) break;
      if (feat !== selectedRaw) ordered.push(feat);
    }
    const row = document.createElement('div');
    row.className = 'action-sim-picker';
    applyWhenAttributes(row, config.when);
    const select = document.createElement('select');
    select.className = 'action-sim-picker-select';
    select.dataset.picker = 'feature-region';
    select.setAttribute('aria-label', translateCopy('Fill coordinates from feature'));
    select.add(new Option(translateCopy('Fill coordinates from feature…'), ''));
    ordered.forEach((feat, index) => {
      select.add(new Option(formatFeatureLabel(feat, index), String(index)));
    });
    select.onchange = () => {
      if (!select.value) return;
      if (!SourceContext.matches(ctx.sourceContext, window.genomeBrowser)) {
        select.value = '';
        rejectStaleSource(dialog.querySelector('.action-sim-status'));
        return;
      }
      const feat = ordered[Number(select.value)];
      if (!feat) return;
      const start = Math.max(1, Number(feat.start) || 1);
      const end = Math.max(start, Number(feat.end) || start);
      const posControl = controlsByField.get(config.positionField);
      const lenControl = controlsByField.get(config.lengthField);
      if (posControl) {
        posControl.value = String(start);
        posControl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (lenControl) {
        lenControl.value = String(end - start + 1);
        lenControl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      select.value = '';
    };
    row.append(select);
    return row;
  }

  function renderSimulationForm(spec) {
    const container = dialog.querySelector('.action-sim-fields');
    container.replaceChildren();
    simulationFormSource = null;
    if (!spec) return;
    const ctx = readBrowserContext();
    simulationFormSource = ctx.sourceContext;
    const hasPrimerFields = spec.fields.some(field => field.picker === 'primer');
    const library = hasPrimerFields ? readPrimerLibrary() : null;
    const controlsByField = new Map();
    const primerSelectsByField = new Map();
    let addedOpenLibraryBtn = false;

    for (const field of spec.fields) {
      const label = document.createElement('label');
      label.textContent = translateCopy(field.label);
      applyWhenAttributes(label, field.when);
      let control;
      if (field.type === 'textarea') {
        control = document.createElement('textarea');
        control.rows = field.rows || 3;
        if (field.placeholder) control.placeholder = translateCopy(field.placeholder);
      } else if (field.type === 'select') {
        control = document.createElement('select');
        for (const [value, text] of field.options) {
          control.add(new Option(translateCopy(text), value));
        }
        if (field.defaultValue !== undefined) control.value = field.defaultValue;
        control.onchange = updateConditionalFields;
      } else {
        control = document.createElement('input');
        control.type = field.type || 'text';
        if (field.placeholder) control.placeholder = translateCopy(field.placeholder);
        if (field.defaultValue !== undefined) control.value = field.defaultValue;
        if (field.min !== undefined) control.min = field.min;
        if (field.max !== undefined) control.max = field.max;
        control.spellcheck = false;
      }
      control.dataset.field = field.name;
      controlsByField.set(field.name, control);
      label.append(control);
      container.append(label);

      if (field.picker === 'primer' && library) {
        const { row, select } = createPrimerPicker(field, control, library, !addedOpenLibraryBtn);
        addedOpenLibraryBtn = true;
        primerSelectsByField.set(field.name, select);
        container.append(row);
      } else if (field.picker === 'enzyme') {
        const row = createEnzymePicker(field, control, ctx);
        if (row) container.append(row);
      } else if (field.picker === 'sequence' || field.picker === 'fragment') {
        const row = createSequencePicker(field, control, ctx);
        if (row) container.append(row);
      }
    }

    if (spec.pairPicker && library) {
      const pairRow = createPrimerPairPicker(spec.pairPicker, controlsByField, primerSelectsByField, library);
      if (pairRow) {
        const anchor = controlsByField.get(spec.pairPicker.fields[0])?.closest('label');
        if (anchor) container.insertBefore(pairRow, anchor);
        else container.prepend(pairRow);
      }
    }

    if (spec.featureRegionPicker) {
      const regionRow = createFeatureRegionPicker(spec.featureRegionPicker, controlsByField, ctx);
      if (regionRow) {
        const anchor = controlsByField.get(spec.featureRegionPicker.positionField)?.closest('label');
        if (anchor) container.insertBefore(regionRow, anchor);
        else container.prepend(regionRow);
      }
    }

    updateConditionalFields();
  }

  function collectSimulationInputs() {
    const inputs = {};
    for (const control of dialog.querySelectorAll('.action-sim-fields [data-field]')) {
      if (control.closest('label')?.hidden) continue;
      const val = control.value;
      if (control.dataset.field === 'circularize') {
        inputs[control.dataset.field] = val !== 'false';
      } else {
        inputs[control.dataset.field] = val;
      }
    }
    return inputs;
  }

  // Use product coordinates only. A simulated record need not share a coordinate system with the open map.
  function buildProductPreview(product) {
    const length = product.sequence.length;
    const circular = product.topology === 'circular';
    const preview = document.createElement('div');
    preview.className = 'action-product-preview';
    const caption = document.createElement('span');
    const title = dialog.querySelector('.topic-heading').textContent;
    caption.textContent = [
      translateCopy('Simulation result'),
      translateCopy('Read-only preview'),
      title,
      translateCopy(circular ? 'Circular' : 'Linear'),
      `${length.toLocaleString()} bp`,
    ].join(' · ');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', circular ? '0 0 64 64' : '0 0 220 32');
    svg.setAttribute('aria-label', caption.textContent);
    svg.setAttribute('role', 'img');
    const track = document.createElementNS(svg.namespaceURI, circular ? 'circle' : 'path');
    if (circular) {
      track.setAttribute('cx', 32);
      track.setAttribute('cy', 32);
      track.setAttribute('r', 24);
      track.setAttribute('transform', 'rotate(-90 32 32)');
    } else {
      track.setAttribute('d', 'M 4 16 H 216');
    }
    track.setAttribute('pathLength', length);
    track.setAttribute('fill', 'none');
    track.setAttribute('stroke', 'currentColor');
    track.setAttribute('stroke-width', 2);
    svg.append(track);
    const colors = ['#0d9488', '#6366f1', '#d97706', '#db2777'];
    for (const [index, feature] of (product.features || []).entries()) {
      const { start, end } = feature;
      if (!(start >= 1 && end >= start && end <= length) || feature.type === 'source') continue;
      const segment = track.cloneNode(false);
      segment.setAttribute('stroke', colors[index % colors.length]);
      segment.setAttribute('stroke-width', 7);
      segment.setAttribute('stroke-dasharray', `${end - start + 1} ${length}`);
      segment.setAttribute('stroke-dashoffset', 1 - start);
      const hint = document.createElementNS(svg.namespaceURI, 'title');
      hint.textContent = `${feature.name || feature.type || ''} · ${start}–${end}`;
      segment.append(hint);
      svg.append(segment);
    }
    preview.append(svg, caption);
    return preview;
  }

  function runSimulationUI() {
    clearSimulationOutput();
    const status = dialog.querySelector('.action-sim-status');
    if (!SourceContext.matches(simulationFormSource, window.genomeBrowser)) {
      rejectStaleSource(status);
      return;
    }
    try {
      const inputs = collectSimulationInputs();
      const ctx = readBrowserContext();
      const product = Cloning.run(activeId, inputs, ctx);
      lastProduct = product;
      productSource = ctx.sourceContext;
      if (product?.sequence && productSource.status === 'verified') {
        simulatedProducts.unshift({
          id: ++nextRecentResultId,
          name: product.name || `${activeId}-product`,
          sequence: product.sequence,
          topology: product.topology,
          topicId: activeId,
        });
        if (simulatedProducts.length > 20) simulatedProducts.length = 20;
        const artifactStore = window.genomeBrowser?.cloningArtifactStore;
        if (artifactStore && typeof artifactStore.save === 'function') {
          try {
            const saved = artifactStore.save({
              name: product.name || `${activeId}-product`,
              sequence: product.sequence,
              topology: product.topology,
              operation: activeId,
              features: product.features || [],
              summary: product.summary || [],
              detail: product.detail || [],
              warnings: product.warnings || [],
            });
            lastProduct.constructId = saved.constructId;
          } catch {
            /* Non-fatal: UI preview remains usable even if store rejects. */
          }
        }
      }
      const preview = buildProductPreview(product);
      if (ctx.sequence) {
        const comparison = document.createElement('details');
        comparison.className = 'product-source-comparison';
        const summary = document.createElement('summary');
        summary.textContent = translateCopy('Compare with current record');
        comparison.append(summary);
        const note = document.createElement('p');
        note.textContent = translateCopy('Independent coordinates. No alignment or parent relationship is assumed.');
        comparison.append(note);
        const grid = document.createElement('div');
        for (const [name, record] of [[ctx.chromosome, ctx], [product.name || activeId, product]]) {
          const column = document.createElement('section');
          const heading = document.createElement('strong');
          heading.textContent = name + ' · ' + record.sequence.length + ' bp · ' + record.topology;
          const seq = document.createElement('pre');
          const position = document.createElement('input');
          position.type = 'number';
          position.min = '1';
          position.max = String(record.sequence.length);
          position.value = '1';
          position.setAttribute('aria-label', name + ' · ' + translateCopy('Start position'));
          position.oninput = () => {
            if (!SourceContext.matches(productSource, window.genomeBrowser)) return rejectStaleSource(status);
            const start = Math.max(0, Math.min(record.sequence.length - 1, Math.floor(Number(position.value)) - 1));
            seq.textContent = record.sequence.slice(start, start + 300);
          };
          position.oninput();
          column.append(heading, position, seq);
          grid.append(column);
        }
        comparison.append(grid);
        status.before(comparison);
      }
      status.before(preview);
      status.textContent = (product.summary || []).join('\n');
      if (productSource.status !== 'verified') {
        status.textContent += '\n' + translateCopy('Unverified source (preview only)');
      }
      const detail = dialog.querySelector('.action-sim-detail');
      const detailLines = [...(product.detail || [])];
      const Verifier = typeof window !== 'undefined' ? window.CloningVerificationEngine : null;
      if (Verifier && typeof Verifier.verify === 'function' && product?.sequence) {
        try {
          const report = Verifier.verify({
            construct: product,
            method: activeId,
            vector: ctx.sequence ? { sequence: ctx.sequence, topology: ctx.topology } : null,
            expectedTopology: product.topology,
          });
          lastProduct.verificationReport = report;
          detailLines.unshift(
            `Verification: ${report.status.toUpperCase()} (${report.passCount} pass, ${report.warnCount} warn, ${report.failCount} fail)`
          );
          for (const d of report.diagnostics.slice(0, 4)) {
            detailLines.push(`[${d.severity.toUpperCase()} ${d.code}] ${d.message}`);
          }
        } catch {
          /* Verification preview is non-blocking in UI mode. */
        }
      }
      if (detailLines.length) {
        for (const line of detailLines) {
          const li = document.createElement('li');
          li.textContent = line;
          detail.append(li);
        }
        detail.hidden = false;
      }
      const previewLimit = 1200;
      const previewText = product.sequence.slice(0, previewLimit).toUpperCase();
      const seqEl = dialog.querySelector('.action-sim-sequence');
      seqEl.textContent =
        (previewText.match(/[\s\S]{1,60}/g) || []).join('\n') +
        (product.sequence.length > previewLimit
          ? `\n… ${translateCopy('Sequence truncated; export to view the full {{count}} bp.', {
              count: product.sequence.length.toLocaleString(),
            })}`
          : '');
      seqEl.hidden = false;
      dialog.querySelector('.action-sim-export').hidden = productSource.status !== 'verified';
    } catch (error) {
      status.textContent = translateCopy(error.message);
      status.classList.add('error');
    }
  }

  function renderLocalFeaturePicker(id) {
    const select = dialog.querySelector('.action-local-feature');
    localViewFeatures = [];
    localPickerSource = SourceContext.capture(window.genomeBrowser);
    select.replaceChildren();
    if (!id || id === 'linearize') {
      select.hidden = true;
      return;
    }
    const ctx = readBrowserContext();
    const candidates = ctx.features.filter(feat => {
      if (id === 'rna') return isRnaFeature(feat);
      if (id === 'protein') return isCodingCdsFeature(feat);
      return true;
    });
    if (!candidates.length) {
      select.hidden = true;
      return;
    }
    localViewFeatures = candidates.slice(0, 200);
    const selectedRaw = ctx.browser?.selectedGene?.gene?._genbankSourceFeature || ctx.browser?.selectedGene?.gene;
    if (selectedRaw && candidates.includes(selectedRaw) && !localViewFeatures.includes(selectedRaw)) {
      localViewFeatures.unshift(selectedRaw);
    }
    localViewFeatures.forEach((feat, index) => {
      select.add(new Option(formatFeatureLabel(feat, index), String(index)));
    });
    const selectedIndex = selectedRaw ? localViewFeatures.indexOf(selectedRaw) : -1;
    select.value = String(selectedIndex >= 0 ? selectedIndex : 0);
    select.hidden = false;
  }

  function showLocalView() {
    clearLocalView();
    const status = dialog.querySelector('.action-local-status');
    const browser = window.genomeBrowser;
    const chromosome = browser?.currentChromosome;
    const sequence = browser?.currentSequence?.[chromosome];
    if (!SourceContext.matches(localPickerSource, browser)) {
      rejectStaleSource(status);
      // Missing identity is fail-closed, but absent source is not a stale
      // source. Keep the existing unavailable-record message without rebinding.
      if (!sequence) status.textContent = translateCopy('Load a sequence record in the current genome tab first.');
      return;
    }
    if (!sequence) {
      status.textContent = translateCopy('Load a sequence record in the current genome tab first.');
      return;
    }
    try {
      if (activeId === 'linearize') {
        browser.plasmidView.setOpen(false);
        dialog.close();
        return;
      }
      const featureSelect = dialog.querySelector('.action-local-feature');
      const pickedFeature = !featureSelect.hidden ? localViewFeatures[Number(featureSelect.value)] || null : null;
      if (
        !featureSelect.hidden &&
        (!pickedFeature || !browser.currentAnnotations?.[chromosome]?.includes(pickedFeature))
      ) {
        rejectStaleSource(status);
        return;
      }
      const selected = browser.selectedGene?.gene;
      const source = selected?._genbankSourceFeature || selected;
      const browserFeature = source && browser.currentAnnotations?.[chromosome]?.includes(source) ? source : null;
      const feature = pickedFeature || browserFeature;
      const result = readSelectedAnnotation(activeId, browser, chromosome, sequence, feature);
      if (!result.sequence) throw new Error('No sequence is available for this selection.');
      const previewLimit = 1200;
      const preview = result.sequence.slice(0, previewLimit).toUpperCase();
      status.textContent = `${chromosome} · ${translateCopy(result.label)} · ${result.sequence.length.toLocaleString()} ${result.unit || 'nt'}`;
      if (result.sequence.length > previewLimit) {
        status.textContent += ` · ${translateCopy('Showing the first {{count}}', {
          count: previewLimit.toLocaleString(),
        })}`;
      }
      const output = dialog.querySelector('.action-local-sequence');
      output.textContent = preview.match(/[\s\S]{1,60}/g).join('\n');
      output.hidden = false;
    } catch (error) {
      status.textContent = translateCopy(error.message);
    }
  }

  function clearPreview() {
    previewVersion++;
    workspace.comparison();
    dialog.querySelector('.report-preview').replaceChildren();
  }

  function selectedReport() {
    return reports.get(dialog.querySelector('.report-list').value);
  }

  async function preview() {
    clearPreview();
    const version = previewVersion;
    const host = dialog.querySelector('.report-preview');
    const report = selectedReport();
    if (!report) return;
    lastReport.set(activeId, dialog.querySelector('.report-list').value);
    const { file, format } = report;
    dialog.querySelector('.report-meta').textContent = format.toUpperCase() + ' · ' + file.size.toLocaleString() + ' B';
    try {
      const text = await file.text();
      if (version !== previewVersion) return;
      workspace.viewer.render(host, text, format);
      workspace.comparison(dialog.querySelector('.report-list').value, text);
    } catch {
      if (version === previewVersion) {
        host.textContent = translateCopy('Unable to read the local file. Please import it again.');
      }
    }
  }

  function refreshReports(preferred) {
    const list = dialog.querySelector('.report-list');
    dialog.querySelector('.browse-project-reports').hidden = !reports.size;
    list.replaceChildren();
    for (const [key, report] of reports) {
      if (report.id === activeId) list.add(new Option(key + ' · ' + report.file.name, key));
    }
    const key = preferred ?? lastReport.get(activeId);
    if (reports.get(key)?.id === activeId) list.value = key;
    if (!list.length) lastReport.delete(activeId);
    const counts = new Map();
    for (const { id } of reports.values()) counts.set(id, (counts.get(id) || 0) + 1);
    for (const option of dialog.querySelector('.action-topic').options) {
      const count = counts.get(option.value);
      topicButtons.get(option.value).lastChild.textContent = count || '';
      option.text = option.dataset.label + (count ? ' · ' + count + ' 📎' : '');
    }
    dialog.querySelector('.report-count').textContent = list.length || '';
    dialog.querySelector('.report-details').hidden = !list.length;
    dialog.querySelector('.report-status').textContent = '';
    return preview();
  }

  function download(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  function bindReports() {
    const input = dialog.querySelector('input[type=file]');
    const picker = dialog.querySelector('.report-picker');
    picker.onclick = () => input.click();
    picker.ondragover = event => {
      event.preventDefault();
      event.stopPropagation();
      picker.classList.add('drag-over');
    };
    picker.ondragleave = () => picker.classList.remove('drag-over');
    picker.ondrop = event => {
      event.preventDefault();
      event.stopPropagation();
      picker.classList.remove('drag-over');
      return importReports(event.dataTransfer.files);
    };
    input.onchange = () => {
      const files = Array.from(input.files);
      input.value = '';
      return importReports(files);
    };

    function importReports(files) {
      if (!files.length) return;
      const errors = [];
      let newest;
      for (const file of files) {
        if (reports.size >= 100) {
          errors.push(translateCopy('File limit reached. This window holds up to 100 files.'));
          break;
        }
        if (!/\.(txt|csv|tsv|json|md)$/i.test(file.name)) {
          errors.push(file.name + ' · ' + translateCopy('Unsupported file type.'));
          continue;
        }
        if (!file.size || file.size > 2 * 1024 * 1024) {
          errors.push(file.name + ' · ' + translateCopy('Choose a nonempty file. Text limit is 2 MiB.'));
          continue;
        }
        newest = 'R' + ++serial;
        reports.set(newest, { id: activeId, file, format: file.name.split('.').pop().toLowerCase() });
      }
      if (newest) workspace.changed('Imported reports');
      const pending = newest && refreshReports(newest);
      dialog.querySelector('.report-status').textContent = errors.join('\n');
      return pending;
    }

    dialog.querySelector('.report-list').onchange = preview;
    dialog.querySelector('.remove-report').onclick = () => {
      workspace.removed(dialog.querySelector('.report-list').value);
      refreshReports();
    };
    dialog.querySelector('.save-report').onclick = () => {
      const { file } = selectedReport();
      download(file, file.name);
    };
    dialog.querySelector('.save-notes').onclick = () => {
      download(new Blob([notes.get(activeId) || ''], { type: 'text/plain;charset=utf-8' }), activeId + '-notes.txt');
    };
    dialog.onclose = () => {
      if (!dialog.open) {
        panelFocusCleanup?.();
        panelFocusCleanup = null;
        workspace.hideShare();
        dialog.classList.remove('show');
        uiController?.abort();
        rememberScroll();
        viewScrollKey = null;
        clearLocalView();
        resetTransientResults();
        dialog.querySelector('.action-sim-fields').replaceChildren();
        clearPreview();
      }
    };
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('app-language-changed', () => applyLanguageUI());
  }

  // An opaque, window-local report inventory receipt binds a tool's report
  // selection to the very objects it listed. No local paths, notebook names,
  // report contents or source data are returned in the receipt.
  let reportScope = null;

  function scopeState() {
    const browser = window.genomeBrowser;
    return {
      browser,
      windowId: browser?.windowId,
      loadId: browser?.genomeLoadId,
      record: browser?.currentChromosome,
      recordStore: browser?.currentSequence,
      notebook: workspace?.name,
      revision: workspace?.revision,
      entries: Array.from(reports, ([key, report]) => [key, report, report.file]),
    };
  }

  function sameScope(left, right) {
    return (
      ['browser', 'windowId', 'loadId', 'record', 'recordStore', 'notebook', 'revision'].every(
        field => left[field] === right[field]
      ) &&
      left.entries.length === right.entries.length &&
      left.entries.every(
        ([key, report, file], i) =>
          key === right.entries[i][0] && report === right.entries[i][1] && file === right.entries[i][2]
      )
    );
  }

  function unavailableWorkspace() {
    if (!workspace?.busy && !window.genomeBrowser?.fileManager?.isLoadingGenome) return null;
    reportScope = null;
    return { success: false, code: 'WORKSPACE_BUSY', error: 'Workspace or source is changing. Wait and check again.' };
  }

  function displayedWorkspace() {
    const pane = dialog?.querySelector('[data-panel]:not([hidden])')?.dataset.panel || null;
    const open = Boolean(dialog?.open && dialog?.isConnected && !dialog.hidden);
    const topic = dialog?.querySelector('.action-topic')?.value || null;
    const reportKey = open && pane === 'reports' ? dialog.querySelector('.report-list')?.value || null : null;
    return {
      open,
      id: open ? topic : activeId || null,
      pane: open ? pane : null,
      report_key: reportKey && reports.get(reportKey)?.id === topic ? reportKey : null,
    };
  }

  return {
    runSafetyTest,
    listTestRuns: input => simulator.list(input),
    isOpen: () => Boolean(dialog?.open),
    refreshSourceContext() {
      if (!dialog?.open) return;
      const source = simulationFormSource || localPickerSource;
      if (source && !SourceContext.matches(source, window.genomeBrowser)) {
        const status = simulationFormSource
          ? dialog.querySelector('.action-sim-status')
          : dialog.querySelector('.action-local-status');
        rejectStaleSource(status);
      }
      workspace?.updateGenomeContext(false);
    },
    close() {
      if (dialog?.open) dialog.close();
    },
    runSimulation({ id, inputs = {} } = {}) {
      if (!actionSimulations.has(id)) {
        return { success: false, error: 'This topic has no sequence simulation.' };
      }
      try {
        const ctx = readBrowserContext();
        const product = Cloning.run(id, inputs, ctx);
        return { success: true, product };
      } catch (error) {
        return { success: false, error: error.message };
      }
    },
    openDiagnostics() {
      this.open({ id: activeId || actionReferenceTopics[0].id, pane: 'checks' });
    },
    list({ query = '', include_workspace = false } = {}) {
      if (typeof query !== 'string') return { success: false, error: 'Expected a text query.' };
      const words = actionSearchText(query).split(' ');
      const topics = actionReferenceTopics.filter(({ id, title, zh, group }) => {
        const labels = [id, title, zh, group, translateCopy(group)].map(actionSearchText);
        return words.every(word => labels.some(label => label.replaceAll(' ', '').includes(word)));
      });
      const result = { success: true, count: topics.length, topics };
      if (include_workspace === true) {
        const unavailable = unavailableWorkspace();
        if (unavailable) return unavailable;
        result.workspace = {
          ...displayedWorkspace(),
          tabs: workspace?.tabs.slice() || [],
          history:
            workspace?.history
              .slice(0, 20)
              .filter(
                ({ id, event, time }) =>
                  actionReferenceTopics.some(topic => topic.id === id) &&
                  [
                    'Opened topic',
                    'Imported reports',
                    'Saved note version',
                    'Removed report',
                    'Restored report',
                  ].includes(event) &&
                  Number.isFinite(time)
              )
              .map(({ id, event, time }) => ({ id, event, time })) || [],
        };
      }
      return result;
    },
    listReports({ id, format } = {}) {
      const unavailable = unavailableWorkspace();
      if (unavailable) return unavailable;
      if (id !== undefined && !actionReferenceTopics.some(topic => topic.id === id)) {
        return { success: false, error: 'Unknown topic. Use list_action_topics for valid ids.' };
      }
      const items = [];
      for (const [key, report] of reports) {
        if ((id === undefined || report.id === id) && (!format || format === report.format)) {
          items.push({ key, id: report.id, format: report.format, bytes: report.file.size });
        }
      }
      // A report selection must refer to the matching inventory result, not a
      // key remembered from another window, notebook or source revision.
      reportScope = {
        token: window.crypto.randomUUID(),
        state: scopeState(),
        keys: new Set(items.map(item => item.key)),
      };
      return { success: true, count: items.length, reports: items, report_scope: reportScope.token };
    },
    openForTool(parameters = {}) {
      const unavailable = unavailableWorkspace();
      if (unavailable) return unavailable;
      const { report_scope: token, report_key: key, ...rest } = parameters;
      if (
        key !== undefined &&
        (!reportScope ||
          token !== reportScope.token ||
          !sameScope(reportScope.state, scopeState()) ||
          !reportScope.keys.has(key))
      ) {
        return {
          success: false,
          code: 'STALE_REPORT_SCOPE',
          error: 'Report selection is stale or unverified. List the current workspace reports before opening one.',
        };
      }
      return this.open({ ...rest, report_key: key });
    },
    open({ id, report_key: key, pane: target, note_draft: draft } = {}, fromNavigation = false) {
      if (workspace?.busy && !workspace.restoring) return { success: false, error: 'Project is switching.' };
      if (target !== undefined && !['overview', 'reports', 'notes', 'history', 'library', 'checks'].includes(target)) {
        return { success: false, error: 'Invalid pane.' };
      }
      if (
        draft !== undefined &&
        (typeof draft !== 'string' || !draft.trim() || draft.length > 8000 || key !== undefined)
      ) {
        return { success: false, error: 'Invalid note draft.' };
      }
      const topic = actionReferenceTopics.find(item => item.id === id);
      if (!topic) return { success: false, error: 'Unknown topic. Use list_action_topics for valid ids.' };
      if (key !== undefined && reports.get(key)?.id !== id) {
        return { success: false, error: 'No such report for this topic.' };
      }
      if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'actionReferenceModal';
        dialog.className = 'modal floating-tool-window action-reference';
        dialog.setAttribute('aria-labelledby', 'actionReferenceTitle');
        dialog.innerHTML = `
          <div class="modal-content resizable">
            <header class="modal-header">
              <h3 id="actionReferenceTitle" data-i18n-copy><i class="fas fa-flask" aria-hidden="true"></i> Molecular Actions</h3>
              <button type="button" class="modal-close" aria-label="Close Actions" data-i18n-copy-attrs="aria-label">&times;</button>
            </header>
            <div class="action-reference-layout">
              <aside class="topic-sidebar">
                <input type="search" class="topic-search" aria-label="Search topics" placeholder="Search topics" data-i18n-copy-attrs="aria-label placeholder">
                <div class="topic-list"></div>
                <small class="topic-empty" role="status" hidden data-i18n-copy>No matching topics</small>
              </aside>
              <div class="action-workspace">
                <select class="action-topic" aria-label="Topic" data-i18n-copy-attrs="aria-label"></select>
                <h2 class="topic-heading"></h2>
                <div class="action-panes">
                  <button type="button" data-pane="overview" data-i18n-copy>Overview</button>
                  <button type="button" data-pane="reports"><span data-i18n-copy>Reports</span><small class="report-count"></small></button>
                  <button type="button" data-pane="notes" data-i18n-copy>Notes</button>
                </div>
                <div class="action-body">
                  <div data-panel="overview">
                    <p class="action-summary"></p>
                    <div class="action-capabilities">
                      <div class="action-capability-summary"></div>
                    </div>
                    <section class="action-local-view" hidden>
                      <div class="action-local-help"></div>
                      <select class="action-local-feature" aria-label="Select feature" data-i18n-copy-attrs="aria-label" hidden></select>
                      <button type="button" class="btn btn-primary action-local-button"></button>
                      <div class="action-local-status" role="status"></div>
                      <pre class="action-local-sequence" data-selectable-text hidden></pre>
                    </section>
                    <section class="action-simulation" hidden>
                      <div class="action-sim-help"></div>
                      <div class="action-sim-fields"></div>
                      <div class="action-sim-controls">
                        <button type="button" class="btn btn-primary action-sim-run"></button>
                      </div>
                      <div class="action-sim-status" role="status"></div>
                      <ul class="action-sim-detail" hidden></ul>
                      <pre class="action-sim-sequence" data-selectable-text hidden></pre>
                      <div class="action-sim-export" hidden>
                        <button type="button" class="btn btn-primary sim-open-tab" data-i18n-copy>Open in new genome tab</button>
                        <button type="button" class="btn btn-secondary sim-export-gbk" data-i18n-copy>Export GenBank (.gbk)</button>
                        <button type="button" class="btn btn-secondary sim-export-fasta" data-i18n-copy>Export FASTA (.fasta)</button>
                        <button type="button" class="btn btn-secondary sim-copy-seq" data-i18n-copy>Copy sequence</button>
                      </div>
                    </section>
                  </div>
                  <section data-panel="checks" class="action-tests" hidden>
                    <h4 data-i18n-copy>Safety simulator</h4>
                    <small data-i18n-copy>Virtual records only. Each check verifies the result and record state. Files and sequences are never used.</small>
                    <div class="test-options">
                      <select class="test-scope" aria-label="Test scope" data-i18n-copy-attrs="aria-label">
                        <option value="current" data-i18n-copy>Current topic</option><option value="all" data-i18n-copy>All topics</option>
                      </select>
                      <select class="test-scenario" aria-label="Test scenario" data-i18n-copy-attrs="aria-label">
                        <option value="all" data-i18n-copy>All checks</option><option value="normal" data-i18n-copy>Normal update</option>
                        <option value="invalid" data-i18n-copy>Invalid ID</option><option value="denied" data-i18n-copy>Access denied</option>
                        <option value="fault" data-i18n-copy>Injected fault</option><option value="timeout" data-i18n-copy>Timeout</option>
                        <option value="cancel" data-i18n-copy>Cancellation</option>
                      </select>
                    </div>
                    <label data-i18n-copy>Virtual IDs (1–8 unique IDs, comma separated)
                      <input class="fixture-ids" type="text" maxlength="64" value="F-001, F-002" spellcheck="false">
                    </label>
                    <button class="btn btn-primary run-tests" data-i18n-copy>Run tests</button>
                    <button class="btn btn-secondary stop-tests" disabled data-i18n-copy>Stop</button>
                    <select class="test-history" aria-label="Session audit" data-i18n-copy-attrs="aria-label"></select>
                    <pre class="test-output" role="status"></pre>
                  </section>
                  <section data-panel="reports" hidden>
                    <button type="button" class="btn btn-secondary browse-project-reports" data-i18n-copy>Browse project reports</button>
                    <p id="reportFormats" data-i18n-copy>Import local reports (TXT, MD, CSV, TSV or JSON, up to 2 MiB each)</p>
                    <input type="file" accept=".txt,.md,.csv,.tsv,.json" multiple hidden>
                    <button type="button" class="report-picker" aria-describedby="reportFormats" data-i18n-copy>Choose files or drop them here</button>
                    <small data-i18n-copy>ChatBox can list report IDs, formats and sizes. Save a local project to keep text reports.</small>
                    <div role="status" class="report-status"></div>
                    <section class="report-details" hidden>
                      <select class="report-list" aria-label="Imported files" data-i18n-copy-attrs="aria-label"></select>
                      <small class="report-meta"></small>
                      <div class="report-preview"></div>
                      <button class="btn btn-secondary save-report" data-i18n-copy>Save a copy</button>
                      <button class="btn btn-secondary remove-report" data-i18n-copy>Remove from list</button>
                    </section>
                  </section>
                  <section data-panel="notes" hidden>
                    <label data-i18n-copy>Personal notes
                    <textarea class="action-notes" rows="10" maxlength="8000"></textarea></label>
                    <div class="note-info"><small data-i18n-copy>Private to this topic. Save a local project to keep notes after closing.</small><small class="note-count"></small></div>
                    <button class="btn btn-secondary save-notes" data-i18n-copy>Export notes</button>
                  </section>
                </div>
              </div>
            </div>
            <div class="resize-handle resize-handle-n"></div>
            <div class="resize-handle resize-handle-s"></div>
            <div class="resize-handle resize-handle-e"></div>
            <div class="resize-handle resize-handle-w"></div>
            <div class="resize-handle resize-handle-ne"></div>
            <div class="resize-handle resize-handle-nw"></div>
            <div class="resize-handle resize-handle-se"></div>
            <div class="resize-handle resize-handle-sw"></div>
          </div>`;
        bindReports();
        bindSafetyTests();
        dialog.querySelector('.modal-close').addEventListener('click', () => dialog.close());
        dialog.addEventListener('keydown', event => {
          if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
            const share = dialog.querySelector('.aw-share');
            if (share && !share.hidden) {
              event.preventDefault();
              event.stopPropagation();
              workspace.hideShare();
              return;
            }
            if (dialog.ownerDocument?.body?.classList.contains('workspace-panel')) return;
            event.stopPropagation();
            dialog.close();
          }
        });
        dialog.querySelector('.action-local-button').onclick = showLocalView;
        dialog.querySelector('.action-sim-run').onclick = runSimulationUI;
        const simFields = dialog.querySelector('.action-sim-fields');
        simFields.addEventListener('input', inputChanged);
        simFields.addEventListener('change', inputChanged);
        dialog.querySelector('.sim-open-tab').onclick = async event => {
          if (!productContextCurrent()) return;
          const button = event.currentTarget;
          const browser = window.genomeBrowser;
          button.disabled = true;
          try {
            const service = browser.chatManager?.services?.cloning ||
              new window.CloningService(browser, browser.chatManager);
            const id = lastProduct.constructId || service.store.save({ ...lastProduct,
              name: lastProduct.name || activeId + '-product', operation: activeId }).constructId;
            await service.openConstructInTab({ constructId: id, newTab: true, openSourceFiles: false });
          } catch (error) {
            dialog.querySelector('.action-sim-status').textContent = error.message;
          } finally {
            button.disabled = false;
          }
        };
        dialog.querySelector('.sim-export-gbk').onclick = () => {
          if (!productContextCurrent()) return;
          download(
            new Blob([Cloning.toGenBank(lastProduct)], { type: 'text/plain;charset=utf-8' }),
            `${lastProduct.name || 'product'}.gbk`
          );
        };
        dialog.querySelector('.sim-export-fasta').onclick = () => {
          if (!productContextCurrent()) return;
          download(
            new Blob([Cloning.toFasta(lastProduct)], { type: 'text/plain;charset=utf-8' }),
            `${lastProduct.name || 'product'}.fasta`
          );
        };
        dialog.querySelector('.sim-copy-seq').onclick = () => {
          if (!productContextCurrent()) return;
          navigator.clipboard?.writeText?.(lastProduct.sequence).catch(() => {});
        };
        const Workspace =
          typeof module !== 'undefined' && module.exports
            ? require('./actions/workspace/ActionWorkspace')
            : window.ActionWorkspace;
        workspace = new Workspace({
          dialog,
          notes,
          reports,
          download,
          t: translateCopy,
          topics: actionReferenceTopics,
          refresh: () => refreshReports(),
          serial: value => {
            if (value !== undefined) serial = value;
            return serial;
          },
          resetSession: resetNotebookUI,
          reset: () => {
            resetNotebookUI();
            lastReport.clear();
            for (const [itemId, button] of topicButtons) {
              button.classList.toggle('has-note', Boolean(notes.get(itemId)?.trim()));
            }
          },
          jump: (itemId, pane, reportKey) =>
            this.open({ id: itemId, pane: pane || workspace.panes.get(itemId) || 'overview', report_key: reportKey }),
        });
        bindNavigation(this);
        document.body.append(dialog);
        window.i18nManager?.observeDOM?.(dialog);
      }
      if (!fromNavigation) {
        const search = dialog.querySelector('.topic-search');
        search.value = '';
        search.oninput();
      }
      renderTopic(topic, key);
      workspace.activate(id);
      const pane = target || (fromNavigation ? currentPane : 'overview');
      if (draft) workspace.suggest(draft);
      showPane(draft ? 'notes' : key ? 'reports' : pane);
      if (!dialog.open) {
        window.modalDragManager?.makeDraggable('#actionReferenceModal');
        window.modalDragManager?.resetPosition('#actionReferenceModal');
        dialog.classList.add('show');
        dialog.show();
        if (window.openWorkspacePanel?.(dialog, 'actions')) {
          bindPanelFocusRefresh();
        } else {
          if (!resizableInitialized && window.resizableModalManager) {
            resizableInitialized = true;
            window.resizableModalManager.makeResizable('#actionReferenceModal');
          }
          window.modalDragManager?.raiseFloatingWindow(dialog);
        }
      } else if (!fromNavigation) {
        if (!window.openWorkspacePanel?.(dialog, 'actions')) {
          window.modalDragManager?.raiseFloatingWindow(dialog);
        }
      } else if (!dialog.ownerDocument?.body?.classList.contains('workspace-panel')) {
        window.modalDragManager?.raiseFloatingWindow(dialog);
      }
      workspace.updateGenomeContext();
      topicButtons.get(id).scrollIntoView?.({ block: 'nearest' });
      const actual = displayedWorkspace();
      const requestedPane = draft ? 'notes' : key ? 'reports' : pane;
      // This acknowledges the rendered selection, not foreground OS focus or
      // asynchronous report-body loading. Never return report/notes content.
      const verified =
        actual.open &&
        actual.id === id &&
        actual.pane === requestedPane &&
        (key === undefined || actual.report_key === key);
      return verified
        ? { success: true, topic, workspace: actual }
        : {
            success: false,
            code: 'UI_STATE_UNVERIFIED',
            error: 'Requested workspace selection was not verified.',
            workspace: actual,
          };
    },
  };

  function renderTopic(topic, key) {
    rememberScroll();
    const id = topic.id;
    const sameTopic = activeId === id;
    viewScrollKey = null;
    activeId = id;
    const localView = actionLocalViews.get(id);
    const simSpec = actionSimulations.get(id);
    clearLocalView();
    clearSimulationOutput();
    dialog.querySelector('.action-local-view').hidden = !localView;
    dialog.querySelector('.action-local-button').textContent = localView ? translateCopy(localView.label) : '';
    dialog.querySelector('.action-local-help').textContent = localView ? translateCopy(localView.help) : '';
    renderLocalFeaturePicker(localView ? id : null);
    dialog.querySelector('.action-simulation').hidden = !simSpec;
    dialog.querySelector('.action-sim-run').textContent = simSpec ? translateCopy(simSpec.label) : '';
    dialog.querySelector('.action-sim-help').textContent = simSpec ? translateCopy(simSpec.help) : '';
    renderSimulationForm(simSpec);
    dialog.querySelector('.action-capability-summary').textContent = translateCopy(
      simSpec
        ? 'In-silico sequence simulation with GenBank/FASTA export, local reports and notes'
        : 'Read-only genome view with local reports and notes'
    );
    refreshReports(key);
    dialog.querySelector('.action-topic').value = id;
    dialog.querySelector('.action-summary').textContent = translateCopy(topic.summary);
    dialog.querySelector('.action-notes').value = notes.get(id) || '';
    updateHeading();
    for (const [topicId, button] of topicButtons) button.setAttribute('aria-current', String(id === topicId));
    updateNotes();
    if (sameTopic) restoreScroll();
  }

  function applyLanguageUI() {
    if (!dialog) return;
    translateNavigation();
    refreshHistory();
    if (dialog.open) {
      renderTopic(actionReferenceTopics.find(item => item.id === activeId));
      workspace.drawTabs();
      workspace.drawVersions();
      if (workspace.lastStatus) workspace.status(workspace.lastStatus);
      workspace.q('.aw-name').textContent = workspace.name || translateCopy('Session only');
      workspace.q('.aw-total').textContent = translateCopy('Reports') + ' · ' + reports.size;
      workspace.updateGenomeContext();
      workspace.pane(currentPane);
      updateHeading();
      dialog.querySelector('.topic-search').oninput();
    }
    window.i18nManager?.updateDOM?.(dialog);
    if (dialog.ownerDocument && dialog.ownerDocument !== document) {
      const title = dialog.querySelector('h3')?.textContent.trim().replace(/\s+/g, ' ');
      if (title) dialog.ownerDocument.title = title;
    }
  }
}
