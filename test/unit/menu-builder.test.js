/**
 * Menu Builder Module Tests
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const MB_PATH = path.join(process.cwd(), 'src/main/menu-builder.js');
const INDEX_PATH = path.join(process.cwd(), 'src/renderer/index.html');
const RENDERER_PATH = path.join(process.cwd(), 'src/renderer/renderer-modular.js');

describe('Menu Builder Module', () => {
  let content;
  let indexHtml;
  let rendererContent;

  beforeAll(() => {
    content = ['menu-builder', 'menus/genome', 'menus/tool-window']
      .map(file => fs.readFileSync(path.join(path.dirname(MB_PATH), file + '.js'), 'utf8'))
      .join('\n');
    indexHtml = fs.readFileSync(INDEX_PATH, 'utf-8');
    rendererContent = fs.readFileSync(RENDERER_PATH, 'utf-8');
  });

  it('should use strict mode', () => {
    expect(content).toContain("'use strict'");
  });

  it('should define all 6 menu functions', () => {
    const funcs = [
      'createCircosPlotterMenu',
      'createToolWindowMenu',
      'createMenu',
      'createDeepGeneResearchMenu',
      'createProjectManagerMenu',
      'createMCPServerManagerMenu',
    ];
    for (const fn of funcs) {
      expect(content.includes(`function ${fn}`), `Missing ${fn}`).toBe(true);
    }
  });

  it('should define setMenuDependencies', () => {
    expect(content).toContain('function setMenuDependencies');
  });

  it('should export via module.exports', () => {
    expect(content).toContain('module.exports');
  });

  it('should not have let/function createMenu conflict', () => {
    const letDecl = (content.match(/let createMenu/g) || []).length;
    const funcDecl = (content.match(/function createMenu/g) || []).length;
    expect(letDecl).toBe(0);
    expect(funcDecl).toBe(1);
  });

  it('createMenu should build File, Edit, View menus', () => {
    expect(content).toContain("'File'");
    expect(content).toContain("'Edit'");
    expect(content).toContain("'View'");
  });

  it('File menu should start with new-window actions', () => {
    const fileMenuIndex = content.indexOf("label: 'File'");
    const newWindowIndex = content.indexOf("label: 'New Window'", fileMenuIndex);
    const openNewWindowIndex = content.indexOf("label: 'Open (New Window)'", fileMenuIndex);
    const loadFileIndex = content.indexOf("label: 'Load File'", fileMenuIndex);

    expect(fileMenuIndex).toBeGreaterThan(-1);
    expect(newWindowIndex).toBeGreaterThan(fileMenuIndex);
    expect(openNewWindowIndex).toBeGreaterThan(newWindowIndex);
    expect(loadFileIndex).toBeGreaterThan(openNewWindowIndex);
  });

  it('integrates plasmid controls, analysis, and exports with the existing workspace', () => {
    expect(content).toContain("sendToCurrentMainWindow('toggle-plasmid-view')");
    expect(content).toContain("sendToCurrentMainWindow('show-plasmid-analysis')");
    expect(content).toContain("sendToCurrentMainWindow('menu-export-plasmid-genbank')");
    expect(content).toContain("sendToCurrentMainWindow('menu-export-plasmid-svg')");
    expect(content).toContain("sendToCurrentMainWindow('menu-export-plasmid-png')");
    expect(indexHtml).toContain('id="plasmidDisplaySection"');
    expect(indexHtml).toContain('id="plasmidAnalysisSection"');
    expect(indexHtml).not.toContain('class="plasmid-inspector"');
  });

  it('offers a Plasmid File entry in the main menu, Load File dropdown, and welcome screen', () => {
    expect(content).toContain("label: 'Plasmid File...'");
    expect(content).toContain("sendToCurrentMainWindow('menu-load-plasmid')");
    expect(indexHtml).toContain('id="openPlasmidBtn"');
    expect(indexHtml).toContain('id="welcomeOpenPlasmidBtn"');
    expect(indexHtml).toContain('data-i18n="common:workspace.plasmidFile"');
    expect(rendererContent).toContain("ipcRenderer.on('menu-load-plasmid'");
    expect(rendererContent).toContain("getElementById('openPlasmidBtn')");
    expect(rendererContent).toContain("getElementById('welcomeOpenPlasmidBtn')");
    expect(rendererContent.match(/openSpecificFileType\('plasmid'\)/g)).toHaveLength(3);
  });

  it('keeps every Load File dropdown entry mirrored and wired on the welcome screen', () => {
    const welcomeButtons = [
      ['welcomeOpenGenomeBtn', 'common:workspace.genomeFile', "openSpecificFileType('genome')"],
      ['welcomeOpenPlasmidBtn', 'common:workspace.plasmidFile', "openSpecificFileType('plasmid')"],
      ['welcomeOpenAnnotationBtn', 'common:workspace.annotationFile', 'openAnnotationFileWithChoice()'],
      ['welcomeOpenVariantBtn', 'common:workspace.variantFile', "openSpecificFileType('variant')"],
      ['welcomeOpenReadsBtn', 'common:workspace.readsFile', "openSpecificFileType('reads')"],
      ['welcomeOpenWIGBtn', 'common:workspace.wigFile', "openSpecificFileType('tracks')"],
      ['welcomeOpenOperonBtn', 'common:workspace.operonFile', "openSpecificFileType('operon')"],
      ['welcomeOpenBlastBtn', 'common:workspace.blastResults', "openSpecificFileType('blast')"],
      ['welcomeOpenAnyBtn', 'common:workspace.anyFile', "openSpecificFileType('any')"],
    ];

    for (const [id, i18nKey, handlerSnippet] of welcomeButtons) {
      expect(indexHtml).toContain(`id="${id}"`);
      expect(indexHtml).toContain(`data-i18n="${i18nKey}"`);
      const listenerPattern = new RegExp(
        `getElementById\\('${id}'\\)\\s*\\.addEventListener\\('click',[\\s\\S]*?${handlerSnippet.replace(/[()']/g, '\\$&')}`
      );
      expect(rendererContent).toMatch(listenerPattern);
    }
  });

  it('Sequence Editing menu should include reverse-complement paste and insert items', () => {
    expect(content).toContain("label: 'Paste Reverse Complement'");
    expect(content).toContain("'action-paste-sequence-reverse'");
    expect(content).toContain("label: 'Insert Reverse Complement'");
    expect(content).toContain("'action-insert-sequence-reverse'");
  });

  it('should reserve Cmd/Ctrl+Shift+C for reverse-complement sequence copy', () => {
    expect(content).toContain("label: 'Copy Reverse-Complement Sequence'");
    expect(content).toContain("accelerator: 'CmdOrCtrl+Shift+C'");
    expect(content).toContain("'action-copy-reverse-complement-sequence'");
    expect(rendererContent).toContain("ipcRenderer.on('action-copy-reverse-complement-sequence'");
    expect(rendererContent).toContain('this.sequenceUtils.copySequence({ reverseComplement: true })');
  });

  it('should move Circos and CHOPCHOP away from Cmd/Ctrl+Shift+C', () => {
    const circosIndex = content.indexOf("label: 'Circular Genome Plotter'");
    const chopchopIndex = content.indexOf("label: 'CHOPCHOP CRISPR Toolbox'");

    expect(content.slice(circosIndex, circosIndex + 120)).toContain("accelerator: 'CmdOrCtrl+Alt+C'");
    expect(content.slice(chopchopIndex, chopchopIndex + 140)).toContain("accelerator: 'CmdOrCtrl+Alt+H'");
  });

  it('Sequence Editing dropdown should include reverse-complement paste and insert buttons', () => {
    expect(indexHtml).toContain('id="pasteSequenceReverseBtn"');
    expect(indexHtml).toContain('Paste Reverse Complement');
    expect(indexHtml).toContain('id="insertSequenceReverseBtn"');
    expect(indexHtml).toContain('Insert Reverse Complement');
    expect(rendererContent).toContain("ipcRenderer.on('action-paste-sequence-reverse'");
    expect(rendererContent).toContain('window.actionManager.handlePasteSequence(true)');
    expect(rendererContent).toContain("ipcRenderer.on('action-insert-sequence-reverse'");
    expect(rendererContent).toContain('window.actionManager.handleInsertSequence(true)');
  });

  it('Edit paste should use native Electron paste before renderer clipboard fallback', () => {
    const editMenuStart = content.indexOf("label: 'Search && Edit'");
    const pasteMenuStart = content.indexOf("label: 'Paste'", editMenuStart);
    const pasteMenuEnd = content.indexOf("label: 'Select All'", pasteMenuStart);
    const pasteMenu = content.slice(pasteMenuStart, pasteMenuEnd);

    expect(content).toContain('function executeCurrentGenomeEditCommand(command)');
    expect(pasteMenu).toContain("executeCurrentGenomeEditCommand('paste')");
    expect(pasteMenu).toContain("sendToCurrentMainWindow('menu-paste')");
  });

  it('renderer paste fallback should support inputs without text selection APIs', () => {
    const pasteHandlerStart = rendererContent.indexOf('\n  handleMenuPaste()');
    const pasteHandlerEnd = rendererContent.indexOf('handleMenuSelectAll()', pasteHandlerStart);
    const pasteHandler = rendererContent.slice(pasteHandlerStart, pasteHandlerEnd);

    expect(pasteHandler).toContain('supportsTextSelection');
    expect(pasteHandler).toContain('activeElement.value = text.trim();');
  });

  it('createCircosPlotterMenu should accept circosWindow param', () => {
    const match = content.match(/function createCircosPlotterMenu\(\s*circosWindow/);
    expect(match).not.toBeNull();
  });

  it('createToolWindowMenu should accept toolWindow, toolName', () => {
    expect(content).toContain('function createToolWindowMenu(toolWindow, toolName)');
  });
});
