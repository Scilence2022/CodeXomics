// @vitest-environment node
/**
 * Electron & Renderer Security Architecture Invariants
 *
 * Consolidates negative security guards across the entire main process,
 * renderer process, preload script, and standalone JSON viewer.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function collectJsFiles(dir, excludeSegments = []) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    const rel = path.relative(ROOT, fullPath).replace(/\\/g, '/');
    if (excludeSegments.some(seg => rel.includes(seg))) continue;
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(fullPath, excludeSegments));
    } else if (entry.name.endsWith('.js')) {
      results.push({ fullPath, rel });
    }
  }
  return results;
}

/**
 * Strip JS line/block comments while preserving string literals so security
 * checks do not falsely match comments or miss uncommented code.
 */
function stripComments(source) {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inSingle) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }
    if (inTemplate) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '`') inTemplate = false;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    out += ch;
    i++;
  }
  return out;
}

const RENDERER_NODE_REQUIRE_ALLOWLIST = new Set([
  // Guarded Electron webUtils.getPathForFile lookup for drag-and-drop paths.
  'src/renderer/renderer-modular.js',
  // Guarded Node diagnostic fallback when reading local BAM header magic bytes.
  'src/renderer/modules/BamReader.js',
  // Guarded Node / unit-test fallback inside _readSequenceFileText().
  'src/renderer/modules/cloning/CloningArtifactStore.js',
]);

describe('Main-Process Electron Security Configuration', () => {
  const mainFiles = [
    { fullPath: path.join(ROOT, 'src/main.js'), rel: 'src/main.js' },
    ...collectJsFiles(path.join(ROOT, 'src/main')),
  ];

  const forbiddenPatterns = [
    /nodeIntegration\s*:\s*true/g,
    /contextIsolation\s*:\s*false/g,
    /webSecurity\s*:\s*false/g,
    /enableRemoteModule\s*:\s*true/g,
    /allowRunningInsecureContent\s*:\s*true/g,
  ];

  it('forbids insecure webPreferences flags across all src/main files', () => {
    const violations = [];
    for (const file of mainFiles) {
      const code = stripComments(fs.readFileSync(file.fullPath, 'utf8'));
      for (const pattern of forbiddenPatterns) {
        pattern.lastIndex = 0;
        const match = code.match(pattern);
        if (match) violations.push(`${file.rel}: ${match.join(', ')}`);
      }
    }
    expect(violations).toEqual([]);
  });
});

describe('Renderer Node/Electron API Boundary', () => {
  const rendererFiles = collectJsFiles(path.join(ROOT, 'src/renderer'), ['/vendor/']);

  it('forbids window.require() across all renderer scripts', () => {
    const violations = [];
    for (const file of rendererFiles) {
      const code = stripComments(fs.readFileSync(file.fullPath, 'utf8'));
      if (/\bwindow\.require\s*\(/.test(code)) {
        violations.push(file.rel);
      }
    }
    expect(violations).toEqual([]);
  });

  it('forbids direct require() of Node/Electron builtins outside the explicit allowlist', () => {
    const pattern = /\brequire\s*\(\s*['"](?:node:)?(?:fs|path|os|child_process|electron)['"]\s*\)/g;
    const violations = [];
    for (const file of rendererFiles) {
      if (RENDERER_NODE_REQUIRE_ALLOWLIST.has(file.rel)) continue;
      const code = stripComments(fs.readFileSync(file.fullPath, 'utf8'));
      const matches = code.match(pattern);
      if (matches) violations.push(`${file.rel}: ${matches.join(', ')}`);
    }
    expect(violations).toEqual([]);
  });
});

describe('Preload Script Hardening', () => {
  const preloadCode = stripComments(fs.readFileSync(path.join(ROOT, 'src/preload.js'), 'utf8'));

  it('uses contextBridge.exposeInMainWorld and avoids eval/dangerous Node APIs', () => {
    expect(preloadCode).toContain('contextBridge.exposeInMainWorld');
    expect(preloadCode).not.toMatch(/\beval\s*\(/);
    expect(preloadCode).not.toContain('child_process');
    expect(preloadCode).not.toContain('fs.');
    expect(preloadCode).not.toContain('process.exit');
    expect(preloadCode).not.toContain('net.connect');
    expect(preloadCode).not.toContain('net.createServer');
  });
});

describe('Standalone JSON Viewer Security Hardening', () => {
  const viewerHtml = fs.readFileSync(path.join(ROOT, 'src/json-viewer.html'), 'utf8');
  const viewerPreload = stripComments(fs.readFileSync(path.join(ROOT, 'src/json-viewer-preload.js'), 'utf8'));
  const viewerScript = stripComments(fs.readFileSync(path.join(ROOT, 'src/json-viewer.js'), 'utf8'));

  it('enforces local-only CSP with no external URLs', () => {
    expect(viewerHtml).toContain("default-src 'none'");
    expect(viewerHtml).toContain("script-src 'self'");
    expect(viewerHtml).toContain("connect-src 'none'");
    expect(viewerHtml).not.toMatch(/https?:\/\//i);
  });

  it('keeps json-viewer preload one-way without invoke/send', () => {
    expect(viewerPreload).not.toMatch(/ipcRenderer\.(?:invoke|send|sendSync)\b/);
  });

  it('avoids raw HTML sinks, eval, and network fetches in json-viewer.js', () => {
    expect(viewerScript).not.toMatch(/\.innerHTML\s*=/);
    expect(viewerScript).not.toContain('insertAdjacentHTML');
    expect(viewerScript).not.toMatch(/\beval\s*\(/);
    expect(viewerScript).not.toMatch(/\bfetch\s*\(/);
  });
});
