'use strict';

/* Command Line window: runs `codexomics` commands through window.codexomicsConsole. */

(() => {
  const api = window.codexomicsConsole;
  const helpers = window.CliConsoleHelpers;
  const HISTORY_KEY = 'codexomics.cliConsole.history';
  const COPY_ON_SELECT_KEY = 'codexomics.cliConsole.copyOnSelect';
  const HISTORY_LIMIT = 200;
  const MAX_SUGGESTIONS = 60;

  const EXIT_NAMES = {
    1: 'tool error',
    2: 'usage',
    3: 'unavailable',
    4: 'auth',
    5: 'timeout',
    6: 'protocol',
    7: 'busy',
    130: 'stopped',
  };

  const $ = id => document.getElementById(id);
  const terminal = $('terminal');
  const transcript = $('transcript');
  const welcome = $('welcome');
  const input = $('commandInput');
  const form = $('commandForm');
  const runButton = $('runButton');
  const stopButton = $('stopButton');
  const suggestionsList = $('suggestions');
  const ghostTyped = $('ghostTyped');
  const ghostRest = $('ghostRest');
  const paramHint = $('paramHint');
  const queueNotice = $('queueNotice');
  const contextMenu = $('contextMenu');
  const toast = $('toast');
  const copyOnSelectToggle = $('copyOnSelect');
  const statusDot = $('statusDot');
  const connectionText = $('connectionText');

  let catalog = [];
  let info = null;
  let chromosomes = [];
  let running = null;
  const earlyEvents = new Map();
  let history = loadHistory();
  let historyIndex = history.length;
  let draft = '';
  let suggestions = [];
  let selectedSuggestion = -1;
  let ghost = '';
  let pasteQueue = [];
  let lastEntry = null;
  let lastCopiedSelection = '';
  let toastTimer = null;

  // ---------------------------------------------------------------- helpers

  function loadHistory() {
    try {
      const stored = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      return Array.isArray(stored) ? stored.filter(item => typeof item === 'string').slice(-HISTORY_LIMIT) : [];
    } catch {
      return [];
    }
  }

  function remember(line) {
    if (history[history.length - 1] !== line) history.push(line);
    history = history.slice(-HISTORY_LIMIT);
    historyIndex = history.length;
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {
      // History is a convenience.
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function cleanIpcError(error) {
    return String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }

  function scrollToEnd() {
    terminal.scrollTop = terminal.scrollHeight;
  }

  function showToast(message) {
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 1400);
  }

  async function copyToClipboard(text, what = 'text') {
    if (!text) return false;
    try {
      await api.copy(text);
      showToast(`Copied ${what} (${text.length.toLocaleString()} characters)`);
      return true;
    } catch (error) {
      showToast(`Could not copy: ${cleanIpcError(error)}`);
      return false;
    }
  }

  /** Append pretty JSON with syntax colouring, built from text nodes only. */
  function appendJson(container, value) {
    const text = JSON.stringify(value, null, 2);
    const pattern =
      /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index > last) container.append(text.slice(last, match.index));
      if (match[1]) {
        container.append(element('span', match[2] ? 'json-key' : 'json-string', match[1]));
        if (match[2]) container.append(match[2]);
      } else if (match[3]) {
        container.append(element('span', 'json-literal', match[3]));
      } else {
        container.append(element('span', 'json-number', match[4]));
      }
      last = match.index + match[0].length;
    }
    if (last < text.length) container.append(text.slice(last));
  }

  // ------------------------------------------------------------- connection

  function focusedWindowId() {
    const windows = info?.windows || [];
    return (windows.find(window => window.isFocused) || windows[0])?.windowId || null;
  }

  async function refreshInfo() {
    try {
      info = await api.info();
      const ok = info.control.status === 'listening';
      statusDot.className = `status-dot ${ok ? 'ok' : 'error'}`;
      if (!ok) {
        window.i18nManager.bindMessage(connectionText, 'Command-line control is {{status}}', {
          status: info.control.status,
        });
        return;
      }
      renderConnection();
    } catch (error) {
      info = null;
      statusDot.className = 'status-dot error';
      window.i18nManager.bindMessage(connectionText, '{{error}}', { error: cleanIpcError(error) });
    }
  }

  function renderConnection() {
    if (info?.control.status !== 'listening') return;
    const i18n = window.i18nManager;
    const windows = info.windows || [];
    const focused = windows.find(window => window.isFocused) || windows[0];
    const count = windows.length;
    const windowText =
      count === 0
        ? i18n.copy('no genome window open')
        : i18n.copy(count === 1 ? '{{count}} window' : '{{count}} windows', { count });
    i18n.bindMessage(connectionText, 'This app · v{{version}} · {{windows}} · {{count}} tools', {
      version: info.appVersion,
      windows: focused?.genomeName ? `${windowText} · ${focused.genomeName}` : windowText,
      count: catalog.length || '…',
    });
  }

  window.addEventListener('app-language-changed', renderConnection);

  async function refreshChromosomes() {
    const windowId = focusedWindowId();
    if (!windowId) {
      chromosomes = [];
      return;
    }
    try {
      chromosomes = await api.chromosomes(windowId);
    } catch {
      chromosomes = [];
    }
  }

  async function loadCatalog() {
    try {
      catalog = await api.catalog();
    } catch {
      catalog = [];
    }
  }

  // --------------------------------------------------------------- running

  function setRunning(isRunning) {
    runButton.hidden = isRunning;
    stopButton.hidden = !isRunning;
  }

  function createEntry(line) {
    welcome.hidden = true;
    const entry = element('article', 'entry');
    const head = element('div', 'entry-head');
    const command = element('div', 'entry-command');
    command.append(element('span', 'sigil', '$ '), `codexomics ${line}`);
    const meta = element('div', 'entry-meta');
    const badge = element('span', 'exit-badge running', 'running');
    meta.append(badge);
    head.append(command, meta);
    const output = element('pre', 'entry-output');
    entry.append(head, output);
    transcript.append(entry);
    const view = { entry, meta, badge, output, stdout: '', line, shellCommand: `codexomics ${line}` };
    entry.cliView = view;
    lastEntry = view;
    scrollToEnd();
    return view;
  }

  function appendStderr(view, text) {
    for (const line of text.split(/(?<=\n)/)) {
      if (!line) continue;
      const className = line.startsWith('… ')
        ? 'progress'
        : line.startsWith('codexomics: warning') || line.startsWith('hint:')
          ? 'warning'
          : 'stderr';
      view.output.append(element('span', className, line));
    }
  }

  function handleOutput(event) {
    if (!running || running.runId !== event.runId) {
      if (!earlyEvents.has(event.runId)) earlyEvents.set(event.runId, []);
      earlyEvents.get(event.runId).push(['output', event]);
      return;
    }
    const view = running.view;
    if (event.stream === 'stdout') {
      view.stdout += event.text;
      view.output.append(element('span', 'stdout', event.text));
    } else {
      appendStderr(view, event.text);
    }
    scrollToEnd();
  }

  function finishEntry(view, exitCode, durationMs) {
    // Re-render JSON output with colour once it is complete.
    const trimmed = view.stdout.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const value = JSON.parse(trimmed);
        for (const node of [...view.output.querySelectorAll('.stdout')]) node.remove();
        const block = element('span', 'stdout');
        appendJson(block, value);
        block.append('\n');
        view.output.prepend(block);
      } catch {
        // Not JSON after all; keep the text.
      }
    }
    view.badge.className = `exit-badge ${exitCode === 0 ? 'ok' : 'fail'}`;
    view.badge.textContent =
      exitCode === 0 ? 'ok' : `exit ${exitCode}${EXIT_NAMES[exitCode] ? ` · ${EXIT_NAMES[exitCode]}` : ''}`;
    if (Number.isFinite(durationMs)) view.meta.prepend(element('span', 'duration', `${durationMs} ms`));

    const copyCommand = element('button', 'entry-action', 'Copy command');
    copyCommand.setAttribute('data-i18n-copy', '');
    copyCommand.setAttribute('data-i18n-copy-attrs', 'title');
    copyCommand.type = 'button';
    copyCommand.title = 'Copy as a shell command';
    copyCommand.addEventListener('click', () => copyToClipboard(view.shellCommand, 'command'));
    const copyOutput = element('button', 'entry-action', 'Copy output');
    copyOutput.setAttribute('data-i18n-copy', '');
    copyOutput.type = 'button';
    copyOutput.addEventListener('click', () => copyToClipboard(view.output.textContent, 'output'));
    view.meta.append(copyCommand, copyOutput);
    if (!view.output.textContent) view.output.remove();
    scrollToEnd();
  }

  function handleExit(event) {
    if (!running || running.runId !== event.runId) {
      if (!earlyEvents.has(event.runId)) earlyEvents.set(event.runId, []);
      earlyEvents.get(event.runId).push(['exit', event]);
      return;
    }
    const { view } = running;
    running = null;
    setRunning(false);
    finishEntry(view, event.exitCode, event.durationMs);
    refreshInfo().then(refreshChromosomes);
    takeNextQueued();
    input.focus();
  }

  async function execute(rawLine) {
    const [line] = helpers.normalizePastedCommands(rawLine);
    if (!line || running) return;
    remember(line);
    hideSuggestions();
    input.value = '';
    draft = '';
    updateAssist();
    const view = createEntry(line);
    let started;
    try {
      started = await api.run(line);
    } catch (error) {
      view.output.append(element('span', 'stderr', `${cleanIpcError(error)}\n`));
      view.badge.className = 'exit-badge fail';
      view.badge.textContent = 'not run';
      takeNextQueued();
      return;
    }
    view.shellCommand = started.shellCommand;
    running = { runId: started.runId, view };
    setRunning(true);
    const queued = earlyEvents.get(started.runId) || [];
    earlyEvents.delete(started.runId);
    for (const [kind, event] of queued) (kind === 'output' ? handleOutput : handleExit)(event);
  }

  async function stop() {
    if (running) await api.cancel(running.runId).catch(() => undefined);
  }

  function clearTranscript() {
    transcript.replaceChildren();
    welcome.hidden = false;
    lastEntry = null;
  }

  // ------------------------------------------------------- paste and queue

  function updateQueueNotice() {
    if (pasteQueue.length === 0) {
      queueNotice.hidden = true;
      return;
    }
    queueNotice.textContent = `${pasteQueue.length} more pasted command${pasteQueue.length === 1 ? '' : 's'} will appear here one at a time. Esc discards them.`;
    queueNotice.hidden = false;
  }

  function takeNextQueued() {
    if (pasteQueue.length === 0 || input.value.trim()) return;
    input.value = pasteQueue.shift();
    input.setSelectionRange(input.value.length, input.value.length);
    updateQueueNotice();
    updateAssist();
  }

  function insertAtCursor(text) {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = `${input.value.slice(0, start)}${text}${input.value.slice(end)}`;
    const position = start + text.length;
    input.setSelectionRange(position, position);
    input.focus();
    updateAssist();
  }

  /**
   * Into an empty command line, pasted text is read as commands (prompts and
   * the program name removed, one command at a time). Into a command being
   * typed, it is inserted as a value (see flattenPastedValue).
   */
  function pasteText(text) {
    if (!text) return;
    if (input.value.trim() === '') {
      const commands = helpers.normalizePastedCommands(text);
      if (commands.length === 0) return;
      input.value = '';
      insertAtCursor(commands[0]);
      pasteQueue = commands.slice(1);
      updateQueueNotice();
      return;
    }
    insertAtCursor(helpers.flattenPastedValue(text));
  }

  async function pasteFromClipboard() {
    try {
      pasteText(await api.paste());
    } catch (error) {
      showToast(`Could not paste: ${cleanIpcError(error)}`);
    }
  }

  input.addEventListener('paste', event => {
    event.preventDefault();
    pasteText(event.clipboardData?.getData('text/plain') || '');
  });

  // ------------------------------------------------------------- selection

  function terminalSelectionText() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return '';
    const range = selection.getRangeAt(0);
    return terminal.contains(range.commonAncestorContainer) ? selection.toString() : '';
  }

  function selectTranscript() {
    const target = transcript.childElementCount > 0 ? transcript : welcome;
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  terminal.addEventListener('mouseup', event => {
    if (event.button !== 0) return;
    // Let the selection settle (double and triple clicks extend it).
    setTimeout(() => {
      const text = terminalSelectionText();
      if (!text) {
        lastCopiedSelection = '';
        if (!contextMenu.hidden) return;
        if (!event.target.closest('button')) input.focus({ preventScroll: true });
        return;
      }
      if (copyOnSelectToggle.checked && text !== lastCopiedSelection) {
        lastCopiedSelection = text;
        copyToClipboard(text, 'selection');
      }
    }, 0);
  });

  // Middle-click pastes into the command line, as in most terminals.
  for (const target of [terminal, input]) {
    target.addEventListener('auxclick', event => {
      if (event.button !== 1) return;
      event.preventDefault();
      pasteFromClipboard();
    });
  }

  copyOnSelectToggle.checked = localStorage.getItem(COPY_ON_SELECT_KEY) !== 'false';
  copyOnSelectToggle.addEventListener('change', () => {
    localStorage.setItem(COPY_ON_SELECT_KEY, String(copyOnSelectToggle.checked));
    showToast(copyOnSelectToggle.checked ? 'Selecting output now copies it' : 'Copy on select is off');
  });

  // ---------------------------------------------------------- context menu

  function closeContextMenu() {
    contextMenu.hidden = true;
    contextMenu.replaceChildren();
  }

  function openContextMenu(event, items) {
    contextMenu.replaceChildren();
    for (const item of items) {
      if (item === '-') {
        contextMenu.append(element('div', 'context-separator'));
        continue;
      }
      const button = element('button', 'context-item');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.disabled = item.disabled === true;
      const label = element('span', '', item.label);
      label.setAttribute('data-i18n-copy', '');
      button.append(label);
      if (item.shortcut) button.append(element('span', 'context-shortcut', item.shortcut));
      button.addEventListener('click', () => {
        closeContextMenu();
        item.action();
      });
      contextMenu.append(button);
    }
    contextMenu.hidden = false;
    const { innerWidth, innerHeight } = window;
    const rect = contextMenu.getBoundingClientRect();
    contextMenu.style.left = `${Math.min(event.clientX, innerWidth - rect.width - 8)}px`;
    contextMenu.style.top = `${Math.min(event.clientY, innerHeight - rect.height - 8)}px`;
    contextMenu.querySelector('.context-item:not(:disabled)')?.focus();
  }

  const isMac = navigator.platform.toUpperCase().includes('MAC');
  const key = letter => (isMac ? `⌘${letter}` : `Ctrl+${letter}`);

  document.addEventListener('contextmenu', event => {
    event.preventDefault();
    const inInput = event.target === input;
    const selected = inInput ? input.value.slice(input.selectionStart, input.selectionEnd) : terminalSelectionText();
    const entryView = event.target.closest?.('.entry')?.cliView || null;
    const items = [
      {
        label: 'Copy',
        shortcut: key('C'),
        disabled: !selected,
        action: () => copyToClipboard(selected, 'selection'),
      },
    ];
    if (inInput) {
      items.unshift({
        label: 'Cut',
        shortcut: key('X'),
        disabled: !selected,
        action: () => {
          copyToClipboard(selected, 'selection');
          insertAtCursor('');
        },
      });
    }
    items.push({ label: 'Paste', shortcut: key('V'), action: pasteFromClipboard });
    if (entryView) {
      items.push(
        '-',
        { label: 'Copy command', action: () => copyToClipboard(entryView.shellCommand, 'command') },
        { label: 'Copy output', action: () => copyToClipboard(entryView.output.textContent, 'output') },
        {
          label: 'Edit command',
          action: () => {
            input.value = entryView.line;
            input.focus();
            updateAssist();
          },
        },
        { label: 'Run again', disabled: Boolean(running), action: () => execute(entryView.line) }
      );
    }
    items.push(
      '-',
      { label: 'Select all', shortcut: key('A'), action: () => (inInput ? input.select() : selectTranscript()) },
      { label: 'Clear', shortcut: key('K'), action: clearTranscript }
    );
    openContextMenu(event, items);
  });

  document.addEventListener('mousedown', event => {
    if (!contextMenu.hidden && !contextMenu.contains(event.target)) closeContextMenu();
  });
  window.addEventListener('blur', closeContextMenu);
  terminal.addEventListener('scroll', closeContextMenu);

  // ------------------------------------------------- completion and hints

  function completionContext() {
    return { catalog, windows: info?.windows || [], chromosomes };
  }

  function renderSuggestions() {
    suggestionsList.replaceChildren();
    if (suggestions.length === 0) {
      suggestionsList.hidden = true;
      return;
    }
    suggestions.slice(0, MAX_SUGGESTIONS).forEach((suggestion, index) => {
      const item = element('li', 'suggestion');
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(index === selectedSuggestion));
      item.append(element('span', 'suggestion-label', suggestion.label));
      if (suggestion.detail) item.append(element('span', 'suggestion-detail', suggestion.detail));
      item.addEventListener('mousedown', event => {
        event.preventDefault();
        applySuggestion(suggestion);
      });
      suggestionsList.append(item);
    });
    suggestionsList.hidden = false;
    suggestionsList.children[selectedSuggestion]?.scrollIntoView({ block: 'nearest' });
  }

  function hideSuggestions() {
    suggestions = [];
    selectedSuggestion = -1;
    suggestionsList.hidden = true;
  }

  function cursorAtEnd() {
    return input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
  }

  function renderGhost() {
    const fits = input.scrollWidth <= input.clientWidth + 1;
    ghost = cursorAtEnd() && fits ? helpers.ghostText(input.value, suggestions, history) : '';
    ghostTyped.textContent = input.value;
    ghostRest.textContent = ghost;
  }

  function renderParamHint() {
    const hint = helpers.parameterHint(input.value, catalog);
    paramHint.replaceChildren();
    if (!hint || hint.params.length === 0) {
      paramHint.hidden = true;
      return;
    }
    paramHint.append(element('span', 'hint-tool', hint.tool));
    for (const param of hint.params) {
      const chip = element('span', `hint-param${param.required ? ' required' : ''}${param.used ? ' used' : ''}`);
      chip.textContent = `${param.name}${param.required ? '*' : ''}`;
      chip.title = param.required ? 'Required parameter' : 'Optional parameter';
      paramHint.append(chip);
    }
    paramHint.hidden = false;
  }

  /** Recompute completions, the inline hint and the parameter checklist. */
  function updateAssist({ showList = true } = {}) {
    const text = input.value.slice(0, input.selectionStart ?? input.value.length);
    suggestions = text.trim() ? helpers.computeSuggestions(text, completionContext()) : [];
    const { current } = helpers.analyse(text);
    if (suggestions.length === 1 && suggestions[0].insert === current) suggestions = [];
    selectedSuggestion = -1;
    if (showList) renderSuggestions();
    else suggestionsList.hidden = true;
    renderGhost();
    renderParamHint();
  }

  function applySuggestion(suggestion) {
    const cursor = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, cursor);
    const after = input.value.slice(cursor);
    const start = before.search(/\S*$/);
    const spacer = suggestion.keepOpen || after.startsWith(' ') ? '' : ' ';
    input.value = `${before.slice(0, start)}${suggestion.insert}${spacer}${after}`;
    const position = start + suggestion.insert.length + spacer.length;
    input.setSelectionRange(position, position);
    input.focus();
    updateAssist();
  }

  function acceptGhost() {
    if (!ghost) return false;
    input.value += ghost;
    input.setSelectionRange(input.value.length, input.value.length);
    updateAssist();
    return true;
  }

  // -------------------------------------------------------------- keyboard

  input.addEventListener('input', () => {
    historyIndex = history.length;
    updateAssist();
  });
  input.addEventListener('click', () => updateAssist({ showList: false }));
  input.addEventListener('keyup', event => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) renderGhost();
  });

  input.addEventListener('keydown', event => {
    const open = !suggestionsList.hidden && suggestions.length > 0;
    if (event.key === 'Tab') {
      event.preventDefault();
      if (!open) updateAssist();
      if (suggestions.length === 1) applySuggestion(suggestions[0]);
      else if (suggestions.length > 1) {
        selectedSuggestion = (selectedSuggestion + (event.shiftKey ? -1 : 1) + suggestions.length) % suggestions.length;
        renderSuggestions();
      } else acceptGhost();
      return;
    }
    if ((event.key === 'ArrowRight' || event.key === 'End') && cursorAtEnd() && ghost) {
      event.preventDefault();
      acceptGhost();
      return;
    }
    if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      selectedSuggestion = (selectedSuggestion + step + suggestions.length) % suggestions.length;
      renderSuggestions();
      return;
    }
    if (open && event.key === 'Enter' && selectedSuggestion >= 0) {
      event.preventDefault();
      applySuggestion(suggestions[selectedSuggestion]);
      return;
    }
    if (event.key === 'Escape') {
      if (open) hideSuggestions();
      else if (pasteQueue.length) {
        pasteQueue = [];
        updateQueueNotice();
      }
      renderGhost();
      return;
    }
    if (event.key === 'ArrowUp' && history.length > 0) {
      event.preventDefault();
      if (historyIndex === history.length) draft = input.value;
      historyIndex = Math.max(0, historyIndex - 1);
      input.value = history[historyIndex];
      updateAssist({ showList: false });
      return;
    }
    if (event.key === 'ArrowDown' && historyIndex < history.length) {
      event.preventDefault();
      historyIndex += 1;
      input.value = historyIndex === history.length ? draft : history[historyIndex];
      updateAssist({ showList: false });
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !contextMenu.hidden) {
      closeContextMenu();
      input.focus();
      return;
    }
    // Ctrl+C stops a running command unless text is selected (then it copies).
    if (event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'c' && running) {
      const selected = terminalSelectionText() || input.value.slice(input.selectionStart, input.selectionEnd);
      if (!selected) {
        event.preventDefault();
        stop();
      }
      return;
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      clearTranscript();
    }
  });

  api.onMenu(action => {
    if (action === 'select-all') {
      if (document.activeElement === input) input.select();
      else selectTranscript();
    } else if (action === 'copy-last-command') {
      if (lastEntry) copyToClipboard(lastEntry.shellCommand, 'command');
    } else if (action === 'copy-last-output') {
      if (lastEntry) copyToClipboard(lastEntry.output.textContent, 'output');
    } else if (action === 'clear') {
      clearTranscript();
    }
  });

  // ---------------------------------------------------------------- wiring

  form.addEventListener('submit', event => {
    event.preventDefault();
    execute(input.value);
  });
  stopButton.addEventListener('click', stop);
  $('clearButton').addEventListener('click', clearTranscript);

  for (const button of document.querySelectorAll('[data-command]')) {
    button.addEventListener('click', () => execute(button.dataset.command));
  }
  for (const button of document.querySelectorAll('[data-fill]')) {
    button.addEventListener('click', () => {
      input.value = button.dataset.fill;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      updateAssist();
    });
  }

  api.onOutput(handleOutput);
  api.onExit(handleExit);

  // ------------------------------------------------------------------ start

  (async () => {
    input.focus();
    await loadCatalog();
    await refreshInfo();
    await refreshChromosomes();
    renderGhost();
  })();
})();
