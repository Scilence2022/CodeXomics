import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils.js';
import ProjectFileOpener from '../../src/shared/project-file-opener.js';
import '../../src/renderer/modules/ProjectPersistenceService.js';
import '../../src/renderer/modules/ProjectManagerWindow.js';

const require = createRequire(import.meta.url);

describe('Project Manager Details Panel inline preview & Gallery View', () => {
  let manager;
  let project;
  let api;

  const SVG_DATA_URL = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=';
  const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  beforeEach(() => {
    vi.stubGlobal('ProjectUtils', ProjectUtils);
    vi.stubGlobal('ProjectFileOpener', ProjectFileOpener);

    api = {
      saveFile: vi.fn(),
      setActiveProject: vi.fn().mockResolvedValue(true),
      openFileInMainWindow: vi.fn().mockResolvedValue({ success: true }),
      showItemInFolder: vi.fn().mockResolvedValue({ success: true }),
      previewProjectFile: vi.fn(async filePath => {
        if (filePath.endsWith('.svg')) {
          return {
            success: true,
            size: 9200,
            truncated: false,
            binary: false,
            text: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
            imageDataUrl: SVG_DATA_URL,
            mimeType: 'image/svg+xml',
          };
        }
        if (filePath.endsWith('.png')) {
          return {
            success: true,
            size: 2048,
            truncated: false,
            binary: true,
            imageDataUrl: PNG_DATA_URL,
            mimeType: 'image/png',
          };
        }
        if (filePath.endsWith('.md')) {
          return {
            success: true,
            size: 8192,
            truncated: true,
            binary: false,
            text: '# Cloning Report\nConstruct verified.',
          };
        }
        if (filePath.endsWith('.bam')) {
          return {
            success: true,
            size: 120000,
            truncated: true,
            binary: true,
          };
        }
        return { success: false, error: 'Unsupported' };
      }),
    };
    vi.stubGlobal('electronAPI', api);
    vi.spyOn(window.ProjectManagerWindow.prototype, 'initialize').mockResolvedValue();

    const html = fs.readFileSync('src/project-manager.html', 'utf8');
    const page = new DOMParser().parseFromString(html, 'text/html');
    page.querySelectorAll('script').forEach(script => script.remove());
    document.body.replaceChildren(...page.body.children);

    manager = new window.ProjectManagerWindow();
    project = ProjectUtils.normalizeProject({
      id: 'proj-gallery',
      name: 'MolecularCloning',
      dataFolderPath: '/proj',
      projectFilePath: '/proj/Project.GAI',
      folders: [{ name: 'reports', path: ['reports'] }],
      files: [
        {
          id: 'f-svg',
          name: 'gel_lane1.svg',
          type: 'unknown',
          path: 'reports/gel_lane1.svg',
          absolutePath: '/proj/reports/gel_lane1.svg',
          locationKind: 'internal',
          folder: ['reports'],
          size: 9200,
          modified: '2026-12-29T00:00:00Z',
        },
        {
          id: 'f-png',
          name: 'plate_photo.png',
          path: 'reports/plate_photo.png',
          absolutePath: '/proj/reports/plate_photo.png',
          locationKind: 'internal',
          folder: ['reports'],
          size: 2048,
          modified: '2026-12-29T00:00:00Z',
        },
        {
          id: 'f-md',
          name: 'summary.md',
          path: 'reports/summary.md',
          absolutePath: '/proj/reports/summary.md',
          locationKind: 'internal',
          folder: ['reports'],
          size: 8192,
          modified: '2026-12-29T00:00:00Z',
        },
        {
          id: 'f-bam',
          name: 'reads.bam',
          path: 'reports/reads.bam',
          absolutePath: '/proj/reports/reads.bam',
          locationKind: 'internal',
          folder: ['reports'],
          size: 120000,
          modified: '2026-12-29T00:00:00Z',
        },
        {
          id: 'f-missing',
          name: 'gone.svg',
          path: 'reports/gone.svg',
          absolutePath: '/proj/reports/gone.svg',
          locationKind: 'internal',
          folder: ['reports'],
          size: 100,
          fileExists: false,
          modified: '2026-12-29T00:00:00Z',
        },
      ],
    });

    manager.projects.set(project.id, project);
    manager.currentProject = project;
    manager.currentPath = ['reports'];
    manager.detailsOpen = true;
    document.getElementById('detailsPanel').hidden = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  async function flushMicrotasks() {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  it('renders integrated image/SVG preview in Details Panel and fixes SVG type badge', async () => {
    manager.selectFile('f-svg');
    await flushMicrotasks();

    const previewImg = document.querySelector('#selectionInfo .details-inline-preview img.pm-preview-image');
    expect(previewImg).toBeTruthy();
    expect(previewImg.src).toBe(SVG_DATA_URL);

    // Should show SVG rather than UNKNOWN even when saved file.type was 'unknown'
    const pills = [...document.querySelectorAll('#selectionInfo .details-pill')].map(el => el.textContent);
    expect(pills).toContain('SVG');
    expect(pills).not.toContain('UNKNOWN');

    // Selecting again hits preview cache without calling IPC a second time
    api.previewProjectFile.mockClear();
    manager.selectFile('f-md');
    await flushMicrotasks();
    manager.selectFile('f-svg');
    await flushMicrotasks();
    expect(api.previewProjectFile).not.toHaveBeenCalledWith('/proj/reports/gel_lane1.svg');
  });

  it('renders inline text, binary, and missing file states in Details Panel', async () => {
    manager.selectFile('f-md');
    await flushMicrotasks();

    const pre = document.querySelector('#selectionInfo .pm-preview-text');
    expect(pre?.textContent).toContain('# Cloning Report');
    expect(document.querySelector('#selectionInfo .pm-preview-truncated-note')).toBeTruthy();

    manager.selectFile('f-bam');
    await flushMicrotasks();
    expect(document.querySelector('#selectionInfo .pm-preview-binary')).toBeTruthy();

    api.previewProjectFile.mockClear();
    manager.selectFile('f-missing');
    await flushMicrotasks();
    expect(document.querySelector('#selectionInfo .pm-preview-placeholder.is-missing')).toBeTruthy();
    expect(api.previewProjectFile).not.toHaveBeenCalled();
  });

  it('discards stale async Details Panel preview when selection changes quickly', async () => {
    let resolveFirst;
    const firstPromise = new Promise(resolve => {
      resolveFirst = resolve;
    });
    api.previewProjectFile.mockImplementation(filePath => {
      if (filePath.endsWith('gel_lane1.svg')) return firstPromise;
      return Promise.resolve({
        success: true,
        size: 8192,
        truncated: false,
        binary: false,
        text: 'Second file content',
      });
    });

    manager.selectFile('f-svg');
    manager.selectFile('f-md');
    await flushMicrotasks();

    resolveFirst({
      success: true,
      size: 9200,
      truncated: false,
      binary: false,
      imageDataUrl: SVG_DATA_URL,
    });
    await flushMicrotasks();

    expect(document.querySelector('#selectionInfo .pm-preview-text')?.textContent).toBe('Second file content');
    expect(document.querySelector('#selectionInfo img.pm-preview-image')).toBeNull();
  });

  it('renders macOS-style Gallery View with preview stage, thumbnails, and navigation', async () => {
    manager.setViewMode('gallery');
    await flushMicrotasks();

    const gallery = document.getElementById('fileGallery');
    expect(gallery.style.display).toBe('flex');

    const thumbs = gallery.querySelectorAll('.gallery-thumb-card');
    expect(thumbs.length).toBe(5);

    // Default active file is the first file in sorted order (gel_lane1.svg)
    const stageName = document.querySelector('#galleryStageTitleGroup .gallery-stage-name');
    expect(stageName?.textContent).toBe('gel_lane1.svg');
    expect(document.querySelector('#galleryStageBody img.pm-preview-image')?.src).toBe(SVG_DATA_URL);

    // Image thumbnails in the filmstrip load real <img> elements
    const svgThumbImg = gallery.querySelector('.gallery-thumb-card[data-file-id="f-svg"] img.gallery-thumb-img');
    const pngThumbImg = gallery.querySelector('.gallery-thumb-card[data-file-id="f-png"] img.gallery-thumb-img');
    expect(svgThumbImg?.src).toBe(SVG_DATA_URL);
    expect(pngThumbImg?.src).toBe(PNG_DATA_URL);

    // Non-image files render typed fallback tiles
    const mdFallback = gallery.querySelector('.gallery-thumb-card[data-file-id="f-md"] .gallery-thumb-fallback');
    expect(mdFallback).toBeTruthy();

    // Navigate forward with navigateGallery(1)
    manager.navigateGallery(1);
    await flushMicrotasks();
    const secondFile = manager.getVisibleOrderedFiles()[1];
    expect(manager.selectedFiles.has(secondFile.id)).toBe(true);
    expect(document.querySelector('#galleryStageTitleGroup .gallery-stage-name')?.textContent).toBe(secondFile.name);

    // Navigate back to index 0
    manager.navigateGallery(-1);
    await flushMicrotasks();
    expect(document.getElementById('galleryPrevBtn').disabled).toBe(true);
    expect(document.getElementById('galleryNextBtn').disabled).toBe(false);
  });

  it('supports gallery viewMode in Project Manager native menu state', () => {
    const { normalizeProjectManagerMenuState } = require('../../src/main/menus/project-manager.js');
    expect(normalizeProjectManagerMenuState({ viewMode: 'gallery' }).viewMode).toBe('gallery');
  });
});
