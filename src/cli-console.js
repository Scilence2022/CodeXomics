'use strict';

/* Command Line window: runs `codexomics` commands through window.codexomicsConsole. */

(() => {
  const api = window.codexomicsConsole;
  const HISTORY_KEY = 'codexomics.cliConsole.history';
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

  const COMMANDS = [
    { label: 'status', detail: 'App version, windows, tools, MCP state' },
    { label: 'windows', detail: 'Open genome windows and their ids' },
    { label: 'tools list', detail: 'Tools you can call' },
    { label: 'tools describe', detail: "One tool's parameters" },
    { label: 'call', detail: 'Run a tool' },
    { label: 'chat', detail: 'Ask the in-app agent' },
    { label: 'help', detail: 'Usage, options and exit codes' },
  ];

  const FLAGS = {
    common: [
      { label: '--json', detail: 'One JSON envelope' },
      { label: '--window', detail: 'Target a genome window' },
      { label: '--timeout', detail: 'Deadline in seconds' },
    ],
    call: [
      { label: '--param', detail: 'key=value, typed from the schema' },
      { label: '--args', detail: 'JSON object of arguments' },
    ],
    chat: [{ label: '--multi-agent', detail: 'Multi-agent coordination' }],
    'tools list': [{ label: '--full', detail: 'Include input schemas' }],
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
  const statusDot = $('statusDot');
  const connectionText = $('connectionText');

  let catalog = [];
  let info = null;
  let running = null;
  const earlyEvents = new Map();
  let history = loadHistory();
  let historyIndex = history.length;
  let draft = '';
  let suggestions = [];
  let selectedSuggestion = -1;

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

  function firstSentence(text) {
    const line = String(text || '')
      .split('\n')[0]
      .trim();
    const match = line.match(/^(.{1,140}?[.!?])(\s|$)/);
    return match ? match[1] : line.slice(0, 140);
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

  async function refreshInfo() {
    try {
      info = await api.info();
      const ok = info.control.status === 'listening';
      statusDot.className = `status-dot ${ok ? 'ok' : 'error'}`;
      if (!ok) {
        connectionText.textContent = `Command-line control is ${info.control.status}`;
        return;
      }
      const windows = info.windows || [];
      const focused = windows.find(window => window.isFocused) || windows[0];
      const windowText =
        windows.length === 0
          ? 'no genome window open'
          : `${windows.length} window${windows.length === 1 ? '' : 's'}${focused?.genomeName ? ` · ${focused.genomeName}` : ''}`;
      connectionText.textContent = `This app · v${info.appVersion} · ${windowText} · ${catalog.length || '…'} tools`;
    } catch (error) {
      statusDot.className = 'status-dot error';
      connectionText.textContent = cleanIpcError(error);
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
    scrollToEnd();
    return { entry, meta, badge, output, stdout: '', shellCommand: `codexomics ${line}` };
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
    copyCommand.type = 'button';
    copyCommand.title = 'Copy as a shell command';
    copyCommand.addEventListener('click', () => copyText(copyCommand, view.shellCommand));
    const copyOutput = element('button', 'entry-action', 'Copy output');
    copyOutput.type = 'button';
    copyOutput.addEventListener('click', () => copyText(copyOutput, view.output.textContent));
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
    refreshInfo();
    input.focus();
  }

  async function execute(rawLine) {
    const line = rawLine.trim().replace(/^codexomics\s+/, '');
    if (!line || running) return;
    remember(line);
    hideSuggestions();
    input.value = '';
    draft = '';
    const view = createEntry(line);
    let started;
    try {
      started = await api.run(line);
    } catch (error) {
      view.output.append(element('span', 'stderr', `${cleanIpcError(error)}\n`));
      view.badge.className = 'exit-badge fail';
      view.badge.textContent = 'not run';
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

  async function copyText(button, text) {
    const label = button.textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Copy failed';
    }
    setTimeout(() => {
      button.textContent = label;
    }, 1200);
  }

  function clearTranscript() {
    transcript.replaceChildren();
    welcome.hidden = false;
  }

  // ------------------------------------------------------------ completion

  function analyse(text) {
    const words = text.split(/\s+/);
    const current = words.pop() || '';
    const done = words.filter(Boolean);
    return { done, current };
  }

  function commandOf(done) {
    if (done[0] === 'tools') return done[1] ? `tools ${done[1]}` : 'tools';
    return done[0] || '';
  }

  function toolFor(done) {
    const command = commandOf(done);
    const name = command === 'call' ? done[1] : command === 'tools describe' ? done[2] : null;
    return name ? catalog.find(tool => tool.name === name) : null;
  }

  function computeSuggestions(text) {
    const { done, current } = analyse(text);
    const command = commandOf(done);
    const previous = done[done.length - 1];
    const lowered = current.toLowerCase();
    const byPrefix = items => items.filter(item => item.label.toLowerCase().startsWith(lowered));

    if (done.length === 0) return byPrefix(COMMANDS).map(item => ({ ...item, insert: item.label }));
    if (command === 'tools' && done.length === 1) {
      return byPrefix([
        { label: 'list', detail: 'Tools you can call' },
        { label: 'describe', detail: "One tool's parameters" },
      ]).map(item => ({ ...item, insert: item.label }));
    }

    const wantsTool = (command === 'call' && done.length === 1) || (command === 'tools describe' && done.length === 2);
    if (wantsTool && !current.startsWith('-')) {
      const starts = catalog.filter(tool => tool.name.startsWith(lowered));
      const contains = catalog.filter(tool => !tool.name.startsWith(lowered) && tool.name.includes(lowered));
      return [...starts, ...contains].map(tool => ({
        label: tool.name,
        detail: firstSentence(tool.description),
        insert: tool.name,
      }));
    }

    if (previous === '--param') {
      const tool = toolFor(done);
      if (!tool || current.includes('=')) return [];
      const used = new Set(done.flatMap((word, index) => (done[index - 1] === '--param' ? [word.split('=')[0]] : [])));
      return tool.parameters
        .filter(name => !used.has(name) && name.toLowerCase().startsWith(lowered))
        .map(name => ({
          label: `${name}=`,
          detail: tool.required.includes(name) ? 'required' : '',
          insert: `${name}=`,
          keepOpen: true,
        }));
    }

    if (previous === '--window') {
      return (info?.windows || [])
        .filter(window => window.windowId.toLowerCase().startsWith(lowered))
        .map(window => ({ label: window.windowId, detail: window.genomeName || '', insert: window.windowId }));
    }

    if (current.startsWith('-')) {
      const flags = [...FLAGS.common, ...(FLAGS[command] || [])].filter(flag => !done.includes(flag.label));
      return byPrefix(flags).map(item => ({ ...item, insert: item.label }));
    }
    return [];
  }

  function renderSuggestions() {
    suggestionsList.replaceChildren();
    if (suggestions.length === 0) {
      hideSuggestions();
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

  function updateSuggestions() {
    const text = input.value.slice(0, input.selectionStart ?? input.value.length);
    suggestions = text.trim() ? computeSuggestions(text) : [];
    // Hide a lone suggestion that is exactly what was typed.
    const { current } = analyse(text);
    if (suggestions.length === 1 && suggestions[0].insert === current) suggestions = [];
    selectedSuggestion = -1;
    renderSuggestions();
  }

  function hideSuggestions() {
    suggestions = [];
    selectedSuggestion = -1;
    suggestionsList.hidden = true;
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
    updateSuggestions();
  }

  // -------------------------------------------------------------- keyboard

  input.addEventListener('input', () => {
    historyIndex = history.length;
    updateSuggestions();
  });

  input.addEventListener('keydown', event => {
    const open = !suggestionsList.hidden && suggestions.length > 0;
    if (event.key === 'Tab') {
      event.preventDefault();
      if (!open) updateSuggestions();
      if (suggestions.length === 1) applySuggestion(suggestions[0]);
      else if (suggestions.length > 1) {
        selectedSuggestion = (selectedSuggestion + (event.shiftKey ? -1 : 1) + suggestions.length) % suggestions.length;
        renderSuggestions();
      }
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
      hideSuggestions();
      return;
    }
    if (event.key === 'ArrowUp' && history.length > 0) {
      event.preventDefault();
      if (historyIndex === history.length) draft = input.value;
      historyIndex = Math.max(0, historyIndex - 1);
      input.value = history[historyIndex];
      return;
    }
    if (event.key === 'ArrowDown' && historyIndex < history.length) {
      event.preventDefault();
      historyIndex += 1;
      input.value = historyIndex === history.length ? draft : history[historyIndex];
    }
  });

  document.addEventListener('keydown', event => {
    const modifier = event.ctrlKey || event.metaKey;
    if (event.ctrlKey && event.key.toLowerCase() === 'c' && running && !window.getSelection()?.toString()) {
      event.preventDefault();
      stop();
    } else if (modifier && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      clearTranscript();
    }
  });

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
      updateSuggestions();
    });
  }
  terminal.addEventListener('click', () => {
    if (!window.getSelection()?.toString()) input.focus();
  });

  api.onOutput(handleOutput);
  api.onExit(handleExit);

  // ------------------------------------------------------------------ start

  (async () => {
    input.focus();
    await loadCatalog();
    await refreshInfo();
  })();
})();
