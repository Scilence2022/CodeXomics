#!/usr/bin/env node
'use strict';

const fs = require('fs').promises;
const path = require('path');

const { ToolRegistryService } = require('../src/main/tool-registry-service');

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
  if (existingText && isOnlyTimestampChange(existingText, manifestText)) {
    const manifestLabel = path.relative(repoRoot, manifestPath);
    console.log(`Unchanged ${manifestLabel} (only generatedAt differs); not rewriting`);
    return;
  }
  await fs.writeFile(manifestPath, manifestText, 'utf8');

  const manifestLabel = path.relative(repoRoot, manifestPath);
  console.log(`Generated ${manifestLabel}`);
  console.log(`Tools: ${snapshot.counts.tools}; built-in mappings: ${snapshot.counts.builtInTools}`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
