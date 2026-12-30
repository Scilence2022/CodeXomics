/**
 * Add Feature sidebar panel: verifies the refactored Add Feature interface
 * lives in its own left sidebar view, syncs on rail click, opens from
 * showAddFeatureModal, submits features, and resets/returns on cancel.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const UIManager = require('../../src/renderer/modules/UIManager.js');
const UserFeaturesPanel = require('../../src/renderer/modules/browser/UserFeaturesPanel.js');

function renderWorkspace() {
  document.body.innerHTML = `
    <select id="chromosomeSelect"><option value="chr1" selected>chr1</option><option value="chr2">chr2</option></select>
    <main class="main-content sidebar-collapsed" id="mainContent">
      <div class="sidebar-rail" id="sidebarRail">
        <nav class="sidebar-rail-tabs" role="tablist">
          <button class="sidebar-rail-btn active" data-view="display" role="tab"></button>
          <button class="sidebar-rail-btn" data-view="explore" role="tab"></button>
          <button class="sidebar-rail-btn" data-view="addFeature" role="tab"></button>
        </nav>
        <button class="sidebar-rail-btn" id="toggleSidebarFollowLock" aria-pressed="false">
          <i class="fas fa-lock-open"></i>
        </button>
        <button class="sidebar-rail-btn" id="switchSidebarSideBtn"><i class="fas fa-arrow-right"></i></button>
      </div>
      <aside class="sidebar collapsed" id="sidebar" style="width: 280px">
        <div class="sidebar-view active" data-view="display" id="sidebarViewDisplay">
          <div class="sidebar-section" id="tracksSection" data-restorable="true">
            <div class="section-header"><h3>Track Control</h3></div>
          </div>
          <div class="sidebar-view-empty"></div>
          <div class="sidebar-view-restore" hidden></div>
        </div>
        <div class="sidebar-view" data-view="explore" id="sidebarViewExplore">
          <div class="sidebar-section" id="operonsSection" data-restorable="true">
            <div class="section-header"><h3>Operons</h3></div>
          </div>
          <div class="sidebar-view-empty"></div>
          <div class="sidebar-view-restore" hidden></div>
        </div>
        <div class="sidebar-view" data-view="addFeature" id="sidebarViewAddFeature">
          <div class="sidebar-view-title">Add Feature</div>
          <div class="sidebar-section" id="addFeatureSection" data-window-scoped="true">
            <div class="section-header">
              <h3 id="addFeaturePanelTitle">Add Feature</h3>
            </div>
            <form id="addFeatureForm" class="add-feature-panel-form">
              <div class="form-group" id="sequenceSelectionInfo" style="display: none">
                <div class="selection-info">
                  <span id="selectionText">Using selected sequence region</span>
                </div>
              </div>
              <div class="form-group">
                <label for="featureType">Feature Type:</label>
                <select id="featureType" class="select">
                  <option value="gene">Gene</option>
                  <option value="CDS">CDS (Coding Sequence)</option>
                  <option value="promoter">Promoter</option>
                </select>
              </div>
              <div class="form-group">
                <label for="featureName">Name/Label:</label>
                <input type="text" id="featureName" class="input-full" />
              </div>
              <div class="form-group">
                <label for="featureChromosome">Chromosome:</label>
                <select id="featureChromosome" class="select"></select>
              </div>
              <div class="add-feature-coords-row">
                <div class="form-group">
                  <label for="featureStart">Start Position:</label>
                  <input type="number" id="featureStart" min="1" class="input-full" />
                </div>
                <div class="form-group">
                  <label for="featureEnd">End Position:</label>
                  <input type="number" id="featureEnd" min="1" class="input-full" />
                </div>
              </div>
              <div class="form-group">
                <label for="featureStrand">Strand:</label>
                <select id="featureStrand" class="select">
                  <option value="1">Forward (+)</option>
                  <option value="-1">Reverse (-)</option>
                  <option value="0">Both/Unknown</option>
                </select>
              </div>
              <div class="form-group">
                <label for="featureDescription">Description (optional):</label>
                <textarea id="featureDescription" class="input-full" rows="3"></textarea>
              </div>
              <div class="form-group" id="primerSequenceGroup" style="display: none">
                <input type="text" id="primerOligoSequence" class="input-full" />
              </div>
              <div class="add-feature-panel-actions">
                <button type="submit" id="addFeatureBtn" class="btn btn-primary">Add Feature</button>
                <button type="button" id="cancelAddFeatureBtn" class="btn btn-secondary">Cancel</button>
              </div>
            </form>
          </div>
        </div>
      </aside>
      <div id="sidebarSplitter" class="collapsed"><button id="splitterToggleBtn"><i></i></button></div>
    </main>
  `;

  const sidebar = document.getElementById('sidebar');
  Object.defineProperty(sidebar, 'offsetWidth', {
    configurable: true,
    get: () => (sidebar.classList.contains('collapsed') ? 0 : parseInt(sidebar.style.width, 10) || 0),
  });
}

function createBrowser() {
  const browser = {
    currentSequence: {
      chr1: 'A'.repeat(5000),
      chr2: 'C'.repeat(3000),
    },
    currentPosition: { start: 99, end: 500 },
    currentSequenceSelection: null,
    userDefinedFeatures: {},
    currentAnnotations: {},
    clearSequenceSelection: vi.fn(),
    displayGenomeView: vi.fn(),
    sequenceUtils: { displayEnhancedSequence: vi.fn() },
    initializeSequenceSelection: vi.fn(),
    updateCopyButtonState: vi.fn(),
    toggleAddFeaturesDropdown: vi.fn(),
    hideAddFeaturesDropdown: vi.fn(),
    toggleActionsDropdown: vi.fn(),
    hideActionsDropdown: vi.fn(),
    updatePrimerSequenceFieldVisibility(type) {
      return UserFeaturesPanel.updatePrimerSequenceFieldVisibility(type);
    },
    populateChromosomeSelectForFeature(selectEl) {
      return UserFeaturesPanel.populateChromosomeSelectForFeature(browser, selectEl);
    },
    showAddFeatureModal(type) {
      return UserFeaturesPanel.showAddFeatureModal(browser, type);
    },
    syncAddFeaturePanel() {
      return UserFeaturesPanel.syncAddFeaturePanel(browser);
    },
    addUserFeature() {
      return UserFeaturesPanel.addUserFeature(browser);
    },
  };

  const uiManager = new UIManager(browser);
  clearTimeout(uiManager._uiInitializationTimer);
  browser.uiManager = uiManager;
  uiManager.initializeSidebarViews();
  UserFeaturesPanel.initializeUserFeatures(browser);
  return browser;
}

describe('Add Feature left sidebar panel', () => {
  beforeEach(() => {
    localStorage.clear();
    globalThis.notify = vi.fn();
    renderWorkspace();
  });

  afterEach(() => {
    localStorage.clear();
    delete globalThis.notify;
    vi.restoreAllMocks();
  });

  it('places the Add Feature panel in index.html sidebar and removes the legacy modal', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'src/renderer/index.html'), 'utf8');
    expect(html).toContain('data-view="addFeature"');
    expect(html).toContain('id="sidebarViewAddFeature"');
    expect(html).toContain('id="addFeatureSection"');
    expect(html).toContain('id="addFeatureForm"');
    expect(html).not.toContain('id="addFeatureModal"');
  });

  it('opens and expands the left sidebar panel when showAddFeatureModal is called', () => {
    const browser = createBrowser();
    browser.currentSequenceSelection = {
      chromosome: 'chr2',
      start: 100,
      end: 250,
      coordinateSystem: 'zero-based-inclusive',
    };

    browser.showAddFeatureModal('CDS');

    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(false);
    expect(browser.uiManager.getActiveSidebarView()).toBe('addFeature');
    expect(document.getElementById('addFeaturePanelTitle').textContent).toBe('Add CDS');
    expect(document.getElementById('featureType').value).toBe('CDS');
    expect(document.getElementById('featureChromosome').value).toBe('chr2');
    expect(document.getElementById('featureStart').value).toBe('101');
    expect(document.getElementById('featureEnd').value).toBe('251');
    expect(document.getElementById('sequenceSelectionInfo').style.display).toBe('block');
    expect(document.activeElement).toBe(document.getElementById('featureName'));
  });

  it('syncs chromosome list and coordinates when opened directly from the sidebar rail', () => {
    const browser = createBrowser();
    const railBtn = document.querySelector('#sidebarRail .sidebar-rail-btn[data-view="addFeature"]');

    railBtn.click();

    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(false);
    expect(browser.uiManager.getActiveSidebarView()).toBe('addFeature');
    expect(document.getElementById('featureChromosome').options.length).toBe(2);
    expect(document.getElementById('featureChromosome').value).toBe('chr1');
    expect(document.getElementById('featureStart').value).toBe('100');
    expect(document.getElementById('featureEnd').value).toBe('500');
  });

  it('submits a new feature via the sidebar form and resets inputs without a modal', async () => {
    const browser = createBrowser();
    browser.showAddFeatureModal('CDS');

    document.getElementById('featureName').value = 'orfA';
    document.getElementById('featureDescription').value = 'Test coding sequence';
    document.getElementById('addFeatureForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await Promise.resolve();

    expect(browser.userDefinedFeatures.chr1).toHaveLength(1);
    expect(browser.userDefinedFeatures.chr1[0]).toMatchObject({
      type: 'CDS',
      start: 100,
      end: 500,
      strand: 1,
      qualifiers: {
        gene: 'orfA',
        product: 'Test coding sequence',
        note: 'Test coding sequence',
        user_defined: true,
      },
    });
    expect(document.getElementById('featureName').value).toBe('');
    expect(document.getElementById('featureDescription').value).toBe('');
    expect(browser.displayGenomeView).toHaveBeenCalledWith('chr1', browser.currentSequence.chr1);
  });

  it('resets the form and returns to the previous sidebar view when Cancel is clicked', () => {
    const browser = createBrowser();
    browser.uiManager.setActiveSidebarView('explore');
    browser.showAddFeatureModal('promoter');
    document.getElementById('featureName').value = 'pTac';

    document.getElementById('cancelAddFeatureBtn').click();

    expect(document.getElementById('featureName').value).toBe('');
    expect(browser.uiManager.getActiveSidebarView()).toBe('explore');
  });

  it('preserves draft inputs across panel switches and offers Use new selection instead of overwriting (T11)', () => {
    const browser = createBrowser();
    browser.showAddFeatureModal('gene');

    document.getElementById('featureName').value = 'draftGene';
    document.getElementById('featureStart').value = '150';
    document.getElementById('featureStart').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('featureEnd').value = '350';
    document.getElementById('featureEnd').dispatchEvent(new Event('input', { bubbles: true }));

    // Auto-follow is paused while Add Feature draft is active
    window.UserFeaturesPanel = UserFeaturesPanel;
    expect(browser.uiManager.isSidebarEditingActive()).toBe(true);

    // Switch to another panel, change sequence selection, and return
    browser.uiManager.setActiveSidebarView('explore');
    browser.currentSequenceSelection = {
      chromosome: 'chr2',
      start: 500,
      end: 700,
      coordinateSystem: 'one-based-inclusive',
    };
    browser.uiManager.setActiveSidebarView('addFeature');

    // Draft name and manually edited coordinates are preserved
    expect(document.getElementById('featureName').value).toBe('draftGene');
    expect(document.getElementById('featureStart').value).toBe('150');
    expect(document.getElementById('featureEnd').value).toBe('350');

    // Explicit button lets the user opt into the new selection
    const applyBtn = document.getElementById('applyNewSelectionToFeatureBtn');
    expect(applyBtn).not.toBeNull();
    applyBtn.click();
    expect(document.getElementById('featureChromosome').value).toBe('chr2');
    expect(document.getElementById('featureStart').value).toBe('500');
    expect(document.getElementById('featureEnd').value).toBe('700');
  });
});
