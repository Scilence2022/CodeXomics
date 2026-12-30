import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FileManager = require('../../src/renderer/modules/FileManager.js');

describe('File Information sidebar local path', () => {
  let manager;
  const panel = () => document.getElementById('fileInfo');
  const value = () => panel().querySelector('.file-path');
  const record = (path, metadataPath) => ({
    path,
    info: { name: 'document.txt', size: 2048, extension: '.txt', path: metadataPath },
  });

  beforeEach(() => {
    document.body.innerHTML = '<div id="fileInfo" class="file-info" data-selectable-text></div>';
    vi.stubGlobal('ipcRenderer', { invoke: vi.fn() });
    vi.stubGlobal('i18nManager', { bindMessage: vi.fn(), updateDOM: vi.fn() });
    manager = new FileManager({ currentSequence: {} });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows the detailed local metadata path without querying the filesystem', () => {
    const fullPath = '/Users/test/Documents/Project files/' + 'longdirectory'.repeat(20) + '/document.txt';
    manager.currentFile = record('document.txt', fullPath);
    manager.updateFileInfo();

    expect(value().textContent).toBe(fullPath);
    expect(panel().textContent).toContain('Name: document.txt');
    expect(panel().textContent).toContain('Size: 2.00 KB');
    expect(panel().textContent).toContain('File Path:');
    expect(window.i18nManager.bindMessage).toHaveBeenCalledWith(expect.any(HTMLElement), 'File Path:');
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();
  });

  it.each([
    String.raw`C:\Users\test\Documents\Project files` + '\\' + 'longdirectory'.repeat(20) + '\\document.txt',
    String.raw`\\server\share\Project files\document.txt`,
  ])('keeps absolute Windows paths intact: %s', path => {
    manager.currentFile = record(path, undefined);
    manager.updateFileInfo();
    expect(value().textContent).toBe(path);
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();
  });

  it('uses inert text and replaces the previous path when updating the panel', () => {
    const first = '/tmp/<img src=x onerror=alert(1)>/document.txt';
    manager.currentFile = record(first, undefined);
    manager.updateFileInfo();
    expect(value().textContent).toBe(first);
    expect(value().querySelector('img')).toBeNull();
    expect(value().childNodes).toHaveLength(1);
    expect(value().firstChild.nodeType).toBe(Node.TEXT_NODE);

    manager.currentFile = record('/tmp/other document.txt', undefined);
    manager.updateFileInfo();
    expect(panel().querySelectorAll('.file-path')).toHaveLength(1);
    expect(value().textContent).toBe('/tmp/other document.txt');
    expect(panel().textContent).not.toContain(first);
  });

  it.each([
    [undefined, undefined],
    ['document.txt', 'folder/document.txt'],
    ['https://example.test/document.txt', 'file:///tmp/document.txt'],
    ['C:document.txt', undefined],
  ])('does not invent an absolute path for absent or nonlocal metadata', (path, metadataPath) => {
    manager.currentFile = record(path, metadataPath);
    manager.updateFileInfo();
    expect(value().textContent).toBe('Not available');
    expect(window.i18nManager.bindMessage).toHaveBeenCalledWith(value(), 'Not available');
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();
  });

  it('clears the path when there is no current file', () => {
    manager.currentFile = record('/tmp/document.txt', undefined);
    manager.updateFileInfo();
    manager.currentFile = null;
    manager.updateFileInfo();
    expect(value()).toBeNull();
    expect(panel().textContent).toBe('No file loaded');
  });

  it('offers keyboard-accessible expand/collapse and copy controls for long file paths', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const fullPath = '/Users/test/Documents/Project files/' + 'longdirectory'.repeat(8) + '/document.txt';
    manager.currentFile = record('document.txt', fullPath);
    manager.updateFileInfo();

    expect(value().classList.contains('is-clamped')).toBe(true);
    const buttons = Array.from(panel().querySelectorAll('.file-path-btn'));
    expect(buttons).toHaveLength(2);
    const [expandBtn, copyBtn] = buttons;

    expect(expandBtn.getAttribute('aria-expanded')).toBe('false');
    expandBtn.click();
    expect(value().classList.contains('is-clamped')).toBe(false);
    expect(expandBtn.getAttribute('aria-expanded')).toBe('true');

    copyBtn.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(fullPath);
  });
});
