import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import ProjectUtils from '../../src/renderer/modules/ProjectUtils.js';
import ProjectXMLHandler from '../../src/renderer/modules/ProjectXMLHandler.js';
import ProjectRegistries from '../../src/renderer/modules/ProjectRegistries.js';
import ProjectExperiments from '../../src/renderer/modules/ProjectExperiments.js';
import PrimerManager from '../../src/renderer/modules/PrimerManager.js';
import { validateProjectInput, describeProjectActions } from '../../src/shared/project-tool.js';

describe('ProjectUtils molecular biology file types and templates', () => {
  it('detects molecular biology and microbiology file extensions', () => {
    expect(ProjectUtils.detectFileType('clone1_T7.ab1')).toBe('trace');
    expect(ProjectUtils.detectFileType('read.scf')).toBe('trace');
    expect(ProjectUtils.detectFileType('pET28a-GFP.dna')).toBe('snapgene');
    expect(ProjectUtils.detectFileType('proteome.faa')).toBe('protein');
    expect(ProjectUtils.detectFileType('af2_model.pdb')).toBe('structure');
    expect(ProjectUtils.detectFileType('af3_model.cif')).toBe('structure');
    expect(ProjectUtils.detectFileType('od600_growth.xlsx')).toBe('spreadsheet');
    expect(ProjectUtils.detectFileType('colony_gel.png')).toBe('image');
    expect(ProjectUtils.detectFileType('blot.tif')).toBe('image');
  });

  it('provides typed folder icons for traces, assays and proteins', () => {
    expect(ProjectUtils.getFolderIconMeta({ name: 'Traces', path: ['traces'] }).isTyped).toBe(true);
    expect(ProjectUtils.getFolderIconMeta({ name: 'Assays', path: ['assays'] }).isTyped).toBe(true);
    expect(ProjectUtils.getFolderIconMeta({ name: 'Proteins', path: ['proteins'] }).isTyped).toBe(true);
  });

  it('creates tailored folders for each project template while preserving genomics default', () => {
    expect(ProjectUtils.createTemplateFolders('genomics').map(f => f.path[0])).toEqual(
      ProjectUtils.DEFAULT_PROJECT_FOLDERS.map(f => f.path[0])
    );
    expect(ProjectUtils.createTemplateFolders('molecular-cloning').map(f => f.path[0])).toEqual([
      'plasmids',
      'genomes',
      'traces',
      'assays',
      'analysis',
      'documents',
    ]);
    expect(ProjectUtils.createTemplateFolders('microbiology').map(f => f.path[0])).toContain('traces');
    expect(ProjectUtils.createTemplateFolders('protein-expression').map(f => f.path[0])).toContain('proteins');
  });
});

describe('ProjectRegistries (Primers, Strains, Constructs, Samples)', () => {
  let project;
  let manager;
  let registries;
  const page = (items, input = {}) => ({
    total: items.length,
    nextOffset: null,
    items: items.slice(input.offset || 0, (input.offset || 0) + (input.limit || 50)),
  });

  beforeEach(() => {
    const html = new DOMParser().parseFromString(fs.readFileSync('src/project-manager.html', 'utf8'), 'text/html');
    document.body.replaceChildren(
      html.getElementById('projectPrimers'),
      html.getElementById('projectLabRegistries'),
      html.getElementById('projectExperiments')
    );
    project = {
      id: 'proj_1',
      name: 'GFP Cloning',
      template: 'molecular-cloning',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
      folders: ProjectUtils.createTemplateFolders('molecular-cloning'),
      files: [
        { id: 'f_backbone', name: 'pET28a.gbk', path: 'plasmids/pET28a.gbk', folder: ['plasmids'] },
        { id: 'f_construct', name: 'pET28a-GFP.gbk', path: 'plasmids/pET28a-GFP.gbk', folder: ['plasmids'] },
        { id: 'f_trace', name: 'clone1_T7.ab1', path: 'traces/clone1_T7.ab1', folder: ['traces'] },
      ],
      protocolReferences: [{ id: 'pcr_q5', name: 'Q5 PCR', version: '1.0', source: 'builtin' }],
    };
    manager = {
      currentProject: project,
      persistProjectEdit: vi.fn().mockResolvedValue(true),
      showNotification: vi.fn(),
    };
    registries = new ProjectRegistries(manager);
    registries.dialog.showModal = () => {
      registries.dialog.open = true;
    };
    registries.dialog.close = () => {
      registries.dialog.open = false;
    };
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('manages primers, primer pairs, strains, constructs and samples with cross-references and XML round-trip', async () => {
    // 1. Primers + Primer Pairs
    const p1 = await registries.handleAction(
      {
        action: 'save_primer',
        projectId: 'proj_1',
        name: 'GFP_F',
        sequence: 'atgcgtaaaggagaagaactt',
        purpose: 'Cloning',
        fivePrimeTail: 'gaattc',
        stockLocation: 'Box1/A1',
        vendor: 'IDT',
        orderStatus: 'In Stock',
        tags: ['gfp', 'gibson'],
      },
      page
    );
    const p2 = await registries.handleAction(
      {
        action: 'save_primer',
        projectId: 'proj_1',
        name: 'GFP_R',
        sequence: 'TTATTTGTATAGTTCATCCATGCC',
        purpose: 'Cloning',
        orderStatus: 'Ordered',
      },
      page
    );
    expect(p1.primer.sequence).toBe('ATGCGTAAAGGAGAAGAACTT');
    expect(p1.primer.length).toBe(21);
    expect(p1.primer.tm).toBeGreaterThan(45);
    expect(document.getElementById('projectPrimersCount').textContent).toBe('2');

    const pair = await registries.handleAction(
      {
        action: 'save_primer_pair',
        projectId: 'proj_1',
        name: 'GFP_CDS_amp',
        forwardPrimerId: p1.primer.id,
        reversePrimerId: p2.primer.id,
        targetName: 'GFP',
        expectedAmpliconBp: 717,
      },
      page
    );
    expect(pair.primerPair.expectedAmpliconBp).toBe(717);

    // 2. Strains with parent lineage and plasmid file link
    const host = await registries.handleAction(
      {
        action: 'save_strain',
        projectId: 'proj_1',
        name: 'BL21(DE3)',
        organism: 'Escherichia coli',
        genotype: 'fhuA2 [lon] ompT gal (λ DE3)',
        status: 'Glycerol Stock',
        stockLocation: '-80C Box 1 / A1',
      },
      page
    );
    const engineered = await registries.handleAction(
      {
        action: 'save_strain',
        projectId: 'proj_1',
        name: 'BL21-pET28a-GFP',
        organism: 'Escherichia coli',
        resistanceMarkers: ['Kan'],
        parentStrainId: host.strain.id,
        plasmidFileIds: ['f_construct'],
      },
      page
    );
    expect(engineered.strain.parentStrainId).toBe(host.strain.id);
    await expect(
      registries.handleAction(
        { action: 'save_strain', projectId: 'proj_1', strainId: host.strain.id, parentStrainId: host.strain.id },
        page
      )
    ).rejects.toThrow(/own parent/);

    // 3. Construct linking plasmid, backbone, primers, strain, and Sanger trace
    const construct = await registries.handleAction(
      {
        action: 'save_construct',
        projectId: 'proj_1',
        name: 'pET28a-GFP-His6',
        plasmidFileId: 'f_construct',
        backboneFileId: 'f_backbone',
        backboneName: 'pET-28a(+)',
        assemblyMethod: 'Gibson',
        primerIds: [p1.primer.id, p2.primer.id],
        primerPairIds: [pair.primerPair.id],
        strainId: engineered.strain.id,
        verificationStatus: 'Sanger Verified',
        verificationFileIds: ['f_trace'],
      },
      page
    );
    expect(construct.construct.verificationStatus).toBe('Sanger Verified');

    // 4. Sample linking strain and file
    const sample = await registries.handleAction(
      {
        action: 'save_sample',
        projectId: 'proj_1',
        name: 'GFP_IPTG_4h_Rep1',
        sampleType: 'Culture',
        strainId: engineered.strain.id,
        condition: 'LB + 0.5 mM IPTG',
        replicate: 'Rep 1',
        timepoint: '4h',
        fileIds: ['f_trace'],
      },
      page
    );
    expect(sample.sample.sampleType).toBe('Culture');
    expect(document.getElementById('projectLabRegistriesCount').textContent).toBe('4');

    // 5. XML round-trip preserves template and all 5 structured collections
    const xmlHandler = new ProjectXMLHandler();
    const roundTripped = xmlHandler.xmlToProject(xmlHandler.projectToXML(project));
    expect(roundTripped.template).toBe('molecular-cloning');
    expect(roundTripped.primers).toEqual(project.primers);
    expect(roundTripped.primerPairs).toEqual(project.primerPairs);
    expect(roundTripped.strains).toEqual(project.strains);
    expect(roundTripped.constructs).toEqual(project.constructs);
    expect(roundTripped.samples).toEqual(project.samples);

    // 6. Experiment record links primers, strains, constructs and samples
    const experiments = new ProjectExperiments(manager);
    experiments.dialog.showModal = () => {
      experiments.dialog.open = true;
    };
    experiments.dialog.close = () => {
      experiments.dialog.open = false;
    };
    const exp = await experiments.handleAction(
      {
        action: 'create_experiment',
        projectId: 'proj_1',
        title: 'GFP Gibson Assembly & Verification',
        category: 'Molecular Cloning',
        protocolIds: ['pcr_q5'],
        fileIds: ['f_trace'],
        primerIds: [p1.primer.id, p2.primer.id],
        strainIds: [engineered.strain.id],
        constructIds: [construct.construct.id],
        sampleIds: [sample.sample.id],
      },
      page
    );
    expect(exp.primerIds).toEqual([p1.primer.id, p2.primer.id]);
    expect(exp.strainIds).toEqual([engineered.strain.id]);
    expect(exp.constructIds).toEqual([construct.construct.id]);
    expect(exp.sampleIds).toEqual([sample.sample.id]);

    const saveFile = vi.fn().mockResolvedValue({ success: true });
    vi.stubGlobal('electronAPI', { saveFile });
    await experiments.exportReport(project, project.experimentRecords[0]);
    const reportText = saveFile.mock.calls[0][1];
    expect(reportText).toContain('GFP_F');
    expect(reportText).toContain('BL21-pET28a-GFP');
    expect(reportText).toContain('pET28a-GFP-His6');
    expect(reportText).toContain('GFP_IPTG_4h_Rep1');

    // 7. Deleting a primer cascades to pairs referencing it
    await registries.handleAction({ action: 'delete_primer', projectId: 'proj_1', primerId: p1.primer.id }, page);
    expect(project.primers).toHaveLength(1);
    expect(project.primerPairs).toHaveLength(0);
  });

  it('imports and exports primers in CSV and FASTA formats', () => {
    const csv = ProjectRegistries.exportPrimersCSV([
      ProjectRegistries.normalizePrimer({
        name: 'T7_F',
        sequence: 'TAATACGACTCACTATAGGG',
        purpose: 'Sequencing',
        stockLocation: 'Box2/C3',
        notes: 'Universal T7 promoter',
      }),
    ]);
    const parsedCsv = ProjectRegistries.importPrimersText(csv);
    expect(parsedCsv).toHaveLength(1);
    expect(parsedCsv[0]).toMatchObject({
      name: 'T7_F',
      sequence: 'TAATACGACTCACTATAGGG',
      purpose: 'Sequencing',
      stockLocation: 'Box2/C3',
    });

    const fasta = ProjectRegistries.exportPrimersFASTA(parsedCsv);
    expect(fasta).toContain('>T7_F');
    const parsedFasta = ProjectRegistries.importPrimersText(fasta);
    expect(parsedFasta).toHaveLength(1);
    expect(parsedFasta[0].sequence).toBe('TAATACGACTCACTATAGGG');
  });

  it('opens the tabbed Lab Registries dialog and switches tabs', () => {
    registries.open('primers');
    expect(registries.dialog.open).toBe(true);
    const tabs = [...registries.dialog.querySelectorAll('[role=tab]')];
    expect(tabs).toHaveLength(4);
    tabs[1].click();
    expect(registries.activeTab).toBe('strains');
  });
});

describe('PrimerManager project-level primer bridge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('overlays project primers onto PrimerManager without writing them into per-file sidecar', async () => {
    const sidecarStore = new Map();
    const sidecarManager = {
      get: vi.fn(async (filePath, key) => sidecarStore.get(`${filePath}:${key}`) || []),
      set: vi.fn(async (filePath, key, val) => sidecarStore.set(`${filePath}:${key}`, val)),
    };
    const genomeBrowser = { loadedGenomePath: '/projects/cloning/plasmids/pET28a.gbk' };
    vi.stubGlobal('electronAPI', {
      getProjectPrimersForFile: vi.fn().mockResolvedValue({
        success: true,
        projectId: 'proj_1',
        projectName: 'GFP Cloning',
        primers: [{ id: 'proj_p1', name: 'Proj_F', sequence: 'ATGCGTAAAGGAGAAGAACTT' }],
        primerPairs: [],
      }),
    });

    const pm = new PrimerManager(genomeBrowser, null, sidecarManager);
    await pm.loadPrimers();

    expect(pm.listPrimers().map(p => p.name)).toContain('Proj_F');
    expect(pm.getPrimer('proj_p1').source).toBe('project');

    // Adding a local primer and saving must NOT persist project-owned primers into the per-file sidecar
    await pm.addPrimer({ name: 'Local_R', sequence: 'GCTAGCTAGCTAGCTAGCTA' });
    const savedSidecar = sidecarStore.get('/projects/cloning/plasmids/pET28a.gbk:primers');
    expect(savedSidecar.map(p => p.name)).toEqual(['Local_R']);
  });
});

describe('manage_project tool validation for registries and templates', () => {
  it('accepts valid registry actions, template creation, and experiment registry refs', () => {
    expect(() =>
      validateProjectInput({ action: 'create_project', name: 'Cloning1', template: 'molecular-cloning' })
    ).not.toThrow();
    expect(() =>
      validateProjectInput({
        action: 'save_primer',
        projectId: 'proj_1',
        name: 'GFP_F',
        sequence: 'ATGCGTAAAGGAGAAGAACTT',
        purpose: 'Cloning',
      })
    ).not.toThrow();
    expect(() =>
      validateProjectInput({
        action: 'save_strain',
        projectId: 'proj_1',
        name: 'BL21-GFP',
        resistanceMarkers: ['Kan'],
      })
    ).not.toThrow();
    expect(() =>
      validateProjectInput({
        action: 'save_construct',
        projectId: 'proj_1',
        name: 'pET28a-GFP',
        assemblyMethod: 'Gibson',
      })
    ).not.toThrow();
    expect(() =>
      validateProjectInput({
        action: 'save_sample',
        projectId: 'proj_1',
        name: 'Rep1',
        sampleType: 'Culture',
      })
    ).not.toThrow();
    expect(() =>
      validateProjectInput({
        action: 'create_experiment',
        projectId: 'proj_1',
        title: 'Run 1',
        category: 'Cloning',
        primerIds: ['p1'],
        strainIds: ['s1'],
        constructIds: ['c1'],
        sampleIds: ['smp1'],
      })
    ).not.toThrow();
    expect(describeProjectActions({ operation: 'save_primer' }).items[0].required).toEqual([
      'projectId',
      'name',
      'sequence',
    ]);
  });

  it('rejects invalid template values and missing required registry fields', () => {
    expect(() =>
      validateProjectInput({ action: 'create_project', name: 'Bad', template: 'unknown-template' })
    ).toThrow(/Invalid Project Manager template/);
    expect(() => validateProjectInput({ action: 'save_primer', projectId: 'proj_1', name: 'OnlyName' })).toThrow(
      /Specify sequence/
    );
  });
});
