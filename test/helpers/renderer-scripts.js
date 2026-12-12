import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('src/renderer');

/** Load a renderer entry with its feature scripts in the same order as index.html. */
export function rendererSource(entry, feature) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script defer src="([^"]+\.js)"><\/script>/g)]
    .map(match => match[1])
    .filter(src => src.startsWith(`modules/${feature}/`) || src === entry);
  if (scripts.length < 2 || scripts.at(-1) !== entry) {
    throw new Error(`Expected ${feature} scripts before ${entry} in index.html`);
  }
  return scripts.map(src => fs.readFileSync(path.join(root, src), 'utf8')).join('\n');
}
