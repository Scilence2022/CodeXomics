/* eslint-disable no-new-func */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';

const VIEWER_PATH = path.join(process.cwd(), 'src/renderer/modules/ProteinStructureViewer.js');

function loadProteinStructureViewer() {
  const code = fs.readFileSync(VIEWER_PATH, 'utf-8');

  // Create mock environment variables
  const mockWindow = {
    addEventListener: vi.fn(),
    open: vi.fn(),
    themeManager: {
      getCurrentStyle: () => 'professional',
      stylePresets: {
        professional: {
          variables: {
            '--primary-color': '#0d7377',
            '--bg-primary': '#ffffff',
          },
        },
        midnight: {
          variables: {
            '--primary-color': '#0891b2',
            '--bg-primary': '#0f172a',
          },
        },
      },
    },
    document: {
      createElement: () => ({
        getContext: () => ({
          getExtension: () => null,
          getParameter: () => '',
        }),
      }),
      head: {
        appendChild: vi.fn(),
      },
    },
  };

  const mockModule = { exports: {} };

  // Run the module in clean scope
  const runModule = new Function('window', 'document', 'navigator', 'module', `${code}; return module.exports;`);

  const ProteinStructureViewerClass = runModule(
    mockWindow,
    mockWindow.document,
    { userAgent: 'mock-agent', platform: 'mock-platform' },
    mockModule
  );

  return { ProteinStructureViewerClass, mockWindow };
}

describe('ProteinStructureViewer Theme Propagation', () => {
  let ProteinStructureViewerClass;
  let viewer;
  let mockWindow;

  beforeEach(() => {
    const loaded = loadProteinStructureViewer();
    ProteinStructureViewerClass = loaded.ProteinStructureViewerClass;
    mockWindow = loaded.mockWindow;

    // Instantiate class
    viewer = new ProteinStructureViewerClass();
  });

  it('should initialize successfully and register uiStyleChanged listener', () => {
    expect(viewer).toBeDefined();
    expect(mockWindow.addEventListener).toHaveBeenCalledWith('uiStyleChanged', expect.any(Function));
  });

  it('should normalize tool representation and confidence coloring options for NGL', () => {
    expect(
      viewer.normalizeViewerOptions({
        representation: 'ball_stick',
        colorScheme: 'temperature',
        showLigands: false,
        showWaters: true,
        centerOnLigand: true,
      })
    ).toEqual({
      representation: 'ball+stick',
      colorScheme: 'bfactor',
      showLigands: false,
      showWaters: true,
      centerOnLigand: true,
    });
  });

  it('should apply current theme immediately on window creation', () => {
    const mockDoc = {
      getElementById: vi.fn(() => ({ textContent: '' })),
      write: vi.fn(),
      close: vi.fn(),
      body: {
        classList: {
          remove: vi.fn(),
          add: vi.fn(),
        },
      },
      documentElement: {
        setAttribute: vi.fn(),
        style: {
          setProperty: vi.fn(),
        },
      },
    };

    const mockOpenWindow = {
      document: mockDoc,
      onload: null,
      addEventListener: vi.fn(),
    };

    mockWindow.open.mockReturnValue(mockOpenWindow);
    vi.spyOn(viewer, 'loadViewerLibrary').mockImplementation(() => new Promise(() => {}));

    // Call openStructureViewer
    viewer.openStructureViewer('PDB_DATA_HERE', '6CYZ', '6CYZ');

    expect(mockDoc.write).toHaveBeenCalled();
    expect(mockDoc.close).toHaveBeenCalled();

    // Verify theme was applied immediately
    expect(mockDoc.body.classList.remove).toHaveBeenCalledWith(
      'style-default',
      'style-professional',
      'style-minimal',
      'style-pastel',
      'style-amy',
      'style-red',
      'style-elegant',
      'style-midnight'
    );
    expect(mockDoc.body.classList.add).toHaveBeenCalledWith('style-professional');
    expect(mockDoc.documentElement.setAttribute).toHaveBeenCalledWith('data-ui-style', 'professional');
    expect(mockDoc.documentElement.style.setProperty).toHaveBeenCalledWith('--primary-color', '#0d7377');
    expect(mockDoc.documentElement.style.setProperty).toHaveBeenCalledWith('--bg-primary', '#ffffff');
  });

  it('should propagate new theme styles to all open windows when style changes', () => {
    // Set up mock window in the tracking map
    const mockDoc = {
      body: {
        classList: {
          remove: vi.fn(),
          add: vi.fn(),
        },
      },
      documentElement: {
        setAttribute: vi.fn(),
        style: {
          setProperty: vi.fn(),
        },
      },
    };

    const mockOpenWindow = {
      document: mockDoc,
      closed: false,
    };

    viewer.structureWindows.set('test-window-1', mockOpenWindow);

    // Call applyThemeToAllWindows
    const preset = mockWindow.themeManager.stylePresets.midnight;
    viewer.applyThemeToAllWindows('midnight', preset);

    // Verify theme update propagates to the mock window
    expect(mockDoc.body.classList.remove).toHaveBeenCalled();
    expect(mockDoc.body.classList.add).toHaveBeenCalledWith('style-midnight');
    expect(mockDoc.documentElement.setAttribute).toHaveBeenCalledWith('data-ui-style', 'midnight');
    expect(mockDoc.documentElement.style.setProperty).toHaveBeenCalledWith('--primary-color', '#0891b2');
    expect(mockDoc.documentElement.style.setProperty).toHaveBeenCalledWith('--bg-primary', '#0f172a');
  });

  it('should clean up closed windows from the tracking map during propagation', () => {
    const mockOpenWindow = {
      closed: false,
      document: {
        body: { classList: { remove: vi.fn(), add: vi.fn() } },
        documentElement: { setAttribute: vi.fn(), style: { setProperty: vi.fn() } },
      },
    };

    const mockClosedWindow = {
      closed: true,
    };

    viewer.structureWindows.set('active-window', mockOpenWindow);
    viewer.structureWindows.set('closed-window', mockClosedWindow);

    expect(viewer.structureWindows.size).toBe(2);

    const preset = mockWindow.themeManager.stylePresets.midnight;
    viewer.applyThemeToAllWindows('midnight', preset);

    // Closed window should be removed, active window should remain
    expect(viewer.structureWindows.has('closed-window')).toBe(false);
    expect(viewer.structureWindows.has('active-window')).toBe(true);
    expect(viewer.structureWindows.size).toBe(1);
  });
});

describe('ProteinStructureViewer camera and model controls', () => {
  let viewer;
  let viewerWindow;
  let camera;
  let component;
  let stage;
  let doc;

  beforeEach(() => {
    const { ProteinStructureViewerClass } = loadProteinStructureViewer();
    viewer = new ProteinStructureViewerClass();
    doc = new DOMParser().parseFromString(viewer.getViewerHTML(), 'text/html');
    let distance = 100;
    let changed;
    camera = {
      signals: {
        changed: {
          add: fn => {
            changed = fn;
          },
        },
      },
      getCameraDistance: () => distance,
      distance: vi.fn(next => {
        distance = next;
        changed?.();
      }),
    };
    component = {
      structure: {
        eachChain: callback => {
          callback({ chainname: 'A' });
          callback({ chainname: 'A' });
        },
        residueStore: { count: 2 },
        atomCount: 3,
        getAtomSet: vi.fn(() => ({ getSize: () => 1 })),
      },
      autoView: vi.fn(selection => camera.distance(selection === 'hetero and not water' ? 25 : 100)),
      addRepresentation: vi.fn(() => ({ setVisibility: vi.fn(), setParameters: vi.fn() })),
      removeRepresentation: vi.fn(),
    };
    stage = {
      viewerControls: camera,
      loadFile: vi.fn().mockResolvedValue(component),
      setSpin: vi.fn(),
      handleResize: vi.fn(),
      dispose: vi.fn(),
    };
    viewerWindow = {
      document: doc,
      Blob,
      ResizeObserver: class {
        observe() {}
        disconnect() {}
      },
      NGL: {
        Stage: class {
          constructor() {
            return stage;
          }
        },
        Selection: class {
          constructor(selection) {
            this.selection = selection;
          }
        },
      },
      getComputedStyle: () => ({ backgroundColor: 'rgb(0, 0, 0)' }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  });

  const byId = (doc, id) => doc.getElementById(id);

  it('zooms the camera with buttons, scroll, trackpad pinch and keyboard, then fits the model', async () => {
    await viewer.initializeNGLViewer(viewerWindow, 'ATOM', 'TEST');
    expect(byId(doc, 'structure-summary').textContent).toBe('Chains 1 · Residues 2 · Atoms 3');
    const viewport = byId(doc, 'viewport');
    const readout = byId(doc, 'zoom-level');
    byId(doc, 'zoom-in').click();
    expect(camera.getCameraDistance()).toBe(80);
    expect(readout.textContent).toBe('125%');
    const pinch = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true });
    viewport.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);
    expect(camera.getCameraDistance()).toBeLessThan(80);
    viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
    expect(camera.getCameraDistance()).toBeCloseTo(80);
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
    expect(camera.getCameraDistance()).toBeCloseTo(100);
    for (let i = 0; i < 20; i++) byId(doc, 'zoom-in').click();
    expect(readout.textContent).toBe('800%');
    viewport.dispatchEvent(new KeyboardEvent('keydown', { key: '0' }));
    expect(readout.textContent).toBe('100%');
  });

  it('honors initial display options and refits to a ligand without replacing the model', async () => {
    await viewer.initializeNGLViewer(viewerWindow, 'ATOM', 'TEST', { representation: 'surface', showLigands: false });
    expect(component.addRepresentation).toHaveBeenCalledExactlyOnceWith('surface', {
      colorScheme: 'chainid',
      sele: 'polymer',
    });
    byId(doc, 'fit-ligand').click();
    expect(byId(doc, 'show-ligands').checked).toBe(true);
    expect(component.autoView).toHaveBeenLastCalledWith('hetero and not water', 0);
    expect(component.removeRepresentation).not.toHaveBeenCalled();
    byId(doc, 'fit-model').click();
    expect(component.autoView).toHaveBeenLastCalledWith('polymer or (hetero and not water)', 0);
  });

  it('disposes the stage when loading fails and leaves the toolbar disabled', async () => {
    stage.loadFile.mockRejectedValueOnce(new Error('parse error'));
    await expect(viewer.initializeNGLViewer(viewerWindow, 'ATOM', 'TEST')).rejects.toThrow('parse error');
    expect(stage.dispose).toHaveBeenCalledOnce();
    expect(byId(doc, 'viewer-controls').disabled).toBe(true);
  });
});
