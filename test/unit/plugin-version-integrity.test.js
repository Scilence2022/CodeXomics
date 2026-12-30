import { describe, it, expect } from 'vitest';
import { loadScript } from '../helpers/load-script';
const { exported: Resolver } = loadScript('src/renderer/modules/PluginDependencyResolver.js');
const source = { id: 'fixture', url: 'http://localhost:3001/api/v1' };
const resolver = () =>
  new Resolver({
    findPluginInSource: async (sourceId, id) =>
      sourceId === source.id && id === 'dep'
        ? { id: 'dep', version: '0.2.4', downloadUrl: '/0/download', source }
        : null,
  });
describe('plugin package and version integrity', () => {
  it.each([
    ['0.3.0', '^0.2.3', false],
    ['0.2.4', '^0.2.3', true],
    ['0.0.4', '^0.0.3', false],
    ['1.0.0-beta.1', '^1.0.0', false],
    ['1.5.0', '>=1.0.0 <2.0.0', true],
  ])('matches %s against %s', (version, range, matches) => {
    const r = resolver();
    expect(r.isVersionCompatible(version, r.parseVersionConstraint(range))).toBe(matches);
  });
  it('orders prereleases below releases', () => expect(resolver().compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1));
  it('uses actual compatible metadata', async () => {
    const result = await resolver().findCompatiblePlugin({ id: 'dep', version: '^0.2.3' }, source);
    expect(result.version).toBe('0.2.4');
    expect(result.downloadUrl).toBe('/0/download');
  });
  it('rejects unavailable versions', async () => {
    await expect(resolver().findCompatiblePlugin({ id: 'dep', version: '^1.0.0' }, source)).rejects.toThrow(
      'No available'
    );
  });
  it('uses edge ranges and preserves package identity in a diamond graph', async () => {
    const packages = [
      { id: 'dep', version: '1.5.0', downloadUrl: '/1.5', dependencies: [] },
      { id: 'left', version: '1.0.0', dependencies: [{ id: 'dep', version: '^1.0.0' }] },
      { id: 'right', version: '1.0.0', dependencies: [{ id: 'dep', version: '>=1.4.0 <2.0.0' }] },
    ];
    const r = new Resolver({
      findPluginInSource: async (sourceId, id) =>
        sourceId === source.id ? { ...packages.find(p => p.id === id), source } : null,
    });
    const plan = await r.createInstallPlan({
      id: 'root',
      version: '1.0.0',
      source,
      dependencies: [
        { id: 'left', version: '*' },
        { id: 'right', version: '*' },
      ],
    });
    expect(plan.plugins.map(p => p.id)).toEqual(['dep', 'left', 'right', 'root']);
    expect(plan.plugins[0].downloadUrl).toBe('/1.5');
    expect(packages[0].isDependency).toBeUndefined();
  });
  it('rejects a cross-source dependency even when its version is compatible', async () => {
    const r = new Resolver({
      findPluginInSource: async () => ({
        id: 'dep',
        version: '0.2.4',
        source: { id: 'other', url: 'https://other.test/api/v1' },
      }),
    });
    await expect(r.findCompatiblePlugin({ id: 'dep', version: '^0.2.3' }, source)).rejects.toThrow('selected source');
  });
  it('rejects incompatible constraints rather than picking highest', () => {
    expect(() =>
      resolver().resolveVersionConflict('dep', [
        { version: '1.0.0', constraint: '^1.0.0' },
        { version: '2.0.0', constraint: '^2.0.0' },
      ])
    ).toThrow('satisfies all');
  });
});

it('selects compatible published releases from the same source', () => {
  const { exported: Marketplace } = loadScript('src/renderer/modules/PluginMarketplace.js');
  const market = Object.create(Marketplace.prototype);
  const entry = { id: 'fixture', source, downloadAvailable: true };
  const releases = [
    { ...entry, version: '3.0.0', engines: { codexomics: '>=99.0.0' } },
    { ...entry, version: '2.0.0', withdrawn: true },
    { ...entry, version: '1.0.0' },
    { ...entry, version: '1.1.0' },
  ];
  expect(market.selectRelease({ ...entry, releases }).version).toBe('1.1.0');
  expect(market.selectRelease({ ...entry, releases }, '~1.0.0').version).toBe('1.0.0');
  expect(market.selectRelease({ ...entry, releases }, '^2.0.0').downloadAvailable).toBe(false);
});
