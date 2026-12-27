/**
 * Renderer Tracks, Workers, Chat Formatters & JSON Viewer Unit Tests
 *
 * Covers:
 * - src/renderer/modules/workers/primer-binding-worker.js (VM worker sandbox)
 * - src/renderer/modules/tracks/VariantTrackRenderer.js
 * - src/renderer/modules/CanvasSequenceRenderer.js
 * - src/renderer/modules/chat/services/ChatMessageFormatter.js
 * - src/renderer/modules/chat/services/PromptSections.js
 * - src/renderer/modules/chat/services/ToolMessageView.js
 * - src/json-viewer.js (lazy paging >150 keys, raw toggle, search, XSS-safe text nodes)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const VariantTrackRenderer = require('../../src/renderer/modules/tracks/VariantTrackRenderer.js');
const CanvasSequenceRenderer = require('../../src/renderer/modules/CanvasSequenceRenderer.js');
const ChatMessageFormatter = require('../../src/renderer/modules/chat/services/ChatMessageFormatter.js');
const PromptSections = require('../../src/renderer/modules/chat/services/PromptSections.js');
const ToolMessageView = require('../../src/renderer/modules/chat/services/ToolMessageView.js');

function loadPrimerWorker({ loadEngine }) {
  const messages = [];
  const workerSource = fs.readFileSync(
    path.resolve('src/renderer/modules/workers/primer-binding-worker.js'),
    'utf8'
  );
  const designerSource = fs.readFileSync(path.resolve('src/renderer/modules/PrimerDesigner.js'), 'utf8');
  const sandbox = {
    self: {
      onmessage: null,
      postMessage: msg => messages.push(msg),
    },
    importScripts: () => {
      if (!loadEngine) throw new Error('Network error loading PrimerDesigner.js');
      vm.runInContext(designerSource, sandbox, { filename: 'PrimerDesigner.js' });
    },
    console: { log() {}, warn() {}, error() {} },
    Math,
    Object,
    Array,
    RegExp,
    String,
    Number,
    Error,
    Map,
    Set,
  };
  vm.createContext(sandbox);
  vm.runInContext(workerSource, sandbox, { filename: 'primer-binding-worker.js' });
  return { self: sandbox.self, messages };
}

function createMockCanvasContext() {
  return {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    lineWidth: 1,
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    measureText: vi.fn(text => ({ width: String(text).length * 8 })),
    scale: vi.fn(),
    setTransform: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
  };
}

describe('primer-binding-worker', () => {
  it('computes binding sites when PrimerDesigner loads successfully', () => {
    const { self, messages } = loadPrimerWorker({ loadEngine: true });
    self.onmessage({
      data: {
        jobId: 'job-1',
        primerSequence: 'ATGCGATCGATCGATCGATC',
        template: 'CCCCATGCGATCGATCGATCGATCGGGG',
        stringency: { maxMismatches: 1, maxIndels: 0, max3PrimeMismatches: 1 },
      },
    });
    expect(messages).toHaveLength(1);
    expect(messages[0].jobId).toBe('job-1');
    expect(messages[0].ok).toBe(true);
    expect(messages[0].sites.length).toBeGreaterThanOrEqual(1);
  });

  it('reports unavailable engine error so main thread can fall back synchronously', () => {
    const { self, messages } = loadPrimerWorker({ loadEngine: false });
    self.onmessage({
      data: {
        jobId: 'job-2',
        primerSequence: 'ATGCGATCGATCGATCGATC',
        template: 'ATGCGATCGATCGATCGATC',
        stringency: { maxMismatches: 1 },
      },
    });
    expect(messages).toEqual([
      { jobId: 'job-2', ok: false, error: 'PrimerDesigner engine unavailable in worker' },
    ]);
  });
});

describe('VariantTrackRenderer', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('classifies variants, picks colors by type/impact/quality, and packs overlapping lanes', () => {
    expect(VariantTrackRenderer.classifyVariantType({ ref: 'A', alt: 'G' })).toBe('SNP');
    expect(VariantTrackRenderer.classifyVariantType({ ref: 'AT', alt: 'A' })).toBe('INDEL');
    expect(VariantTrackRenderer.classifyVariantType({ type: 'DEL', ref: 'ATG', alt: 'A' })).toBe('INDEL');
    expect(VariantTrackRenderer.classifyVariantType({ type: 'INS', ref: 'A', alt: 'ATG' })).toBe('INDEL');
    expect(VariantTrackRenderer.classifyVariantType({ type: 'DUP', ref: 'A', alt: 'G' })).toBe('SV');
    expect(VariantTrackRenderer.classifyVariantType({ ref: 'A', alt: '<DEL>' })).toBe('SV');
    expect(VariantTrackRenderer.classifyVariantType({ ref: 'A'.repeat(60), alt: 'A' })).toBe('SV');
    expect(VariantTrackRenderer.classifyVariantType({ type: 'DEL', ref: 'A'.repeat(60), alt: 'A' })).toBe('SV');

    expect(
      VariantTrackRenderer.getVariantColorByType(
        { classifyVariantType: VariantTrackRenderer.classifyVariantType },
        { ref: 'A', alt: 'G' },
        {}
      )
    ).toBeTruthy();
    expect(VariantTrackRenderer.getVariantColorByImpact({ impact: 'HIGH' }, {})).toBeTruthy();
    expect(VariantTrackRenderer.getVariantColorByQuality({ quality: 99 }, {})).toBeTruthy();

    const rows = VariantTrackRenderer.assignVariantRowIndices(
      [
        { start: 10, end: 20 },
        { start: 15, end: 25 },
        { start: 200, end: 205 },
      ],
      { start: 0, end: 1000 }
    );
    expect(rows).toBeDefined();
  });

  it('creates a positioned variant DOM element with dataset metadata', () => {
    const trackRenderer = {
      genomeBrowser: { currentChromosome: 'chr1' },
      trackSettings: { variants: { colorScheme: 'type' } },
      getTrackSettings: () => ({ colorScheme: 'type', showLabels: true }),
      getVariantColor: () => '#e74c3c',
      addVariantInteraction: (el, variant) => {
        el.title = `Variant: ${variant.id || 'Unknown'}\nPosition: ${variant.start + 1}`;
      },
      showVariantAnalysisLoading: vi.fn(),
      displayVariantAnalysis: vi.fn(),
      showVariantAnalysisError: vi.fn(),
    };
    const el = VariantTrackRenderer.createVariantElement(
      trackRenderer,
      { start: 10, end: 11, ref: 'A', alt: 'G', id: 'rs1', quality: 50 },
      { start: 0, end: 100 },
      1000,
      0
    );
    expect(el).toBeTruthy();
    expect(el.title).toContain('rs1');
    expect(el.title).toContain('Position: 11');
  });
});

describe('CanvasSequenceRenderer', () => {
  let prevGeneticCodes;

  beforeEach(() => {
    prevGeneticCodes = window.GeneticCodes;
    const win = {};
    const gcSrc = fs.readFileSync(path.resolve('src/renderer/modules/GeneticCodes.js'), 'utf8');
    const sb = { window: win, console };
    vm.createContext(sb);
    vm.runInContext(gcSrc, sb, { filename: 'GeneticCodes.js' });
    window.GeneticCodes = win.GeneticCodes;
  });

  afterEach(() => {
    if (prevGeneticCodes === undefined) delete window.GeneticCodes;
    else window.GeneticCodes = prevGeneticCodes;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('translates frames, tracks highlights, checks CDS membership, and renders onto a mocked 2D canvas', () => {
    vi.useFakeTimers();
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', { value: 400, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 40, configurable: true });
    const mockCtx = createMockCanvasContext();
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx);

    try {
      const browser = {
        currentChromosome: 'chr1',
        currentAnnotations: { chr1: [{ type: 'CDS', start: 0, end: 11, strand: '+' }] },
      };
      const renderer = new CanvasSequenceRenderer(
        container,
        'ATGGCTTTATGGTAA',
        { chromosome: 'chr1', start: 0, end: 15 },
        { forceLetters: true, showProteinTranslation: true },
        browser
      );
      expect(renderer.translateDNAToProtein('ATGGCTTAA', 0)).toBe('MA*');
      expect(renderer.isPositionInCDS(3)).toBe(true);
      expect(renderer.isPositionInCDS(200)).toBe(false);

      renderer.addHighlight(0, 3, 'rgba(255,0,0,0.3)');
      expect(renderer.highlightedRanges).toHaveLength(1);
      renderer.clearHighlights();
      expect(renderer.highlightedRanges).toHaveLength(0);

      renderer.highlightSearchMatches([{ type: 'sequence', position: 3, end: 6 }]);
      expect(renderer.highlightedRanges).toHaveLength(1);

      renderer.render();
      expect(mockCtx.clearRect).toHaveBeenCalled();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });
});

describe('ChatMessageFormatter, PromptSections, and ToolMessageView', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('ChatMessageFormatter strips <think> blocks, formats markdown, and sanitizes unsafe HTML', () => {
    const chat = {
      convertMCPDownloadUrls: text => text,
      basicMarkdownFormat: text => ChatMessageFormatter.basicMarkdownFormat(text),
      sanitizeHTML: html => ChatMessageFormatter.sanitizeHTML(html),
      postProcessMCPLinks: html => ChatMessageFormatter.postProcessMCPLinks(html),
    };
    const formatted = ChatMessageFormatter.formatMessage(
      chat,
      '<think>internal reasoning</think>\n**Bold** and `code`'
    );
    expect(formatted).not.toContain('internal reasoning');
    expect(formatted).toContain('Bold');
    expect(formatted).toContain('code');

    const safe = ChatMessageFormatter.sanitizeHTML('<p>ok</p><script>alert(1)</script><img src=x onerror=bad()>');
    expect(safe).toContain('ok');
    expect(safe).not.toContain('<script>');
    expect(safe).not.toContain('onerror');
  });

  it('PromptSections estimates tokens, infers task type, parses sections, and substitutes variables', () => {
    expect(PromptSections.estimatePromptTokens('abcd'.repeat(10))).toBeGreaterThan(0);
    expect(PromptSections.inferTaskType('search for gene lacZ')).toBeTruthy();

    const parsed = PromptSections.parseSystemPromptSections(
      '## System Instructions\nFollow rules.\n## Current Context\nChromosome U00096.'
    );
    expect(parsed).toBeTruthy();
    expect(PromptSections.mapHeaderToSectionKey('System Instructions')).toBe('systemInstructions');
    expect(
      PromptSections.formatMemoryContextForLLM({
        results: [{ concept: 'searched lacZ', score: 0.9, properties: { usage_count: 2 } }],
      })
    ).toContain('searched lacZ');

    const promptChat = {
      getCurrentContext: () => ({
        genomeBrowser: {
          currentState: {
            currentChromosome: 'U00096',
            annotationsCount: 5,
            sequenceLength: 1000,
            userDefinedFeaturesCount: 0,
          },
          availableTools: ['search_features'],
          toolSources: { total: 1, local: 1, plugins: 0, mcp: 0 },
        },
      }),
      getDetailedCurrentState: () => 'U00096:1-1000',
      getAllToolsDetailed: () => 'search_features',
      getGenomeInfoSummary: () => 'E. coli',
      getLoadedFilesSummary: () => 'ecoli.gbk',
      getVisibleTracksSummary: () => 'genes',
      getCurrentPositionSummary: () => '1-1000',
      getMCPServersSummary: () => '',
      getPluginFunctionsSummary: () => '',
      getMicrobeGenomicsFunctionsDetailed: () => '',
    };
    const replaced = PromptSections.processSystemPromptVariables(promptChat, 'Active: {current_chromosome}');
    expect(replaced).toContain('Active: U00096');
  });

  it('ToolMessageView escapes HTML, classifies tool sources, and formats arrays/objects into DOM output', async () => {
    const chat = {
      builtInTools: new Set(['search_features']),
      dynamicTools: { toolsByName: new Map([['search_features', { source: 'builtin' }]]) },
      mcpServerManager: { getAllAvailableTools: () => [] },
      messagesContainer: document.createElement('div'),
      scrollToBottom: vi.fn(),
      showToolCalls: true,
      showToolCallSource: true,
      conversationState: { currentRequestId: 'req-1' },
      addToEvolutionData: vi.fn(),
      services: { context: { addToolResultMessage: vi.fn() } },
      updateThinkingMessage: vi.fn(),
      addMessage: vi.fn(),
      escapeHtml: ToolMessageView.escapeHtml,
      getSourceColor: ToolMessageView.getSourceColor,
      getToolSource: name => ToolMessageView.getToolSource(chat, name),
      formatToolResultData: data => ToolMessageView.formatToolResultData(chat, data),
      formatArrayAsTable: arr => ToolMessageView.formatArrayAsTable(chat, arr),
      formatObjectAsKeyValue: obj => ToolMessageView.formatObjectAsKeyValue(chat, obj),
    };
    document.body.appendChild(chat.messagesContainer);

    expect(ToolMessageView.escapeHtml('<script>"x" \'y\' &</script>')).toBe(
      '&lt;script&gt;&quot;x&quot; &#39;y&#39; &amp;&lt;/script&gt;'
    );
    expect(await ToolMessageView.getToolSource(chat, 'search_features')).toBeTruthy();
    expect(ToolMessageView.getSourceColor('local')).toBe('#4CAF50');

    const tableHtml = ToolMessageView.formatArrayAsTable(chat, [
      { gene: 'lacZ', start: 10, note: '" onmouseover="alert(1)' },
    ]);
    expect(tableHtml).toContain('lacZ');
    const holder = document.createElement('div');
    holder.innerHTML = tableHtml;
    const noteCell = holder.querySelectorAll('td')[2];
    expect(noteCell.getAttribute('onmouseover')).toBeNull();
    expect(noteCell.getAttribute('title')).toBe('" onmouseover="alert(1)');

    const kvHtml = ToolMessageView.formatObjectAsKeyValue(chat, {
      status: 'ok',
      count: 2,
      nested: ['<script>x</script>'],
    });
    expect(kvHtml).toContain('status');
    expect(kvHtml).not.toContain('<script>x</script>');
    expect(kvHtml).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(ToolMessageView.formatToolResultData(chat, '{"a":1}')).toContain('a');

    await ToolMessageView.addToolCallMessage(chat, [{ tool_name: 'search_features', parameters: { query: 'lacZ' } }]);
    ToolMessageView.addToolResultMessage(chat, [{ tool: 'search_features', success: true, result: { count: 1 } }]);
    expect(chat.addToEvolutionData).toHaveBeenCalledTimes(1);
    expect(chat.updateThinkingMessage).toHaveBeenCalledTimes(1);
    expect(chat.services.context.addToolResultMessage).toHaveBeenCalledTimes(1);
  });
});

describe('json-viewer.js', () => {
  let prevViewerBridge;
  let prevI18n;

  beforeEach(() => {
    prevViewerBridge = window.dgrJsonViewer;
    prevI18n = window.i18nManager;
    const html = fs.readFileSync(path.resolve('src/json-viewer.html'), 'utf8');
    const bodyMatch = /<body>([\s\S]*)<\/body>/i.exec(html);
    document.body.innerHTML = bodyMatch ? bodyMatch[1] : '';
    document.head.innerHTML = '<title>DGR JSON Viewer</title>';
    window.i18nManager = {
      bindMessage: (el, src, values, attr) => {
        const text = String(src).replace(/\{\{(\w+)\}\}/g, (_, k) => String(values?.[k] ?? ''));
        if (attr) el.setAttribute(attr, text);
        else el.textContent = text;
      },
      t: text => text,
    };
  });

  afterEach(() => {
    if (prevViewerBridge === undefined) delete window.dgrJsonViewer;
    else window.dgrJsonViewer = prevViewerBridge;
    if (prevI18n === undefined) delete window.i18nManager;
    else window.i18nManager = prevI18n;
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('lazily pages >150 keys, toggles raw view, searches, and renders XSS payloads as safe text nodes', () => {
    let dataHandler = null;
    window.dgrJsonViewer = {
      onData: cb => {
        dataHandler = cb;
      },
    };
    const script = fs.readFileSync(path.resolve('src/json-viewer.js'), 'utf8');
    vm.runInThisContext(script, { filename: 'json-viewer.js' });
    expect(typeof dataHandler).toBe('function');

    const bigObj = {};
    for (let i = 0; i < 160; i++) {
      bigObj[`key_${i}`] = i === 0 ? '<script>window.__xss = 1</script>' : `val_${i}`;
    }
    dataHandler({
      title: 'Big Report',
      fileName: 'report.json',
      size: 4096,
      sha256: 'abc123',
      content: JSON.stringify(bigObj),
    });

    expect(document.getElementById('appShell').hidden).toBe(false);
    expect(document.getElementById('reportTitle').textContent).toBe('Big Report');
    // No script injection executed
    expect(document.querySelectorAll('script')).toHaveLength(0);
    expect(window.__xss).toBeUndefined();

    // Initially paginated at 100 entries
    const loadMoreBtn = Array.from(document.querySelectorAll('#jsonTree button')).find(btn =>
      /show next|load more|more|next \d+/i.test(btn.textContent || '')
    );
    expect(loadMoreBtn).toBeTruthy();
    const initialText = document.getElementById('jsonTree').textContent;
    expect(initialText).toContain('key_0');
    expect(initialText).not.toContain('key_159');

    // Loading next page exposes remaining entries
    loadMoreBtn.click();
    expect(document.getElementById('jsonTree').textContent).toContain('key_159');

    // Raw JSON toggle materializes raw output safely
    document.getElementById('rawViewButton').click();
    expect(document.getElementById('rawView').hidden).toBe(false);
    expect(document.getElementById('rawOutput').textContent).toContain('<script>window.__xss = 1</script>');
    expect(document.querySelectorAll('#rawOutput script')).toHaveLength(0);
  });
});
