import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import GeneLinks from '../../src/renderer/modules/browser/GeneLinks.js';
import { loadScript } from '../helpers/load-script';

const require = createRequire(import.meta.url);

function setupGenomeView(loadURL) {
  const nativeWindow = {};
  const view = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getNativeWindow: () => nativeWindow,
    webContents: Object.assign(new EventEmitter(), {
      isLoading: () => true,
      executeJavaScript: vi.fn().mockResolvedValue({}),
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    }),
  });
  const readers = [];
  const createReader = () => {
    const reader = {
      webContents: Object.assign(new EventEmitter(), {
        loadURL: loadURL || vi.fn().mockResolvedValue(undefined),
        isDestroyed: () => false,
        getURL: vi.fn(() => 'https://pubmed.ncbi.nlm.nih.gov/28533366/'),
        reload: vi.fn(),
        cut: vi.fn(),
        copy: vi.fn(),
        paste: vi.fn(),
        selectAll: vi.fn(),
        navigationHistory: {
          canGoBack: vi.fn(() => true),
          goBack: vi.fn(),
          canGoForward: vi.fn(() => false),
          goForward: vi.fn(),
        },
        session: { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() },
        setWindowOpenHandler: vi.fn(),
      }),
    };
    readers.push(reader);
    return reader;
  };
  const openCitation = vi.fn((source, reader) => {
    const doc = {
      source,
      webContents: reader.webContents,
      isDestroyed: () => false,
      getNativeWindow: () => nativeWindow,
      setMenu: vi.fn(),
    };
    return Object.assign(vi.fn(), { doc });
  });
  const captureOptions = vi.fn();
  function WebContentsView(options) {
    captureOptions(options);
    return createReader();
  }
  const popup = vi.fn();
  const Menu = {
    buildFromTemplate: vi.fn(template => ({ template, popup })),
  };
  const shell = { openExternal: vi.fn() };
  const clipboard = { writeText: vi.fn() };
  const { exported: wm } = loadScript('src/main/window-management.js', {
    require(name) {
      if (name === 'electron') return { BrowserWindow: {}, WebContentsView, Menu, shell, clipboard };
      if (name === './workspace-host-manager') return { createGenomeView: () => view, openCitation };
      if (name === './circos-ipc') return {};
      if (name === './citation-reader') return require('../../src/main/citation-reader');
      if (name === './document-reader') return require('../../src/main/document-reader');
      if (name === './security-utils') return require('../../src/main/security-utils');
      return require(name);
    },
  });
  wm.setWindowMgmtDependencies({ generateWindowId: () => 'genome', registerGenomeWindow: vi.fn() });
  wm.createWindow();
  return {
    wm,
    open: view.webContents.setWindowOpenHandler.mock.calls[0][0],
    captureOptions,
    readers,
    openCitation,
    view,
    Menu,
    popup,
    shell,
    clipboard,
    nativeWindow,
  };
}

describe('genome citation links', () => {
  it.each(['https://pubmed.ncbi.nlm.nih.gov/28533366/', 'https://doi.org/10.1000/example'])(
    'opens %s once outside the app CSP session',
    url => {
      const { open, captureOptions, readers, openCitation, view } = setupGenomeView();
      expect(open({ url })).toEqual({ action: 'deny' });
      const reader = readers[0];
      const { webPreferences } = captureOptions.mock.calls[0][0];
      expect(webPreferences).toMatchObject({
        partition: 'persist:codexomics-external-tools',
        sandbox: true,
        webSecurity: true,
        nodeIntegration: false,
      });
      expect(webPreferences.preload).toBeUndefined();
      expect(reader.webContents.setWindowOpenHandler.mock.calls.at(-1)[0]()).toEqual({ action: 'deny' });
      expect(openCitation).toHaveBeenCalledExactlyOnceWith(view, reader, new URL(url).hostname, undefined);
      expect(reader.webContents.loadURL).toHaveBeenCalledExactlyOnceWith(url);
    }
  );

  it('opens each annotation database link in its own workspace tab', () => {
    const html = GeneLinks.enhanceGeneAttributeWithLinks('4.2.3.1. PDB:1VB3. EC:4.2.99.2 GO:0000001');
    const urls = Array.from(html.matchAll(/href="([^"]+)" target="_blank"/g), match => match[1]);
    expect(urls).toEqual([
      'https://enzyme.expasy.org/EC/4.2.3.1',
      'https://www.rcsb.org/structure/1VB3',
      'https://enzyme.expasy.org/EC/4.2.99.2',
      'https://amigo.geneontology.org/amigo/term/GO:0000001',
    ]);
    const { open, readers, openCitation, view } = setupGenomeView();
    urls.forEach((url, index) => {
      expect(open({ url })).toEqual({ action: 'deny' });
      expect(openCitation).toHaveBeenNthCalledWith(index + 1, view, readers[index], new URL(url).hostname, undefined);
      expect(readers[index].webContents.loadURL).toHaveBeenCalledExactlyOnceWith(url);
    });
    expect(openCitation).toHaveBeenCalledTimes(urls.length);
  });

  it('leaves local and unrelated popups on their existing path', () => {
    const { open, captureOptions } = setupGenomeView();
    for (const url of [
      'about:blank',
      'file:///report.html',
      'https://pubmed.ncbi.nlm.nih.gov.example.com/',
      'https://www.rcsb.org.example.com/',
    ]) {
      expect(open({ url })).toEqual({ action: 'allow' });
    }
    expect(captureOptions).not.toHaveBeenCalled();
  });

  it('opens target="_blank" and background links inside a citation reader in new reader tabs', () => {
    const { open, readers, openCitation } = setupGenomeView();
    expect(open({ url: 'https://pubmed.ncbi.nlm.nih.gov/28533366/' })).toEqual({ action: 'deny' });
    const firstReader = readers[0];
    const firstDoc = openCitation.mock.results[0].value.doc;
    const childHandler = firstReader.webContents.setWindowOpenHandler.mock.calls.at(-1)[0];

    expect(
      childHandler({ url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12345/', disposition: 'foreground-tab' })
    ).toEqual({ action: 'deny' });
    expect(openCitation).toHaveBeenNthCalledWith(2, firstDoc, readers[1], 'pmc.ncbi.nlm.nih.gov', undefined);
    expect(readers[1].webContents.loadURL).toHaveBeenCalledExactlyOnceWith(
      'https://pmc.ncbi.nlm.nih.gov/articles/PMC12345/'
    );

    expect(
      childHandler({ url: 'https://www.nature.com/articles/s41586-024-00001-1', disposition: 'background-tab' })
    ).toEqual({ action: 'deny' });
    expect(openCitation).toHaveBeenNthCalledWith(3, firstDoc, readers[2], 'www.nature.com', undefined, {
      focus: false,
    });

    for (const badDetails of [
      { url: 'javascript:alert(1)' },
      { url: 'file:///etc/passwd' },
      { url: 'https://user:pass@example.com/' },
      { url: 'https://www.nature.com/paper.pdf', disposition: 'save-to-disk' },
    ]) {
      expect(childHandler(badDetails)).toEqual({ action: 'deny' });
    }
    expect(openCitation).toHaveBeenCalledTimes(3);
  });

  it('provides a context menu for links, text editing, navigation, and external browser handoff', () => {
    const { open, readers, openCitation, Menu, popup, shell, clipboard, nativeWindow } = setupGenomeView();
    open({ url: 'https://pubmed.ncbi.nlm.nih.gov/28533366/' });
    const reader = readers[0];

    reader.webContents.emit(
      'context-menu',
      {},
      {
        linkURL: 'https://www.uniprot.org/uniprotkb/P0A6Y8/entry',
        selectionText: 'DnaK',
      }
    );
    expect(Menu.buildFromTemplate).toHaveBeenCalledTimes(1);
    expect(popup).toHaveBeenCalledWith({ window: nativeWindow });
    const linkTemplate = Menu.buildFromTemplate.mock.calls[0][0];

    linkTemplate.find(item => item.label === 'Open Link in New Reader Tab').click();
    expect(openCitation).toHaveBeenCalledTimes(2);
    expect(readers[1].webContents.loadURL).toHaveBeenCalledWith('https://www.uniprot.org/uniprotkb/P0A6Y8/entry');

    linkTemplate.find(item => item.label === 'Open Link in Current Tab').click();
    expect(reader.webContents.loadURL).toHaveBeenLastCalledWith('https://www.uniprot.org/uniprotkb/P0A6Y8/entry');

    linkTemplate.find(item => item.label === 'Open Link in External Browser').click();
    expect(shell.openExternal).toHaveBeenCalledWith('https://www.uniprot.org/uniprotkb/P0A6Y8/entry');

    linkTemplate.find(item => item.label === 'Copy Link Address').click();
    expect(clipboard.writeText).toHaveBeenCalledWith('https://www.uniprot.org/uniprotkb/P0A6Y8/entry');

    linkTemplate.find(item => item.label === 'Copy').click();
    expect(reader.webContents.copy).toHaveBeenCalledTimes(1);

    expect(linkTemplate.find(item => item.label === 'Back').enabled).toBe(true);
    expect(linkTemplate.find(item => item.label === 'Forward').enabled).toBe(false);
    linkTemplate.find(item => item.label === 'Back').click();
    expect(reader.webContents.navigationHistory.goBack).toHaveBeenCalledTimes(1);
    linkTemplate.find(item => item.label === 'Reload').click();
    expect(reader.webContents.reload).toHaveBeenCalledTimes(1);
    linkTemplate.find(item => item.label === 'Open Page in External Browser').click();
    expect(shell.openExternal).toHaveBeenLastCalledWith('https://pubmed.ncbi.nlm.nih.gov/28533366/');
    linkTemplate.find(item => item.label === 'Copy Page URL').click();
    expect(clipboard.writeText).toHaveBeenLastCalledWith('https://pubmed.ncbi.nlm.nih.gov/28533366/');

    reader.webContents.emit(
      'context-menu',
      {},
      {
        isEditable: true,
        editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true },
      }
    );
    const editableTemplate = Menu.buildFromTemplate.mock.calls[1][0];
    editableTemplate.find(item => item.label === 'Cut').click();
    editableTemplate.find(item => item.label === 'Paste').click();
    editableTemplate.find(item => item.label === 'Select All').click();
    expect(reader.webContents.cut).toHaveBeenCalledTimes(1);
    expect(reader.webContents.paste).toHaveBeenCalledTimes(1);
    expect(reader.webContents.selectAll).toHaveBeenCalledTimes(1);
  });
});

describe('external tool reader tabs', () => {
  it.each([
    ['createChopchopWindow', 'chopchopUrl', 'CHOPCHOP'],
    ['createProGenFixerWindow', 'progenFixerUrl', 'ProGenFixer'],
  ])('opens %s in the source workspace with the configured URL', async (method, key, name) => {
    const { wm, view, readers, openCitation } = setupGenomeView();
    view.webContents.executeJavaScript.mockResolvedValue({ [key]: 'https://tools.test/app' });
    const close = await wm[method]();
    expect(openCitation).toHaveBeenCalledExactlyOnceWith(view, readers[0], name, undefined, { toolName: name });
    expect(readers[0].webContents.loadURL).toHaveBeenCalledExactlyOnceWith('https://tools.test/app');
    expect(close.doc.readerAction).toBeTypeOf('function');
  });

  it('merges Deep Gene Research parameters with existing URL settings', async () => {
    const { wm, view, readers } = setupGenomeView();
    view.webContents.executeJavaScript.mockResolvedValue({
      deepGeneResearchUrl: 'https://tools.test/search?lang=en&gene=old#results',
    });
    await wm.createDeepGeneResearchWindow({ gene: 'A&B', organism: 'test organism' });
    expect(readers[0].webContents.loadURL).toHaveBeenCalledExactlyOnceWith(
      'https://tools.test/search?lang=en&gene=A%26B&organism=test+organism#results'
    );
  });

  it('closes a failed tool tab and identifies the tool in the notification', async () => {
    const { wm, view } = setupGenomeView(vi.fn().mockRejectedValue(new Error('offline')));
    const close = await wm.createProGenFixerWindow();
    expect(close).toHaveBeenCalledOnce();
    expect(view.webContents.send).toHaveBeenCalledWith('show-notification', expect.objectContaining({
      title: 'Could not open ProGenFixer',
      message: expect.stringContaining('offline'),
    }));
  });

  it('validates custom tools before creating a reader', async () => {
    const { wm, view, readers, openCitation } = setupGenomeView();
    await wm.createCustomExternalToolWindow({ name: 'Custom', url: 'file:///private' });
    expect(openCitation).not.toHaveBeenCalled();
    expect(view.webContents.send).toHaveBeenCalledWith('show-notification', expect.objectContaining({ type: 'error' }));
    await wm.createCustomExternalToolWindow({ name: 'Custom', url: 'https://tools.test/' });
    expect(openCitation).toHaveBeenCalledExactlyOnceWith(view, readers[0], 'Custom', undefined, { toolName: 'Custom' });
    expect(view.webContents.executeJavaScript).not.toHaveBeenCalled();
  });
});
