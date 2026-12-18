/**
 * Sidebar views: the rail switches between grouped views of sidebar sections.
 * A section's open/closed state stays in style.display; the active view only
 * decides which group is rendered.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import { readFileSync } from 'fs';

const require = createRequire(import.meta.url);
const UIManager = require('../../src/renderer/modules/UIManager.js');

const section = (id, title, { restorable = false, hidden = false } = {}) => `
  <div class="sidebar-section" id="${id}"${restorable ? ' data-restorable="true"' : ''}${
    hidden ? ' style="display: none;"' : ''
  }>
    <div class="section-header"><h3>${title}</h3>
      <button class="close-panel-btn" data-panel="${id}"><i class="fas fa-times"></i></button>
    </div>
    <div class="body">${title} body</div>
  </div>`;

function renderSidebar() {
  document.body.innerHTML = `
    <main class="main-content">
      <div id="sidebarRail">
        <button class="sidebar-rail-btn active" data-view="display"></button>
        <button class="sidebar-rail-btn" data-view="inspect"><span class="sidebar-rail-dot" hidden></span></button>
        <button class="sidebar-rail-btn" data-view="explore"><span class="sidebar-rail-badge" hidden></span></button>
        <button class="sidebar-rail-btn" id="toggleSidebarFollowLock" aria-pressed="false">
          <i class="fas fa-lock-open"></i>
        </button>
        <button class="sidebar-rail-btn" id="switchSidebarSideBtn"><i class="fas fa-arrow-right"></i></button>
      </div>
      <aside id="sidebar" style="width: 280px">
        <div class="sidebar-view active" data-view="display">
          ${section('tracksSection', 'Track Control', { restorable: true })}
          ${section('featuresSection', 'Show Features', { restorable: true })}
          <div class="sidebar-view-empty"></div>
          <div class="sidebar-view-restore" hidden></div>
        </div>
        <div class="sidebar-view" data-view="inspect" data-transient="true">
          ${section('geneDetailsSection', 'Gene Details', { hidden: true })}
          <div class="sidebar-view-empty"></div>
          <div class="sidebar-view-restore" hidden></div>
        </div>
        <div class="sidebar-view" data-view="explore">
          ${section('operonsSection', 'Operons in View', { restorable: true })}
          ${section('searchResultsSection', 'Search Results', { hidden: true })}
          <div class="sidebar-view-empty"></div>
          <div class="sidebar-view-restore" hidden></div>
        </div>
      </aside>
      <div id="sidebarSplitter"><button id="splitterToggleBtn"><i></i></button></div>
    </main>
  `;
  const sidebar = document.getElementById('sidebar');
  Object.defineProperty(sidebar, 'offsetWidth', {
    configurable: true,
    get: () => (sidebar.classList.contains('collapsed') ? 0 : parseInt(sidebar.style.width, 10) || 0),
  });
}

function createManager(genomeBrowser = {}) {
  const manager = new UIManager(genomeBrowser);
  clearTimeout(manager._uiInitializationTimer);
  manager.initializeSidebarViews();
  return manager;
}

const activeView = () => document.querySelector('#sidebar > .sidebar-view.active')?.dataset.view;
const flushObserver = () => new Promise(resolve => setTimeout(resolve, 0));

describe('UIManager sidebar views', () => {
  beforeEach(() => {
    localStorage.clear();
    renderSidebar();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps Info in a separate tab group at the bottom of the rail', () => {
    const html = readFileSync('src/renderer/index.html', 'utf8');
    const page = new DOMParser().parseFromString(html, 'text/html');
    const infoButton = page.querySelector('#sidebarRail .sidebar-rail-btn[data-view="info"]');
    const infoGroup = infoButton?.parentElement;

    expect(infoButton?.getAttribute('role')).toBe('tab');
    expect(infoButton?.closest('.sidebar-rail-tabs')).toBeNull();
    expect(infoGroup?.classList.contains('sidebar-rail-info')).toBe(true);
    expect(infoGroup?.getAttribute('role')).toBe('tablist');
    expect(infoGroup?.nextElementSibling).toBeNull();
  });

  it('moves the collapsed sidebar, restores its side on reload, and mirrors the toggle arrows', () => {
    const manager = createManager();
    const main = document.querySelector('.main-content');
    const button = document.getElementById('switchSidebarSideBtn');
    manager.setSidebarCollapsed(true);
    expect(document.querySelector('#splitterToggleBtn i').classList.contains('fa-chevron-right')).toBe(true);

    button.click();
    expect(main.dataset.sidebarSide).toBe('right');
    expect(button.getAttribute('aria-label')).toBe('Move sidebar to the left');
    expect(document.getElementById('sidebar').classList.contains('collapsed')).toBe(true);
    expect(document.querySelector('#splitterToggleBtn i').classList.contains('fa-chevron-left')).toBe(true);

    renderSidebar();
    const reloaded = createManager();
    expect(document.querySelector('.main-content').dataset.sidebarSide).toBe('right');
    reloaded.setSidebarCollapsed(false);
    expect(document.querySelector('#splitterToggleBtn i').classList.contains('fa-chevron-right')).toBe(true);

    document.getElementById('switchSidebarSideBtn').click();
    expect(document.querySelector('.main-content').dataset.sidebarSide).toBe('left');
    expect(document.querySelector('#splitterToggleBtn i').classList.contains('fa-chevron-left')).toBe(true);
  });

  it('widens the right-docked sidebar when the splitter moves left', () => {
    const manager = createManager();
    const sidebar = document.getElementById('sidebar');
    const splitter = document.getElementById('sidebarSplitter');
    const dispatchPointer = (type, clientX) => {
      const event = new MouseEvent(type, { clientX, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      splitter.dispatchEvent(event);
    };

    splitter.setPointerCapture = vi.fn();
    manager.initializeSidebarSplitter();
    document.getElementById('switchSidebarSideBtn').click();

    dispatchPointer('pointerdown', 600);
    dispatchPointer('pointerup', 560);
    expect(sidebar.style.width).toBe('320px');

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(sidebar.style.width).toBe('310px');
  });

  it('switches to the view that holds a panel when the panel is shown', () => {
    const manager = createManager();

    manager.showPanel('geneDetailsSection');

    expect(activeView()).toBe('inspect');
    expect(document.querySelector('[data-view="inspect"].sidebar-rail-btn').classList.contains('active')).toBe(true);
    expect(document.querySelector('[data-view="display"].sidebar-rail-btn').classList.contains('active')).toBe(false);
  });

  it('pauses automatic panel reveals while locked and resumes them when unlocked', async () => {
    const manager = createManager();
    const lock = document.getElementById('toggleSidebarFollowLock');
    const details = document.getElementById('geneDetailsSection');
    const sidebar = document.getElementById('sidebar');
    manager.setSidebarCollapsed(true);
    details.classList.add('section-collapsed');

    lock.click();
    expect(lock.getAttribute('aria-pressed')).toBe('true');
    expect(lock.querySelector('i').classList.contains('fa-lock')).toBe(true);
    expect(lock.hasAttribute('aria-selected')).toBe(false);
    manager.showPanel('geneDetailsSection', { automatic: true });
    await flushObserver();

    expect(activeView()).toBe('display');
    expect(sidebar.classList.contains('collapsed')).toBe(true);
    expect(details.classList.contains('section-collapsed')).toBe(true);
    expect(document.querySelector('.sidebar-rail-dot').hidden).toBe(false);
    expect(document.querySelector('[data-view="inspect"].sidebar-rail-btn').getAttribute('aria-selected')).toBe(
      'false'
    );

    document.querySelector('[data-view="inspect"].sidebar-rail-btn').click();
    expect(activeView()).toBe('inspect');
    expect(sidebar.classList.contains('collapsed')).toBe(false);

    manager.setActiveSidebarView('display');
    lock.click();
    expect(activeView()).toBe('display');
    expect(lock.getAttribute('aria-pressed')).toBe('false');
    expect(lock.querySelector('i').classList.contains('fa-lock-open')).toBe(true);

    manager.showPanel('geneDetailsSection', { automatic: true });
    expect(activeView()).toBe('inspect');
    expect(details.classList.contains('section-collapsed')).toBe(false);
  });

  it('restores the lock and keeps Inspect active when its selection clears', async () => {
    localStorage.setItem('sidebarFollowLocked', 'true');
    const manager = createManager();
    const lock = document.getElementById('toggleSidebarFollowLock');
    expect(lock.getAttribute('aria-pressed')).toBe('true');

    manager.showPanel('geneDetailsSection');
    expect(activeView()).toBe('inspect');
    document.getElementById('geneDetailsSection').style.display = 'none';
    await flushObserver();
    expect(activeView()).toBe('inspect');

    lock.click();
    expect(localStorage.getItem('sidebarFollowLocked')).toBe('false');
  });

  it('collapses the sidebar when the active rail button is clicked again, and reopens on a view', () => {
    const manager = createManager();
    const sidebar = document.getElementById('sidebar');

    manager.handleSidebarRailClick('display');
    expect(sidebar.classList.contains('collapsed')).toBe(true);
    expect(document.getElementById('sidebarRail').classList.contains('sidebar-hidden')).toBe(true);

    manager.handleSidebarRailClick('explore');
    expect(sidebar.classList.contains('collapsed')).toBe(false);
    expect(activeView()).toBe('explore');
  });

  it('returns from the transient Inspect view once its last panel closes', async () => {
    const manager = createManager();
    manager.setActiveSidebarView('explore');
    manager.showPanel('geneDetailsSection');
    expect(activeView()).toBe('inspect');

    document.getElementById('geneDetailsSection').style.display = 'none';
    await flushObserver();

    expect(activeView()).toBe('explore');
  });

  it('never persists the transient Inspect view as the startup view', () => {
    const manager = createManager();
    manager.setActiveSidebarView('explore');
    manager.setActiveSidebarView('inspect');

    expect(localStorage.getItem('sidebarActiveView')).toBe('explore');
  });

  it('offers a restore chip for a closed restorable panel and reopens it from the chip', async () => {
    const manager = createManager({ clearGeneSelection: () => {} });

    manager.closePanel('tracksSection');
    await flushObserver();

    const tracks = document.getElementById('tracksSection');
    tracks.hidden = true;
    await flushObserver();
    expect(document.querySelector('[data-view="display"] .sidebar-restore-chip')).toBeNull();
    tracks.hidden = false;
    await flushObserver();
    const chip = document.querySelector('[data-view="display"] .sidebar-restore-chip');
    expect(chip?.dataset.panel).toBe('tracksSection');
    expect(chip.textContent.trim()).toBe('Track Control');

    chip.click();
    expect(document.getElementById('tracksSection').style.display).toBe('block');
    expect(document.querySelector('[data-view="display"] .sidebar-view-restore').hidden).toBe(true);
  });

  it('marks a view empty when none of its panels are open', () => {
    const manager = createManager();
    manager.refreshSidebarViews();

    expect(document.querySelector('.sidebar-view[data-view="inspect"]').classList.contains('is-empty')).toBe(true);
    expect(document.querySelector('.sidebar-view[data-view="display"]').classList.contains('is-empty')).toBe(false);
  });

  it('collapses a section from its header, persists it, and ignores clicks on header buttons', () => {
    createManager();
    const tracks = document.getElementById('tracksSection');

    tracks.querySelector('.section-header h3').click();
    expect(tracks.classList.contains('section-collapsed')).toBe(true);
    expect(JSON.parse(localStorage.getItem('sidebarCollapsedSections'))).toEqual(['tracksSection']);

    tracks.querySelector('.close-panel-btn').click();
    expect(tracks.classList.contains('section-collapsed')).toBe(true);

    // A fresh renderer restores the collapsed state
    renderSidebar();
    createManager();
    expect(document.getElementById('tracksSection').classList.contains('section-collapsed')).toBe(true);
  });

  it('expands a collapsed section when it is revealed', () => {
    const manager = createManager();
    manager.toggleSidebarSectionCollapsed('operonsSection', false);
    expect(document.getElementById('operonsSection').classList.contains('section-collapsed')).toBe(true);

    manager.revealSidebarPanel('operonsSection');

    expect(activeView()).toBe('explore');
    expect(document.getElementById('operonsSection').classList.contains('section-collapsed')).toBe(false);
  });

  it('shows the search result count on the Explore rail button while results are open', () => {
    const manager = createManager({ navigationManager: { searchResults: [{}, {}, {}] } });

    document.getElementById('searchResultsSection').style.display = 'block';
    manager.refreshSidebarViews();

    const badge = document.querySelector('[data-view="explore"] .sidebar-rail-badge');
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('3');
  });

  it('restores the saved startup view', () => {
    localStorage.setItem('sidebarActiveView', 'explore');
    createManager();

    expect(activeView()).toBe('explore');
  });
});
