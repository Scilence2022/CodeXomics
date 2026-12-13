'use strict';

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
    'PCR and Mutagenesis Overview',
    'PCR 与诱变概览',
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
].map(([id, title, zh, summary, group, summaryZh]) => ({ id, title, zh, summary, group, summaryZh }));

if (typeof module !== 'undefined') module.exports = actionReferenceTopics;
if (typeof window !== 'undefined') {
  const notes = new Map();
  let dialog;
  window.actionReference = {
    list({ query = '' } = {}) {
      if (typeof query !== 'string') return { success: false, error: 'Expected a text query.' };
      const words = query.toLowerCase().trim().split(/\s+/);
      const topics = actionReferenceTopics.filter(({ id, title, zh, group }) => {
        const label = [id, title, zh, group].join(' ').toLowerCase().replace(/[®_-]/g, ' ');
        return words.every(word => label.includes(word.replace(/[®_-]/g, ' ')));
      });
      return { success: true, count: topics.length, topics };
    },
    open({ id } = {}) {
      const topic = actionReferenceTopics.find(item => item.id === id);
      if (!topic) return { success: false, error: 'Unknown topic. Use list_action_topics for valid ids.' };
      if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.className = 'action-reference';
        dialog.setAttribute('aria-label', 'Actions reference');
        dialog.innerHTML = `
          <form method="dialog"><strong>Actions · Reference</strong><button class="btn btn-secondary">Close</button></form>
          <select aria-label="Topic"></select>
          <p></p><p lang="zh"></p>
          <small>Reference only. No sequence is created or changed.</small>
          <label>Personal notes · kept until this window reloads or closes
          <textarea rows="5" maxlength="8000"></textarea></label>`;
        const select = dialog.querySelector('select');
        const textarea = dialog.querySelector('textarea');
        for (const item of actionReferenceTopics) select.add(new Option(item.title + ' · ' + item.zh, item.id));
        select.onchange = () => this.open({ id: select.value });
        textarea.oninput = () => notes.set(select.value, textarea.value);
        document.body.append(dialog);
      }
      dialog.querySelector('select').value = id;
      dialog.querySelector('p').textContent = topic.summary;
      dialog.querySelector('[lang="zh"]').textContent = topic.summaryZh;
      dialog.querySelector('textarea').value = notes.get(id) || '';
      if (!dialog.open) dialog.showModal();
      return { success: true, topic };
    },
  };
}
