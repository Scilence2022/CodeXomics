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
    sequenceExecution: false,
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
  const simulator = new Simulator(actionReferenceTopics.map(topic => topic.id));
  let uiController;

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
        clearPreview();
      }
    };
  }

  return {
    runSafetyTest,
    listTestRuns: input => simulator.list(input),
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
            <div>Local reports, notes and virtual tests · 本地报告、笔记和虚拟测试</div>
            <div class="video-hint">Import your own MP4 or WebM. 请导入本地视频，未内置教程。</div>
          </div>
          <p></p><p lang="zh"></p>
          <section class="action-local-view" hidden>
            <div class="action-local-help"></div>
            <button type="button" class="btn btn-primary action-local-button"></button>
            <div class="action-local-status" role="status"></div>
            <pre class="action-local-sequence" data-selectable-text hidden></pre>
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
          <textarea rows="5" maxlength="8000"></textarea></label>
          <button class="btn btn-secondary save-notes">Export notes</button>`;
        bindReports();
        bindSafetyTests();
        dialog.querySelector('.action-local-button').onclick = showLocalView;
        const select = dialog.querySelector('select');
        const textarea = dialog.querySelector('textarea');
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
      clearLocalView();
      dialog.querySelector('.action-local-view').hidden = !localView;
      dialog.querySelector('.action-local-button').textContent = localView?.label ?? '';
      dialog.querySelector('.action-local-help').textContent = localView?.help ?? '';
      dialog.querySelector('.video-hint').hidden = !tutorial;
      dialog.querySelector('input[type=file]').accept = '.txt,.md,.csv,.tsv,.json' + (tutorial ? ',.mp4,.webm' : '');
      refreshReports(key);
      dialog.querySelector('select').value = id;
      dialog.querySelector('p').textContent = topic.summary;
      dialog.querySelector('[lang="zh"]').textContent = topic.summaryZh;
      dialog.querySelector('textarea').value = notes.get(id) || '';
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
      return { success: true, topic };
    },
  };
}
