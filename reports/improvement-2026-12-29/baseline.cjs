'use strict';

// Run after Vitest coverage with the json-summary reporter, in a full Git checkout.
const path = require('node:path');
const fs = require('node:fs/promises');
const { execFileSync } = require('node:child_process');
const Adapter = require('../../src/renderer/modules/DynamicToolsSnapshotAdapter');
const manifest = require('../../tools_registry/generated/tool-registry-manifest.json');
const { validateProjectInput } = require('../../src/shared/project-tool');
const root = path.resolve(__dirname, '../..');
const bytes = item => Buffer.byteLength(JSON.stringify(item));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim().split('\n');

async function measureSchemas() {
  const adapter = new Adapter(manifest, {});
  const native = [...adapter.toolsByName.values()].map(t => adapter.toNativeFunctionTool(t)).filter(Boolean);
  const sizes = native.map(bytes).sort((a, b) => a - b);
  const project = native.find(t => t.function.name === 'manage_project');
  const sample = { action: 'save_sample' };
  let validation = 'accepted';
  try {
    validateProjectInput(sample);
  } catch (error) {
    validation = error.message;
  }
  const prompts = [];
  for (const query of ['列出本项目中的样本', '列出项目文件', 'List project files', 'List samples in this project']) {
    const { nativeTools } = await adapter.generateDynamicSystemPrompt(
      query,
      {},
      { nativeFunctionCalling: true, selectionLimit: 24 }
    );
    prompts.push({
      query,
      count: nativeTools.length,
      totalBytes: bytes(nativeTools),
      projectIndex: nativeTools.findIndex(t => t.function.name === 'manage_project'),
    });
  }
  return {
    count: sizes.length,
    medianBytes: (sizes[Math.floor((sizes.length - 1) / 2)] + sizes[Math.floor(sizes.length / 2)]) / 2,
    maxBytes: sizes.at(-1),
    projectBytes: bytes(project),
    properties: Object.keys(project.function.parameters.properties).length,
    fullDescription: manifest.toolsByName.manage_project.description.length,
    nativeDescription: project.function.description.length,
    lastWords: project.function.description.slice(-35),
    sample,
    genericValid: adapter.validateToolCall('manage_project', sample).valid,
    projectValidation: validation,
    prompts,
  };
}

async function main() {
  const revision = git('rev-parse', process.argv[2] || 'HEAD')[0];
  const coverage = JSON.parse(await fs.readFile(path.join(root, 'coverage/coverage-summary.json'), 'utf8'));
  const touches = new Map();
  for (const hash of git('log', '--first-parent', '-100', '--format=%H', revision)) {
    for (const file of git('diff', '--name-only', hash + '^1', hash, '--', 'src/*.js')) {
      if (file) touches.set(file, (touches.get(file) || 0) + 1);
    }
  }
  const files = [];
  for (const file of git('ls-files', 'src/*.js')) {
    const filename = path.resolve(root, file);
    const lines = (await fs.readFile(filename, 'utf8')).split('\n').length - 1;
    files.push({ file, lines, touches: touches.get(file) || 0, lineCoverage: coverage[filename]?.lines.pct });
  }
  files.sort((a, b) => b.touches - a.touches);
  console.log(
    JSON.stringify(
      {
        revision,
        sourceFiles: files.length,
        lines: files.reduce((n, f) => n + f.lines, 0),
        over2000: files.filter(f => f.lines > 2000).length,
        top: files.slice(0, 12),
        coverage: coverage.total,
        schemas: await measureSchemas(),
      },
      null,
      2
    )
  );
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
