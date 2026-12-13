import fs from 'node:fs';
import path from 'node:path';

// Include only registration modules actually imported by the main entry.
export function readIpcSource(entry = path.resolve('src/main/ipc-handlers.js')) {
  const main = fs.readFileSync(entry, 'utf8');
  const modules = [...main.matchAll(/require\('\.\/(ipc-[\w-]+)'\)/g)];
  return [
    main,
    ...modules.map(([, name]) => fs.readFileSync(path.join(path.dirname(entry), name + '.js'), 'utf8')),
  ].join('\n');
}
