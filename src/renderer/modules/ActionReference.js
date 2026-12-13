'use strict';

const actionLocalViews = new Map([
  [
    'linearize',
    {
      label: 'Show linear genome view · 打开线性基因组视图',
      help: 'Displays the current record in the genome tracks. The record keeps its original topology.',
    },
  ],
  [
    'single_stranded',
    {
      label: 'Preview selected strand · 预览选中的链',
      help: 'Select a feature to preview the strand and location recorded in its annotation.',
    },
  ],
  [
    'rna',
    {
      label: 'Preview annotated RNA · 预览已注释 RNA',
      help: 'Select an RNA feature such as mRNA, tRNA, or rRNA. The preview follows the annotated strand and joins.',
    },
  ],
  [
    'protein',
    {
      label: 'Preview CDS translation · 预览 CDS 翻译',
      help: 'Select a CDS annotation. The preview uses its recorded translation or derives it using the genetic code and codon start.',
    },
  ],
]);

const actionSimulations = new Map([
  [
    'restriction_insertion',
    {
      label: 'Simulate restriction cloning · 模拟酶切与插入克隆',
      help: 'Digests the current record and insert with the specified enzymes, verifies sticky/blunt end compatibility, and builds a new derived construct.',
      fields: [
        { name: 'enzymes', type: 'text', label: 'Vector enzyme(s) · 载体酶切位点', placeholder: 'EcoRI, XhoI' },
        {
          name: 'insertEnzymes',
          type: 'text',
          label: 'Insert enzyme(s) (optional) · 插入片段酶切位点（留空同载体）',
          placeholder: 'Same as vector',
        },
        {
          name: 'insertSequence',
          type: 'textarea',
          rows: 3,
          label: 'Insert DNA / FASTA (or leave blank to use selected feature) · 插入序列',
          placeholder: 'GAATTC...CTCGAG',
        },
      ],
    },
  ],
  [
    'linear_ligation',
    {
      label: 'Simulate linear ligation · 模拟线性连接',
      help: 'Joins pasted DNA fragments in order as blunt ends into a linear or circular product.',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one sequence per line) · 待连接片段',
          placeholder: '>frag1\nATGC...\n>frag2\nGCTA...',
        },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology · 产物拓扑',
          defaultValue: 'linear',
          options: [
            ['linear', 'Linear · 线性'],
            ['circular', 'Circular · 环状'],
          ],
        },
      ],
    },
  ],
  [
    'pcr',
    {
      label: 'Simulate PCR · 模拟 PCR 扩增',
      help: 'Finds 3′-anchored binding sites on the current record, carries 5′ primer tails, and produces a linear amplicon.',
      fields: [
        { name: 'forward', type: 'text', label: 'Forward primer (5′→3′) · 正向引物', placeholder: 'At least 12 nt' },
        { name: 'reverse', type: 'text', label: 'Reverse primer (5′→3′) · 反向引物', placeholder: 'At least 12 nt' },
      ],
    },
  ],
  [
    'overlap_pcr',
    {
      label: 'Simulate Overlap Extension PCR · 模拟重叠延伸 PCR',
      help: 'Stitches DNA fragments in order through unique terminal overlaps (auto-flipping antiparallel fragments).',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one per line) · 重叠片段',
          placeholder: '>part1\n...\n>part2\n...',
        },
        { name: 'minOverlap', type: 'number', label: 'Minimum overlap (bp) · 最小重叠长度', defaultValue: '15', min: '8', max: '80' },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology · 产物拓扑',
          defaultValue: 'linear',
          options: [
            ['linear', 'Linear · 线性'],
            ['circular', 'Circular · 环状'],
          ],
        },
      ],
    },
  ],
  [
    'mutagenesis',
    {
      label: 'Simulate mutagenesis · 模拟定点诱变',
      help: 'Introduces a site-directed edit (substitution, insertion, or deletion) or circularizes a whole-plasmid mutagenic PCR amplicon.',
      fields: [
        {
          name: 'mode',
          type: 'select',
          label: 'Mode · 诱变模式',
          defaultValue: 'edit',
          options: [
            ['edit', 'Site edit · 位点编辑'],
            ['primers', 'Opposing primers · 反向引物扩增'],
          ],
        },
        { name: 'position', type: 'number', label: 'Start position (1-based) · 起始位点', defaultValue: '1', min: '1', when: { mode: 'edit' } },
        { name: 'length', type: 'number', label: 'Bases to replace · 替换长度', defaultValue: '1', min: '1', when: { mode: 'edit' } },
        {
          name: 'replacement',
          type: 'text',
          label: 'Replacement bases (blank to delete) · 替换碱基（留空为缺失）',
          placeholder: 'e.g. GGGG',
          when: { mode: 'edit' },
        },
        { name: 'forward', type: 'text', label: 'Forward primer (5′→3′) · 正向引物', placeholder: 'At least 12 nt', when: { mode: 'primers' } },
        { name: 'reverse', type: 'text', label: 'Reverse primer (5′→3′) · 反向引物', placeholder: 'At least 12 nt', when: { mode: 'primers' } },
        {
          name: 'circularize',
          type: 'select',
          label: 'Product topology · 产物拓扑',
          defaultValue: 'true',
          options: [
            ['true', 'Circular · 环化产物'],
            ['false', 'Linear · 线性产物'],
          ],
          when: { mode: 'primers' },
        },
      ],
    },
  ],
  [
    'gateway',
    {
      label: 'Simulate Gateway® recombination · 模拟 Gateway 重组',
      help: 'Simulates BP (attB insert × Donor → Entry clone) or LR (Entry clone × Destination → Expression clone) recombination around att crossover cores.',
      fields: [
        {
          name: 'reaction',
          type: 'select',
          label: 'Reaction · 重组反应',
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
          label: 'attB insert / Entry clone (blank to use selected feature) · 插入/入门克隆序列',
          placeholder: 'ACAAGTTTGTACAAAAAAGCAGGCT...',
        },
        {
          name: 'vectorSequence',
          type: 'textarea',
          rows: 3,
          label: 'Donor / Destination vector (blank to use current record) · 供体/目的载体序列',
          placeholder: 'Leave blank to use current genome tab',
        },
      ],
    },
  ],
  [
    'gibson',
    {
      label: 'Simulate Gibson Assembly® · 模拟 Gibson 组装',
      help: 'Assembles overlapping DNA fragments seamlessly in order (default 20 bp overlap, circular product).',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one per line) · 组装片段',
          placeholder: '>vector\n...\n>insert\n...',
        },
        { name: 'minOverlap', type: 'number', label: 'Minimum overlap (bp) · 最小重叠长度', defaultValue: '20', min: '8', max: '80' },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology · 产物拓扑',
          defaultValue: 'circular',
          options: [
            ['circular', 'Circular · 环状'],
            ['linear', 'Linear · 线性'],
          ],
        },
      ],
    },
  ],
  [
    'nebuilder',
    {
      label: 'Simulate NEBuilder® HiFi Assembly · 模拟 NEBuilder 高保真组装',
      help: 'Assembles overlapping DNA fragments seamlessly in order (default 20 bp overlap, circular product).',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one per line) · 组装片段',
          placeholder: '>vector\n...\n>insert\n...',
        },
        { name: 'minOverlap', type: 'number', label: 'Minimum overlap (bp) · 最小重叠长度', defaultValue: '20', min: '8', max: '80' },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology · 产物拓扑',
          defaultValue: 'circular',
          options: [
            ['circular', 'Circular · 环状'],
            ['linear', 'Linear · 线性'],
          ],
        },
      ],
    },
  ],
  [
    'in_fusion',
    {
      label: 'Simulate In-Fusion® Cloning · 模拟 In-Fusion 无缝克隆',
      help: 'Assembles overlapping DNA fragments seamlessly in order (default 15 bp overlap, circular product).',
      fields: [
        {
          name: 'fragments',
          type: 'textarea',
          rows: 4,
          label: 'Fragments (multi-FASTA or one per line) · 组装片段',
          placeholder: '>vector\n...\n>insert\n...',
        },
        { name: 'minOverlap', type: 'number', label: 'Minimum overlap (bp) · 最小重叠长度', defaultValue: '15', min: '8', max: '80' },
        {
          name: 'topology',
          type: 'select',
          label: 'Product topology · 产物拓扑',
          defaultValue: 'circular',
          options: [
            ['circular', 'Circular · 环状'],
            ['linear', 'Linear · 线性'],
          ],
        },
      ],
    },
  ],
  [
    'ta_gc',
    {
      label: 'Simulate TA / GC Cloning · 模拟 TA / GC 克隆',
      help: 'Inserts a 3′-overhang PCR product into a complementary linear vector (T/A or G/C).',
      fields: [
        { name: 'vector', type: 'textarea', rows: 3, label: 'Linear vector sequence · 线性载体序列', placeholder: 'Paste linear vector DNA/FASTA' },
        {
          name: 'insertSequence',
          type: 'textarea',
          rows: 3,
          label: 'Insert sequence (blank to use current record / feature) · 插入序列',
          placeholder: 'Leave blank to use current record or selected feature',
        },
        {
          name: 'vectorEnd',
          type: 'select',
          label: 'Vector 3′ overhang · 载体 3′ 突出',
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
          label: 'Insert 3′ overhang · 插入片段 3′ 突出',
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
      label: 'Simulate TOPO® Cloning · 模拟 TOPO 克隆',
      help: 'Joins a blunt or 3′-A PCR product into a linear TOPO vector to form a circular construct.',
      fields: [
        { name: 'vector', type: 'textarea', rows: 3, label: 'Linear TOPO vector sequence · 线性 TOPO 载体序列', placeholder: 'Paste linear TOPO vector DNA/FASTA' },
        {
          name: 'insertSequence',
          type: 'textarea',
          rows: 3,
          label: 'Insert sequence (blank to use current record / feature) · 插入序列',
          placeholder: 'Leave blank to use current record or selected feature',
        },
        {
          name: 'vectorEnd',
          type: 'select',
          label: 'Vector end · 载体末端',
          defaultValue: 'blunt',
          options: [
            ['blunt', 'Blunt · 平末端 (Zero Blunt TOPO)'],
            ['T', '3′-T · TA TOPO'],
          ],
        },
        {
          name: 'insertEnd',
          type: 'select',
          label: 'Insert end · 插入片段末端',
          defaultValue: 'blunt',
          options: [
            ['blunt', 'Blunt · 平末端'],
            ['A', '3′-A · Taq PCR'],
          ],
        },
      ],
    },
  ],
  [
    'anneal',
    {
      label: 'Simulate oligo annealing · 模拟寡核苷酸退火',
      help: 'Checks complementarity between two single-stranded oligos and constructs the annealed duplex.',
      fields: [
        { name: 'oligo1', type: 'text', label: 'Oligo 1 (5′→3′, top strand) · 寡核苷酸 1', placeholder: 'At least 12 nt' },
        { name: 'oligo2', type: 'text', label: 'Oligo 2 (5′→3′, bottom strand) · 寡核苷酸 2', placeholder: 'At least 12 nt' },
        { name: 'maxMismatches', type: 'number', label: 'Max allowed mismatches · 最大错配数', defaultValue: '0', min: '0', max: '5' },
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
    'pcr_overview',
    'PCR and Mutagenesis Tutorial Video',
    'PCR 与诱变教程视频',
    'Amplification describes a change in copy number. Mutation describes a change in sequence. These are distinct properties of a record.',
    'PCR and variation',
    '扩增描述拷贝数变化，突变描述序列变化。记录时应区分这两个概念。',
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
    localVideo: id === 'pcr_overview',
    localView: actionLocalViews.get(id)?.label ?? null,
    sequenceExecution: actionSimulations.has(id),
  },
}));

function actionSearchText(value) {
  return value.toLowerCase().replace(/®/g, '').replace(/[_·-]/g, ' ').replace(/\s+/g, ' ').trim();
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
    if (
      !/^(?:RNA|mRNA|tRNA|rRNA|ncRNA|tmRNA|misc_RNA|precursor_RNA|miRNA|lnc_RNA|scRNA|snRNA|snoRNA|transcript)$/i.test(
        feature?.type || ''
      )
    ) {
      throw new Error('Select an RNA annotation in the current genome tab first.');
    }
    return {
      sequence: browser.exportManager.extractFeatureSequence(sequence, feature).replace(/t/gi, 'U'),
      label: 'Annotated RNA, 5′ → 3′',
    };
  }
  const qualifiers = feature?.qualifiers || {};
  if (feature?.type?.toUpperCase() !== 'CDS' || qualifiers.pseudo || qualifiers.pseudogene) {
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

if (typeof module !== 'undefined') module.exports = actionReferenceTopics;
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
    const { runs } = simulator.list({ limit: 50 });
    history.replaceChildren(new Option('Session audit · last 50 runs', ''));
    for (const run of runs) {
      history.add(
        new Option([run.run_id, run.source, run.id, run.scenario, run.status, run.started_at].join(' · '), run.run_id)
      );
    }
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
      output.textContent = 'Running · ' + id;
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
  const reports = new Map();
  const lastReport = new Map();
  let serial = 0;
  let activeId;
  let previewVersion = 0;
  let videoUrl;

  function clearLocalView() {
    dialog.querySelector('.action-local-status').textContent = '';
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
    return { browser, chromosome, sequence, topology, features, feature };
  }

  function clearSimulationOutput() {
    lastProduct = null;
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

  function renderSimulationForm(spec) {
    const container = dialog.querySelector('.action-sim-fields');
    container.replaceChildren();
    if (!spec) return;
    for (const field of spec.fields) {
      const label = document.createElement('label');
      label.textContent = field.label;
      if (field.when) {
        const [whenKey, whenVal] = Object.entries(field.when)[0];
        label.dataset.whenField = whenKey;
        label.dataset.whenValue = whenVal;
      }
      let control;
      if (field.type === 'textarea') {
        control = document.createElement('textarea');
        control.rows = field.rows || 3;
        if (field.placeholder) control.placeholder = field.placeholder;
      } else if (field.type === 'select') {
        control = document.createElement('select');
        for (const [value, text] of field.options) {
          control.add(new Option(text, value));
        }
        if (field.defaultValue !== undefined) control.value = field.defaultValue;
        control.onchange = updateConditionalFields;
      } else {
        control = document.createElement('input');
        control.type = field.type || 'text';
        if (field.placeholder) control.placeholder = field.placeholder;
        if (field.defaultValue !== undefined) control.value = field.defaultValue;
        if (field.min !== undefined) control.min = field.min;
        if (field.max !== undefined) control.max = field.max;
        control.spellcheck = false;
      }
      control.dataset.field = field.name;
      label.append(control);
      container.append(label);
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

  function runSimulationUI() {
    clearSimulationOutput();
    const status = dialog.querySelector('.action-sim-status');
    try {
      const inputs = collectSimulationInputs();
      const ctx = readBrowserContext();
      const product = Cloning.run(activeId, inputs, ctx);
      lastProduct = product;
      status.textContent = (product.summary || []).join('\n');
      const detail = dialog.querySelector('.action-sim-detail');
      if (product.detail?.length) {
        for (const line of product.detail) {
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
          ? `\n… (${product.sequence.length.toLocaleString()} bp total; export to view full sequence)`
          : '');
      seqEl.hidden = false;
      dialog.querySelector('.action-sim-export').hidden = false;
      const loadBtn = dialog.querySelector('.sim-load-browser');
      loadBtn.hidden = !ctx.browser?.fileManager?.parseGenBank;
    } catch (error) {
      status.textContent = error.message;
      status.classList.add('error');
    }
  }

  async function loadProductInBrowser() {
    if (!lastProduct) return;
    const browser = typeof window !== 'undefined' ? window.genomeBrowser : null;
    const fileManager = browser?.fileManager;
    if (!fileManager?.parseGenBank) return;
    const genbank = Cloning.toGenBank(lastProduct);
    const filename = `${lastProduct.name || 'product'}.gbk`;
    fileManager.currentFile = {
      path: null,
      name: filename,
      data: genbank,
      info: { name: filename, size: genbank.length },
    };
    await fileManager.parseGenBank();
    dialog.close();
  }

  function showLocalView() {
    clearLocalView();
    const status = dialog.querySelector('.action-local-status');
    const browser = window.genomeBrowser;
    const chromosome = browser?.currentChromosome;
    const sequence = browser?.currentSequence?.[chromosome];
    if (!sequence) {
      status.textContent = 'Load a sequence record in the current genome tab first.';
      return;
    }
    try {
      if (activeId === 'linearize') {
        browser.plasmidView.setOpen(false);
        dialog.close();
        return;
      }
      const selected = browser.selectedGene?.gene;
      const source = selected?._genbankSourceFeature || selected;
      const feature = source && browser.currentAnnotations?.[chromosome]?.includes(source) ? source : null;
      const result = readSelectedAnnotation(activeId, browser, chromosome, sequence, feature);
      if (!result.sequence) throw new Error('No sequence is available for this selection.');
      const previewLimit = 1200;
      const preview = result.sequence.slice(0, previewLimit).toUpperCase();
      status.textContent = `${chromosome} · ${result.label} · ${result.sequence.length.toLocaleString()} ${result.unit || 'nt'}`;
      if (result.sequence.length > previewLimit) {
        status.textContent += ` · Showing the first ${previewLimit.toLocaleString()}`;
      }
      const output = dialog.querySelector('.action-local-sequence');
      output.textContent = preview.match(/[\s\S]{1,60}/g).join('\n');
      output.hidden = false;
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function clearPreview() {
    previewVersion++;
    dialog.querySelector('video')?.pause();
    dialog.querySelector('.report-preview').replaceChildren();
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    videoUrl = null;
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
    try {
      if (format === 'video') {
        const player = document.createElement('video');
        player.controls = true;
        player.preload = 'metadata';
        player.onerror = () => {
          if (version === previewVersion) host.textContent = 'Unable to play this video format.';
        };
        videoUrl = URL.createObjectURL(file);
        player.src = videoUrl;
        host.append(player);
        return;
      }
      const text = await file.text();
      if (version !== previewVersion) return;
      const body = document.createElement('pre');
      body.textContent = text;
      host.append(body);
    } catch {
      if (version === previewVersion) host.textContent = 'Unable to read the local file. Please import it again.';
    }
  }

  function refreshReports(preferred) {
    const list = dialog.querySelector('.report-list');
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
      option.text = option.dataset.label + (count ? ' · ' + count + ' 📎' : '');
    }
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
    input.onchange = () => {
      const file = input.files[0];
      if (!file) return;
      input.value = '';
      const status = dialog.querySelector('.report-status');
      const video =
        actionReferenceTopics.find(topic => topic.id === activeId).capabilities.localVideo &&
        /\.(mp4|webm)$/i.test(file.name);
      if (!video && !/\.(txt|csv|tsv|json|md)$/i.test(file.name)) {
        status.textContent = 'Unsupported file type.';
        return;
      }
      if (!file.size || (!video && file.size > 2 * 1024 * 1024) || reports.size >= 100) {
        status.textContent = 'Choose a nonempty file. Text limit is 2 MiB. The window holds up to 100 files.';
        return;
      }
      const key = 'R' + ++serial;
      reports.set(key, { id: activeId, file, format: video ? 'video' : file.name.split('.').pop().toLowerCase() });
      return refreshReports(key);
    };
    dialog.querySelector('.report-list').onchange = preview;
    dialog.querySelector('.remove-report').onclick = () => {
      reports.delete(dialog.querySelector('.report-list').value);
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
        uiController?.abort();
        clearLocalView();
        clearSimulationOutput();
        clearPreview();
      }
    };
  }

  return {
    runSafetyTest,
    listTestRuns: input => simulator.list(input),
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
    list({ query = '' } = {}) {
      if (typeof query !== 'string') return { success: false, error: 'Expected a text query.' };
      const words = actionSearchText(query).split(' ');
      const topics = actionReferenceTopics.filter(({ id, title, zh, group }) => {
        const aliases = id === 'pcr_overview' ? 'Local Video 本地视频' : '';
        const labels = [id, title, zh, group, aliases].map(actionSearchText);
        return words.every(word => labels.some(label => label.replaceAll(' ', '').includes(word)));
      });
      return { success: true, count: topics.length, topics };
    },
    listReports({ id } = {}) {
      if (id !== undefined && !actionReferenceTopics.some(topic => topic.id === id)) {
        return { success: false, error: 'Unknown topic. Use list_action_topics for valid ids.' };
      }
      const items = [];
      for (const [key, report] of reports) {
        if (id === undefined || report.id === id) {
          items.push({ key, id: report.id, format: report.format, bytes: report.file.size });
        }
      }
      return { success: true, count: items.length, reports: items };
    },
    open({ id, report_key: key } = {}) {
      const topic = actionReferenceTopics.find(item => item.id === id);
      if (!topic) return { success: false, error: 'Unknown topic. Use list_action_topics for valid ids.' };
      if (key !== undefined && reports.get(key)?.id !== id) {
        return { success: false, error: 'No such report for this topic.' };
      }
      if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.className = 'action-reference';
        dialog.setAttribute('aria-label', 'Actions reference');
        dialog.innerHTML = `
          <form method="dialog"><strong>Actions</strong><button class="btn btn-secondary">Close</button></form>
          <select class="action-topic" aria-label="Topic"></select>
          <div class="action-capabilities">
            <div class="action-capability-summary"></div>
            <div class="video-hint">Import your own MP4 or WebM. 请导入本地视频，未内置教程。</div>
          </div>
          <p></p><p lang="zh"></p>
          <section class="action-local-view" hidden>
            <div class="action-local-help"></div>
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
              <button type="button" class="btn btn-primary sim-load-browser">Load in Browser · 在浏览器中打开</button>
              <button type="button" class="btn btn-secondary sim-export-gbk">Export GenBank (.gbk)</button>
              <button type="button" class="btn btn-secondary sim-export-fasta">Export FASTA (.fasta)</button>
              <button type="button" class="btn btn-secondary sim-copy-seq">Copy sequence</button>
            </div>
          </section>
          <details class="action-tests">
            <summary>Safety simulator · 安全测试</summary>
            <small>Virtual records only. Each check verifies the result and record state. Files and sequences are never used.</small>
            <div class="test-options">
              <select class="test-scope" aria-label="Test scope">
                <option value="current">Current topic</option><option value="all">All topics</option>
              </select>
              <select class="test-scenario" aria-label="Test scenario">
                <option value="all">All checks</option><option value="normal">Normal update</option>
                <option value="invalid">Invalid ID</option><option value="denied">Access denied</option>
                <option value="fault">Injected fault</option><option value="timeout">Timeout</option>
                <option value="cancel">Cancellation</option>
              </select>
            </div>
            <label>Virtual IDs · 1–8 unique IDs separated by commas
              <input class="fixture-ids" type="text" maxlength="64" value="F-001, F-002" spellcheck="false">
            </label>
            <button class="btn btn-primary run-tests">Run tests</button>
            <button class="btn btn-secondary stop-tests" disabled>Stop</button>
            <select class="test-history" aria-label="Session audit"></select>
            <pre class="test-output" role="status"></pre>
          </details>
          <label>Import a local report · TXT, MD, CSV, TSV or JSON up to 2 MiB
            <input type="file">
          </label>
          <small>Files and notes are cleared on reload or close of this window. ChatBox can list file IDs, types and sizes.</small>
          <div role="status" class="report-status"></div>
          <section class="report-details" hidden>
            <select class="report-list" aria-label="Imported files"></select>
            <div class="report-preview"></div>
            <button class="btn btn-secondary save-report">Save a copy</button>
            <button class="btn btn-secondary remove-report">Remove from list</button>
          </section>
          <label>Personal notes
          <textarea class="action-notes" rows="5" maxlength="8000"></textarea></label>
          <button class="btn btn-secondary save-notes">Export notes</button>`;
        bindReports();
        bindSafetyTests();
        dialog.querySelector('.action-local-button').onclick = showLocalView;
        dialog.querySelector('.action-sim-run').onclick = runSimulationUI;
        dialog.querySelector('.sim-load-browser').onclick = () => {
          loadProductInBrowser().catch(err => {
            const status = dialog.querySelector('.action-sim-status');
            status.textContent = err.message;
            status.classList.add('error');
          });
        };
        dialog.querySelector('.sim-export-gbk').onclick = () => {
          if (!lastProduct) return;
          download(
            new Blob([Cloning.toGenBank(lastProduct)], { type: 'text/plain;charset=utf-8' }),
            `${lastProduct.name || 'product'}.gbk`
          );
        };
        dialog.querySelector('.sim-export-fasta').onclick = () => {
          if (!lastProduct) return;
          download(
            new Blob([Cloning.toFasta(lastProduct)], { type: 'text/plain;charset=utf-8' }),
            `${lastProduct.name || 'product'}.fasta`
          );
        };
        dialog.querySelector('.sim-copy-seq').onclick = () => {
          if (!lastProduct) return;
          navigator.clipboard?.writeText?.(lastProduct.sequence).catch(() => {});
        };
        const select = dialog.querySelector('.action-topic');
        const textarea = dialog.querySelector('.action-notes');
        for (const item of actionReferenceTopics) {
          const option = new Option(item.title + ' · ' + item.zh, item.id);
          option.dataset.label = option.text;
          select.add(option);
        }
        select.onchange = () => this.open({ id: select.value });
        textarea.oninput = () => notes.set(select.value, textarea.value);
        document.body.append(dialog);
      }
      activeId = id;
      const tutorial = topic.capabilities.localVideo;
      const localView = actionLocalViews.get(id);
      const simSpec = actionSimulations.get(id);
      clearLocalView();
      clearSimulationOutput();
      dialog.querySelector('.action-local-view').hidden = !localView;
      dialog.querySelector('.action-local-button').textContent = localView?.label ?? '';
      dialog.querySelector('.action-local-help').textContent = localView?.help ?? '';
      dialog.querySelector('.action-simulation').hidden = !simSpec;
      dialog.querySelector('.action-sim-run').textContent = simSpec?.label ?? '';
      dialog.querySelector('.action-sim-help').textContent = simSpec?.help ?? '';
      renderSimulationForm(simSpec);
      dialog.querySelector('.action-capability-summary').textContent = simSpec
        ? 'In-silico sequence simulation, GenBank/FASTA export, local reports & notes · 序列模拟、导出、本地报告与笔记'
        : localView
          ? 'Read-only genome view, local reports & notes · 只读基因组视图、本地报告与笔记'
          : 'Local video, reports, notes & virtual tests · 本地视频、报告、笔记与虚拟测试';
      dialog.querySelector('.video-hint').hidden = !tutorial;
      dialog.querySelector('input[type=file]').accept = '.txt,.md,.csv,.tsv,.json' + (tutorial ? ',.mp4,.webm' : '');
      refreshReports(key);
      dialog.querySelector('.action-topic').value = id;
      dialog.querySelector('p').textContent = topic.summary;
      dialog.querySelector('[lang="zh"]').textContent = topic.summaryZh;
      dialog.querySelector('.action-notes').value = notes.get(id) || '';
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
      return { success: true, topic };
    },
  };
}
