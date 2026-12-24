// @vitest-environment jsdom
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const ScreenshotManager = require('../../src/renderer/modules/ScreenshotManager');
const VisualPerceptionService = require('../../src/renderer/modules/chat/services/VisualPerceptionService');

function panel() {
  const el = document.createElement('div');
  el.id = 'actionReferenceModal';
  el.innerHTML = '<h3>UNSHARED_FIXTURE_TITLE</h3><textarea>UNSHARED_FIXTURE_NOTE</textarea>';
  el.getBoundingClientRect = () => ({ width: 200, height: 100, left: 20, top: 20, right: 220, bottom: 120 });
  document.body.append(el);
  return el;
}
afterEach(() => {document.body.innerHTML = ''; vi.restoreAllMocks();});

describe('protected inline panel privacy', () => {
  it.each([true, false])('blocks observable pixels and metadata on visible private panel (vision=%s)', async supportsVision => {
    panel();
    const capture = vi.fn();
    const service = new VisualPerceptionService({ screenshotManager: { captureScreenshot: capture } }, {
      llmConfigManager: { supportsVision: () => supportsVision },
      getChatboxModelSelection: () => ({ providerKey: 'example', model: 'mock' }),
    });
    const metadata = vi.spyOn(service, 'collectUiContext');
    await expect(service.observeUi({ target: 'full_application', annotateElements: true })).rejects.toThrow('metadata only');
    await expect(service.interactUi({ action: 'click', x: 30, y: 30 })).rejects.toThrow('metadata only');
    expect(capture).not.toHaveBeenCalled();
    expect(metadata).not.toHaveBeenCalled();
  });

  it('allows observation when the protected panel is hidden', async () => {
    const el = panel();
    el.style.display = 'none';
    const service = new VisualPerceptionService({}, {
      llmConfigManager: { supportsVision: () => false },
      getChatboxModelSelection: () => ({ providerKey: 'example', model: 'mock' }),
    });
    const result = await service.observeUi({ target: 'full_application' });
    expect(result.success).toBe(true);
    expect(JSON.stringify(result)).not.toContain('UNSHARED_FIXTURE');
  });

  it('blocks direct AI screenshot capture before paints or native IPC, leaves manual capture guard unchanged', async () => {
    const el = panel();
    const manager = new ScreenshotManager({});
    const paint = vi.spyOn(manager, 'waitForPaint').mockResolvedValue();
    const result = await manager.captureScreenshot({ target: 'full_application', aiInitiated: true });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining('metadata only') });
    expect(paint).not.toHaveBeenCalled();
    el.hidden = true;
    expect(() => ScreenshotManager.assertNoProtectedInlinePanel()).not.toThrow();
  });

  it('discards an in-flight capture when a private panel opens before observation builds context', async () => {
    const captureScreenshot = vi.fn(async () => {
      panel();
      return { success: true, imageData: 'inert mock, not an image' };
    });
    const service = new VisualPerceptionService({ screenshotManager: { captureScreenshot } }, {
      llmConfigManager: { supportsVision: () => true },
      getChatboxModelSelection: () => ({ providerKey: 'example', model: 'mock' }),
    });
    const compress = vi.spyOn(service, 'compressObservationImage');
    await expect(service.observeUi({ target: 'current_view' })).rejects.toThrow('metadata only');
    expect(compress).not.toHaveBeenCalled();
  });
});
