import ChatManager from '../../src/renderer/modules/ChatManager.js';
/**
 * open_new_view tool contract tests
 */
/* eslint-disable no-new-func */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import yaml from 'js-yaml';

const require = createRequire(import.meta.url);
const originalGenomeBrowser = window.genomeBrowser;
const settingsPath = path.join(process.cwd(), 'src/renderer/modules/ChatBoxSettingsManager.js');
// The multi-view controls are rendered in the Agent Settings modal (Execution view); their
// defaults and normalisation still live in ChatBoxSettingsManager, which owns the storage.
const agentSettingsMarkupPath = path.join(process.cwd(), 'src/renderer/index.html');

function loadGenomeViewManagerClass() {
  const managerPath = path.join(process.cwd(), 'src/renderer/modules/GenomeViewManager.js');
  const content = fs.readFileSync(managerPath, 'utf-8');
  return new Function('window', `${content}; return GenomeViewManager;`)({});
}

afterEach(() => {
  window.genomeBrowser = originalGenomeBrowser;
});

describe('open_new_view tool', () => {
  it('exposes enabled-by-default ChatBox controls with a maximum of twenty', () => {
    const settingsSource = fs.readFileSync(settingsPath, 'utf-8');
    const enabledDefaults = settingsSource.match(/enableRepeatedOpenNewView:\s*true/g) || [];
    const limitDefaults = settingsSource.match(/maxRepeatedOpenNewViewCalls:\s*20/g) || [];

    expect(enabledDefaults.length).toBeGreaterThanOrEqual(2);
    expect(limitDefaults.length).toBeGreaterThanOrEqual(2);

    const markupSource = fs.readFileSync(agentSettingsMarkupPath, 'utf-8');
    expect(markupSource).toContain('id="enableRepeatedOpenNewView"');
    expect(markupSource).toContain('id="maxRepeatedOpenNewViewCalls"');
    expect(markupSource).toContain('id="maxRepeatedOpenNewViewCalls" class="input-full" min="1" max="20"');
    expect(markupSource).toContain('Allow Explicit Multi-View Requests');
  });

  it('normalizes persisted multi-view settings to the supported range', async () => {
    const ChatBoxSettingsManager = require('../../src/renderer/modules/ChatBoxSettingsManager.js');
    const configManager = {
      waitForInit: async () => {},
      get: (key, fallback) => {
        if (key === 'chatboxSettings') {
          return { enableRepeatedOpenNewView: false, maxRepeatedOpenNewViewCalls: 99 };
        }
        return fallback;
      },
    };

    const manager = new ChatBoxSettingsManager(configManager);
    await manager._initPromise;

    expect(manager.getSetting('enableRepeatedOpenNewView')).toBe(false);
    expect(manager.getSetting('maxRepeatedOpenNewViewCalls')).toBe(20);
  });

  it('keeps the built-in YAML and MCP parameter schemas synchronized', () => {
    const yamlPath = path.join(process.cwd(), 'tools_registry/navigation/open_new_view.yaml');
    const definition = yaml.load(fs.readFileSync(yamlPath, 'utf-8'));
    const NavigationTools = require('../../src/mcp-tools/navigation/NavigationTools.js');
    const mcpDefinition = new NavigationTools({}).getTools().open_new_view;
    const expectedProperties = ['chromosome', 'clientId', 'end', 'geneName', 'position', 'start', 'title'];

    expect(Object.keys(definition.parameters.properties).sort()).toEqual(expectedProperties);
    expect(Object.keys(mcpDefinition.parameters.properties).sort()).toEqual(expectedProperties);
    expect(definition.parameters.properties).not.toHaveProperty('count');
    expect(definition.parameters.properties).not.toHaveProperty('copy_current_view');
    expect(definition.parameters.properties).not.toHaveProperty('initial_position');
  });

  it('preserves a custom title when creating a view for the current view', async () => {
    let receivedTitle = null;
    window.genomeBrowser = {
      viewManager: {
        viewStates: new Map(),
        createNewView: title => {
          receivedTitle = title;
          return 'view-2';
        },
      },
    };

    const result = await Object.create(ChatManager.prototype).openNewView({ title: 'Comparison View' });

    expect(receivedTitle).toBe('Comparison View');
    expect(result).toMatchObject({ success: true, viewId: 'view-2', title: 'Comparison View' });
  });

  it('reports the generated view title and rejects failed view creation', async () => {
    window.genomeBrowser = {
      viewManager: {
        viewStates: new Map([['view-3', { title: 'U00096:1-1,000' }]]),
        createNewView: () => 'view-3',
      },
    };

    const result = await Object.create(ChatManager.prototype).openNewView({});
    expect(result.title).toBe('U00096:1-1,000');

    window.genomeBrowser.viewManager.createNewView = () => null;
    await expect(Object.create(ChatManager.prototype).openNewView({})).rejects.toThrow('did not create a new view');
  });

  it('carries the requested chromosome into position-based view state', () => {
    const GenomeViewManager = loadGenomeViewManagerClass();
    const viewManager = Object.create(GenomeViewManager.prototype);
    let receivedPosition = null;
    viewManager.createNewView = (title, position) => {
      receivedPosition = position;
      return 'view-4';
    };

    const viewId = viewManager.createViewForPosition('chr2', 100, 200, 'chr2 region');

    expect(viewId).toBe('view-4');
    expect(receivedPosition).toEqual({ chromosome: 'chr2', start: 99, end: 200 });
  });

  it('preserves a custom title for gene-focused views', () => {
    const GenomeViewManager = loadGenomeViewManagerClass();
    const viewManager = Object.create(GenomeViewManager.prototype);
    viewManager.genomeBrowser = { currentChromosome: 'chr1' };
    let receivedTitle = null;
    viewManager.createViewForPosition = (chromosome, start, end, title) => {
      receivedTitle = title;
      return 'view-5';
    };

    const viewId = viewManager.createViewForGene(
      { name: 'lacZ', chromosome: 'chr1', start: 1000, end: 2000 },
      500,
      'Lactose metabolism'
    );

    expect(viewId).toBe('view-5');
    expect(receivedTitle).toBe('Lactose metabolism');
  });
});
