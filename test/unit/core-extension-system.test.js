/**
 * Core Extension System Unit Tests
 *
 * Loads real modules under src/renderer/modules/core/ inside a shared VM sandbox
 * matching the renderer script loading environment (because several core modules
 * reference sibling globals such as Disposable, ExtensionHost, and CommandRegistry
 * without CommonJS require()).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const CORE_FILES = [
  'Disposable.js',
  'CommandRegistry.js',
  'ExtensionManifest.js',
  'ContributionRegistry.js',
  'ActivationEventsService.js',
  'ExtensionContext.js',
  'ExtensionHost.js',
  'ExtensionService.js',
];

function loadCoreSystem() {
  const windowObj = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} };
  const sandbox = {
    window: windowObj,
    console: { log() {}, info() {}, warn() {}, error() {} },
    EventTarget,
    Event,
    CustomEvent,
    Map,
    Set,
    WeakMap,
    Promise,
    Date,
    Math,
    JSON,
    Object,
    Array,
    RegExp,
    Error,
    TypeError,
    Number,
    String,
    Boolean,
    Symbol,
    btoa: str => Buffer.from(str, 'utf8').toString('base64'),
    atob: b64 => Buffer.from(b64, 'base64').toString('utf8'),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    TextEncoder,
    TextDecoder,
  };
  vm.createContext(sandbox);

  for (const file of CORE_FILES) {
    const fullPath = path.resolve('src/renderer/modules/core', file);
    const code = fs.readFileSync(fullPath, 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }
  return windowObj;
}

function buildValidManifest(overrides = {}) {
  return {
    name: 'demo-ext',
    version: '1.2.3',
    displayName: 'Demo Extension',
    description: 'A demo extension for unit testing',
    publisher: 'acme',
    activationEvents: ['onCommand:demo.hello'],
    contributes: {
      commands: [{ command: 'demo.hello', title: 'Hello' }],
      functions: {
        demo_fn: {
          name: 'demo_fn',
          description: 'Runs demo logic',
          parameters: { type: 'object', properties: { query: { type: 'string' } } },
        },
      },
    },
    ...overrides,
  };
}

describe('Core Extension System', () => {
  let core;

  beforeEach(() => {
    core = loadCoreSystem();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('ExtensionManifest (Builder, Validator, Parser)', () => {
    it('builds, validates raw manifests and toJSON() round-trips, and evaluates activation events', () => {
      const manifest = new core.ManifestBuilder()
        .name('seq-helper')
        .version('1.0.0')
        .displayName('Seq Helper')
        .description('Helper extension')
        .publisher('codexomics')
        .activateOn('onCommand:seq.run')
        .command({ command: 'seq.run', title: 'Run Seq' })
        .build();

      expect(manifest).toBeInstanceOf(core.ExtensionManifest);
      expect(manifest.id).toBe('codexomics.seq-helper');
      expect(manifest.getCommands()).toHaveLength(1);
      expect(manifest.shouldActivateOn('onCommand:seq.run')).toBe(true);
      expect(manifest.shouldActivateOn('onCommand:other.cmd')).toBe(false);

      expect(new core.ManifestValidator().validate(manifest._raw).isValid).toBe(true);
      const roundTrip = new core.ManifestValidator().validate(manifest.toJSON());
      expect(roundTrip.isValid).toBe(true);
      expect(roundTrip.errors).toEqual([]);

      const withMain = new core.ManifestBuilder()
        .name('seq-helper-main')
        .version('1.0.0')
        .displayName('Seq Helper Main')
        .description('Helper with main')
        .publisher('codexomics')
        .main('./index.js')
        .build();
      expect(withMain.toJSON().main).toBe('./index.js');
      expect(new core.ManifestValidator().validate(withMain.toJSON()).isValid).toBe(true);
    });

    it('rejects missing required fields and invalid semver/name formats', () => {
      const result = new core.ManifestValidator().validate({ name: 'Bad Name!', version: 'not-semver' });
      expect(result.isValid).toBe(false);
      expect(result.errors.map(e => e.field)).toEqual(
        expect.arrayContaining(['displayName', 'description', 'version', 'name'])
      );
    });

    it('parses JSON strings and merges overrides onto an ExtensionManifest instance', () => {
      const parser = new core.ManifestParser();
      const parsed = parser.parseJSON(JSON.stringify(buildValidManifest()));
      expect(parsed.id).toBe('acme.demo-ext');
      const merged = parser.merge(parsed, { version: '2.0.0' });
      expect(merged.version).toBe('2.0.0');
      expect(merged.publisher).toBe('acme');
    });
  });

  describe('ContributionRegistry', () => {
    it('registers, queries, emits events for, and unregisters contributions', () => {
      const registry = new core.ContributionRegistry();
      const events = [];
      const sub = registry.on('contributionsRegistered', evt => events.push(evt));

      expect(registry.getContributionPointIds()).toEqual(
        expect.arrayContaining(['commands', 'functions', 'visualizations'])
      );

      registry.registerContributions('acme.demo-ext', {
        commands: [{ command: 'demo.hello', title: 'Hello' }],
        functions: {
          demo_fn: {
            description: 'Demo',
            parameters: { type: 'object', properties: {} },
          },
        },
      });

      expect(registry.hasContributionsFrom('acme.demo-ext')).toBe(true);
      expect(registry.getAllCommands()).toHaveLength(1);
      expect(registry.getAllFunctions()).toHaveLength(1);
      expect(registry.getContributionsByExtension('commands', 'acme.demo-ext')).toHaveLength(1);
      expect(events).toHaveLength(1);

      registry.unregisterContributions('acme.demo-ext');
      expect(registry.hasContributionsFrom('acme.demo-ext')).toBe(false);
      expect(registry.getAllCommands()).toHaveLength(0);

      sub.dispose();
      registry.dispose();
    });
  });

  describe('ActivationEventsService', () => {
    it('matches specific and wildcard events and activates extensions once', async () => {
      const service = new core.ActivationEventsService();
      const activated = [];
      service.setActivationHandler(async (extId, trigger) => {
        activated.push({ extId, trigger });
      });

      service.registerExtension('ext.cmd', { activationEvents: ['onCommand:demo.hello'] });
      service.registerExtension('ext.star', { activationEvents: ['*'] });

      await service.triggerEvent('onCommand:demo.hello');
      expect(service.isActivated('ext.cmd')).toBe(true);
      const countBefore = activated.filter(a => a.extId === 'ext.cmd').length;
      await service.triggerEvent('onCommand:demo.hello');
      expect(activated.filter(a => a.extId === 'ext.cmd')).toHaveLength(countBefore);

      await service.activateStartupExtensions();
      expect(service.isActivated('ext.star')).toBe(true);
      expect(service.getActivatedExtensions()).toEqual(expect.arrayContaining(['ext.cmd', 'ext.star']));

      service.unregisterExtension('ext.cmd');
      service.dispose();
    });
  });

  describe('ExtensionContext (Memento, SecretStorage, EnvironmentVariableCollection, Factory)', () => {
    it('persists values through Memento, stores secrets in SecretStorage, and disposes subscriptions', async () => {
      const storeMap = new Map();
      const storageBackend = {
        get: key => storeMap.get(key),
        set: (key, val) => storeMap.set(key, val),
      };

      const memento = new core.Memento('acme.demo-ext', 'global', storageBackend);
      await memento.update('theme', 'dark');
      expect(memento.get('theme')).toBe('dark');
      expect(memento.get('missing', 'fallback')).toBe('fallback');
      expect(memento.keys()).toEqual(['theme']);
      memento.setKeysForSync(['theme']);
      expect(memento.getKeysForSync()).toEqual(['theme']);
      await memento.clear();
      expect(memento.get('theme')).toBeUndefined();

      const secrets = new core.SecretStorage('acme.demo-ext', storageBackend);
      const changes = [];
      const secretSub = secrets.onDidChange(e => changes.push(e));
      await secrets.store('apiKey', 'super-secret-value');
      expect(await secrets.get('apiKey')).toBe('super-secret-value');
      expect(changes).toHaveLength(1);
      await secrets.delete('apiKey');
      expect(await secrets.get('apiKey')).toBeUndefined();
      secretSub.dispose();

      const env = new core.EnvironmentVariableCollection();
      env.replace('FOO', '1');
      expect(env.get('FOO')).toEqual({ type: 'replace', value: '1', options: {} });
      env.append('FOO', ':2');
      expect(env.get('FOO')).toEqual({ type: 'append', value: ':2', options: {} });
      env.prepend('FOO', '0:');
      expect(env.get('FOO')).toEqual({ type: 'prepend', value: '0:', options: {} });
      env.clear();
      expect(env.get('FOO')).toBeUndefined();

      const factory = new core.ExtensionContextFactory(storageBackend);
      const ctx = factory.create({ id: 'acme.demo-ext', extensionPath: '/ext/demo' });
      const disposed = vi.fn();
      ctx.subscribe({ dispose: disposed });
      expect(ctx.asAbsolutePath('lib', 'index.js')).toContain('lib/index.js');
      expect(factory.get('acme.demo-ext')).toBe(ctx);
      await factory.disposeAll();
      expect(disposed).toHaveBeenCalledTimes(1);
    });
  });

  describe('ExtensionHost & Protocol', () => {
    it('activates/deactivates extensions, isolates activation failures, and routes protocol messages', async () => {
      const host = new core.ExtensionHost();
      await host.start();

      const factory = new core.ExtensionContextFactory();
      const goodDeactivate = vi.fn();
      const goodActivate = vi.fn(async () => ({ greet: () => 'hi' }));
      const goodExt = {
        id: 'acme.good',
        manifest: buildValidManifest(),
        activate: goodActivate,
        deactivate: goodDeactivate,
      };
      const badExt = {
        id: 'acme.bad',
        manifest: buildValidManifest({ name: 'bad-ext' }),
        activate: vi.fn(async () => {
          throw new Error('boom');
        }),
      };

      await host.registerExtension(goodExt, factory.create(goodExt));
      await host.registerExtension(badExt, factory.create(badExt));

      await host.activateExtension('acme.good', 'test');
      expect(goodActivate).toHaveBeenCalledTimes(1);
      expect(host.getExtensionIds()).toEqual(expect.arrayContaining(['acme.good', 'acme.bad']));

      await expect(host.activateExtension('acme.bad', 'test')).rejects.toThrow('boom');
      await host.deactivateExtension('acme.good');
      expect(goodDeactivate).toHaveBeenCalledTimes(1);

      const protocol = new core.ExtensionHostProtocol();
      protocol.setMessageHandler(msg => {
        protocol.handleResponse({ id: msg.id, type: core.MessageType.RESPONSE, payload: { ok: true } });
      });
      const response = await protocol.sendRequest(
        new core.ExtensionHostMessage(core.MessageType.REQUEST, 'req-1', { ping: 1 })
      );
      expect(response).toEqual({ ok: true });
      protocol.dispose();

      const monitor = new core.ResourceMonitor();
      monitor.recordOperation(12);
      expect(monitor.getMetrics().operationCount).toBe(1);
      monitor.dispose();

      const hostMgr = new core.ExtensionHostManager();
      hostMgr.createHost('secondary');
      await hostMgr.dispose?.();
      await host.dispose();
    });
  });

  describe('ExtensionService lifecycle', () => {
    it('registers, activates on command execution, lists contributions, and deactivates/unregisters extensions', async () => {
      const service = new core.ExtensionService();
      await service.initialize();

      const activated = vi.fn(async () => ({
        apiVersion: 1,
        commands: { 'demo.hello': commandHandler },
      }));
      const deactivated = vi.fn();
      const commandHandler = vi.fn(name => `hello ${name}`);

      await service.registerExtension(buildValidManifest(), {
        activate: ctx => activated(ctx),
        deactivate: deactivated,
      });

      expect(service.getExtension('acme.demo-ext')).toBeTruthy();
      expect(service.getContributedFunctions().length).toBeGreaterThanOrEqual(1);
      expect(service.getContributedCommands().length).toBeGreaterThanOrEqual(1);

      const output = await service.executeCommand('demo.hello', 'world');
      expect(output).toBe('hello world');
      expect(activated).toHaveBeenCalledTimes(1);

      await service.deactivateExtension('acme.demo-ext');
      expect(deactivated).toHaveBeenCalledTimes(1);

      await service.unregisterExtension('acme.demo-ext');
      expect(service.getExtension('acme.demo-ext')).toBeFalsy();

      await service.dispose();
    });
  });

  describe('Direct CommonJS require() compatibility', () => {
    it('loads ExtensionContext and ExtensionService directly via require() without pre-populated globals', async () => {
      const { SecretStorage } = require('../../src/renderer/modules/core/ExtensionContext.js');
      const { ExtensionService } = require('../../src/renderer/modules/core/ExtensionService.js');

      const secrets = new SecretStorage('acme.cjs', {
        get: () => undefined,
        set: () => {},
      });
      const events = [];
      const sub = secrets.onDidChange(e => events.push(e));
      await secrets.store('tok', 'val');
      expect(events).toHaveLength(1);
      sub.dispose();

      const service = new ExtensionService();
      await service.initialize();
      await service.registerExtension(buildValidManifest(), {
        activate: async () => ({ commands: { 'demo.hello': () => 'cjs-ok' } }),
      });
      expect(await service.executeCommand('demo.hello')).toBe('cjs-ok');
      await service.dispose();
    });
  });
});
