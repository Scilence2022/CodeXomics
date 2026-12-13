'use strict';

class ActionReportViewer {
  constructor(t) {
    this.t = t;
  }

  node(parent, tag, text) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    parent.append(el);
    return el;
  }

  // Only text nodes and structural markup. Never resolve links, images or HTML.
  markdown(host, text) {
    host.replaceChildren();
    const box = this.node(host, 'article');
    for (const line of text.split(/\r?\n/)) {
      const match = /^(#{1,4}|[-*])\s+(.+)/.exec(line);
      const tag = !match ? 'p' : match[1][0] === '#' ? 'h' + (match[1].length + 1) : 'li';
      const block = this.node(box, tag);
      const parts = (match?.[2] ?? line).split(/(\*\*[^*]+\*\*|`[^`]+`)/);
      for (const part of parts) {
        if (part.startsWith('**') && part.endsWith('**')) this.node(block, 'strong', part.slice(2, -2));
        else if (part.startsWith('`') && part.endsWith('`')) this.node(block, 'code', part.slice(1, -1));
        else block.append(part);
      }
    }
  }

  render(host, text, format) {
    host.replaceChildren();
    if (format === 'md' && text.length <= 64000 && text.split('\n', 1001).length <= 1000) {
      return this.markdown(host, text);
    }
    if (format === 'json') {
      try {
        const value = JSON.parse(text);
        if (value && typeof value === 'object') {
          const keys = Object.keys(value);
          if (keys.length <= 200) {
            for (const key of keys) {
              const entry = this.node(host, 'details');
              this.node(entry, 'summary', key);
              this.node(entry, 'pre', JSON.stringify(value[key], null, 2));
            }
            if (keys.length) return;
          }
        }
      } catch {
        host.replaceChildren();
      }
    }
    if (['csv', 'tsv'].includes(format) && window.Papa) {
      const result = window.Papa.parse(text, {
        delimiter: format === 'csv' ? ',' : '\t',
        skipEmptyLines: true,
        preview: 5001,
      });
      const [header, ...rows] = result.data;
      if (
        header?.length &&
        header.length <= 64 &&
        !result.errors.length &&
        !result.meta.truncated &&
        rows.every(row => row.length === header.length)
      ) {
        return this.table(host, header, rows);
      }
      this.node(host, 'small', this.t('Showing original text'));
    }
    this.node(host, 'pre', text);
  }

  table(host, header, rows) {
    const filter = this.node(host, 'input');
    filter.type = 'search';
    filter.placeholder = this.t('Filter rows');
    filter.setAttribute('aria-label', filter.placeholder);
    const box = this.node(host, 'div');
    box.className = 'aw-table';
    const table = this.node(box, 'table');
    const head = this.node(this.node(table, 'thead'), 'tr');
    const body = this.node(table, 'tbody');
    const prev = this.node(host, 'button', '←');
    const status = this.node(host, 'span');
    const next = this.node(host, 'button', '→');
    prev.setAttribute('aria-label', this.t('Previous page'));
    next.setAttribute('aria-label', this.t('Next page'));
    let page = 0;
    let sort = -1;
    let direction = 1;
    const collator = new Intl.Collator(undefined, { numeric: true });
    const render = () => {
      const q = filter.value.toLowerCase();
      const matches = rows.filter(row => !q || row.some(cell => cell.toLowerCase().includes(q)));
      body.replaceChildren();
      for (const row of matches.slice(page * 40, page * 40 + 40)) {
        const tr = this.node(body, 'tr');
        for (const cell of row) this.node(tr, 'td', cell);
      }
      prev.disabled = page === 0;
      next.disabled = (page + 1) * 40 >= matches.length;
      status.textContent =
        ' ' + (page + 1) + ' / ' + Math.max(1, Math.ceil(matches.length / 40)) + ' · ' + matches.length + ' ';
    };
    header.forEach((label, index) => {
      const th = this.node(head, 'th');
      this.node(th, 'button', label || String(index + 1)).onclick = () => {
        direction = sort === index ? -direction : 1;
        sort = index;
        for (const item of head.children) item.removeAttribute('aria-sort');
        th.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
        rows.sort((a, b) => direction * collator.compare(a[index], b[index]));
        page = 0;
        render();
      };
    });
    filter.oninput = () => {
      page = 0;
      render();
    };
    prev.onclick = () => {
      page--;
      render();
    };
    next.onclick = () => {
      page++;
      render();
    };
    render();
  }
}

if (typeof window !== 'undefined') window.ActionReportViewer = ActionReportViewer;
if (typeof module !== 'undefined') module.exports = ActionReportViewer;
