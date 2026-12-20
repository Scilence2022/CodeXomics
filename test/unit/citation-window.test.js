import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { loadScript } from '../helpers/load-script';

const require = createRequire(import.meta.url);

function setupGenomeView() {
  const view = Object.assign(new EventEmitter(), {
    getNativeWindow: () => ({}),
    webContents: Object.assign(new EventEmitter(), {
      isLoading: () => true,
      setWindowOpenHandler: vi.fn(),
    }),
  });
  const reader = {
    webContents: Object.assign(new EventEmitter(), {
      loadURL: vi.fn().mockResolvedValue(undefined),
      session: { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() },
      setWindowOpenHandler: vi.fn(),
    }),
  };
  const openCitation = vi.fn();
  const captureOptions = vi.fn();
  function WebContentsView(options) {
    captureOptions(options);
    return reader;
  }
  const { exported: wm } = loadScript('src/main/window-management.js', {
    require(name) {
      if (name === 'electron') return { WebContentsView };
      if (name === './workspace-host-manager') return { createGenomeView: () => view, openCitation };
      if (name === './circos-ipc') return {};
      if (name === './security-utils') return require('../../src/main/security-utils');
      return require(name);
    },
  });
  wm.setWindowMgmtDependencies({ generateWindowId: () => 'genome', registerGenomeWindow: vi.fn() });
  wm.createWindow();
  return { open: view.webContents.setWindowOpenHandler.mock.calls[0][0], captureOptions, reader, openCitation, view };
}

describe('genome citation links', () => {
  it.each(['https://pubmed.ncbi.nlm.nih.gov/28533366/', 'https://doi.org/10.1000/example'])(
    'opens %s once outside the app CSP session',
    url => {
      const { open, captureOptions, reader, openCitation, view } = setupGenomeView();
      expect(open({ url })).toEqual({ action: 'deny' });
      const { webPreferences } = captureOptions.mock.calls[0][0];
      expect(webPreferences).toMatchObject({
        partition: 'persist:codexomics-external-tools',
        sandbox: true,
        webSecurity: true,
        nodeIntegration: false,
      });
      expect(webPreferences.preload).toBeUndefined();
      expect(reader.webContents.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' });
      expect(openCitation).toHaveBeenCalledExactlyOnceWith(view, reader, new URL(url).hostname, undefined);
      expect(reader.webContents.loadURL).toHaveBeenCalledExactlyOnceWith(url);
    }
  );

  it('leaves local and unrelated popups on their existing path', () => {
    const { open, captureOptions } = setupGenomeView();
    for (const url of ['about:blank', 'file:///report.html', 'https://pubmed.ncbi.nlm.nih.gov.example.com/']) {
      expect(open({ url })).toEqual({ action: 'allow' });
    }
    expect(captureOptions).not.toHaveBeenCalled();
  });
});
