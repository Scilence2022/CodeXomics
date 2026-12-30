import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { readIpcSource } from '../helpers/ipc-source.js';

const readSrc = rel => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

describe('Phase 1: standalone windows and workspace documents flicker fixes', () => {
  it('pre-sizes workspace documents, sets white background, and provides showWhenReady()', () => {
    const src = readSrc('src/main/workspace-host-manager.js');
    expect(src).toContain("view.setBackgroundColor?.('#ffffff');");
    expect(src).toContain('showWhenReady(timeoutMs = 5000)');
    expect(src).toContain("['project', 'circos', 'knowledge', 'protocol', 'skills'].includes(doc.kind)");
  });

  it('uses showWhenReady() for workspace tool documents and sets backgroundColor + show:false on standalone windows', () => {
    const wm = readSrc('src/main/window-management.js');
    expect(wm).toContain('kbWindow.showWhenReady();');
    expect(wm).toContain('pmWindow.showWhenReady();');
    expect(wm).toContain('smWindow.showWhenReady();');
    expect(wm).toContain('projectManagerWindow.showWhenReady();');

    const mcp = readSrc('src/main/mcp-lifecycle.js');
    const mcpIdx = mcp.indexOf('mcpServerManagerWindow = new BrowserWindow');
    const mcpBlock = mcp.slice(mcpIdx, mcpIdx + 350);
    expect(mcpBlock).toContain('show: false');
    expect(mcpBlock).toContain("backgroundColor: '#ffffff'");

    for (const file of [
      'src/main/ipc-resources.js',
      'src/main/ipc-storage-memory.js',
      'src/main/update-service.js',
      'src/main/cli-console.js',
      'src/main/project-ipc.js',
      'src/main/ipc-mcp.js',
      'src/main/ipc-downloads.js',
    ]) {
      expect(readSrc(file)).toContain("backgroundColor: '#ffffff'");
    }
  });

  it('syncs data-ui-style and waits for cloned stylesheets before revealing WorkspaceToolPanels', () => {
    const panelSrc = readSrc('src/renderer/modules/WorkspaceToolPanels.js');
    expect(panelSrc).toContain("'data-ui-style'");
    expect(panelSrc).toContain('workspace-panel-loading');
    expect(panelSrc).toContain("window.electronAPI.documentTabAction('focus-panel', child.name)");

    const wm = readSrc('src/main/window-management.js');
    expect(wm).toContain('primers|advanced-search|annotation-review');
    expect(wm).toContain('doc.panelReadyTimer');

    const ipc = readIpcSource();
    expect(ipc).toContain('clearTimeout(doc.panelReadyTimer);');
  });
});

describe('Phase 2: workspace panel migrations and lightweight Settings boot', () => {
  it('skips genome-only managers during Settings document startup', () => {
    const renderer = readSrc('src/renderer/renderer-modular.js');
    expect(renderer).toContain('if (!this.isSettingsDocument)');
    expect(renderer).toContain('if (!isSettingsDoc)');
  });

  it('routes PrimerLibraryUI, AdvancedSearchManager, and AnnotationReviewManager through openWorkspacePanel', () => {
    const primer = readSrc('src/renderer/modules/PrimerLibraryUI.js');
    expect(primer).toContain("window.openWorkspacePanel?.(panel, 'primers')");
    expect(primer).toContain('window.closeWorkspacePanel?.(panel)');

    const search = readSrc('src/renderer/modules/AdvancedSearchManager.js');
    expect(search).toContain("window.openWorkspacePanel?.(this.modal, 'advanced-search')");
    expect(search).toContain('window.closeWorkspacePanel?.(this.modal)');
    expect(search).not.toContain('onclick="window.advancedSearchManager');

    const review = readSrc('src/renderer/modules/AnnotationReviewManager.js');
    expect(review).toContain("window.openWorkspacePanel?.(modal, 'annotation-review')");
    expect(review).toContain('window.closeWorkspacePanel?.(modal)');
  });
});
