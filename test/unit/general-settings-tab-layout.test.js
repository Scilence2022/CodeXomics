/**
 * General Settings tab layout.
 *
 * Drag settings sit with the other controls that change what the view draws.
 */
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

const indexHtml = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf8');
const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
const modal = doc.getElementById('generalSettingsModal');

const tabOf = id => modal.querySelector(`#${id}`).closest('.tab-content').id;
const sectionsOf = tabId =>
  [...modal.querySelectorAll(`#${tabId} .settings-section h4`)].map(h => h.textContent.trim());

describe('General Settings tab layout', () => {
  it('has one content panel per tab button, in the same order', () => {
    const tabs = [...modal.querySelectorAll('.llm-provider-tabs .tab-button')].map(b => b.dataset.tab);
    expect(tabs).toEqual([
      'appearance',
      'visualization',
      'toolbar',
      'navigation',
      'features',
      'assistantAccess',
      'caching',
      'security',
      'export',
      'about',
    ]);
    const panels = [...modal.querySelectorAll('.tab-content')].map(p => p.id);
    expect(panels).toEqual(tabs.map(t => `${t}-tab`));
    expect(modal.querySelectorAll('.tab-content.active')).toHaveLength(1);
    expect(modal.querySelector('#performance-tab')).toBe(null);
  });

  it('keeps Caching and Workspace SQLite Storage while omitting the unused general memory controls', () => {
    expect(sectionsOf('caching-tab')).toEqual(['Caching', 'Workspace SQLite Storage']);
    expect(modal.querySelector('#maxSequenceLength, #renderingMode')).toBeNull();
    expect(doc.querySelector('#multiAgentSettingsModal #runtime-tab #memoryCacheEnabled')).not.toBeNull();
    expect(doc.querySelector('#multiAgentSettingsModal #longTermMemorySection')).toBeNull();
    expect(doc.querySelector('#memorySettingsModal #longTermMemorySection')).not.toBeNull();
    expect(doc.querySelector('#knowledgeSettingsModal #knowledgeBaseSettingsSection')).not.toBeNull();
    expect(tabOf('enableFileCache')).toBe('caching-tab');
    expect(tabOf('clearCacheBtn')).toBe('caching-tab');
  });

  it('puts the drag settings under Visualization with the track settings', () => {
    expect(sectionsOf('visualization-tab')).toEqual(['Tracks', 'Sequence Display', 'Dragging the View']);
    for (const id of [
      'maxGenesDisplay',
      'trackHeight',
      'minLineSpacing',
      'dragUpdateGeneFeatures',
      'enableGlobalDragging',
      'dragRealtimeSequenceUpdate',
    ]) {
      expect(tabOf(id)).toBe('visualization-tab');
    }
  });

  it('separates navigation, search, sequence, assistant and service preferences', () => {
    expect(sectionsOf('navigation-tab')).toEqual(['Mouse Wheel Zoom']);
    expect(tabOf('enableWheelZoom')).toBe('navigation-tab');
    expect(doc.querySelector('#searchHistorySize')).toBeNull();
    expect(doc.querySelector('#searchSettingsModal #enableFuzzySearch')).toBeTruthy();
    expect(tabOf('enableGCContent')).toBe('features-tab');
    expect(tabOf('enableLLMIntegration')).toBe('assistantAccess-tab');
    expect(doc.querySelector('#deepGeneResearchUrl, #chopchopUrl, #progenFixerUrl')).toBeNull();
    expect(doc.querySelectorAll('#externalToolsModal .settings-section input[type="url"]')).toHaveLength(3);
    expect(tabOf('enableAnimations')).toBe('appearance-tab');
    expect(tabOf('compactMode')).toBe('appearance-tab');
  });

  it('opens wide enough for the tab bar', () => {
    const content = modal.querySelector('.modal-content');
    expect(Number.parseInt(content.style.width, 10)).toBeGreaterThanOrEqual(900);
  });
});
