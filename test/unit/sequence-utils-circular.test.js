import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const SequenceUtils = require(path.join(process.cwd(), 'src/renderer/modules/SequenceUtils.js'));
const NavigationManager = require(path.join(process.cwd(), 'src/renderer/modules/NavigationManager.js'));

describe('SequenceUtils circular bottom sequence track', () => {
  let utils;
  let logSpy;
  let clipboardWriteTextSpy;

  function createGenomeBrowser() {
    return {
      currentChromosome: 'chr1',
      currentSequence: {
        chr1: `${'A'.repeat(95)}TTTTT`,
      },
      currentPosition: { start: 95, end: 105 },
      currentAnnotations: {
        chr1: [
          { type: 'gene', start: 97, end: 99, strand: 1, qualifiers: { gene: 'tail' } },
          { type: 'CDS', start: 3, end: 5, strand: 1, qualifiers: { gene: 'head' } },
        ],
      },
      sequenceSelection: null,
      currentSequenceSelection: null,
      navigationManager: { circularMode: false },
      trackRenderer: {
        getTrackSettings: name => (name === 'genes' ? { circularMode: true } : {}),
      },
      uiManager: { updateStatus: vi.fn() },
      shouldShowGeneType: () => true,
      getGeneOperonInfo: () => null,
      getQualifierValue: (qualifiers, key) => qualifiers?.[key] || '',
    };
  }

  beforeEach(() => {
    document.body.innerHTML = `
      <select id="chromosomeSelect"><option value="chr1" selected>chr1</option></select>
      <div id="sequenceContent"></div>
    `;
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    clipboardWriteTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboardWriteTextSpy },
    });
    utils = new SequenceUtils(createGenomeBrowser());
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  it('extracts and labels sequence that crosses the circular junction', () => {
    const sequence = utils.genomeBrowser.currentSequence.chr1;

    expect(utils.getViewportSequence(sequence, 95, 105, 'chr1')).toBe('TTTTTAAAAA');
    // The header shows positional coordinates only — the chromosome name is omitted.
    expect(utils.formatSequenceRange('chr1', 95, 105)).toBe('96-100 / 1-5 (10 bp)');
    expect(utils.getLineDisplayLabel(100, 'chr1')).toBe('1');
  });

  it('copies a one-based manual selection across the circular origin in segment order', async () => {
    utils.genomeBrowser.currentSequenceSelection = {
      chromosome: 'chr1',
      start: 96,
      end: 5,
      active: true,
      coordinateSystem: 'one-based-inclusive',
      source: 'aligned-reads-reference',
      length: 10,
      wrapsOrigin: true,
      segments: [
        { start: 96, end: 100 },
        { start: 1, end: 5 },
      ],
    };

    await utils.copySequence();

    expect(clipboardWriteTextSpy).toHaveBeenCalledWith('TTTTTAAAAA');
  });

  it('keeps the FASTA range header when copying the reverse complement of a manual selection', async () => {
    vi.spyOn(utils, 'getSequenceTrackSettings').mockReturnValue({ copyFormat: 'fasta' });
    utils.genomeBrowser.currentSequenceSelection = {
      chromosome: 'chr1',
      start: 96,
      end: 3,
      active: true,
      coordinateSystem: 'one-based-inclusive',
      segments: [
        { start: 96, end: 100 },
        { start: 1, end: 3 },
      ],
    };

    await utils.copySequence({ reverseComplement: true });

    expect(clipboardWriteTextSpy).toHaveBeenCalledWith('>chr1:96-100/1-3\nTTTAAAAA');
  });

  it('restores both visual segments of a cross-origin manual selection', () => {
    const sequence = utils.genomeBrowser.currentSequence.chr1;
    const subsequence = utils.getViewportSequence(sequence, 95, 105, 'chr1');
    const lineElement = utils.renderSequenceLine(subsequence, 95, 'chr1', [], [], 10, {}, new Map());
    document.getElementById('sequenceContent').appendChild(lineElement);

    utils.restoreManualSelection({
      chromosome: 'chr1',
      start: 96,
      end: 5,
      active: true,
      coordinateSystem: 'one-based-inclusive',
      wrapsOrigin: true,
      segments: [
        { start: 96, end: 100 },
        { start: 1, end: 5 },
      ],
    });

    expect(document.querySelectorAll('.sequence-selected')).toHaveLength(10);
  });

  it('restores the rendered part of a linear selection without modifying a sidebar text selection', () => {
    const sidebar = document.body.appendChild(document.createElement('div'));
    sidebar.textContent = 'a_qualifier';
    window.getSelection().selectAllChildren(sidebar);

    const line = utils.renderSequenceLine('ACGT', 20, 'chr1', [], [], 10, {}, new Map());
    document.getElementById('sequenceContent').appendChild(line);
    utils.genomeBrowser.currentSequenceSelection = {
      chromosome: 'chr1',
      start: 10,
      end: 22,
      active: true,
    };

    utils.restoreSequenceHighlight();

    const positions = Array.from(line.querySelectorAll('.sequence-selected'), base => Number(base.dataset.position));
    expect(positions).toEqual([20, 21]);
    expect(window.getSelection().toString()).toBe('a_qualifier');
    expect(utils.genomeBrowser.currentSequenceSelection).toMatchObject({ start: 10, end: 22 });
  });

  it('copies the visible sequence across the origin without reading selected UI text', async () => {
    const sidebar = document.body.appendChild(document.createElement('div'));
    sidebar.textContent = 'fixture_gene_123';
    window.getSelection().selectAllChildren(sidebar);
    const approveVisibleCopy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      await utils.copySequence();
      expect(approveVisibleCopy).toHaveBeenCalledOnce();
      expect(clipboardWriteTextSpy).toHaveBeenCalledWith('TTTTTAAAAA');
    } finally {
      approveVisibleCopy.mockRestore();
    }
  });

  it('renders wrapped bases with source positions for clicks and selection restore', () => {
    const annotations = utils.genomeBrowser.currentAnnotations.chr1;
    const subsequence = utils.getViewportSequence(utils.genomeBrowser.currentSequence.chr1, 95, 105, 'chr1');
    const featureLookup = utils.buildFeatureLookup(annotations, 95, 105, 'chr1');
    const lineElement = utils.renderSequenceLine(subsequence, 95, 'chr1', annotations, [], 10, {}, featureLookup);

    document.getElementById('sequenceContent').appendChild(lineElement);

    const positionLabel = lineElement.querySelector('.sequence-position');
    const bases = Array.from(lineElement.querySelectorAll('.sequence-bases span[data-position]'));

    expect(positionLabel.textContent).toBe('96');
    expect(bases.map(base => base.textContent).join('')).toBe('TTTTTAAAAA');
    expect(bases.map(base => Number(base.dataset.position))).toEqual([95, 96, 97, 98, 99, 0, 1, 2, 3, 4]);
    expect(utils.getSequencePosition(bases[5])).toBe(0);

    const headFeatureBase = bases.find(base => base.dataset.position === '2');
    expect(headFeatureBase.getAttribute('title')).toContain('head (3-5)');
  });

  it('restores active gene sequence highlighting on newly rendered virtualized rows', () => {
    const lineElement = utils.renderSequenceLine('ACGTACGTAC', 20, 'chr1', [], [], 10, {}, new Map());
    document.getElementById('sequenceContent').appendChild(lineElement);
    lineElement.querySelector('[data-position="20"]').classList.add('sequence-selected', 'gene-sequence-selected');

    utils.genomeBrowser.sequenceSelection = {
      start: 22,
      end: 24,
      active: true,
      chromosome: 'chr1',
      source: 'gene',
      geneName: 'virtualGene',
    };

    expect(utils.restoreActiveGeneSequenceHighlight()).toBe(3);

    const highlightedPositions = Array.from(document.querySelectorAll('.gene-sequence-selected')).map(
      base => Number(base.dataset.position) + 1
    );
    expect(highlightedPositions).toEqual([22, 23, 24]);
    expect(lineElement.querySelector('[data-position="20"]').classList.contains('sequence-selected')).toBe(false);
  });

  it('highlights source-coordinate search matches after the origin', () => {
    const featureLookup = new Map();
    const lineElement = utils.renderSequenceLine('TTTTTAAAAA', 95, 'chr1', [], [], 10, {}, featureLookup);
    const basesDiv = lineElement.querySelector('.sequence-bases');

    utils.searchHighlights = [{ start: 1, end: 3 }];
    utils.applySearchHighlightToLine(basesDiv, 95, 10);

    const highlightedBases = Array.from(basesDiv.querySelectorAll('span[data-position]')).filter(base =>
      base.innerHTML.includes(utils.highlightColor)
    );

    expect(highlightedBases.map(base => Number(base.dataset.position))).toEqual([1, 2, 3]);
  });

  it('indexes CDS rows and reuses protein translations across rendered lines', () => {
    const cds = { type: 'CDS', start: 1, end: 9, strand: 1, qualifiers: { gene: 'cached' } };
    utils.genomeBrowser.currentSequence.chr1 = 'ATGAAATGG';
    utils.genomeBrowser.navigationManager.circularMode = false;
    utils.genomeBrowser.trackRenderer.getTrackSettings = name => (name === 'genes' ? { circularMode: false } : {});
    utils.translateDNA = vi.fn(() => 'MKW');

    const index = utils.buildLineFeatureIndex([cds], 0, 9, 3, 'chr1', { showProteinSequence: true });

    expect(index).toHaveLength(3);
    expect(index.every(line => line.cds[0] === cds)).toBe(true);

    utils.createAlignedProteinRows(3, 0, 'chr1', [cds], 10, index[0].cds, utils.createRenderContext('chr1'));
    utils.createAlignedProteinRows(3, 3, 'chr1', [cds], 10, index[1].cds, utils.createRenderContext('chr1'));

    expect(utils.translateDNA).toHaveBeenCalledTimes(1);
  });

  it('keeps aligned protein rows in the same base column as the DNA strand', () => {
    const cds = { type: 'CDS', start: 1, end: 9, strand: 1, qualifiers: { gene: 'aligned' } };
    utils.genomeBrowser.currentSequence.chr1 = 'ATGAAATGG';
    utils.genomeBrowser.currentAnnotations.chr1 = [cds];
    utils.genomeBrowser.navigationManager.circularMode = false;
    utils.genomeBrowser.trackRenderer.getTrackSettings = name => (name === 'genes' ? { circularMode: false } : {});

    const lineElement = utils.renderSequenceLine(
      'ATGAAATGG',
      0,
      'chr1',
      [cds],
      [],
      10,
      { showProteinSequence: true },
      new Map()
    );

    const strandLabel = lineElement.querySelector('.main-strand-row > .sequence-position + span');
    const spacer = lineElement.querySelector('.sequence-protein-row .sequence-aligned-strand-spacer');
    const proteinBases = lineElement.querySelector('.sequence-protein-row .sequence-aligned-bases');
    const firstMarker = proteinBases.querySelector('.sequence-aligned-marker');

    expect(strandLabel.style.width).toBe('20px');
    expect(spacer.style.width).toBe('20px');
    expect(proteinBases.style.width).toBe('90px');
    expect(firstMarker.textContent).toBe('M');
    expect(firstMarker.style.left).toBe('10px');
  });

  it('flanks the sequence with promoter strips and reserves their height only where visible', () => {
    const genes = ['+', '-'].map(strand => ({ type: 'promoter', strand, start: 1, end: 4 }));
    genes.push({ type: 'CDS', strand: 1, start: 1, end: 10 });
    const index = utils.buildLineFeatureIndex(genes, 0, 10, 5, 'chr1', {});
    const line = utils.renderSequenceLine('AAAAA', 0, 'chr1', genes, [], 10, {}, new Map(), index[0]);
    expect(line.querySelector('.forward-promoters + .sequence-line + .reverse-promoters')).toBeTruthy();
    expect(line.querySelectorAll('.gene-promoter')).toHaveLength(2);
    expect(line.querySelector('.gene-indicators .gene-arrow')).toBeTruthy();
    const offsets = utils.getSequenceLineOffsets(index, {
      baseHeight: 40,
      proteinHeight: 12,
      primerHeight: 12,
      indicatorHeight: 20,
    });
    expect([...offsets]).toEqual([0, 80, 120]);
    const hidden = utils.renderSequenceLine(
      'AAAAA',
      0,
      'chr1',
      genes,
      [],
      10,
      { showIndicators: false },
      new Map(),
      index[0]
    );
    expect(hidden.querySelector('.gene-indicator-line')).toBeNull();
  });

  it('aligns gene indicator start and end to base edges', () => {
    const gene = { type: 'CDS', start: 2, end: 4, strand: 1, qualifiers: { gene: 'edge' } };
    utils.genomeBrowser.currentSequence.chr1 = 'AAAAAA';
    utils.genomeBrowser.currentAnnotations.chr1 = [gene];
    utils.genomeBrowser.navigationManager.circularMode = false;
    utils.genomeBrowser.trackRenderer.getTrackSettings = name => (name === 'genes' ? { circularMode: false } : {});

    const lineElement = utils.renderSequenceLine('AAAAAA', 0, 'chr1', [gene], [], 10, {}, new Map());

    const indicatorLine = lineElement.querySelector('.gene-indicator-line');
    const indicatorSvg = indicatorLine.querySelector('.gene-indicator-svg');

    expect(indicatorLine.style.marginInlineStart).toBe(
      'calc(var(--sequence-coordinate-width) + var(--sequence-coordinate-gap) + 20px)'
    );
    expect(indicatorLine.style.height).toBe('16px');
    expect(indicatorSvg.getAttribute('style')).toContain('height: 16px');
    expect(indicatorSvg.innerHTML).toContain('x="10"');
    expect(indicatorSvg.innerHTML).toContain('width="30"');
    const glyph = indicatorSvg.querySelector('.gene-arrow');
    expect(glyph.getAttribute('transform')).toBe('translate(10 4)');
    expect(glyph.querySelector('line').getAttribute('x1')).toBe('0');
    expect(glyph.querySelector('path').getAttribute('d')).toContain('L 30 4');
  });

  it.each([1, -1])('rounds true repeat ends and marks only line breaks on strand %s', strand => {
    const gene = { type: 'repeat_region', start: 6, end: 13, strand };
    const corners = start => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.innerHTML = utils.createGeneIndicator(gene, start, start + 6, 4, 10, [], { showStartMarkers: true });
      expect(svg.querySelector('.gene-repeat line')).toBeNull();
      const paths = Array.from(svg.querySelectorAll('.gene-repeat path'), path => path.getAttribute('d'));
      // A clipped left edge starts at x=0. A rounded edge starts inset by its radius.
      expect(paths[0].startsWith('M 0 ')).toBe(gene.start - 1 < start);
      return paths.map(path => path.split('Q').length - 1);
    };
    expect(corners(0)).toEqual([2]);
    const middle = corners(6);
    expect(middle[0]).toBe(2);
    expect(middle[1]).toBe(4);
    expect(middle.at(-1)).toBe(2);
    expect(corners(12)).toEqual([2]);
    gene.start = 7;
    gene.end = 12;
    expect(corners(6)).toEqual(middle.map(() => 4));
  });

  it.each([1, -1])('draws one bent arrow at the true promoter end across lines on strand %s', strand => {
    const gene = { type: 'promoter', start: 1, end: 12, strand };
    const render = start => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.innerHTML = utils.createGeneIndicator(gene, start, start + 6, 10, 10, [], { showStartMarkers: true });
      expect(svg.querySelector('.gene-promoter line')).toBeNull();
      return svg.querySelectorAll('.gene-promoter path');
    };
    const first = render(strand === 1 ? 0 : 6);
    const last = render(strand === 1 ? 6 : 0);
    expect(first).toHaveLength(1);
    expect(first[0].getAttribute('stroke-width')).toBe('1.6');
    expect(last).toHaveLength(2);
    const [base, topY, tip, shaft, , bottomY] = last[1]
      .getAttribute('d')
      .match(/-?[\d.]+/g)
      .map(Number);
    expect((tip - base) * strand).toBeGreaterThan(0);
    expect(topY).toBeLessThan(shaft);
    expect(bottomY).toBeGreaterThan(shaft);
  });

  it.each([1, -1])(
    'renders sequence-view promoters at full strip height with overflow-visible SVG, expanded hit target, and compact label on strand %s',
    strand => {
      const gene = { type: 'promoter', start: 2, end: 10, strand, qualifiers: { label: 'P_tet' } };
      const barHtml = utils.createGeneIndicatorBarOptimized('ACGTACGTACGT', 0, [gene], [], 10, false, {
        indicatorHeight: 8,
        showStartMarkers: true,
      });
      const host = document.createElement('div');
      host.innerHTML = barHtml;
      const svg = host.querySelector('.gene-indicator-svg');
      expect(svg.style.overflow).toBe('visible');

      const glyphGroup = host.querySelector('.gene-promoter');
      expect(glyphGroup.getAttribute('transform')).toBe('translate(10 0)');
      expect(Number(glyphGroup.getAttribute('opacity'))).toBeGreaterThanOrEqual(0.92);

      const label = host.querySelector('.gene-indicator-promoter-label');
      expect(label).toBeTruthy();
      expect(label.textContent).toBe('P_tet');

      const hit = host.querySelector('.gene-indicator-hit-area');
      const overhang = SequenceUtils.geneShapes.promoterArrowLength(16);
      expect(Number(hit.getAttribute('width'))).toBeCloseTo(90 + overhang, 5);
      expect(Number(hit.getAttribute('x'))).toBeCloseTo(strand === -1 ? 10 - overhang : 10, 5);
    }
  );

  it('scales arrowheads with bar height and keeps the tip within the feature', () => {
    const render = (height, strand, start = 2, end = 5) => {
      const gene = { type: 'CDS', start, end, strand, qualifiers: { gene: 'edge' } };
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.innerHTML = utils.createGeneIndicator(gene, 0, 6, 10, height, [], {
        arrowSize: 8,
        arrowHeight: 100,
        showStartMarkers: false,
      });
      return svg.querySelector('path').getAttribute('d');
    };
    expect(render(8, 1)).toContain('L 32 0 L 40 4 L 32 8');
    expect(render(16, 1)).toContain('L 24 0 L 40 8 L 24 16');
    expect(render(16, -1)).toContain('L 16 16 L 0 8');
    expect(render(16, -1, 2, 2)).toContain('L 5 16 L 0 8');
  });

  it('shows a jagged boundary without a false tip where a feature continues onto the next line', () => {
    const gene = { type: 'CDS', strand: 1, start: 2, end: 12 };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.innerHTML = utils.createGeneIndicator(gene, 0, 6, 10, 8, [], { showStartMarkers: false });
    expect(svg.querySelector('.gene-arrow').classList.contains('right-truncated')).toBe(true);
    expect(svg.querySelector('path').getAttribute('d')).not.toContain('L 50 4');

    svg.innerHTML = utils.createGeneIndicator(gene, 6, 12, 10, 8, [], { showStartMarkers: false });
    expect(svg.querySelector('.gene-arrow').classList.contains('left-truncated')).toBe(true);
    expect(svg.querySelector('path').getAttribute('d')).toContain('L 60 4');
  });

  it('opens gene details when a bottom sequence indicator is clicked', () => {
    const gene = { type: 'CDS', start: 2, end: 4, strand: 1, qualifiers: { gene: 'clickable' } };
    const showGeneDetails = vi.fn();
    utils.genomeBrowser.currentSequence.chr1 = 'AAAAAA';
    utils.genomeBrowser.currentAnnotations.chr1 = [gene];
    utils.genomeBrowser.navigationManager.circularMode = false;
    utils.genomeBrowser.trackRenderer = {
      getTrackSettings: name => (name === 'genes' ? { circularMode: false } : {}),
      showGeneDetails,
    };

    const container = document.getElementById('sequenceContent');
    const lineElement = utils.renderSequenceLine('AAAAAA', 0, 'chr1', [gene], [], 10, {}, new Map());
    container.appendChild(lineElement);
    utils.attachSequenceClickHandlers(container);

    lineElement.querySelector('.gene-indicator-click-target').dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(showGeneDetails).toHaveBeenCalledTimes(1);
    expect(showGeneDetails).toHaveBeenCalledWith(gene, null, { scrollBottomSequence: false });
  });

  it('reuses operons calculated during sequence rendering when an indicator is clicked', () => {
    const gene = { type: 'CDS', start: 2, end: 4, strand: 1, qualifiers: { gene: 'cached' } };
    const operons = [{ name: 'cached-operon', genes: [gene] }];
    const operonInfo = { isInOperon: true, operonName: 'cached-operon', color: '#123456' };
    const detectOperons = vi.fn(() => []);
    const getGeneOperonInfo = vi.fn(() => operonInfo);
    const showGeneDetails = vi.fn();
    utils.genomeBrowser.currentAnnotations.chr1 = [gene];
    utils.genomeBrowser.detectOperons = detectOperons;
    utils.genomeBrowser.getGeneOperonInfo = getGeneOperonInfo;
    utils.genomeBrowser.trackRenderer = { showGeneDetails };
    utils.renderedOperonContexts.set('chr1', {
      annotations: utils.genomeBrowser.currentAnnotations.chr1,
      annotationCount: 1,
      operons,
    });

    const target = document.createElement('span');
    Object.assign(target.dataset, {
      chromosome: 'chr1',
      geneStart: '2',
      geneEnd: '4',
      geneType: 'CDS',
      geneName: 'cached',
      locusTag: '',
    });

    utils.handleGeneIndicatorClick(target);

    expect(detectOperons).not.toHaveBeenCalled();
    expect(getGeneOperonInfo).toHaveBeenCalledWith(gene, operons);
    expect(showGeneDetails).toHaveBeenCalledWith(gene, operonInfo, { scrollBottomSequence: false });
  });

  it('uses indexed row offsets and animates only nearby gene targets', () => {
    document.body.innerHTML = `
      <div id="sequenceContent">
        <div class="detailed-sequence-view virtualized" style="padding-top: 15px"></div>
      </div>
    `;

    const container = document.getElementById('sequenceContent');
    const sequenceView = container.firstElementChild;
    Object.defineProperties(container, {
      clientHeight: { value: 40 },
      scrollHeight: { value: 176 },
    });
    container.scrollTo = vi.fn();
    const features = [
      { cds: [{}, {}], primers: [] },
      { cds: [], primerLanes: { forward: [[{}]], reverse: [] } },
      { cds: [], primers: [] },
    ];
    const offsets = utils.getSequenceLineOffsets(features, { baseHeight: 32, proteinHeight: 20, primerHeight: 25 });
    expect([...offsets]).toEqual([0, 72, 129, 161]);
    expect(utils.findSequenceLineAtOffset(offsets, 71)).toBe(0);
    expect(utils.findSequenceLineAtOffset(offsets, 72)).toBe(1);
    expect(utils.findSequenceLineAtOffset(offsets, 160)).toBe(2);
    const updateVisibleRows = vi.fn();
    utils.sequenceLayout = { container, sequenceView, viewStart: 1000, basesPerLine: 50, offsets, updateVisibleRows };

    const navigationManager = Object.create(NavigationManager.prototype);
    navigationManager.genomeBrowser = { sequenceUtils: utils };

    navigationManager.scrollToMatchPosition({ position: 1110, end: 1120 });

    expect(container.scrollTo).toHaveBeenCalledWith({ top: 144, behavior: 'smooth' });

    utils.scrollToPosition(1110, 'instant');
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 144, behavior: 'instant' });
    expect(updateVisibleRows).toHaveBeenCalledTimes(1);
    utils.scrollToPosition(1110, 'smooth-nearby');
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 144, behavior: 'instant' });

    container.scrollTop = 116;
    utils.scrollToPosition(1110, 'smooth-nearby');
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 136, behavior: 'smooth' });

    document.body.classList.add('no-animations');
    try {
      utils.scrollToPosition(1110, 'smooth-nearby');
      expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 144, behavior: 'instant' });
    } finally {
      document.body.classList.remove('no-animations');
    }

    container.scrollTop = 136;
    utils.scrollToPosition(1110, 'instant');
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 136, behavior: 'instant' });
  });

  it('highlights and copies both sides of a gene that crosses the circular origin', async () => {
    const sequence = utils.getViewportSequence(utils.genomeBrowser.currentSequence.chr1, 95, 105, 'chr1');
    const line = utils.renderSequenceLine(sequence, 95, 'chr1', [], [], 10, {}, new Map());
    document.getElementById('sequenceContent').appendChild(line);
    utils.genomeBrowser.sequenceSelection = {
      start: 98,
      end: 2,
      active: true,
      source: 'gene',
      geneName: 'wrapped',
    };

    expect(utils.restoreActiveGeneSequenceHighlight()).toBe(5);
    expect([...line.querySelectorAll('.gene-sequence-selected')].map(base => Number(base.dataset.position))).toEqual([
      97, 98, 99, 0, 1,
    ]);
    await utils.copySequence();
    expect(clipboardWriteTextSpy).toHaveBeenCalledWith('TTTAA');
  });

  it('uses the latest gene target after pending sequence rows are mounted', () => {
    const container = document.getElementById('sequenceContent');
    const sequenceView = container.appendChild(document.createElement('div'));
    Object.defineProperty(container, 'clientHeight', { value: 40 });
    container.scrollTo = vi.fn();
    const offsets = Float64Array.from({ length: 13 }, (_, index) => index * 30);
    utils.sequenceLayout = { container, sequenceView, viewStart: 0, basesPerLine: 50, offsets };
    const renderLine = index => {
      const row = document.createElement('div');
      Object.defineProperty(row, 'offsetTop', { value: offsets[index] });
      return row;
    };
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    try {
      utils.renderSequenceLinesBatch(sequenceView, 12, renderLine);
      utils.scrollToPosition(500, 'instant');
      utils.scrollToPosition(550, 'instant');
      expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });

      frame.mock.calls[0][0]();

      expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 330, behavior: 'instant' });
      expect(utils.sequenceLayout.pendingNavigation).toBeNull();
    } finally {
      frame.mockRestore();
    }
  });

  it('keeps the scrolled genomic position when the same sequence view rewraps', () => {
    const container = document.getElementById('sequenceContent');
    Object.defineProperty(container, 'clientHeight', { value: 40 });
    container.scrollTo = vi.fn(({ top }) => {
      container.scrollTop = top;
    });
    const sequence = 'A'.repeat(1000);
    utils.genomeBrowser.currentSequence.chr1 = sequence;
    utils.genomeBrowser.currentAnnotations.chr1 = [];
    const rowLayout = { charWidth: 10, baseHeight: 20, proteinHeight: 0, primerHeight: 0 };
    vi.spyOn(utils, 'measureSequenceLayout')
      .mockReturnValueOnce({ ...rowLayout, basesPerLine: 10 })
      .mockReturnValue({ ...rowLayout, basesPerLine: 8 });

    utils.performDetailedSequenceRender('chr1', sequence, 0, 800);
    utils.scrollToPosition(540, 'instant');
    expect(container.scrollTop).toBe(1080);

    utils.performDetailedSequenceRender('chr1', sequence, 0, 800);
    expect(container.scrollTop).toBe(1340);

    utils.performDetailedSequenceRender('chr1', sequence, 100, 900);
    expect(container.scrollTop).toBe(0);
  });

  it('copies the reverse-complement gene sequence when Shift is pressed', async () => {
    utils.genomeBrowser.currentSequence.chr1 = 'AACCGGTT';
    utils.genomeBrowser.sequenceSelection = {
      active: true,
      source: 'gene',
      start: 2,
      end: 5,
      chromosome: 'chr1',
      geneName: 'shiftGene',
    };

    await utils.copySequence({ shiftKey: true });

    expect(clipboardWriteTextSpy).toHaveBeenCalledWith('CGGT');
    expect(utils.genomeBrowser.uiManager.updateStatus).toHaveBeenCalledWith(
      'Copied reverse-complement shiftGene sequence (4 bp) to clipboard',
      expect.objectContaining({ color: '#10b981' })
    );
  });

  it('includes copy mode in the visible-sequence prompt and copies forward sequence by default', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    utils.genomeBrowser.currentSequence.chr1 = 'AACCGGTT';
    utils.genomeBrowser.currentPosition = { start: 1, end: 5 };

    await utils.copySequence();

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('Forward copy mode is active.'));
    expect(clipboardWriteTextSpy).toHaveBeenCalledWith('ACCG');
    expect(utils.genomeBrowser.uiManager.updateStatus).toHaveBeenCalledWith(
      'Copied forward visible sequence (4 bases) to clipboard',
      expect.objectContaining({ color: '#10b981' })
    );

    confirmSpy.mockRestore();
  });

  it('renders primer manager bindings above and below the DNA rows by strand', () => {
    const genomeSequence = 'ATGCNATGGCCCAAA';
    utils.genomeBrowser.currentSequence.chr1 = genomeSequence;
    utils.genomeBrowser.currentAnnotations.chr1 = [];
    utils.genomeBrowser.primerManager = {
      getRenderableBindingSites: () => [
        {
          type: 'primer_binding',
          name: 'F-primer',
          sequence: 'ATGCNA',
          primerSequence: 'ATGCNA',
          chromosome: 'chr1',
          start: 1,
          end: 6,
          strand: '+',
          fivePrimePhosphate: true,
          mismatches: [{ primerIndex: 1 }],
        },
        {
          type: 'primer_binding',
          name: 'R-primer',
          sequence: 'TTTGGG',
          primerSequence: 'TTTGGG',
          chromosome: 'chr1',
          start: 10,
          end: 15,
          strand: '-',
          fivePrimePhosphate: true,
          mismatches: [{ primerIndex: 2 }],
        },
      ],
    };

    const lineElement = utils.renderSequenceLine(
      genomeSequence,
      0,
      'chr1',
      [],
      [],
      10,
      { showPrimers: true },
      new Map(),
      {
        indicators: [],
        cds: [],
        primers: utils.genomeBrowser.primerManager.getRenderableBindingSites(),
      }
    );

    const rows = Array.from(lineElement.children);
    const forwardRow = lineElement.querySelector('.sequence-primer-row.forward');
    const reverseRow = lineElement.querySelector('.sequence-primer-row.reverse');

    expect(rows.indexOf(forwardRow)).toBeLessThan(rows.indexOf(lineElement.querySelector('.sequence-line')));
    expect(rows.indexOf(reverseRow)).toBeGreaterThan(rows.indexOf(lineElement.querySelector('.sequence-line')));
    // Primer letters are rendered as per-column cells (one per base) aligned to the
    // genome grid, with a separate background box and a direction arrow.
    const forwardCells = Array.from(forwardRow.querySelectorAll('.sequence-primer-binding-base'));
    const reverseCells = Array.from(reverseRow.querySelectorAll('.sequence-primer-binding-base'));
    expect(forwardCells.map(cell => cell.textContent).join('')).toBe('ATGCNA');
    expect(reverseCells.map(cell => cell.textContent).join('')).toBe('GGGTTT');
    const genomeColors = new Map(
      Array.from(lineElement.querySelectorAll('.main-strand-row .sequence-bases span'), base => [
        base.textContent,
        base.style.color,
      ])
    );
    for (const cell of [...forwardCells, ...reverseCells]) {
      expect(cell.style.color).toBe(genomeColors.get(cell.textContent));
    }
    expect(forwardRow.querySelector('.sequence-primer-binding-box')).toBeTruthy();
    // The 3' terminus carries a solid CSS-triangle arrowhead oriented along the strand.
    expect(forwardRow.querySelector('.sequence-primer-direction.forward')).toBeTruthy();
    expect(reverseRow.querySelector('.sequence-primer-direction.reverse')).toBeTruthy();
    expect(forwardRow.querySelector('.sequence-primer-binding-base.mismatch')).toBe(forwardCells[1]);
    expect(reverseRow.querySelector('.sequence-primer-binding-base.mismatch')).toBe(reverseCells[3]);
    expect(reverseCells[3].title).toContain('primer base 3 (genome position 13)');
    expect(reverseCells[3].classList.contains('primer-select-target')).toBe(true);

    // Both markers use the actual 5' boundary; CSS places the circle outside the bar.
    const forwardPhosphate = forwardRow.querySelector('.sequence-primer-phosphate');
    const reversePhosphate = reverseRow.querySelector('.sequence-primer-phosphate');
    expect(forwardPhosphate.textContent).toBe('P');
    expect(forwardPhosphate.style.left).toBe('0px');
    expect(reversePhosphate.style.left).toBe('150px');
    expect(forwardPhosphate.classList.contains('primer-select-target')).toBe(true);

    // Base cells must sit on a uniform per-column grid so primer letters align with
    // the genome bases above/below them.
    const lefts = forwardCells.map(cell => parseFloat(cell.style.left));
    const deltas = lefts.slice(1).map((value, i) => Number((value - lefts[i]).toFixed(3)));
    expect(new Set(deltas).size).toBe(1); // constant column pitch
    expect(forwardCells[0].style.width).toBe(forwardCells[1].style.width); // one column wide each
    expect(parseFloat(forwardCells[0].style.width)).toBeCloseTo(deltas[0], 3); // pitch === cell width
  });

  it('packs same-strand arrows and local captions into the rows reserved for scrolling', () => {
    const primer = (id, name, start, end, strand = '+') => ({ id, name, start, end, strand, type: 'primer_bind' });
    const primers = [
      primer('c', 'right', 41, 49),
      primer('b', 'overlapping', 5, 10),
      primer('a', 'left', 2, 8),
      primer('d', 'reverse', 15, 24, '-'),
      primer('e', 'second reverse', 35, 41, '-'),
    ];
    const settings = { showPrimers: true };
    const features = utils.buildLineFeatureIndex([], 0, 50, 50, 'chr1', settings, primers, 10);
    const render = () =>
      utils.renderSequenceLine('A'.repeat(50), 0, 'chr1', [], [], 10, settings, new Map(), features[0]);
    const line = render();
    expect(line.querySelectorAll('.sequence-primer-row')).toHaveLength(3);
    const row = line.querySelector('.sequence-primer-row.forward');
    expect(Array.from(row.querySelectorAll('.sequence-primer-label'), el => el.textContent)).toEqual(['left', 'right']);
    expect(line.querySelectorAll('.sequence-primer-row.reverse .sequence-primer-label')).toHaveLength(2);
    expect(Array.from(row.querySelectorAll('.sequence-primer-binding-box'), el => el.style.left)).toEqual([
      '10px',
      '400px',
    ]);
    expect([
      ...utils.getSequenceLineOffsets(features, { baseHeight: 32, proteinHeight: 20, primerHeight: 37 }),
    ]).toEqual([0, 143]);

    const container = document.getElementById('sequenceContent');
    utils.attachSequenceClickHandlers(container);
    utils.genomeBrowser.selectPrimer = vi.fn();
    utils.sequenceLayout = { chromosome: 'chr1', primerBindings: primers };
    container.appendChild(render()); // exercise delegated selection on a cached clone
    const right = container.querySelector('.sequence-primer-label[data-primer-id="c"]');
    expect(parseFloat(right.style.left)).toBeGreaterThanOrEqual(400);
    right.click();
    expect(utils.genomeBrowser.selectPrimer).toHaveBeenCalledWith(primers[0]);
  });

  it('accounts for long captions, terminal markers and wrapped segments when packing lanes', () => {
    const a = { start: 1, end: 3, name: 'a', strand: '+' };
    const b = { start: 6, end: 9, name: 'b', strand: '+' };
    const pack = (first, second) => utils.layoutPrimerLanes([first, second], 0, 60, 10).forward;
    expect(pack(a, b)).toHaveLength(1);
    expect(pack({ ...a, name: 'long label extending past its short arrow' }, b)).toHaveLength(2);
    expect(pack(a, { ...b, fivePrimePhosphate: true })).toHaveLength(2);
    const [segment] = utils.layoutPrimerLanes([{ ...a, end: 13 }], 10, 3, 10, 60).forward[0];
    expect(segment).toMatchObject({ startIndex: 0, visibleLength: 3, is5PrimeEnd: false, is3PrimeEnd: true });
  });

  it('selects the exact viewport primer when its bottom sequence row is clicked', () => {
    utils.genomeBrowser.currentSequence.chr1 = 'ATGAAATGGCCCAAA';
    utils.genomeBrowser.currentAnnotations.chr1 = [];
    const renderables = [
      {
        type: 'primer_binding',
        id: 'primer_1:preview_1',
        name: 'F-primer',
        sequence: 'ATGAAA',
        primerSequence: 'ATGAAA',
        chromosome: 'chr1',
        start: 1,
        end: 6,
        strand: '+',
        mismatches: [],
      },
      {
        type: 'primer_binding',
        name: 'R-primer',
        sequence: 'TTTGGG',
        primerSequence: 'TTTGGG',
        chromosome: 'chr1',
        start: 10,
        end: 15,
        strand: '-',
        mismatches: [],
      },
    ];
    const getRenderableBindingSites = vi.fn(() => []);
    utils.genomeBrowser.primerManager = { getRenderableBindingSites };
    utils.sequenceLayout = { chromosome: 'chr1', primerBindings: renderables };
    utils.genomeBrowser.selectPrimer = vi.fn();

    // The click handler is delegated to the sequence container (so it survives the
    // renderCache cloning lines); attach it and mount a rendered primer line.
    const container = document.getElementById('sequenceContent');
    utils.attachSequenceClickHandlers(container);
    const lineElement = utils.renderSequenceLine(
      'ATGAAATGGCCCAAA',
      0,
      'chr1',
      [],
      [],
      10,
      { showPrimers: true },
      new Map(),
      {
        indicators: [],
        cds: [],
        primers: renderables,
      }
    );
    container.appendChild(lineElement);

    const forwardBox = lineElement.querySelector('.sequence-primer-row.forward .sequence-primer-binding-box');
    expect(forwardBox.classList.contains('primer-select-target')).toBe(true);
    forwardBox.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(utils.genomeBrowser.selectPrimer).toHaveBeenCalledTimes(1);
    expect(utils.genomeBrowser.selectPrimer).toHaveBeenCalledWith(renderables[0]);
    expect(getRenderableBindingSites).not.toHaveBeenCalled();

    // Clicking the reverse primer resolves the other oligo.
    const reverseBox = lineElement.querySelector('.sequence-primer-row.reverse .sequence-primer-binding-box');
    reverseBox.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(utils.genomeBrowser.selectPrimer).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: 'R-primer', start: 10, end: 15 })
    );
  });

  it('renders decorative base-pair vertical ticks automatically when showComplementary is enabled', () => {
    expect(utils.buildBasePairBondString('ACGTNacgt-')).toBe('|||| |||| ');

    const withoutComp = utils.renderSequenceLine(
      'ATGNCC',
      0,
      'chr1',
      [],
      [],
      10,
      { showComplementary: false },
      new Map()
    );
    expect(withoutComp.querySelector('.base-pair-bond-row')).toBeNull();

    const withComp = utils.renderSequenceLine('ATGNCC', 0, 'chr1', [], [], 10, { showComplementary: true }, new Map());
    const rows = [...withComp.querySelectorAll('.strand-container > .strand-row')];
    expect(rows.map(r => r.className)).toEqual([
      'strand-row main-strand-row',
      'strand-row base-pair-bond-row',
      'strand-row complement-strand-row',
    ]);
    expect(rows[1].getAttribute('aria-hidden')).toBe('true');
    expect(rows[1].querySelector('.base-pair-bonds').textContent).toBe('||| ||');
  });

  it('defaults to stepped bulge outline for primer mismatches and supports switching back to offset badge style', () => {
    const genomeSequence = 'ATGCGCTATCGATCGATCGATC';
    utils.genomeBrowser.currentSequence.chr1 = genomeSequence;
    const primers = [
      {
        id: 'p_fwd',
        type: 'primer_binding',
        name: 'F-bulge',
        sequence: 'ATGGAATATC',
        primerSequence: 'ATGGAATATC',
        chromosome: 'chr1',
        start: 1,
        end: 10,
        strand: '+',
        mismatches: [{ primerIndex: 3 }, { primerIndex: 4 }],
      },
      {
        id: 'p_rev',
        type: 'primer_binding',
        name: 'R-bulge',
        sequence: 'ATCGATCGAT',
        primerSequence: 'ATCGATCGAT',
        chromosome: 'chr1',
        start: 11,
        end: 20,
        strand: '-',
        mismatches: [{ primerIndex: 2 }],
      },
    ];

    // Default (stepped bulge outline)
    const steppedLine = utils.renderSequenceLine(
      genomeSequence,
      0,
      'chr1',
      [],
      [],
      10,
      { showPrimers: true },
      new Map(),
      { indicators: [], cds: [], primers }
    );
    const steppedFwdRow = steppedLine.querySelector('.sequence-primer-row.forward');
    const steppedRevRow = steppedLine.querySelector('.sequence-primer-row.reverse');
    expect(steppedFwdRow.classList.contains('mismatch-style-stepped')).toBe(true);
    expect(steppedRevRow.classList.contains('mismatch-style-stepped')).toBe(true);

    const fwdBox = steppedFwdRow.querySelector('.sequence-primer-binding-box');
    const revBox = steppedRevRow.querySelector('.sequence-primer-binding-box');
    expect(fwdBox.classList.contains('stepped')).toBe(true);
    expect(revBox.classList.contains('stepped')).toBe(true);

    const fwdPath = fwdBox.querySelector('.sequence-primer-stepped-svg .sequence-primer-stepped-path');
    const revPath = revBox.querySelector('.sequence-primer-stepped-svg .sequence-primer-stepped-path');
    expect(fwdPath).toBeTruthy();
    expect(revPath).toBeTruthy();
    // Forward stepped path uses strictly vertical 90° walls: wider top bulge (28.5..51.5) and narrower bottom notch (31.5..48.5)
    expect(fwdPath.getAttribute('d')).toContain('L 28.5 6.75 L 28.5 0.75 L 51.5 0.75 L 51.5 6.75');
    expect(fwdPath.getAttribute('d')).toContain('L 48.5 23.25 L 48.5 17.25 L 31.5 17.25 L 31.5 23.25');
    // Reverse stepped path bulges downward (botY=23.25) across the mismatched column
    expect(revPath.getAttribute('d')).toContain('23.25');

    // Explicit offset badge style (legacy)
    const offsetLine = utils.renderSequenceLine(
      genomeSequence,
      0,
      'chr1',
      [],
      [],
      10,
      { showPrimers: true, primerMismatchStyle: 'offset' },
      new Map(),
      { indicators: [], cds: [], primers }
    );
    const offsetFwdRow = offsetLine.querySelector('.sequence-primer-row.forward');
    expect(offsetFwdRow.classList.contains('mismatch-style-offset')).toBe(true);
    expect(offsetFwdRow.querySelector('.sequence-primer-binding-box').classList.contains('stepped')).toBe(false);
    expect(offsetFwdRow.querySelector('.sequence-primer-stepped-svg')).toBeNull();
    expect(offsetFwdRow.querySelectorAll('.sequence-primer-binding-base.mismatch')).toHaveLength(2);

    // Settings hash reflects primerMismatchStyle changes
    expect(utils.getSettingsHash({ showPrimers: true, primerMismatchStyle: 'stepped' })).not.toBe(
      utils.getSettingsHash({ showPrimers: true, primerMismatchStyle: 'offset' })
    );
  });
});
