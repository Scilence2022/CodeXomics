'use strict';

const { parseExternalToolURL } = require('./security-utils');
const { listWorkspaceProjects } = require('./workspace-projects');
const {
  BIOINFORMATICS_SHORTCUTS,
  CitationBookmarkStore,
  resolveCitationAddress,
  extractCitationEntity,
  buildChatPromptFromCitation,
  buildKnowledgeExtractionPromptFromCitation,
  formatCitationReference,
} = require('./citation-reader-utils');

let store;

function createReaderActions({ electron, hosts, openReader, warn, copy }) {
  const { app, Menu, clipboard, shell } = electron;
  const report = error => warn(copy('Reference error'), error.message);
  const menuLabel = text =>
    text
      .replace(/[\r\n\t]/g, ' ')
      .slice(0, 90)
      .replace(/&/g, '&&');

  async function buildLibraryTemplate(source, reference) {
    const directory = app.getPath('userData');
    store ??= new CitationBookmarkStore(directory);
    const [items, projects] = await Promise.all([store.list(), listWorkspaceProjects(directory)]);
    if (source.isDestroyed()) return null;
    const scopes = [
      { scope: 'global', name: copy('Global') },
      ...projects.map(p => ({ scope: 'project:' + p.id, name: p.name })),
    ];
    const change = (scope, item, saved) => store.set(scope, item, saved).catch(report);
    const open = url => {
      const target = parseExternalToolURL(url);
      if (target && !source.isDestroyed()) openReader(source, target);
    };
    const template = scopes.map(({ scope, name }) => {
      const saved = items.filter(item => item.scope === scope);
      const submenu = [];
      if (reference?.url) {
        const exists = saved.some(item => item.url === reference.url);
        submenu.push({
          label: copy(exists ? 'Remove current reference' : 'Save current reference'),
          click: () => change(scope, reference, !exists),
        });
        if (saved.length) submenu.push({ type: 'separator' });
      }
      for (const item of saved) {
        submenu.push({
          label: menuLabel([item.label, item.title].filter(Boolean).join(' · ')),
          click: () => open(item.url),
        });
      }
      if (saved.length) {
        submenu.push(
          { type: 'separator' },
          {
            label: copy('Remove reference'),
            submenu: saved.map(item => ({
              label: menuLabel(item.title),
              click: () => change(scope, item, false),
            })),
          }
        );
      }
      if (!submenu.length) submenu.push({ label: copy('No saved references'), enabled: false });
      return { label: menuLabel(name) + ' (' + saved.length + ')', submenu };
    });
    template.push(
      { type: 'separator' },
      {
        label: copy('Databases'),
        submenu: BIOINFORMATICS_SHORTCUTS.map(item => ({
          label: item.label,
          click: () => open(item.url),
        })),
      }
    );
    return template;
  }

  async function library(source, reference, position) {
    const template = await buildLibraryTemplate(source, reference);
    if (!template || source.isDestroyed()) return;
    Menu.buildFromTemplate(template).popup({ window: source.getNativeWindow(), ...position });
  }

  function attach(doc) {
    const page = doc.webContents;
    const history = page.navigationHistory;
    let pendingDoi;
    let doi;
    function reference() {
      const url = parseExternalToolURL(page.getURL())?.href || '';
      return { url, title: page.getTitle?.() || doc.title, entity: extractCitationEntity(url) || doi };
    }
    doc.readerState = () => ({
      ...reference(),
      back: history.canGoBack(),
      forward: history.canGoForward(),
      loading: page.isLoading(),
    });
    const refresh = () => {
      if (!doc.isDestroyed() && doc.workspace.activeDocumentId === doc.id) {
        hosts.publishDocuments(doc.workspace, { navigationOnly: true });
      }
    };
    page.on('did-start-navigation', details => {
      if (!details.isMainFrame || details.isSameDocument) return;
      const entity = extractCitationEntity(details.url);
      pendingDoi = entity?.type === 'doi' ? entity : null;
    });
    page.on('did-navigate', () => {
      doi = pendingDoi;
      refresh();
    });
    for (const name of ['did-start-loading', 'did-stop-loading', 'did-navigate-in-page']) page.on(name, refresh);

    doc.readerAction = async (action, payload = {}) => {
      if (doc.isDestroyed()) return false;
      const ref = reference();
      const source = doc.source;
      const position = Number.isInteger(payload.x) && Number.isInteger(payload.y) ? { x: payload.x, y: payload.y } : {};
      try {
        switch (action) {
          case 'navigate': {
            const target = resolveCitationAddress(payload.value);
            if (!target) return false;
            await page.loadURL(target.url.href);
            break;
          }
          case 'back':
            if (history.canGoBack()) history.goBack();
            break;
          case 'forward':
            if (history.canGoForward()) history.goForward();
            break;
          case 'reload':
            page.reload();
            break;
          case 'stop':
            page.stop();
            break;
          case 'external':
            if (ref.url) await shell.openExternal(ref.url);
            break;
          case 'copy':
            clipboard.writeText(formatCitationReference(ref));
            break;
          case 'library':
            await library(doc, ref, position);
            break;
          case 'databases':
            Menu.buildFromTemplate(
              BIOINFORMATICS_SHORTCUTS.map(item => ({
                label: item.label,
                click: () => {
                  if (!doc.isDestroyed()) openReader(doc, new URL(item.url));
                },
              }))
            ).popup({ window: doc.getNativeWindow(), ...position });
            break;
          case 'ask': {
            const workspace = doc.workspace;
            const draft = buildChatPromptFromCitation({ ...ref, selectionText: payload.selectionText });
            const result = hosts.setWorkspaceChatVisible(workspace, true);
            if (!result.success) throw new Error(result.error);
            if (workspace.agentReady) workspace.chatView.webContents.send('workspace-chat:citation', draft);
            else (workspace.pendingCitations ??= []).push(draft);
            break;
          }
          case 'extract_kb': {
            const workspace = doc.workspace;
            const draft = buildKnowledgeExtractionPromptFromCitation({ ...ref, selectionText: payload.selectionText });
            const result = hosts.setWorkspaceChatVisible(workspace, true);
            if (!result.success) throw new Error(result.error);
            if (workspace.agentReady) workspace.chatView.webContents.send('workspace-chat:citation', draft);
            else (workspace.pendingCitations ??= []).push(draft);
            break;
          }
          case 'source':
          case 'search':
          case 'structure':
            if (hosts.getViewHandle(source.windowId) !== source || source.isDestroyed()) return false;
            if (action === 'structure' && !ref.entity?.canOpen3D) return false;
            hosts.activateGenomeView(source.windowId);
            if (action === 'search') source.webContents.send('citation-search', payload.selectionText);
            if (action === 'structure') source.webContents.send('citation-structure', ref.entity);
            break;
          default:
            return false;
        }
      } catch (error) {
        if (!doc.isDestroyed() && error.code !== 'ERR_ABORTED') report(error);
      }
      return true;
    };
  }
  return { attach, library, buildLibraryTemplate };
}

module.exports = { createReaderActions };
