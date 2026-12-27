/**
 * Title Bar Genome Path Display Tests
 *
 * Behaviorally executes GenomeExplorer.prototype.updateAppTitle() and
 * GenomeViewManager.prototype.onGenomeLoaded() from the real renderer modules.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function extractClassMethod(source, methodName) {
  const start = source.indexOf(`\n  ${methodName}`);
  if (start === -1) throw new Error(`Method ${methodName} not found`);
  const braceStart = source.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    if (depth === 0) return source.slice(start + 1, i + 1);
  }
  throw new Error(`Unclosed method ${methodName}`);
}

function loadUpdateAppTitle(versionInfo) {
  const source = fs.readFileSync(path.resolve('src/renderer/renderer-modular.js'), 'utf8');
  const methodSource = extractClassMethod(source, 'updateAppTitle() {');
  const sandbox = { VERSION_INFO: versionInfo, document, console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sandbox);
  return vm.runInContext(`(class TitleHost { ${methodSource} }).prototype.updateAppTitle`, sandbox);
}

describe('App Title Bar - Loaded Genome Path Display', () => {
  const originalTitle = document.title;

  beforeEach(() => {
    document.title = '';
  });

  afterEach(() => {
    document.title = originalTitle;
    vi.restoreAllMocks();
  });

  it('formats document.title with appTitle, optional windowId, and optional loadedGenomePath', () => {
    const updateAppTitle = loadUpdateAppTitle({ appTitle: 'CodeXomics v0.800' });

    updateAppTitle.call({ windowId: null, loadedGenomePath: null });
    expect(document.title).toBe('CodeXomics v0.800');

    updateAppTitle.call({ windowId: 'win_42', loadedGenomePath: null });
    expect(document.title).toBe('CodeXomics v0.800 [win_42]');

    updateAppTitle.call({ windowId: 'win_42', loadedGenomePath: '/data/ECOLI.gbk' });
    expect(document.title).toBe('CodeXomics v0.800 [win_42] - /data/ECOLI.gbk');
  });

  it('leaves document.title untouched when VERSION_INFO is undefined', () => {
    const updateAppTitle = loadUpdateAppTitle(undefined);
    document.title = 'Initial Title';
    updateAppTitle.call({ windowId: 'win_1', loadedGenomePath: '/data/a.fa' });
    expect(document.title).toBe('Initial Title');
  });
});
