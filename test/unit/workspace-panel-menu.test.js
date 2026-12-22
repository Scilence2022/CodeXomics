import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const buildWorkspacePanelMenuTemplate = require('../../src/main/menus/workspace-panel');
const actionTopics = require('../../src/renderer/modules/ActionReference');

function makeDoc() {
  let zoom = 0;
  return {
    webContents: {
      isDestroyed: () => false,
      getZoomLevel: () => zoom,
      setZoomLevel: vi.fn(next => {
        zoom = next;
      }),
      toggleDevTools: vi.fn(),
    },
    source: {
      isDestroyed: () => false,
      focus: vi.fn(),
      webContents: {
        send: vi.fn(),
      },
    },
    close: vi.fn(),
  };
}

describe('Workspace panel contextual menu', () => {
  it('builds Edit, View zoom, Molecular Actions topics, and Window items for actions panels', () => {
    const doc = makeDoc();
    const template = buildWorkspacePanelMenuTemplate(doc, 'actions');

    expect(template.some(item => item.role === 'editMenu')).toBe(true);

    const view = template.find(item => item.label === 'View');
    expect(view).toBeTruthy();
    const zoomIn = view.submenu.find(item => item.label === 'Zoom In');
    const zoomOut = view.submenu.find(item => item.label === 'Zoom Out');
    const resetZoom = view.submenu.find(item => item.label === 'Reset Zoom');
    const devTools = view.submenu.find(item => item.label === 'Toggle Developer Tools');

    zoomIn.click();
    expect(doc.webContents.setZoomLevel).toHaveBeenLastCalledWith(0.5);
    zoomOut.click();
    expect(doc.webContents.setZoomLevel).toHaveBeenLastCalledWith(0);
    zoomOut.click();
    expect(doc.webContents.setZoomLevel).toHaveBeenLastCalledWith(-0.5);
    resetZoom.click();
    expect(doc.webContents.setZoomLevel).toHaveBeenLastCalledWith(0);
    devTools.click();
    expect(doc.webContents.toggleDevTools).toHaveBeenCalledTimes(1);

    const actions = template.find(item => item.label === 'Molecular Actions');
    expect(actions).toBeTruthy();
    const topicItems = actions.submenu.filter(item => item.click);
    expect(topicItems).toHaveLength(actionTopics.length);
    topicItems[0].click();
    expect(doc.source.webContents.send).toHaveBeenCalledWith('open-action-reference', actionTopics[0].id);

    const winMenu = template.find(item => item.label === 'Window');
    expect(winMenu).toBeTruthy();
    winMenu.submenu.find(item => item.label === 'Back to Main Window').click();
    expect(doc.source.focus).toHaveBeenCalledTimes(1);
    winMenu.submenu.find(item => item.label === 'Close').click();
    expect(doc.close).toHaveBeenCalledTimes(1);
  });

  it('omits Molecular Actions submenu for non-actions workspace panels while keeping Edit, View, and Window', () => {
    for (const kind of ['enzymes', 'markers', 'gel', 'protein']) {
      const doc = makeDoc();
      const template = buildWorkspacePanelMenuTemplate(doc, kind);
      expect(template.some(item => item.role === 'editMenu')).toBe(true);
      expect(template.some(item => item.label === 'View')).toBe(true);
      expect(template.some(item => item.label === 'Window')).toBe(true);
      expect(template.some(item => item.label === 'Molecular Actions')).toBe(false);
    }
  });

  it('builds a read-only navigation and zoom menu without DevTools for citation reader tabs', () => {
    const doc = makeDoc();
    doc.webContents.reload = vi.fn();
    doc.webContents.navigationHistory = {
      canGoBack: () => true,
      goBack: vi.fn(),
      canGoForward: () => true,
      goForward: vi.fn(),
    };
    const template = buildWorkspacePanelMenuTemplate(doc, 'citation');

    expect(template.some(item => item.role === 'editMenu')).toBe(true);
    expect(template.some(item => item.label === 'Molecular Actions')).toBe(false);

    const view = template.find(item => item.label === 'View');
    expect(view.submenu.some(item => item.label === 'Toggle Developer Tools')).toBe(false);
    expect(view.submenu.some(item => item.label === 'Open in External Browser')).toBe(true);
    view.submenu.find(item => item.label === 'Back').click();
    expect(doc.webContents.navigationHistory.goBack).toHaveBeenCalledTimes(1);
    view.submenu.find(item => item.label === 'Forward').click();
    expect(doc.webContents.navigationHistory.goForward).toHaveBeenCalledTimes(1);
    view.submenu.find(item => item.label === 'Reload').click();
    expect(doc.webContents.reload).toHaveBeenCalledTimes(1);
    view.submenu.find(item => item.label === 'Zoom In').click();
    expect(doc.webContents.setZoomLevel).toHaveBeenLastCalledWith(0.5);

    const winMenu = template.find(item => item.label === 'Window');
    winMenu.submenu.find(item => item.label === 'Back to Main Window').click();
    expect(doc.source.focus).toHaveBeenCalledTimes(1);
    winMenu.submenu.find(item => item.label === 'Close').click();
    expect(doc.close).toHaveBeenCalledTimes(1);
  });
});
