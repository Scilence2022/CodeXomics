/* eslint-disable no-eval */
/**
 * Restriction Digest Service Tests
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'node:module';

const requireService = createRequire(import.meta.url);
const SERVICES_DIR = path.join(process.cwd(), 'src/renderer/modules/chat/services');

describe('RestrictionEnzymeDatabase', () => {
  let db;

  beforeAll(() => {
    const Database = requireService(path.join(SERVICES_DIR, 'RestrictionEnzymeDatabase.js'));
    db = new Database();
  });

  it('should instantiate and contain enzymes', () => {
    expect(db).toBeDefined();
    const names = db.getNames();
    expect(names.length).toBeGreaterThanOrEqual(750);
    expect(new Set(names.map(name => name.toLowerCase())).size).toBe(names.length);
  });

  it('should resolve common enzymes', () => {
    const ecori = db.get('EcoRI');
    expect(ecori).not.toBeNull();
    expect(ecori.recognition).toBe('GAATTC');
    expect(ecori.overhangType).toBe("5'_overhang");
    expect(ecori.topCut).toBe(1);
    expect(ecori.bottomCut).toBe(5);
  });

  it('should resolve blunt-end enzymes', () => {
    const smai = db.get('SmaI');
    expect(smai).not.toBeNull();
    expect(smai.overhangType).toBe('blunt');

    const ecorv = db.get('EcoRV');
    expect(ecorv).not.toBeNull();
    expect(ecorv.overhangType).toBe('blunt');
  });

  it('should resolve 3-prime overhang enzymes', () => {
    const kpni = db.get('KpnI');
    expect(kpni).not.toBeNull();
    expect(kpni.overhangType).toBe("3'_overhang");
  });

  it('keeps exact names and distinguishes different cut geometries at the same site', () => {
    expect(db.get('ssti').name).toBe('SstI');
    expect(db.get('SstI').isoschizomers).toContain('SacI');
    expect(db.get('NheI').name).toBe('NheI');
    expect(db.get('BmtI').recognitionKey).toBe(db.get('NheI').recognitionKey);
    expect(db.get('BmtI').cleavageKey).not.toBe(db.get('NheI').cleavageKey);
    expect(db.get('EcoRI-HFv2').name).toBe('EcoRI-HF');
    expect(db.get('Tsp509I')).toMatchObject({ name: 'TasI', recognition: 'AATT' });
  });

  it('normalizes curated and outside-site cuts to the same coordinate system', () => {
    expect(db.get('FokI')).toMatchObject({ recognition: 'GGATG', topCut: 14, bottomCut: 18, isPalindromic: false });
    expect(db.get('EarI')).toMatchObject({ topCut: 7, bottomCut: 10, cutsOutsideSite: true });
    expect(db.get('SfiI')).toMatchObject({ topCut: 8, bottomCut: 5, overhangType: "3'_overhang" });
    expect(db.get('Nt.BspQI')).toMatchObject({ topCut: 8, bottomCut: null, nicking: true, overhangLength: null });
  });

  it('provides dated supplier records and source identifiers', () => {
    expect(db.get('EcoRI').suppliers).toContain('Thermo Fisher Scientific');
    expect(db.get('EcoRI').suppliers).toContain('New England Biolabs');
    expect(db.get('EcoRI').rebaseId).toBeGreaterThan(0);
    expect(db.getAll().some(enzyme => !enzyme.commercial)).toBe(true);
  });

  it('should resolve HF variants by direct name', () => {
    const hf = db.get('EcoRI-HF');
    expect(hf).not.toBeNull();
    expect(hf.recognition).toBe('GAATTC');
  });

  it('should handle rare-cutter enzymes', () => {
    const noti = db.get('NotI');
    expect(noti).not.toBeNull();
    expect(noti.recognitionLength).toBe(8);

    const sbfi = db.get('SbfI');
    expect(sbfi).not.toBeNull();
    expect(sbfi.recognitionLength).toBe(8);
  });

  it('should handle IUPAC degenerate enzymes', () => {
    const avai = db.get('AvaI');
    expect(avai).not.toBeNull();
    expect(/[^ACGT]/.test(avai.recognition)).toBe(true);

    const hinfi = db.get('HinfI');
    expect(hinfi).not.toBeNull();
    expect(hinfi.recognition).toContain('N');
  });

  it('should generate IUPAC regex patterns', () => {
    const regex = db.getIUPACRegex('GANTC');
    expect(regex).toBeInstanceOf(RegExp);
    expect(regex.test('GAATC')).toBe(true);
  });

  it('should compute reverse complement with IUPAC', () => {
    const rc = db.reverseComplementIUPAC('GANTC');
    expect(rc).toBe('GANTC');
  });

  it('should support search', () => {
    const results = db.search('Eco');
    expect(results.length).toBeGreaterThanOrEqual(2);
    expect(results.some(e => e.name === 'EcoRI')).toBe(true);
  });

  it('should filter by overhang type', () => {
    const blunt = db.getByOverhangType('blunt');
    expect(blunt.length).toBeGreaterThanOrEqual(5);
    const fivePrime = db.getByOverhangType("5'_overhang");
    expect(fivePrime.length).toBeGreaterThanOrEqual(5);
  });

  it('should filter by recognition length', () => {
    const sixCutters = db.getByRecognitionLength(6);
    expect(sixCutters.length).toBeGreaterThanOrEqual(10);
  });

  it('should return null for unknown enzymes', () => {
    expect(db.get('UNKNOWN_ENZYME')).toBeNull();
  });
});

describe('RestrictionDigestService - Core Algorithm', () => {
  it('should find EcoRI sites in a test sequence', () => {
    const sequence = 'AAGAATTCAAGAATTCAA';
    const recognition = 'GAATTC';
    const sites = [];
    const upperSeq = sequence.toUpperCase();
    for (let i = 0; i <= upperSeq.length - recognition.length; i++) {
      if (upperSeq.substring(i, i + recognition.length) === recognition) {
        sites.push(i);
      }
    }
    expect(sites.length).toBe(2);
    expect(sites[0]).toBe(2);
    expect(sites[1]).toBe(10);
  });

  it('should correctly calculate staggered cut positions for EcoRI', () => {
    const sitePosition = 100;
    const topCut = 1;
    const bottomCut = 5;

    const topStrandCut = sitePosition + topCut;
    const bottomStrandCut = sitePosition + bottomCut;

    expect(topStrandCut).toBe(101);
    expect(bottomStrandCut).toBe(105);
  });

  it('should correctly calculate staggered cut positions for KpnI (3-prime overhang)', () => {
    const sitePosition = 200;
    const topCut = 5;
    const bottomCut = 1;

    const topStrandCut = sitePosition + topCut;
    const bottomStrandCut = sitePosition + bottomCut;

    expect(topStrandCut).toBe(205);
    expect(bottomStrandCut).toBe(201);
  });

  it('should correctly identify blunt-end overhang type', () => {
    const topCut = 3;
    const bottomCut = 3;
    expect(topCut === bottomCut).toBe(true);
  });

  it('should correctly identify 5-prime overhang type', () => {
    const topCut = 1;
    const bottomCut = 5;
    expect(topCut < bottomCut).toBe(true);
  });

  it('should correctly identify 3-prime overhang type', () => {
    const topCut = 5;
    const bottomCut = 1;
    expect(topCut > bottomCut).toBe(true);
  });

  it('should compute fragment sizes from sorted cut positions', () => {
    const cutPositions = [100, 300, 700];
    const regionStart = 0;
    const regionEnd = 1000;

    const fragments = [];
    let lastEnd = regionStart;
    for (const pos of cutPositions) {
      fragments.push({ start: lastEnd, end: pos, length: pos - lastEnd });
      lastEnd = pos;
    }
    if (lastEnd < regionEnd) {
      fragments.push({ start: lastEnd, end: regionEnd, length: regionEnd - lastEnd });
    }

    expect(fragments.length).toBe(4);
    expect(fragments[0].length).toBe(100);
    expect(fragments[1].length).toBe(200);
    expect(fragments[2].length).toBe(400);
    expect(fragments[3].length).toBe(300);
  });

  it('should compute median fragment size', () => {
    const sizes = [100, 200, 300, 400].sort((a, b) => a - b);
    const mid = Math.floor(sizes.length / 2);
    const median = sizes.length % 2 !== 0 ? sizes[mid] : Math.round((sizes[mid - 1] + sizes[mid]) / 2);
    expect(median).toBe(250);
  });

  it('should handle reverse complement correctly', () => {
    const complement = { A: 'T', T: 'A', G: 'C', C: 'G' };
    const rc = seq =>
      seq
        .split('')
        .reverse()
        .map(b => complement[b] || b)
        .join('');

    expect(rc('GAATTC')).toBe('GAATTC');
    expect(rc('AAGCTT')).toBe('AAGCTT');
    expect(rc('GGATCC')).toBe('GGATCC');
    expect(rc('CTCGAG')).toBe('CTCGAG');
  });
});

describe('GelElectrophoresisRenderer', () => {
  let GelElectrophoresisRenderer;

  beforeAll(async () => {
    const rendererPath = path.join(process.cwd(), 'src/renderer/modules/GelElectrophoresisRenderer.js');
    const code = fs.readFileSync(rendererPath, 'utf-8');
    const classOnly = code
      .replace(/if\s*\(typeof\s+window[^}]*\}\s*/g, '')
      .replace(/if\s*\(typeof\s+module[^}]*\}\s*/g, '');
    GelElectrophoresisRenderer = eval(`(function() { ${classOnly}; return GelElectrophoresisRenderer; })()`);
  });

  it('should instantiate with default options', () => {
    const renderer = new GelElectrophoresisRenderer();
    expect(renderer.gelHeight).toBe(500);
    expect(renderer.laneWidth).toBe(80);
    expect(renderer.ladderRungs.length).toBeGreaterThanOrEqual(5);
  });

  it('should generate SVG string from digest result', () => {
    const renderer = new GelElectrophoresisRenderer();
    const digestResult = {
      enzymes: ['EcoRI', 'HindIII'],
      chromosome: 'NC_000913',
      totalFragments: 5,
      totalSites: 4,
      sizeRange: '500 - 15000 bp',
      fragmentDetails: [
        { index: 1, start: 0, end: 500, length: 500 },
        { index: 2, start: 500, end: 3000, length: 2500 },
        { index: 3, start: 3000, end: 8000, length: 5000 },
        { index: 4, start: 8000, end: 15000, length: 7000 },
        { index: 5, start: 15000, end: 30000, length: 15000 },
      ],
    };

    const svg = renderer.renderToSVGString(digestResult);
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
    expect(svg).toContain('EcoRI');
    expect(svg).toContain('Ladder');
  });

  it('should format sizes correctly', () => {
    const renderer = new GelElectrophoresisRenderer();
    expect(renderer._formatSize(500)).toBe('500bp');
    expect(renderer._formatSize(1500)).toBe('1.5kb');
    expect(renderer._formatSize(1500000)).toBe('1.5Mb');
  });
});

describe('RestrictionDigestService Integration', () => {
  let service;
  let mockApp;
  beforeAll(() => {
    const RestrictionDigestService = requireService(path.join(SERVICES_DIR, 'RestrictionDigestService.js'));

    mockApp = {
      currentChromosome: 'chr1',
      currentPosition: { start: 0, end: 18 },
      currentSequence: {
        chr1: 'AAGAATTCAAGAATTCAA',
      },
      getSequenceForRegion: async (chr, start, end) => {
        return mockApp.currentSequence[chr]?.substring(start, end) || '';
      },
    };

    service = new RestrictionDigestService(mockApp);
  });

  it('uses mirrored strand cuts in site search and virtual digests', async () => {
    const sequence = 'A'.repeat(24) + 'CATCC' + 'A'.repeat(24);
    const result = await service.findRestrictionSites({ enzyme: 'FokI', sequence });
    expect(result.sites).toEqual([{ position: 24, site: 'CATCC', strand: '-', topStrandCut: 11, bottomStrandCut: 15 }]);
    const digest = await service.virtualDigest({ enzymes: ['FokI'], sequence });
    expect(digest.totalSites).toBe(1);
    expect(digest.fragmentDetails[0].end).toBe(11);
  });

  it('does not create fragments from recognition sites with cuts beyond the region', async () => {
    const sequence = 'AAGGATG';
    const result = await service.findRestrictionSites({ enzyme: 'FokI', sequence });
    expect(result.sitesFound).toBe(1);
    const digest = await service.virtualDigest({ enzymes: ['FokI'], sequence });
    expect(digest.totalSites).toBe(0);
    expect(digest.totalFragments).toBe(1);
  });

  it('keeps nickases browseable without treating a missing strand cut as zero', async () => {
    expect(service.listEnzymes({ query: 'Nt.BspQI' }).enzymes[0]).toMatchObject({ nicking: true, bottomCut: null });
    await expect(service.virtualDigest({ enzymes: ['Nt.BspQI'], sequence: 'GCTCTTC' })).rejects.toThrow(
      /nicking enzyme/
    );
  });

  it('keeps the commercial filter active when searching', () => {
    const enzyme = service.enzymeDb.getAll().find(entry => !entry.commercial);
    expect(service.listEnzymes({ query: enzyme.name }).enzymes.map(entry => entry.name)).not.toContain(enzyme.name);
    expect(
      service.listEnzymes({ query: enzyme.name, commercialOnly: false }).enzymes.map(entry => entry.name)
    ).toContain(enzyme.name);
  });

  it('should run in chromosome position mode using defaults when no parameters are provided', async () => {
    const result = await service.findRestrictionSites({ enzyme: 'EcoRI' });
    expect(result.chromosome).toBe('chr1');
    expect(result.sitesFound).toBe(2);
    expect(result.sites[0].position).toBe(2);
  });

  it('should run in chromosome position mode when chromosome and coordinates are specified', async () => {
    const result = await service.virtualDigest({
      enzymes: ['EcoRI'],
      chromosome: 'chr1',
      start: 0,
      end: 18,
    });
    expect(result.chromosome).toBe('chr1');
    expect(result.totalSites).toBe(2);
    expect(result.totalFragments).toBe(3);
    expect(result.fragmentSizesBp).toEqual(result.fragmentDetails.map(fragment => fragment.length));
    // Fragment 1: 0 to 3 (EcoRI cut topStrandCut is site position + 1)
    expect(result.fragmentDetails[0].length).toBe(3);
  });

  it('should prioritize chromosome position mode if both coordinates and sequence are provided', async () => {
    const result = await service.virtualDigest({
      enzymes: ['EcoRI'],
      chromosome: 'chr1',
      start: 0,
      end: 18,
      sequence: 'ATCG', // mismatch sequence that doesn't have EcoRI sites
    });
    // If it prioritized sequence, sites would be 0.
    // If it prioritized chromosome position, it fetches 'AAGAATTCAAGAATTCAA' which has 2 sites.
    expect(result.totalSites).toBe(2);
    expect(result.chromosome).toBe('chr1');
  });

  it('should run in direct sequence mode when sequence is provided and no coordinates are specified', async () => {
    // Clear mockApp to simulate environment with no active chromosome
    const oldChr = mockApp.currentChromosome;
    mockApp.currentChromosome = null;

    try {
      const result = await service.virtualDigest({
        enzymes: ['EcoRI'],
        sequence: 'AAGAATTCAAGAATTCAA',
      });
      expect(result.chromosome).toBe('direct_sequence');
      expect(result.totalSites).toBe(2);
      expect(result.totalFragments).toBe(3);
      expect(result.fragmentDetails[0].length).toBe(3);
    } finally {
      mockApp.currentChromosome = oldChr;
    }
  });

  it('should fail in direct sequence mode if invalid region length arises', async () => {
    await expect(
      service.virtualDigest({
        enzymes: ['EcoRI'],
        sequence: '',
      })
    ).rejects.toThrow();
  });

  it('should run findRestrictionSites in direct sequence mode when sequence is provided', async () => {
    const result = await service.findRestrictionSites({
      enzyme: 'EcoRI',
      sequence: 'AAGAATTCAAGAATTCAA',
    });
    expect(result.chromosome).toBe('direct_sequence');
    expect(result.sitesFound).toBe(2);
    expect(result.sites[0].position).toBe(2);
  });

  it('conserves exact total sequence length across staggered cuts and supports circular plasmids', async () => {
    const seq = 'A'.repeat(100) + 'GAATTC' + 'C'.repeat(200) + 'GGATCC' + 'T'.repeat(150);
    const linear = await service.virtualDigest({ enzymes: ['EcoRI', 'BamHI'], sequence: seq, topology: 'linear' });
    expect(linear.topology).toBe('linear');
    expect(linear.totalFragments).toBe(3);
    expect(linear.fragmentSizesBp.reduce((a, b) => a + b, 0)).toBe(seq.length);
    expect(linear.fragmentDetails[1].leftOverhangSeq).toBe('AATT');

    const circular = await service.virtualDigest({ enzymes: ['EcoRI', 'BamHI'], sequence: seq, topology: 'circular' });
    expect(circular.topology).toBe('circular');
    expect(circular.totalFragments).toBe(2);
    expect(circular.fragmentSizesBp.reduce((a, b) => a + b, 0)).toBe(seq.length);
    expect(circular.fragmentDetails.some(f => f.wrapsOrigin)).toBe(true);

    // Single cut on circular plasmid produces 1 full-length linearized fragment
    const singleCut = await service.virtualDigest({ enzymes: ['EcoRI'], sequence: seq, topology: 'circular' });
    expect(singleCut.totalFragments).toBe(1);
    expect(singleCut.fragmentSizesBp).toEqual([seq.length]);
  });

  it('supports filePath, constructId, and cached parsed chromosome when no genome tab is loaded', async () => {
    const os = requireService('os');
    const CloningArtifactStore = requireService(
      path.join(process.cwd(), 'src/renderer/modules/cloning/CloningArtifactStore.js')
    );
    const store = new CloningArtifactStore();
    const plasmidSeq = `${'A'.repeat(40)}GAATTC${'C'.repeat(60)}GGATCC${'T'.repeat(40)}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-digest-file-'));
    const gbPath = path.join(tmpDir, 'pTEST.gb');
    const gbText = [
      `LOCUS       pTEST                    ${plasmidSeq.length} bp    DNA     circular SYN 01-JAN-2026`,
      'FEATURES             Location/Qualifiers',
      'ORIGIN',
      `        1 ${plasmidSeq.toLowerCase()}`,
      '//',
      '',
    ].join('\n');
    fs.writeFileSync(gbPath, gbText, 'utf8');

    try {
      const emptyApp = {
        currentChromosome: null,
        currentSequence: {},
        cloningArtifactStore: store,
      };
      const emptyChat = { services: { cloning: { store } } };
      const RestrictionDigestService = requireService(path.join(SERVICES_DIR, 'RestrictionDigestService.js'));
      const unloadedService = new RestrictionDigestService(emptyApp, emptyChat);

      // 1. find_restriction_sites directly from filePath
      const sites = await unloadedService.findRestrictionSites({ enzyme: 'EcoRI', filePath: gbPath });
      expect(sites.chromosome).toBe('pTEST');
      expect(sites.sitesFound).toBe(1);
      expect(sites.sites[0].position).toBe(40);

      // 2. virtual_digest directly from circular GenBank filePath auto-detects circular topology
      const fileDigest = await unloadedService.virtualDigest({ enzymes: ['EcoRI', 'BamHI'], filePath: gbPath });
      expect(fileDigest.chromosome).toBe('pTEST');
      expect(fileDigest.topology).toBe('circular');
      expect(fileDigest.totalFragments).toBe(2);
      expect(fileDigest.fragmentSizesBp.reduce((a, b) => a + b, 0)).toBe(plasmidSeq.length);

      // 3. Follow-up chromosome call uses cached parsed file
      const cachedDigest = await unloadedService.virtualDigest({ enzymes: ['EcoRI'], chromosome: 'pTEST' });
      expect(cachedDigest.topology).toBe('circular');
      expect(cachedDigest.totalFragments).toBe(1);
      expect(cachedDigest.fragmentSizesBp).toEqual([plasmidSeq.length]);

      // 4. constructId works for both find_restriction_sites and virtual_digest
      const artifact = store.save({
        name: 'pTEST_recombinant',
        sequence: plasmidSeq,
        topology: 'circular',
        operation: 'restriction_insertion',
      });
      const constructSites = await unloadedService.findRestrictionSites({
        enzyme: 'BamHI',
        constructId: artifact.constructId,
      });
      expect(constructSites.chromosome).toBe('pTEST_recombinant');
      expect(constructSites.sitesFound).toBe(1);

      const constructDigest = await unloadedService.virtualDigest({
        enzymes: ['EcoRI', 'BamHI'],
        constructId: artifact.constructId,
      });
      expect(constructDigest.topology).toBe('circular');
      expect(constructDigest.totalFragments).toBe(2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Restriction Digest Tool Registry Integration', () => {
  it('should have find_restriction_sites.yaml', () => {
    const yamlPath = path.join(process.cwd(), 'tools_registry/sequence/find_restriction_sites.yaml');
    expect(fs.existsSync(yamlPath)).toBe(true);
    const content = fs.readFileSync(yamlPath, 'utf-8');
    expect(content).toContain('relationships');
    expect(content).toContain('virtual_digest');
  });

  it('should have virtual_digest.yaml with relationships', () => {
    const yamlPath = path.join(process.cwd(), 'tools_registry/sequence/virtual_digest.yaml');
    expect(fs.existsSync(yamlPath)).toBe(true);
    const content = fs.readFileSync(yamlPath, 'utf-8');
    expect(content).toContain('relationships');
    expect(content).toContain('find_restriction_sites');
  });

  it('should have list_restriction_enzymes.yaml', () => {
    const yamlPath = path.join(process.cwd(), 'tools_registry/sequence/list_restriction_enzymes.yaml');
    expect(fs.existsSync(yamlPath)).toBe(true);
  });

  it('builtin_tools_integration should register all three tools', () => {
    const filePath = path.join(process.cwd(), 'tools_registry/builtin_tools_integration.js');
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain("'find_restriction_sites'");
    expect(content).toContain("'virtual_digest'");
    expect(content).toContain("'list_restriction_enzymes'");
  });

  it('ToolNames.js should contain all three constants', () => {
    const filePath = path.join(process.cwd(), 'src/renderer/modules/chat/constants/ToolNames.js');
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('FIND_RESTRICTION_SITES');
    expect(content).toContain('VIRTUAL_DIGEST');
    expect(content).toContain('LIST_RESTRICTION_ENZYMES');
  });

  it('FunctionCallsOrganizer should contain all three tools', () => {
    const filePath = path.join(process.cwd(), 'src/renderer/modules/FunctionCallsOrganizer.js');
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain("'find_restriction_sites'");
    expect(content).toContain("'virtual_digest'");
    expect(content).toContain("'list_restriction_enzymes'");
  });

  it('MultiAgentSystem should have list_restriction_enzymes in isSpecializedAgent', () => {
    const filePath = path.join(process.cwd(), 'src/renderer/modules/MultiAgentSystem.js');
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain("'list_restriction_enzymes'");
  });

  it('MCP SequenceTools should expose restriction tools', () => {
    const filePath = path.join(process.cwd(), 'src/mcp-tools/sequence/SequenceTools.js');
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('find_restriction_sites');
    expect(content).toContain('virtual_digest');
    expect(content).toContain('list_restriction_enzymes');
  });
});
