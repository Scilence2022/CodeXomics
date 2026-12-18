/**
 * Locale Loading Integration Tests
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import I18nManager from '../../src/renderer/modules/I18nManager.js';

const LOCALES_PATH = path.join(process.cwd(), 'src', 'locales');

describe('Locale Loading Integration', () => {
  const languages = fs
    .readdirSync(LOCALES_PATH, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .map(e => e.name);

  it('should have at least 2 language directories', () => {
    expect(languages.length).toBeGreaterThanOrEqual(2);
  });

  it('should have en and zh-CN languages', () => {
    expect(languages).toContain('en');
    expect(languages).toContain('zh-CN');
  });

  it('each language should have required namespace files', () => {
    const requiredNamespaces = ['common', 'menu', 'notifications', 'dialogs'];
    for (const lang of languages) {
      for (const ns of requiredNamespaces) {
        const filePath = path.join(LOCALES_PATH, lang, `${ns}.json`);
        expect(fs.existsSync(filePath), `${lang}/${ns}.json should exist`).toBe(true);
      }
    }
  });

  it('all locale JSON files should be valid JSON', () => {
    for (const lang of languages) {
      const langPath = path.join(LOCALES_PATH, lang);
      const files = fs.readdirSync(langPath).filter(f => f.endsWith('.json'));
      for (const file of files) {
        const filePath = path.join(langPath, file);
        const content = fs.readFileSync(filePath, 'utf-8');
        expect(() => JSON.parse(content), `${lang}/${file} should be valid JSON`).not.toThrow();
      }
    }
  });

  it('en and zh-CN should have the same namespace keys', () => {
    const enFiles = fs
      .readdirSync(path.join(LOCALES_PATH, 'en'))
      .filter(f => f.endsWith('.json'))
      .map(f => f.replace('.json', ''))
      .sort();

    const zhFiles = fs
      .readdirSync(path.join(LOCALES_PATH, 'zh-CN'))
      .filter(f => f.endsWith('.json'))
      .map(f => f.replace('.json', ''))
      .sort();

    expect(enFiles).toEqual(zhFiles);
  });

  it('common.json should have essential translation keys', () => {
    const enCommon = JSON.parse(fs.readFileSync(path.join(LOCALES_PATH, 'en', 'common.json'), 'utf-8'));
    // Verify common.json has expected structure
    expect(enCommon).toHaveProperty('app');
    expect(enCommon.app).toHaveProperty('name');
    expect(enCommon).toHaveProperty('buttons');
    expect(enCommon.buttons).toHaveProperty('save');
  });

  it('ships both translations for every translation marker in the genome window', () => {
    const markup = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf8');
    const keys = new Set(
      Array.from(
        markup.matchAll(/\bdata-i18n(?:-(?:placeholder|title|aria-label|tooltip))?="([^"]+)"/g),
        match => match[1]
      )
    );
    for (const language of ['en', 'zh-CN']) {
      const catalogs = new Map();
      for (const key of keys) {
        const [namespace, keyPath] = key.includes(':') ? key.split(':') : ['common', key];
        if (!catalogs.has(namespace)) {
          catalogs.set(namespace, JSON.parse(fs.readFileSync(path.join(LOCALES_PATH, language, `${namespace}.json`))));
        }
        const value = keyPath.split('.').reduce((entry, segment) => entry?.[segment], catalogs.get(namespace));
        expect(typeof value === 'string' && value.trim().length > 0, `${language}: ${key}`).toBe(true);
      }
    }
  });

  it('localizes both states of the workspace DevTools button as its label changes', async () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'src/renderer/workspace-host.html'), 'utf8');
    const button = new DOMParser().parseFromString(html, 'text/html').getElementById('workspaceDevToolsToggleButton');
    const i18n = new I18nManager();
    i18n.catalog = { ui: JSON.parse(fs.readFileSync(path.join(LOCALES_PATH, 'zh-CN', 'ui.json'), 'utf8')) };
    i18n.observeDOM(button);
    try {
      expect(button.ariaLabel).toBe('打开开发者工具');
      button.ariaLabel = 'Close Developer Tools';
      await Promise.resolve();
      expect(button.ariaLabel).toBe('关闭开发者工具');
      button.ariaLabel = 'Open Developer Tools';
      await Promise.resolve();
      expect(button.ariaLabel).toBe('打开开发者工具');
    } finally {
      i18n.disconnect();
    }
  });

  it('boots localization in each bundled tool window and backs its copy markers with reviewed strings', () => {
    const src = path.join(process.cwd(), 'src');
    const htmlFiles = directory =>
      fs
        .readdirSync(directory)
        .filter(file => file.endsWith('.html'))
        .map(file => path.join(directory, file));
    const files = [
      ...htmlFiles(src),
      ...htmlFiles(path.join(src, 'bioinformatics-tools')),
      path.join(src, 'renderer', 'workspace-host.html'),
      path.join(src, 'renderer', 'updates.html'),
    ];
    const { messages } = JSON.parse(fs.readFileSync(path.join(LOCALES_PATH, 'zh-CN', 'ui.json'), 'utf8'));
    const hasTranslation = source => Object.hasOwn(messages, String(source).trim().replace(/\s+/g, ' '));

    for (const file of files) {
      const markup = new DOMParser().parseFromString(fs.readFileSync(file, 'utf8'), 'text/html');
      const script = markup.querySelector('script[data-i18n-standalone]');
      expect(script, file).not.toBeNull();
      expect(fs.existsSync(path.resolve(path.dirname(file), script.getAttribute('src'))), file).toBe(true);
      for (const element of markup.querySelectorAll('[data-i18n-copy]')) {
        const text = Array.from(element.childNodes).filter(node => node.nodeType === Node.TEXT_NODE);
        expect(
          text.some(node => hasTranslation(node.textContent)),
          `${file}: ${element.outerHTML}`
        ).toBe(true);
        if (element.tagName === 'OPTION') expect(element.hasAttribute('value'), element.outerHTML).toBe(true);
      }
      for (const element of markup.querySelectorAll('[data-i18n-copy-attrs]')) {
        for (const attr of element.getAttribute('data-i18n-copy-attrs').split(' ')) {
          expect(hasTranslation(element.getAttribute(attr)), `${file}: ${element.outerHTML}`).toBe(true);
        }
      }
    }
  });
});
