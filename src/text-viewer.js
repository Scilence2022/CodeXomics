'use strict';

(() => {
  const PAGE_SIZE = 200;

  const elements = {
    loadingState: document.getElementById('loadingState'),
    errorState: document.getElementById('errorState'),
    errorMessage: document.getElementById('errorMessage'),
    appShell: document.getElementById('appShell'),
    eyebrowLabel: document.getElementById('eyebrowLabel'),
    viewerTitle: document.getElementById('viewerTitle'),
    fileMetadata: document.getElementById('fileMetadata'),
    viewSwitcher: document.getElementById('viewSwitcher'),
    tableTabBtn: document.getElementById('tableTabBtn'),
    rawTabBtn: document.getElementById('rawTabBtn'),
    searchInput: document.getElementById('searchInput'),
    searchMeta: document.getElementById('searchMeta'),
    wrapToggleLabel: document.getElementById('wrapToggleLabel'),
    wrapCheckbox: document.getElementById('wrapCheckbox'),
    copyBtn: document.getElementById('copyBtn'),
    revealBtn: document.getElementById('revealBtn'),
    externalBtn: document.getElementById('externalBtn'),
    truncatedBanner: document.getElementById('truncatedBanner'),
    tablePane: document.getElementById('tablePane'),
    tableHead: document.getElementById('tableHead'),
    tableBody: document.getElementById('tableBody'),
    tableStats: document.getElementById('tableStats'),
    prevPageBtn: document.getElementById('prevPageBtn'),
    nextPageBtn: document.getElementById('nextPageBtn'),
    pageIndicator: document.getElementById('pageIndicator'),
    textPane: document.getElementById('textPane'),
    textContent: document.getElementById('textContent'),
  };

  const state = {
    mode: 'text',
    activeView: 'text',
    filePath: '',
    fileName: '',
    rawContent: '',
    headers: [],
    rows: [],
    filteredRows: [],
    sortCol: -1,
    sortDir: 1,
    page: 0,
    query: '',
  };

  function formatBytes(value) {
    const size = Number(value);
    if (!Number.isFinite(size) || size < 0) return 'Unknown size';
    if (size < 1024) return `${size} B`;
    const units = ['KB', 'MB', 'GB'];
    let amount = size / 1024;
    let unitIndex = 0;
    while (amount >= 1024 && unitIndex < units.length - 1) {
      amount /= 1024;
      unitIndex += 1;
    }
    return `${amount.toFixed(amount >= 10 ? 1 : 2)} ${units[unitIndex]}`;
  }

  function showError(error) {
    elements.loadingState.hidden = true;
    elements.appShell.hidden = true;
    elements.errorState.hidden = false;
    elements.errorMessage.textContent = error instanceof Error ? error.message : String(error);
  }

  function addMeta(text) {
    const span = document.createElement('span');
    span.textContent = text;
    elements.fileMetadata.appendChild(span);
  }

  function parseTable(content, delimiter) {
    if (window.Papa && typeof window.Papa.parse === 'function') {
      const parsed = window.Papa.parse(content, {
        delimiter: delimiter || '',
        skipEmptyLines: 'greedy',
      });
      if (Array.isArray(parsed.data) && parsed.data.length > 0) {
        const headers = parsed.data[0].map((col, idx) => String(col ?? '').trim() || `Column ${idx + 1}`);
        const rows = parsed.data.slice(1).map((row, idx) => ({
          index: idx + 1,
          cells: Array.isArray(row) ? row.map(cell => String(cell ?? '')) : [String(row ?? '')],
        }));
        return { headers, rows };
      }
    }

    const sep = delimiter || ',';
    const lines = content.split(/\r?\n/).filter(line => line.length > 0);
    if (lines.length === 0) return { headers: [], rows: [] };
    const headers = lines[0].split(sep).map((col, idx) => col.trim() || `Column ${idx + 1}`);
    const rows = lines.slice(1).map((line, idx) => ({
      index: idx + 1,
      cells: line.split(sep),
    }));
    return { headers, rows };
  }

  function applyTableFilterAndSort() {
    const q = state.query.trim().toLowerCase();
    let list = state.rows;
    if (q) {
      list = list.filter(row => row.cells.some(cell => cell.toLowerCase().includes(q)));
    }
    if (state.sortCol >= 0) {
      const col = state.sortCol;
      const dir = state.sortDir;
      list = [...list].sort((a, b) => {
        const av = a.cells[col] ?? '';
        const bv = b.cells[col] ?? '';
        const an = Number(av);
        const bn = Number(bv);
        if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
          return (an - bn) * dir;
        }
        return av.localeCompare(bv) * dir;
      });
    }
    state.filteredRows = list;
    state.page = 0;
    elements.searchMeta.textContent = q ? `${list.length.toLocaleString()} rows` : '';
    renderTable();
  }

  function renderTableHeader() {
    const tr = document.createElement('tr');
    const numTh = document.createElement('th');
    numTh.className = 'row-num-col';
    numTh.textContent = '#';
    tr.appendChild(numTh);

    state.headers.forEach((header, colIndex) => {
      const th = document.createElement('th');
      const indicator = state.sortCol === colIndex ? (state.sortDir === 1 ? ' ▲' : ' ▼') : '';
      th.textContent = `${header}${indicator}`;
      th.addEventListener('click', () => {
        if (state.sortCol === colIndex) {
          state.sortDir = state.sortDir === 1 ? -1 : 1;
        } else {
          state.sortCol = colIndex;
          state.sortDir = 1;
        }
        renderTableHeader();
        applyTableFilterAndSort();
      });
      tr.appendChild(th);
    });

    elements.tableHead.replaceChildren(tr);
  }

  function renderTable() {
    const total = state.filteredRows.length;
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    state.page = Math.min(Math.max(state.page, 0), pageCount - 1);
    const start = state.page * PAGE_SIZE;
    const end = Math.min(start + PAGE_SIZE, total);

    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i += 1) {
      const row = state.filteredRows[i];
      const tr = document.createElement('tr');

      const numTd = document.createElement('td');
      numTd.className = 'row-num-cell';
      numTd.textContent = String(row.index);
      tr.appendChild(numTd);

      for (let c = 0; c < state.headers.length; c += 1) {
        const td = document.createElement('td');
        const val = row.cells[c] ?? '';
        td.textContent = val;
        if (val.length > 48) td.title = val;
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }
    elements.tableBody.replaceChildren(frag);

    elements.tableStats.textContent =
      total === state.rows.length
        ? `${total.toLocaleString()} rows · ${state.headers.length} columns`
        : `${total.toLocaleString()} of ${state.rows.length.toLocaleString()} rows`;
    elements.pageIndicator.textContent = `${state.page + 1} / ${pageCount}`;
    elements.prevPageBtn.disabled = state.page <= 0;
    elements.nextPageBtn.disabled = state.page >= pageCount - 1;
  }

  function renderTextContent() {
    const q = state.query.trim();
    if (!q) {
      elements.textContent.textContent = state.rawContent;
      elements.searchMeta.textContent = '';
      return;
    }
    const lower = q.toLowerCase();
    const lines = state.rawContent.split('\n');
    const matched = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(lower)) {
        matched.push(`${i + 1}: ${lines[i]}`);
      }
    }
    elements.searchMeta.textContent = `${matched.length.toLocaleString()} matches`;
    elements.textContent.textContent = matched.length > 0 ? matched.join('\n') : '(No matching lines)';
  }

  function setActiveView(view) {
    state.activeView = view === 'table' && state.mode === 'table' ? 'table' : 'text';
    const isTable = state.activeView === 'table';
    elements.tablePane.hidden = !isTable;
    elements.textPane.hidden = isTable;
    elements.tableTabBtn.classList.toggle('active', isTable);
    elements.tableTabBtn.setAttribute('aria-selected', String(isTable));
    elements.rawTabBtn.classList.toggle('active', !isTable);
    elements.rawTabBtn.setAttribute('aria-selected', String(!isTable));
    elements.wrapToggleLabel.hidden = isTable;

    if (isTable) {
      applyTableFilterAndSort();
    } else {
      renderTextContent();
    }
  }

  function handleData(payload) {
    try {
      if (!payload || typeof payload.content !== 'string') {
        throw new Error('No file content was provided.');
      }

      state.mode = payload.mode === 'table' ? 'table' : 'text';
      state.filePath = payload.filePath || '';
      state.fileName = payload.fileName || payload.title || 'File';
      state.rawContent = payload.content;

      const isTable = state.mode === 'table';
      elements.eyebrowLabel.textContent = isTable ? 'Tabular Dataset' : 'Text Document';
      elements.viewerTitle.textContent = state.fileName;
      document.title = `${state.fileName} — ${isTable ? 'Table Viewer' : 'Text Viewer'}`;

      elements.viewSwitcher.hidden = !isTable;
      elements.revealBtn.hidden = !state.filePath;
      elements.externalBtn.hidden = !state.filePath;

      elements.fileMetadata.replaceChildren();
      if (payload.extension) addMeta(payload.extension.replace(/^\./, '').toUpperCase());
      addMeta(formatBytes(payload.size));
      const lineCount = state.rawContent ? state.rawContent.split('\n').length : 0;
      addMeta(`${lineCount.toLocaleString()} lines`);

      if (payload.truncated) {
        elements.truncatedBanner.textContent = `Large file preview: displaying the first ${formatBytes(payload.displayedBytes)} of ${formatBytes(payload.size)}. Use External to open the complete file.`;
        elements.truncatedBanner.hidden = false;
      } else {
        elements.truncatedBanner.hidden = true;
      }

      if (isTable) {
        const parsed = parseTable(state.rawContent, payload.delimiter);
        state.headers = parsed.headers;
        state.rows = parsed.rows;
        state.filteredRows = parsed.rows;
        renderTableHeader();
        setActiveView('table');
      } else {
        setActiveView('text');
      }

      elements.loadingState.hidden = true;
      elements.errorState.hidden = true;
      elements.appShell.hidden = false;
    } catch (error) {
      showError(error);
    }
  }

  elements.tableTabBtn.addEventListener('click', () => setActiveView('table'));
  elements.rawTabBtn.addEventListener('click', () => setActiveView('text'));

  elements.searchInput.addEventListener('input', () => {
    state.query = elements.searchInput.value;
    if (state.activeView === 'table') {
      applyTableFilterAndSort();
    } else {
      renderTextContent();
    }
  });

  elements.wrapCheckbox.addEventListener('change', () => {
    elements.textContent.classList.toggle('wrap', elements.wrapCheckbox.checked);
  });

  elements.prevPageBtn.addEventListener('click', () => {
    if (state.page > 0) {
      state.page -= 1;
      renderTable();
    }
  });

  elements.nextPageBtn.addEventListener('click', () => {
    state.page += 1;
    renderTable();
  });

  elements.copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.rawContent);
      elements.copyBtn.textContent = 'Copied';
      setTimeout(() => {
        elements.copyBtn.textContent = 'Copy';
      }, 1400);
    } catch {
      // Ignore clipboard failure
    }
  });

  elements.revealBtn.addEventListener('click', () => {
    window.textViewer.revealInFolder(state.filePath);
  });

  elements.externalBtn.addEventListener('click', () => {
    window.textViewer.openExternal(state.filePath);
  });

  try {
    if (!window.textViewer || typeof window.textViewer.onData !== 'function') {
      throw new Error('The secure text viewer bridge is unavailable.');
    }
    window.textViewer.onData(handleData);
  } catch (error) {
    showError(error);
  }
})();
