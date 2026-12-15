import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import ChatManager from '../../src/renderer/modules/ChatManager.js';
import GenomeViewManager from '../../src/renderer/modules/GenomeViewManager.js';
import InternalMCPServer from '../../src/renderer/modules/InternalMCPServer.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('views inside a genome tab', () => {
  it('uses the shipped controls to create, cycle and close views', () => {
    vi.useFakeTimers();
    const html = readFileSync('src/renderer/index.html', 'utf8');
    const source = new DOMParser().parseFromString(html, 'text/html');
    for (const id of ['viewBar', 'viewSettingsModal', 'sidebar']) document.body.append(source.getElementById(id));
    const browser = { visibleTracks: new Set(), currentPosition: { start: 0, end: 100 } };
    const manager = new GenomeViewManager(browser);
    expect(manager.activeViewId).toBe('view-1');
    document.getElementById('newViewButton').click();
    expect(manager.activeViewId).toBe('view-2');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', ctrlKey: true }));
    expect(manager.activeViewId).toBe('view-1');
    document.querySelector('.genome-view.active .view-close-button').click();
    expect(manager.activeViewId).toBe('view-2');
    expect(document.querySelector('.view-index-badge').textContent).toBe('0');
    expect(manager.views.size).toBe(1);
  });

  it('lists live coordinates for the active view and saved coordinates for other views', async () => {
    const chat = Object.create(ChatManager.prototype);
    chat.app = {
      currentChromosome: 'chr2',
      currentPosition: { start: 10, end: 30 },
      viewManager: {
        views: new Map([
          ['view-1', document.createElement('div')],
          ['view-2', document.createElement('div')],
        ]),
        viewStates: new Map([
          ['view-1', { title: 'First', currentChromosome: 'chr1', currentPosition: { start: 1, end: 8 } }],
        ]),
        activeViewId: 'view-2',
      },
    };
    expect(await chat.executeLocalTool('list_views', {})).toMatchObject({
      count: 2,
      activeViewId: 'view-2',
      views: [
        {
          viewId: 'view-1',
          title: 'First',
          index: 0,
          isActive: false,
          chromosome: 'chr1',
          position: { start: 1, end: 8 },
        },
        { viewId: 'view-2', index: 1, isActive: true, chromosome: 'chr2', position: { start: 10, end: 30 } },
      ],
    });
  });

  it('checks the genome before selecting a view and refuses missing targets', async () => {
    const server = Object.create(InternalMCPServer.prototype);
    const viewManager = {
      views: new Map([['view-2', {}]]),
      activeViewId: 'view-1',
      switchToView(id) {
        this.activeViewId = id;
      },
    };
    const executeToolByName = vi.fn(async () => ({ success: true, active: viewManager.activeViewId }));
    server.genomeStudio = { viewManager, currentGenomeName: 'A', chatManager: { executeToolByName } };
    await expect(
      server.executeMethod('getCurrentState', { expected_genome: 'B', targetViewId: 'view-2' })
    ).rejects.toThrow('Genome mismatch');
    await expect(server.executeMethod('getCurrentState', { targetViewId: 'missing' })).rejects.toThrow('Unknown view');
    expect(viewManager.activeViewId).toBe('view-1');
    expect(executeToolByName).not.toHaveBeenCalled();
    expect(await server.executeMethod('getCurrentState', { targetViewId: 'view-2' })).toMatchObject({
      result: { active: 'view-2' },
    });
    expect(executeToolByName).toHaveBeenCalledWith('get_current_state', {}, expect.anything());
  });
});
