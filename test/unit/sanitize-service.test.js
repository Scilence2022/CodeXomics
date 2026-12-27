/**
 * SanitizeService Unit Tests
 *
 * Exercises the real SanitizeService module with real DOMPurify in jsdom,
 * plus the createFallbackSanitizer() code path when DOMPurify is unavailable.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SANITIZE_PATH = path.resolve('src/renderer/modules/security/SanitizeService.js');
const createDOMPurify = require('dompurify');

function loadRealSanitizeService() {
  const purify = typeof createDOMPurify === 'function' ? createDOMPurify(window) : createDOMPurify;
  window.DOMPurify = purify;
  delete require.cache[require.resolve(SANITIZE_PATH)];
  const mod = require(SANITIZE_PATH);
  return mod.SanitizeService ? new mod.SanitizeService() : mod;
}

function loadFallbackSanitizeService() {
  const source = fs.readFileSync(SANITIZE_PATH, 'utf8');
  const localWindow = {};
  const sandbox = {
    window: localWindow,
    document,
    console: { log() {}, warn() {}, error() {}, info() {} },
    module: { exports: {} },
    require: () => {
      throw new Error('DOMPurify unavailable in test sandbox');
    },
  };
  sandbox.exports = sandbox.module.exports;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: SANITIZE_PATH });
  return new sandbox.module.exports.SanitizeService();
}

describe('SanitizeService (real DOMPurify)', () => {
  let service;
  let originalDOMPurify;
  let originalSanitizeService;

  beforeEach(() => {
    originalDOMPurify = window.DOMPurify;
    originalSanitizeService = window.SanitizeService;
    service = loadRealSanitizeService();
  });

  afterEach(() => {
    if (originalDOMPurify === undefined) delete window.DOMPurify;
    else window.DOMPurify = originalDOMPurify;
    if (originalSanitizeService === undefined) delete window.SanitizeService;
    else window.SanitizeService = originalSanitizeService;
    vi.restoreAllMocks();
  });

  describe('non-string input handling', () => {
    it.each([null, undefined, 123, {}, []])('returns empty string for %j across sanitize methods', value => {
      expect(service.sanitize(value)).toBe('');
      expect(service.sanitizeMarkdown(value)).toBe('');
      expect(service.sanitizeChatActivity(value)).toBe('');
      expect(service.sanitizeForGenomeBrowser(value)).toBe('');
      expect(service.stripHtml(value)).toBe('');
      expect(service.isUnsafe(value)).toBe(false);
    });
  });

  describe('sanitize()', () => {
    it('strips scripts, event handlers, javascript URLs, iframes, and style tags', () => {
      const dirty = [
        '<script>alert(1)</script>',
        '<img src="x" onerror="alert(1)">',
        '<svg onload="alert(1)"></svg>',
        '<a href="javascript:alert(1)">click</a>',
        '<iframe src="https://evil.example"></iframe>',
        '<style>body{display:none}</style>',
        '<p>safe</p>',
      ].join('');

      const clean = service.sanitize(dirty);
      expect(clean).toContain('<p>safe</p>');
      expect(clean).not.toMatch(/<script/i);
      expect(clean).not.toMatch(/onerror/i);
      expect(clean).not.toMatch(/onload/i);
      expect(clean).not.toMatch(/javascript:/i);
      expect(clean).not.toMatch(/<iframe/i);
      expect(clean).not.toMatch(/<style/i);
    });

    it('preserves safe structural markup and data attributes', () => {
      const html = '<div class="card" data-id="g1"><strong>lacZ</strong><p>desc</p></div>';
      const clean = service.sanitize(html);
      expect(clean).toContain('data-id="g1"');
      expect(clean).toContain('<strong>lacZ</strong>');
    });
  });

  describe('sanitizeMarkdown()', () => {
    it('allows markdown tags including del/ins and strips dangerous vectors', () => {
      const dirty = '<h1>Title</h1><del>old</del><ins>new</ins><a href="https://example.com" target="_blank">ok</a><img src=x onerror=alert(1)>';
      const clean = service.sanitizeMarkdown(dirty);
      expect(clean).toContain('<h1>Title</h1>');
      expect(clean).toContain('<del>old</del>');
      expect(clean).toContain('<ins>new</ins>');
      expect(clean).toContain('target="_blank"');
      expect(clean).not.toMatch(/onerror/i);
    });
  });

  describe('sanitizeChatActivity()', () => {
    it('keeps expandable details/code blocks and strips links, images, scripts, and data-* attrs', () => {
      const dirty =
        '<details open><summary>Round 1</summary><pre><code>ok</code></pre>' +
        '<div data-secret="1" onclick="alert(1)">x</div><a href="https://evil.example">link</a>' +
        '<img src="x" onerror="alert(1)"><script>bad()</script></details>';
      const clean = service.sanitizeChatActivity(dirty);
      expect(clean).toContain('<details open="">');
      expect(clean).toContain('<summary>Round 1</summary>');
      expect(clean).toContain('<pre><code>ok</code></pre>');
      expect(clean).not.toContain('data-secret');
      expect(clean).not.toMatch(/onclick/i);
      expect(clean).not.toMatch(/<a\b/i);
      expect(clean).not.toMatch(/<img\b/i);
      expect(clean).not.toMatch(/<script\b/i);
    });
  });

  describe('sanitizeForGenomeBrowser()', () => {
    it('keeps basic inline formatting and strips block/dangerous tags', () => {
      const dirty = '<div class="wrap"><b>gene</b> <span class="lbl">b0001</span><script>x()</script><img src=x onerror=y()></div>';
      const clean = service.sanitizeForGenomeBrowser(dirty);
      expect(clean).toContain('<b>gene</b>');
      expect(clean).toContain('<span class="lbl">b0001</span>');
      expect(clean).not.toMatch(/<div\b/i);
      expect(clean).not.toMatch(/<script\b/i);
      expect(clean).not.toMatch(/<img\b/i);
    });
  });

  describe('safeSetInnerHTML()', () => {
    it('handles null element and non-string input safely', () => {
      expect(service.safeSetInnerHTML(null, '<p>test</p>')).toBeNull();
      const el = document.createElement('div');
      el.textContent = 'existing';
      expect(service.safeSetInnerHTML(el, 123)).toBe(el);
      expect(el.textContent).toBe('existing');
    });

    it('sanitizes content for default, markdown, and genome modes', () => {
      const el = document.createElement('div');
      service.safeSetInnerHTML(el, '<p>ok</p><script>bad()</script>');
      expect(el.querySelector('script')).toBeNull();
      expect(el.querySelector('p').textContent).toBe('ok');

      service.safeSetInnerHTML(el, '<h2>h</h2><img src=x onerror=alert(1)>', 'markdown');
      expect(el.querySelector('h2').textContent).toBe('h');
      expect(el.querySelector('img').getAttribute('onerror')).toBeNull();

      service.safeSetInnerHTML(el, '<div><b>g</b><iframe src="x"></iframe></div>', 'genome');
      expect(el.querySelector('iframe')).toBeNull();
      expect(el.querySelector('div')).toBeNull();
      expect(el.querySelector('b').textContent).toBe('g');
    });

    it('honors ALLOWED_TAGS without USE_PROFILES warnings and forbids <form> elements', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const formClean = service.sanitize('<form action="https://evil.example"><p>keep</p></form>');
      expect(formClean).not.toMatch(/<form\b/i);
      expect(formClean).toContain('<p>keep</p>');
      service.sanitizeMarkdown('**bold** <form><input type="text"></form>');
      const allLogs = [...warnSpy.mock.calls, ...errorSpy.mock.calls].flat().join(' ');
      expect(allLogs).not.toMatch(/USE_PROFILES/i);
    });
  });

  describe('stripHtml()', () => {
    it('strips all HTML tags and leaves plain text', () => {
      expect(service.stripHtml('<p>Hello <b>world</b><script>alert(1)</script></p>')).toBe('Hello world');
    });
  });

  describe('isUnsafe()', () => {
    it('returns true when XSS payloads are modified by sanitization', () => {
      expect(service.isUnsafe('<script>alert(1)</script>hello')).toBe(true);
      expect(service.isUnsafe('<img src="x" onerror="alert(1)">')).toBe(true);
      expect(service.isUnsafe('plain text')).toBe(false);
    });
  });

  describe('fallback sanitizer (when DOMPurify is unavailable)', () => {
    it('strips dangerous tags, event handlers, javascript: and data: URLs, and handles stripHtml', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const fallback = loadFallbackSanitizeService();
      const dirty =
        '<p onclick="evil()">ok</p><a href="javascript:alert(1)">bad</a>' +
        '<img src="data:text/html,<script>1</script>"><script>alert(1)</script>' +
        '<iframe src="https://evil.example"></iframe>';
      const clean = fallback.sanitize(dirty);
      expect(clean).toContain('<p>ok</p>');
      expect(clean).not.toMatch(/onclick/i);
      expect(clean).not.toMatch(/javascript:/i);
      expect(clean).not.toMatch(/data:/i);
      expect(clean).not.toMatch(/<script/i);
      expect(clean).not.toMatch(/<iframe/i);
      expect(fallback.stripHtml('<b>hello & "world"</b>')).toBe('hello &amp; &quot;world&quot;');
    });
  });
});
