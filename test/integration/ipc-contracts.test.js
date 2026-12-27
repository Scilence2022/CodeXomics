// @vitest-environment node
/**
 * IPC Contract Integrity Tests
 *
 * Ensures every ipcRenderer.invoke() and ipcRenderer.send() channel in
 * src/preload.js has a matching registration in the main process.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PRELOAD_JS = path.join(ROOT, 'src/preload.js');

function collectJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(fullPath));
    } else if (entry.name.endsWith('.js')) {
      results.push(fullPath);
    }
  }
  return results;
}

function readAllMainIpcSources() {
  const files = [
    path.join(ROOT, 'src/main.js'),
    path.join(ROOT, 'src/i18n/i18n-main.js'),
    ...collectJsFiles(path.join(ROOT, 'src/main')),
  ];
  return files.map(file => fs.readFileSync(file, 'utf8')).join('\n');
}

describe('IPC Contracts (preload -> main)', () => {
  it('registers a handler in main for every preload ipcRenderer.invoke() channel', () => {
    const preloadContent = fs.readFileSync(PRELOAD_JS, 'utf8');
    const mainContent = readAllMainIpcSources();

    const invokeChannels = new Set();
    for (const match of preloadContent.matchAll(/ipcRenderer\.invoke\(\s*['"]([^'"]+)['"]/g)) {
      invokeChannels.add(match[1]);
    }

    expect(invokeChannels.size).toBeGreaterThan(50);

    const missing = [...invokeChannels]
      .filter(ch => !mainContent.includes(`'${ch}'`) && !mainContent.includes(`"${ch}"`))
      .sort();

    expect(missing).toEqual([]);
  });

  it('registers a listener in main for known preload ipcRenderer.send() channels', () => {
    const preloadContent = fs.readFileSync(PRELOAD_JS, 'utf8');
    const mainContent = readAllMainIpcSources();

    const sendChannels = new Set();
    for (const match of preloadContent.matchAll(/ipcRenderer\.send\(\s*['"]([^'"]+)['"]/g)) {
      sendChannels.add(match[1]);
    }

    const missing = [...sendChannels]
      .filter(ch => !mainContent.includes(`'${ch}'`) && !mainContent.includes(`"${ch}"`))
      .sort();

    expect(missing).toEqual([]);
  });
});
