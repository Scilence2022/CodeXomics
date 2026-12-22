import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const SidebarControls = createRequire(import.meta.url)('../../src/renderer/modules/browser/SidebarControls.js');

describe('Track dropdown and sidebar visibility', () => {
  let browser;
  const box = id => document.getElementById(id);

  beforeEach(() => {
    document.body.innerHTML = `
      <select id="chromosomeSelect"></select>
      <input type="checkbox" id="trackGenes" value="genes">
      <input type="checkbox" id="trackGC" value="gc">
      <div id="sidebarTrackControls">
        <input type="checkbox" id="primary" value="genes">
        <input type="checkbox" id="extra" value="annotation_a">
        <input type="checkbox" id="sidebarGC" value="gc">
      </div>`;
    browser = {
      visibleTracks: new Set(['annotation_a']),
      annotationTracks: [{ id: 'a' }],
      trackVisibility: {},
      updateTrackVisibilityUI: () => SidebarControls.updateTrackVisibilityUI(browser),
    };
    browser.updateTrackVisibilityUI();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('preserves individual annotation choices across rapid changes from either control', () => {
    expect(box('trackGenes').indeterminate).toBe(true);
    box('trackGC').checked = true;
    SidebarControls.changeTrackVisibility(browser, box('trackGC'), true);
    expect(box('sidebarGC').checked).toBe(true);
    expect(browser.visibleTracks).toEqual(new Set(['annotation_a', 'gc']));

    box('primary').checked = true;
    SidebarControls.changeTrackVisibility(browser, box('primary'), false);
    expect(box('trackGenes').indeterminate).toBe(false);
    expect(box('trackGenes').checked).toBe(true);
    expect(browser.trackVisibility.gc).toBe(true);
  });

  it('toggles the whole annotation group only from the dropdown', () => {
    for (const checked of [false, true]) {
      box('trackGenes').checked = checked;
      SidebarControls.changeTrackVisibility(browser, box('trackGenes'), true);
      expect(box('primary').checked).toBe(checked);
      expect(box('extra').checked).toBe(checked);
      expect(box('trackGenes').indeterminate).toBe(false);
    }
    box('extra').checked = false;
    SidebarControls.changeTrackVisibility(browser, box('extra'), false);
    expect(browser.visibleTracks).toEqual(new Set(['genes']));
    expect(box('trackGenes').indeterminate).toBe(true);
  });
});
