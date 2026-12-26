#!/usr/bin/env node
'use strict';

const fs = require('fs').promises;
const path = require('path');

const { ToolRegistryService } = require('../src/main/tool-registry-service');

// Legacy compatibility constants preserved for existing tests and callers.
// Canonical tools are generated automatically from tools_registry/ YAML files.
const LEGACY_TOOL_NAMES = Object.freeze([
  'add_annotation',
  'add_track',
  'add_variant',
  'advanced_blast_search',
  'amino_acid_composition',
  'analyze_codon_usage',
  'batch_blast_search',
  'calculate_gc_content',
  'calculate_melting_temp',
  'check_genomics_environment',
  'compare_regions',
  'export_region_features',
  'find_gene',
  'find_orfs',
  'find_similar_sequences',
  'get_blast_databases',
  'get_current_region',
  'get_current_region_details',
  'get_downstream_region',
  'get_file_info',
  'get_multiple_coding_sequences',
  'get_pdb_details',
  'get_selected_gene',
  'get_sequence_selection',
  'get_upstream_region',
  'merge_annotations',
  'navigate_to',
  'predict_rbs',
  'predict_terminator',
  'render_protein_structure_results',
  'scroll_left',
  'scroll_right',
  'search_by_position',
  'search_intergenic_regions',
  'search_motif',
  'toggle_annotation_track',
]);

function toConstKey(name) {
  return String(name)
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

function renderToolNamesSource(snapshot) {
  const byCategory = new Map();
  const canonicalNames = new Set();
  for (const tool of snapshot.tools || []) {
    if (!tool || !tool.name) continue;
    canonicalNames.add(tool.name);
    const cat = String(tool.category || 'uncategorized').toUpperCase();
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat).push(tool.name);
  }

  const lines = [
    '/**',
    ' * ToolNames - Auto-generated registry of canonical tool name constants.',
    ' *',
    ' * DO NOT EDIT BY HAND. Run `npm run tool-registry:generate` after adding or',
    ' * renaming YAML definitions under tools_registry/.',
    ' */',
    '',
    '// eslint-disable-next-line no-unused-vars',
    'const TOOL_NAMES = {',
  ];

  for (const cat of [...byCategory.keys()].sort()) {
    const names = [...new Set(byCategory.get(cat))].sort();
    lines.push(`  ${cat}: {`);
    for (const name of names) {
      lines.push(`    ${toConstKey(name)}: '${name}',`);
    }
    lines.push('  },');
    lines.push('');
  }

  const legacyOnly = LEGACY_TOOL_NAMES.filter(name => !canonicalNames.has(name)).sort();
  if (legacyOnly.length > 0) {
    lines.push('  // Legacy compatibility names retained for historical callers/tests');
    lines.push('  LEGACY: {');
    for (const name of legacyOnly) {
      lines.push(`    ${toConstKey(name)}: '${name}',`);
    }
    lines.push('  },');
  }

  lines.push('};');
  lines.push('');
  return lines.join('\n');
}

// Two runs over an unchanged registry differ only by the wall-clock generatedAt
// stamp. Skipping the rewrite in that case keeps builds and CI from churning
// the committed manifest, which blocks git pull with date-only local changes.
function isOnlyTimestampChange(existingText, nextText) {
  try {
    const strip = text => {
      const parsed = JSON.parse(text);
      delete parsed.generatedAt;
      return JSON.stringify(parsed);
    };
    return strip(existingText) === strip(nextText);
  } catch {
    return false;
  }
}

async function main() {
  const repoRoot = path.resolve(__dirname, '..');
  const registryRoot = path.join(repoRoot, 'tools_registry');
  const manifestPath = path.join(registryRoot, 'generated', 'tool-registry-manifest.json');

  const service = new ToolRegistryService({
    registryRoot,
    userRegistryRoot: null,
    generatedManifestPath: manifestPath,
    cacheTtlMs: 1,
  });

  const snapshot = await service.getSnapshot({ force: true });
  if (!snapshot.success || !Array.isArray(snapshot.tools) || snapshot.tools.length === 0) {
    throw new Error(`Cannot generate tool registry manifest: ${JSON.stringify(snapshot.diagnostics || [])}`);
  }

  const manifestText = `${JSON.stringify(snapshot, null, 2)}\n`;
  const existingText = await fs.readFile(manifestPath, 'utf8').catch(() => null);

  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  const manifestLabel = path.relative(repoRoot, manifestPath);
  if (existingText && isOnlyTimestampChange(existingText, manifestText)) {
    console.log(`Unchanged ${manifestLabel} (only generatedAt differs); not rewriting`);
  } else {
    await fs.writeFile(manifestPath, manifestText, 'utf8');
    console.log(`Generated ${manifestLabel}`);
    console.log(`Tools: ${snapshot.counts.tools}; built-in mappings: ${snapshot.counts.builtInTools}`);
  }

  const { surfaceInventory } = require('./tool-surface-inventory');
  const inventory = await surfaceInventory(snapshot);
  const inventoryPath = path.join(registryRoot, 'generated', 'tool-surfaces.json');
  const rendered = JSON.stringify(inventory, null, 2) + '\n';
  if ((await fs.readFile(inventoryPath, 'utf8').catch(() => null)) !== rendered) {
    await fs.writeFile(inventoryPath, rendered, 'utf8');
  }
  console.log('Surface inventory', inventory.counts);

  const toolNamesPath = path.join(repoRoot, 'src', 'renderer', 'modules', 'chat', 'constants', 'ToolNames.js');
  const toolNamesText = renderToolNamesSource(snapshot);
  const existingToolNames = await fs.readFile(toolNamesPath, 'utf8').catch(() => null);
  const toolNamesLabel = path.relative(repoRoot, toolNamesPath);
  if (existingToolNames === toolNamesText) {
    console.log(`Unchanged ${toolNamesLabel}; not rewriting`);
  } else {
    await fs.writeFile(toolNamesPath, toolNamesText, 'utf8');
    console.log(`Generated ${toolNamesLabel}`);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
