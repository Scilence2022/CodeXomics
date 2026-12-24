import fs from 'node:fs';
import path from 'node:path';

import vm from 'node:vm';

const root = path.resolve('src/renderer');

/** Load a renderer entry with its feature scripts in the same order as index.html. */
function rendererFiles(entry, feature) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script defer src="([^"]+\.js)"><\/script>/g)]
    .map(match => match[1])
    .filter(src => src.startsWith(`modules/${feature}/`) || src === entry ||
      (feature === 'llm' && src === 'modules/chat/AgentExecutionSettings.js'));
  if (scripts.length < 2 || scripts.at(-1) !== entry) {
    throw new Error(`Expected ${feature} scripts before ${entry} in index.html`);
  }
  return scripts.map(src => path.join(root, src));
}

export function rendererSource(entry, feature) {
  return rendererFiles(entry, feature)
    .map(filename => fs.readFileSync(filename, 'utf8'))
    .join('\n');
}

export function runRendererScripts(entry, feature, context) {
  for (const filename of rendererFiles(entry, feature)) {
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  }
}
