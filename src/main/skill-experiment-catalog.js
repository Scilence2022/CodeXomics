'use strict';

const { lexer } = require('marked');
const { isSafeProtocolId } = require('../shared/protocol-schema');

// Only top-level headings count. A heading in a code sample or blockquote
// must never change which experiment owns a reference.
function section(tokens, depth, title) {
  const matches = tokens.filter(t => t.type === 'heading' && t.depth === depth && t.text === title);
  if (matches.length > 1) throw new Error(`Duplicate section: ${title}`);
  if (!matches.length) return null;
  const start = tokens.indexOf(matches[0]) + 1;
  const rest = tokens.slice(start);
  const end = rest.findIndex(t => t.type === 'heading' && t.depth <= depth);
  return end < 0 ? rest : rest.slice(0, end);
}

function references(tokens, inherited) {
  if (!tokens) return [];
  const tables = tokens.filter(t => t.type === 'table');
  const table = tables[0];
  if (tables.length !== 1 || !['Protocol ID', 'Version', 'Source'].every((name, i) => table.header[i]?.text === name)) {
    throw new Error('Expected one Protocol references table with Protocol ID, Version and Source');
  }
  const records = [];
  for (const row of table.rows) {
    const [id, version, source] = row.map(cell => cell.text.trim());
    if (!id && !version && !source) continue;
    if (!isSafeProtocolId(id) || !version || version.length > 80 || !['builtin', 'user'].includes(source)) {
      throw new Error('Invalid protocol reference. Check the ID, version and source.');
    }
    records.push({ id, version, source, inherited });
  }
  return records;
}

// Project catalog metadata only. Never return Markdown fragments, notes or
// workflow fields, even if the same document contains a native step plan.
function readExperimentCatalog(body, skill, experimentId, isSafeId) {
  const tokens = lexer(body);
  const entries = section(tokens, 2, 'Experiments');
  if (!entries) throw new Error('Missing Experiments section');
  const index = new Map();
  let current;
  let inHeader = false;
  for (const token of entries) {
    if (token.type === 'heading' && token.depth === 3) {
      if (current && !current.id) throw new Error('Missing Experiment ID');
      if (!token.text.trim()) throw new Error('Missing experiment title');
      current = { id: '', title: token.text.trim(), tokens: [] };
      inHeader = true;
      continue;
    }
    if (!current) continue;
    if (token.type === 'heading') inHeader = false;
    if (inHeader && token.type === 'list') {
      for (const item of token.items) {
        const match = /^Experiment ID:[ \t]*([^\r\n]*)/.exec(item.text);
        if (!match) continue;
        const id = match[1].trim();
        if (!isSafeId(id) || current.id || index.has(id)) throw new Error('Invalid or duplicate Experiment ID');
        current.id = id;
        index.set(id, current);
      }
    }
    if (current.id === experimentId) current.tokens.push(token);
  }
  if (current && !current.id) throw new Error('Missing Experiment ID');
  if (experimentId === undefined) {
    return { experiments: Array.from(index.values(), ({ id, title }) => ({ id, title })) };
  }

  const entry = index.get(experimentId);
  if (!entry) throw new Error(`Unknown experiment ID: ${experimentId}`);
  const shared = section(tokens, 2, 'Shared information') || [];
  const defaults = references(section(shared, 3, 'Protocol references'), true);
  const local = references(section(entry.tokens, 4, 'Protocol references'), false);
  const overrides = new Set(local.map(ref => ref.id));
  return {
    experiment: {
      id: entry.id,
      title: entry.title,
      category: skill.category,
      tags: skill.tags,
      skill_version: skill.version,
      protocol_references: [...defaults.filter(ref => !overrides.has(ref.id)), ...local],
    },
  };
}

module.exports = { readExperimentCatalog };
