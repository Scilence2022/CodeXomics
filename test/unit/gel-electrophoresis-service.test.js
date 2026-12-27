/* eslint-disable no-new-func */
/**
 * GelElectrophoresisService Tests
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';

const SERVICE_PATH = path.join(process.cwd(), 'src/renderer/modules/chat/services/GelElectrophoresisService.js');

const DB_PATH = path.join(process.cwd(), 'src/renderer/modules/chat/services/DNAMarkerDatabase.js');

function createService() {
  const code = fs
    .readFileSync(SERVICE_PATH, 'utf-8')
    .replace('window.GelElectrophoresisService = GelElectrophoresisService;', '');
  const fn = new Function(code + '; return GelElectrophoresisService;');
  const GelElectrophoresisService = fn();
  return new GelElectrophoresisService();
}

function loadDNAMarkerDatabase() {
  const code = fs.readFileSync(DB_PATH, 'utf-8').replace('window.DNAMarkerDatabase = DNAMarkerDatabase;', '');
  const fn = new Function(code + '; return DNAMarkerDatabase;');
  return fn();
}

describe('GelElectrophoresisService - simulateGelElectrophoresis', () => {
  let service;
  let originalWindow;
  let originalDocument;
  beforeAll(() => {
    originalWindow = global.window;
    originalDocument = global.document;
    const DNAMarkerDatabase = loadDNAMarkerDatabase();
    global.window = { DNAMarkerDatabase };
    global.document = {
      querySelector: () => null,
      getElementById: () => null,
      querySelectorAll: () => [],
    };
    service = createService();
  });
  afterAll(() => {
    if (originalWindow === undefined) delete global.window;
    else global.window = originalWindow;
    if (originalDocument === undefined) delete global.document;
    else global.document = originalDocument;
  });

  it('should simulate gel with basic fragments', async () => {
    const result = await service.simulateGelElectrophoresis({
      fragments: [1000, 500, 200],
    });
    expect(result).toBeDefined();
    expect(result.bands).toBeDefined();
    expect(result.bands.length).toBe(3);
  });

  it('should include a marker/ladder lane when marker/ladder is specified', async () => {
    const result = await service.simulateGelElectrophoresis({
      fragments: [1000],
      ladderType: '1kb',
      showLadder: true,
    });
    expect(result.ladderBands).toBeDefined();
    expect(result.ladderBands.length).toBeGreaterThan(0);
  });

  it('should respect gelPercentage parameter', async () => {
    const result1 = await service.simulateGelElectrophoresis({
      fragments: [1000],
      gelPercentage: 0.8,
    });
    const result2 = await service.simulateGelElectrophoresis({
      fragments: [1000],
      gelPercentage: 2.0,
    });
    expect(result1).toBeDefined();
    expect(result2).toBeDefined();
    expect(result1.gelPercentage).toBe(0.8);
    expect(result2.gelPercentage).toBe(2.0);
  });

  it('should return error object when fragments is missing (not throw)', async () => {
    const result = await service.simulateGelElectrophoresis({});
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(result.hint).toBeDefined();
  });

  it('should support bandColorScheme parameter', async () => {
    const result = await service.simulateGelElectrophoresis({
      fragments: [1000],
      bandColorScheme: 'sybr_safe',
    });
    expect(result).toBeDefined();
    expect(result.bandColorScheme).toBe('sybr_safe');
  });

  it('keeps bands in input order while returning a sorted size summary', async () => {
    const result = await service.simulateGelElectrophoresis({
      fragments: [{ length: 500 }, 12000, { length: 500 }, 40],
      showLadder: false,
    });
    expect(result.fragmentSizes).toEqual([12000, 500, 500, 40]);
    expect(result.bands.map(({ index, size }) => [index, size])).toEqual([
      [0, 500],
      [1, 12000],
      [2, 500],
      [3, 40],
    ]);
    expect(result.bands[3].normalizedPosition).toBe(1);
    expect(result.ladderBands).toEqual([]);
    expect(result.ladderSizes).toEqual([]);
  });

  it('interpolates between the closest configured concentrations', async () => {
    const result = await service.simulateGelElectrophoresis({ fragments: [1000], gelPercentage: 0.75 });
    expect(result.gelConfig.a).toBeCloseTo((32.8 + 31.86) / 2);
    expect(result.gelConfig.effectiveRange).toEqual([700, 17500]);
  });

  it.each([[0], [-1], [1.5], [null], ['1000'], [[1000]], [{ length: '1000' }]])(
    'reports invalid fragment size %j',
    async invalid => {
      const result = await service.simulateGelElectrophoresis({ fragments: [1000, invalid] });
      expect(result).toMatchObject({ success: false, error: expect.stringContaining('Fragment 2') });
    }
  );

  it('does not claim an open window when there is none', async () => {
    const result = await service.simulateGelElectrophoresis({ fragments: [1000] });

    expect(result.gelWindow).toBe('unavailable');
    expect(result.message).toBeUndefined();
  });

  it('tells the model, in every registry, that the simulation opens the window', () => {
    const read = relativePath => fs.readFileSync(path.join(process.cwd(), relativePath), 'utf-8');
    const sources = [
      read('tools_registry/sequence/simulate_gel_electrophoresis.yaml'),
      read('src/mcp-tools/sequence/SequenceTools.js').match(
        /simulate_gel_electrophoresis: \{[\s\S]*?description:[\s\S]*?',/
      )[0],
    ];
    for (const source of sources) {
      expect(source).toContain('opens a new Gel Electrophoresis window');
      expect(source).toContain('No separate toggle_gel_electrophoresis call is needed');
      expect(source).toContain('Provide gelWindowId');
    }
  });
});

describe('GelElectrophoresisService - listMarkers', () => {
  let service;
  beforeAll(() => {
    const DNAMarkerDatabase = loadDNAMarkerDatabase();
    global.window = { DNAMarkerDatabase };
    service = createService();
  });

  it('should return a non-empty list of markers', () => {
    const result = service.listMarkers();
    expect(result).toBeDefined();
    expect(Array.isArray(result.markers)).toBe(true);
    expect(result.markers.length).toBeGreaterThan(0);
  });

  it('should include NEB markers', () => {
    const result = service.listMarkers();
    const hasNEB = result.markers.some(m => m.brand === 'NEB' || (m.id && m.id.toLowerCase().includes('neb')));
    expect(hasNEB).toBe(true);
  });
});

describe('GelElectrophoresisService - modal collapse state', () => {
  let service;

  beforeAll(() => {
    const DNAMarkerDatabase = loadDNAMarkerDatabase();
    global.window = { DNAMarkerDatabase };
    service = createService();
  });

  it('should collapse without leaving resized blank space and restore explicit size', () => {
    const icon = { className: 'fas fa-chevron-up' };
    const collapseBtn = {
      attrs: {},
      querySelector: selector => (selector === 'i' ? icon : null),
      setAttribute(name, value) {
        this.attrs[name] = value;
      },
    };
    const body = { hidden: false, style: { display: '' } };
    const content = {
      style: { height: '640px', minHeight: '' },
      attrs: {},
      classList: {
        values: new Set(),
        add(name) {
          this.values.add(name);
        },
        remove(name) {
          this.values.delete(name);
        },
        contains(name) {
          return this.values.has(name);
        },
      },
      setAttribute(name, value) {
        this.attrs[name] = value;
      },
      getAttribute(name) {
        return this.attrs[name];
      },
      hasAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name);
      },
      removeAttribute(name) {
        delete this.attrs[name];
      },
    };
    const modal = {
      querySelector(selector) {
        if (selector === '.modal-content') return content;
        if (selector === '.modal-body') return body;
        if (selector === '.modal-collapse') return collapseBtn;
        return null;
      },
    };

    service._setGelModalCollapsed(modal, true);

    expect(content.classList.contains('is-collapsed')).toBe(true);
    expect(content.getAttribute('data-expanded-height')).toBe('640px');
    expect(body.hidden).toBe(true);
    expect(collapseBtn.attrs['aria-expanded']).toBe('false');
    expect(icon.className).toBe('fas fa-chevron-down');

    service._setGelModalCollapsed(modal, false);

    expect(content.classList.contains('is-collapsed')).toBe(false);
    expect(content.style.height).toBe('640px');
    expect(content.hasAttribute('data-expanded-height')).toBe(false);
    expect(body.hidden).toBe(false);
    expect(collapseBtn.attrs['aria-expanded']).toBe('true');
    expect(icon.className).toBe('fas fa-chevron-up');
  });
});

describe('GelElectrophoresisService - getMarkerInfo', () => {
  let service;
  beforeAll(() => {
    const DNAMarkerDatabase = loadDNAMarkerDatabase();
    global.window = { DNAMarkerDatabase };
    service = createService();
  });

  it('should return info for a known marker', () => {
    const info = service.getMarkerInfo({ markerId: 'neb_1kb_ladder' });
    expect(info).toBeDefined();
    expect(info.error).toBeUndefined();
    expect(info.sizes).toBeDefined();
  });

  it('should return error for unknown marker', () => {
    const info = service.getMarkerInfo({ markerId: 'nonexistent_marker' });
    expect(info.error).toBeDefined();
  });
});

describe('GelElectrophoresisService - Multi-lane diagnostics & topology', () => {
  let service;
  beforeAll(() => {
    const DNAMarkerDatabase = loadDNAMarkerDatabase();
    global.window = { DNAMarkerDatabase };
    global.document = {
      querySelector: () => null,
      getElementById: () => null,
      querySelectorAll: () => [],
    };
    service = createService();
  });

  it('compares multiple diagnostic digest lanes and models supercoiled vs linear migration', async () => {
    const res = await service.simulateGelElectrophoresis({
      gelPercentage: 1.0,
      lanes: [
        { label: 'Construct Digest', fragments: [3200, 1200], topology: 'linear' },
        { label: 'Empty Vector Digest', fragments: [3200], topology: 'linear' },
        { label: 'Uncut Supercoiled', fragments: [4400], topology: 'supercoiled' },
      ],
    });
    expect(res.lanes).toHaveLength(3);
    expect(res.diagnostics.primaryLane.resolvable).toBe(true);
    expect(res.diagnostics.laneComparisons[0]).toMatchObject({
      laneA: 'Construct Digest',
      laneB: 'Empty Vector Digest',
      distinguishable: true,
    });
    // Supercoiled migrates faster than linear of the same length (apparent size ~0.7x)
    expect(res.lanes[2].bands[0].apparentSize).toBeLessThan(4400);
  });
});
