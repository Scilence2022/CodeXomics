'use strict';

/*
 * Pure helpers for the Command Line window: completion, inline hints and paste
 * clean-up. Loaded by cli-console.html before cli-console.js, and required by
 * the unit tests.
 */

(function (root, factory) {
  const helpers = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
  else root.CliConsoleHelpers = helpers;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const COMMANDS = [
    { label: 'status', detail: 'App version, tabs, tools, MCP state' },
    { label: 'tabs', detail: 'Open genome tabs and their ids' },
    { label: 'views', detail: 'Views in the targeted genome tab' },
    { label: 'tools list', detail: 'Tools you can call' },
    { label: 'tools describe', detail: "One tool's parameters" },
    { label: 'call', detail: 'Run a tool' },
    { label: 'chat', detail: 'Ask the in-app agent' },
    { label: 'help', detail: 'Usage, options and exit codes' },
  ];

  const FLAGS = {
    common: [
      { label: '--json', detail: 'One JSON envelope' },
      { label: '--pretty', detail: 'Indent the JSON' },
      { label: '--tab', detail: 'Target a genome tab' },
      { label: '--timeout', detail: 'Deadline in seconds' },
    ],
    call: [
      { label: '--view', detail: 'Select a browser view' },
      { label: '--param', detail: 'key=value, typed from the schema' },
      { label: '--args', detail: 'JSON object of arguments' },
    ],
    chat: [{ label: '--multi-agent', detail: 'Multi-agent coordination' }],
    'tools list': [{ label: '--full', detail: 'Include input schemas' }],
  };

  const CHROMOSOME_PARAMS = /^(chromosome|chr|chrom|chromosome_name|seqid|sequence_name)$/i;
  // Commands copied from a terminal, the docs or this window's own transcript.
  const COMMAND_PREFIXES = [/^\$\s+/, /^>\s+/, /^npm run cli --\s+/, /^node\s+\S*codexomics\.js\s+/, /^codexomics\s+/];

  function firstSentence(text) {
    const line = String(text || '')
      .split('\n')[0]
      .trim();
    const match = line.match(/^(.{1,140}?[.!?])(\s|$)/);
    return match ? match[1] : line.slice(0, 140);
  }

  /** Split the text before the cursor into finished words and the word being typed. */
  function analyse(text) {
    const words = String(text).split(/\s+/);
    const current = words.pop() || '';
    return { done: words.filter(Boolean), current };
  }

  function commandOf(done) {
    if (done[0] === 'tools') return done[1] ? `tools ${done[1]}` : 'tools';
    return done[0] || '';
  }

  function toolFor(done, catalog) {
    const command = commandOf(done);
    const name = command === 'call' ? done[1] : command === 'tools describe' ? done[2] : null;
    return name ? catalog.find(tool => tool.name === name) || null : null;
  }

  function paramSpecs(tool) {
    if (!tool) return [];
    if (Array.isArray(tool.params)) return tool.params;
    return (tool.parameters || []).map(name => ({
      name,
      type: null,
      enum: null,
      description: '',
      required: (tool.required || []).includes(name),
    }));
  }

  function usedParams(done) {
    return new Set(done.flatMap((word, index) => (done[index - 1] === '--param' ? [word.split('=')[0]] : [])));
  }

  /** Quote a completed value the way the console tokenizer reads it back. */
  function quoteValue(value) {
    return /^[^\s'"\\]*$/.test(value) && value !== '' ? value : `'${value.replace(/'/g, `'\\''`)}'`;
  }

  function valueSuggestions(spec, valuePrefix, context) {
    let values = [];
    if (spec?.enum?.length) values = spec.enum;
    else if (spec?.type && String(spec.type).includes('boolean')) values = ['true', 'false'];
    else if (spec && CHROMOSOME_PARAMS.test(spec.name)) values = context.chromosomes || [];
    const lowered = valuePrefix.toLowerCase();
    return values
      .filter(value => String(value).toLowerCase().startsWith(lowered))
      .map(value => ({ label: String(value), detail: '', insert: `${spec.name}=${quoteValue(String(value))}` }));
  }

  /**
   * Completions for the text before the cursor.
   * @param {string} text
   * @param {{ catalog?: object[], windows?: object[], chromosomes?: string[] }} context
   */
  function computeSuggestions(text, context = {}) {
    const catalog = context.catalog || [];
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
      const specs = paramSpecs(toolFor(done, catalog));
      const equals = current.indexOf('=');
      if (equals > 0) {
        const spec = specs.find(candidate => candidate.name === current.slice(0, equals));
        return valueSuggestions(spec, current.slice(equals + 1), context);
      }
      const used = usedParams(done);
      return specs
        .filter(spec => !used.has(spec.name) && spec.name.toLowerCase().startsWith(lowered))
        .sort((a, b) => Number(b.required) - Number(a.required))
        .map(spec => ({
          label: `${spec.name}=`,
          detail: [spec.required ? 'required' : '', spec.type || '', spec.description || '']
            .filter(Boolean)
            .join(' · '),
          insert: `${spec.name}=`,
          keepOpen: true,
        }));
    }

    if (previous === '--tab') {
      return (context.windows || [])
        .filter(window => window.windowId.toLowerCase().startsWith(lowered))
        .map(window => ({ label: window.windowId, detail: window.genomeName || '', insert: window.windowId }));
    }

    if (previous === '--timeout') {
      return ['30', '60', '150', '300']
        .filter(value => value.startsWith(current))
        .map(value => ({ label: value, detail: 'seconds', insert: value }));
    }

    if (current.startsWith('-')) {
      const flags = [...FLAGS.common, ...(FLAGS[command] || [])].filter(flag => !done.includes(flag.label));
      return byPrefix(flags).map(item => ({ ...item, insert: item.label }));
    }
    return [];
  }

  /**
   * Grey text to show after the cursor: the most recent history entry that
   * extends what was typed, else the remainder of the first completion.
   */
  function ghostText(text, suggestions = [], history = []) {
    const value = String(text);
    if (!value.trim()) return '';
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const entry = history[index];
      if (entry.length > value.length && entry.startsWith(value)) return entry.slice(value.length);
    }
    const { current } = analyse(value);
    const first = suggestions[0];
    if (first && first.insert.startsWith(current) && first.insert.length > current.length) {
      return first.insert.slice(current.length);
    }
    return '';
  }

  /** Parameter checklist for `call <tool>`: which are required, which are already given. */
  function parameterHint(text, catalog = []) {
    const words = String(text).trim().split(/\s+/);
    if (words[0] !== 'call' || !words[1]) return null;
    const tool = catalog.find(candidate => candidate.name === words[1]);
    if (!tool) return null;
    const used = usedParams(words);
    return {
      tool: tool.name,
      params: paramSpecs(tool).map(spec => ({
        name: spec.name,
        required: Boolean(spec.required),
        used: used.has(spec.name),
      })),
    };
  }

  /**
   * Turn pasted text into commands: join `\` line continuations, drop prompts
   * and the program name, skip blank and comment lines.
   */
  function normalizePastedCommands(text) {
    const joined = String(text ?? '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]*\\\n\s*/g, ' ');
    return joined
      .split('\n')
      .map(line => {
        let command = line.trim();
        for (const prefix of COMMAND_PREFIXES) command = command.replace(prefix, '');
        return command.trim();
      })
      .filter(line => line && !line.startsWith('#'));
  }

  /**
   * Text pasted into a command that is already being typed is a value. A
   * wrapped sequence or ID (one word per line) is joined without spaces so it
   * stays one argument; other line breaks become spaces.
   */
  function flattenPastedValue(text) {
    const lines = String(text ?? '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);
    return lines.every(line => !/\s/.test(line)) ? lines.join('') : lines.join(' ');
  }

  return {
    flattenPastedValue,
    COMMANDS,
    FLAGS,
    analyse,
    computeSuggestions,
    ghostText,
    parameterHint,
    normalizePastedCommands,
    firstSentence,
  };
});
