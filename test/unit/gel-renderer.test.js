/**
 * GelRenderer Structure Tests
 *
 * GelRenderer is a Canvas-based visualization component that requires
 * a DOM environment with Canvas support. These tests validate the
 * class structure, color schemes, and non-rendering methods.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import yaml from 'js-yaml';
import SequenceTools from '../../src/mcp-tools/sequence/SequenceTools.js';
import path from 'path';
import GelRenderer from '../../src/renderer/modules/chat/services/GelRenderer.js';
import I18nManager from '../../src/renderer/modules/I18nManager.js';
import GelElectrophoresisService from '../../src/renderer/modules/chat/services/GelElectrophoresisService.js';
import ConversationTranscriptService from '../../src/renderer/modules/chat/services/ConversationTranscriptService.js';

const SERVICE_PATH = path.join(process.cwd(), 'src/renderer/modules/chat/services/GelRenderer.js');

describe('GelRenderer - structure', () => {
  let code;
  beforeAll(() => {
    code = fs.readFileSync(SERVICE_PATH, 'utf-8');
  });

  it('should be a valid JS file defining GelRenderer class', () => {
    expect(code).toContain('class GelRenderer');
  });

  it('should have a render method', () => {
    expect(code).toMatch(/render\s*\(/);
  });

  it('should have PNG export support', () => {
    expect(code).toMatch(/exportPNG|toDataURL|toBlob/);
  });

  it('should support color scheme switching', () => {
    expect(code).toMatch(/setColorScheme|colorScheme/);
  });

  it('should use text shadow/halo for readability', () => {
    expect(code).toMatch(/shadowColor|textShadow|halo/);
  });

  it('should assign to window.GelRenderer', () => {
    expect(code).toContain('window.GelRenderer = GelRenderer');
  });
});

describe('GelRenderer - fragment inspector', () => {
  const select = name => document.querySelector(`[data-gel="${name}"]`);
  let service;

  beforeEach(() => {
    const index = fs.readFileSync(path.join(process.cwd(), 'src/renderer/index.html'), 'utf-8');
    const template = new DOMParser().parseFromString(index, 'text/html').getElementById('gelElectrophoresisTemplate');
    document.body.replaceChildren(template);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    window.GelRenderer = GelRenderer;
    service = new GelElectrophoresisService();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('offers the same grouped stains as the registry and MCP, with a live color preview', async () => {
    const schema = yaml.load(fs.readFileSync('tools_registry/sequence/simulate_gel_electrophoresis.yaml', 'utf8'));
    const registry = schema.parameters.properties.bandColorScheme;
    const mcp = new SequenceTools().getTools().simulate_gel_electrophoresis.parameters.properties.bandColorScheme;
    await service.simulateGelElectrophoresis({ fragments: [1000] });
    const picker = select('scheme');
    const values = [...picker.options].map(option => option.value);
    expect(values).toEqual(registry.enum);
    expect(values).toEqual(mcp.enum);
    expect(values).toEqual(expect.arrayContaining(['gel_green', 'sybr_green_i', 'midori_green_advance']));
    expect(picker.value).toBe('ethidium_bromide');
    const original = select('swatch').style.backgroundColor;
    picker.value = 'gel_green';
    picker.dispatchEvent(new Event('change'));
    expect(select('swatch').style.backgroundColor).not.toBe(original);
    expect(picker.selectedOptions[0].parentElement.label).toBe('Green fluorescence');
  });

  it('groups same-size fragments and filters by their simulated migration status', async () => {
    const label = '<img src="x">';
    await service.simulateGelElectrophoresis({ fragments: [1000, 40, { length: 1000 }, 200000], laneLabel: label });

    expect(select('sample').textContent).toBe(label);
    expect(select('sample').querySelector('img')).toBeNull();
    expect([...select('rows').rows].map(row => [row.cells[1].textContent, row.cells[3].textContent])).toEqual([
      ['1', 'In well'],
      ['2', 'In gel'],
      ['1', 'At front'],
    ]);
    select('rows').querySelector('button[data-size="1000"]').click();
    expect(select('detail').textContent).toContain('2 fragments');

    select('filter').value = 'at_front';
    select('filter').dispatchEvent(new Event('change'));
    expect(select('rows').rows).toHaveLength(1);
    expect(select('rows').querySelector('button').dataset.size).toBe('40');
    expect(select('rows').querySelector('button').getAttribute('aria-pressed')).toBe('false');
  });

  it('resets state on each simulation and binds the sort action once', async () => {
    const { gelWindowId } = await service.simulateGelElectrophoresis({
      fragments: Array.from({ length: 42 }, (_, index) => 1000 + index),
    });
    select('next').click();
    expect(select('rows').rows).toHaveLength(2);

    await service.simulateGelElectrophoresis({ gelWindowId, fragments: [1400, 1200, 1000] });
    expect(select('rows').querySelector('button').dataset.size).toBe('1400');
    expect(select('previous').disabled).toBe(true);
    select('sort').click();
    expect(select('rows').querySelector('button').dataset.size).toBe('1000');
  });

  it('keeps independent windows, controls and model handles across edits and visibility changes', async () => {
    const first = await service.simulateGelElectrophoresis({
      fragments: [1500, 500],
      laneLabel: 'First',
      voltage: 80,
      gelPercentage: 1.5,
    });
    const second = await service.simulateGelElectrophoresis({ fragments: [1500, 500], laneLabel: 'Second' });
    expect(first).toMatchObject({ gelWindow: 'open', windowNumber: 1, message: expect.stringContaining('now open') });
    expect(second.windowNumber).toBe(2);
    expect(first.gelWindowId).not.toBe(second.gelWindowId);
    const find = result => document.querySelector(`[data-gel-window-id="${result.gelWindowId}"]`);
    const firstModal = find(first);
    const secondModal = find(second);
    expect(firstModal.classList.contains('show')).toBe(true);
    expect(secondModal.classList.contains('show')).toBe(true);
    const firstFilter = firstModal.querySelector('[data-gel="filter"]');
    const secondFilter = secondModal.querySelector('[data-gel="filter"]');
    expect(firstFilter.labels[0]).not.toBe(secondFilter.labels[0]);
    firstFilter.value = 'in_well';
    firstFilter.dispatchEvent(new Event('change'));
    expect(secondFilter.value).toBe('all');
    const stain = firstModal.querySelector('[data-gel="scheme"]');
    stain.value = 'sybr_safe';
    stain.dispatchEvent(new Event('change'));

    firstModal.querySelector('.modal-close').click();
    const transcript = new ConversationTranscriptService(null, { services: { gel: service } });
    const turn = transcript.createTurnStartMessage('Change the first gel to 2%');
    expect(turn.content).toContain(first.gelWindowId);
    expect(turn.content).toContain(second.gelWindowId);
    expect(turn.content).toContain('"state":"closed","laneLabel":"First"');
    expect(turn.content).toContain('"bandColorScheme":"sybr_safe"');
    expect(turn.__codexomicsTurnStart).toBe(true);

    const updated = await service.simulateGelElectrophoresis({ gelWindowId: first.gelWindowId, gelPercentage: 2 });
    expect(updated).toMatchObject({
      gelWindowId: first.gelWindowId,
      gelWindow: 'open',
      gelPercentage: 2,
      voltage: 80,
      laneLabel: 'First',
      fragmentSizes: [1500, 500],
      bandColorScheme: 'sybr_safe',
    });
    expect(find(first)).toBe(firstModal);
    expect(secondModal.querySelector('[data-gel="agarose"]').textContent).toBe('1%');
    expect(service.setGelWindowVisibility({ action: 'close', gelWindowId: first.gelWindowId })).toMatchObject({
      gelWindowId: first.gelWindowId,
      new_state: 'closed',
    });
    expect(secondModal.classList.contains('show')).toBe(true);
    expect(service.setGelWindowVisibility({ action: 'list', offset: 1 }).windows).toMatchObject([
      { gelWindowId: first.gelWindowId, state: 'closed', gelPercentage: 2 },
    ]);
    await expect(
      service.simulateGelElectrophoresis({ gelWindowId: 'missing', fragments: [600] })
    ).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('not found'),
    });
    await expect(
      service.simulateGelElectrophoresis({ gelWindowId: first.gelWindowId, fragments: [] })
    ).resolves.toMatchObject({
      success: false,
    });
    expect(service.listGelWindows()).toMatchObject({ total: 2 });
    expect(service.setGelWindowVisibility({ action: 'open', gelWindowId: first.gelWindowId }).new_state).toBe('open');
    expect(firstModal.querySelector('[data-gel="agarose"]').textContent).toBe('2%');
  });

  it('switches result labels in place while preserving the selected band and sample name', async () => {
    const i18n = new I18nManager();
    const previous = window.i18nManager;
    window.i18nManager = i18n;
    const catalog = JSON.parse(fs.readFileSync('src/locales/zh-CN/ui.json', 'utf8'));
    try {
      await service.simulateGelElectrophoresis({ fragments: [1000, 1000], laneLabel: 'Sample' });
      const band = select('rows').querySelector('button');
      band.click();
      i18n.commitLanguage('zh-CN', { ui: catalog }, {});
      expect(select('rows').querySelector('button')).toBe(band);
      expect(band.getAttribute('aria-pressed')).toBe('true');
      expect(select('scheme').querySelector('optgroup').label).toBe('绿色荧光');
      expect(select('scheme').value).toBe('ethidium_bromide');
      expect(select('sample').textContent).toBe('Sample');
      expect(select('detail').textContent).toContain('2 个片段');
      expect(select('rows').rows[0].cells[3].textContent).toBe('在凝胶内');
    } finally {
      i18n.commitLanguage('en', {}, {});
      window.i18nManager = previous;
    }
  });

  it('renders multiple sample lanes side-by-side when lanes[] is supplied', async () => {
    const fillTextCalls = [];
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
      lineWidth: 1,
      shadowColor: '',
      shadowBlur: 0,
      setTransform: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      measureText: vi.fn(text => ({ width: String(text).length * 7.2 })),
      fillText: vi.fn((text, x, y) => fillTextCalls.push({ text, x, y })),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      save: vi.fn(),
      restore: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA==');

    const res = await service.simulateGelElectrophoresis({
      bandColorScheme: 'sybr_green_i',
      lanes: [
        { label: 'Construct Digest', fragments: [3200, 1400], topology: 'linear' },
        { label: 'Empty Vector', fragments: [2800], topology: 'linear' },
        { label: 'Uncut Plasmid', fragments: [4600], topology: 'supercoiled' },
      ],
    });

    expect(res.lanes).toHaveLength(3);
    const renderedJoined = fillTextCalls.map(c => c.text).join(' ');
    expect(renderedJoined).toContain('SYBR Green I');
    expect(renderedJoined).toContain('Construct');
    expect(renderedJoined).toContain('Empty');
    expect(renderedJoined).toContain('Uncut');
  });

  it('adapts canvas dimensions to the standalone workspace-panel container and wraps long multi-lane headers without overlap', async () => {
    const fillTextCalls = [];
    const mockCtx = {
      setTransform: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      measureText: vi.fn(text => ({ width: String(text).length * 7.2 })),
      fillText: vi.fn((text, x, y, maxWidth) => {
        fillTextCalls.push({ text, x, y, maxWidth });
      }),
      font: '',
      fillStyle: '',
      strokeStyle: '',
      textAlign: '',
      textBaseline: '',
      shadowColor: '',
      shadowBlur: 0,
      lineWidth: 1,
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx);

    document.body.classList.add('workspace-panel');
    try {
      const result = await service.simulateGelElectrophoresis({
        fragments: [3582, 1255, 869, 5],
        laneLabel: 'pBR322-lysC (PstI+EcoRI+HindIII+ClaI)',
      });
      const entry = service.gelWindows.get(result.gelWindowId);
      const imageBox = entry.modal.querySelector('.gel-image');
      vi.spyOn(imageBox, 'getBoundingClientRect').mockReturnValue({
        width: 720,
        height: 620,
        top: 0,
        left: 0,
        right: 720,
        bottom: 620,
      });

      entry.renderer.render(
        {
          ...result,
          ladderName: '1 kb DNA Ladder (GeneRuler)',
          lanes: [
            { label: 'pBR322-lysC (PstI+EcoRI+HindIII+ClaI)', bands: result.bands },
            { label: 'pBR322 empty vector (PstI+EcoRI+HindIII+ClaI)', bands: result.bands.slice(0, 2) },
          ],
        },
        result.ladderBands
      );
      entry.renderer.syncViewport();

      expect(entry.renderer.layout.width).toBe(720);
      expect(entry.renderer.layout.height).toBe(620);
      expect(entry.renderer.renderedSampleLanes).toHaveLength(2);
      expect(entry.renderer.laneHeaderHits).toHaveLength(3);

      // Lane header hitboxes must never overlap horizontally.
      for (let i = 1; i < entry.renderer.laneHeaderHits.length; i++) {
        expect(entry.renderer.laneHeaderHits[i].left).toBeGreaterThan(entry.renderer.laneHeaderHits[i - 1].right);
      }

      // Lane labels must not pass a squishing maxWidth argument to ctx.fillText.
      const labelCalls = fillTextCalls.filter(call => call.text.includes('pBR322') || call.text.includes('Ladder'));
      expect(labelCalls.length).toBeGreaterThanOrEqual(3);
      for (const call of labelCalls) {
        expect(call.maxWidth).toBeUndefined();
      }
      expect(labelCalls.some(call => call.text === 'pBR322-lysC')).toBe(true);
      expect(labelCalls.some(call => call.text === '1 kb DNA Ladder')).toBe(true);

      // Escape inside a standalone workspace tab should not close the panel.
      entry.modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(entry.modal.classList.contains('show')).toBe(true);
    } finally {
      document.body.classList.remove('workspace-panel');
    }
  });
});
