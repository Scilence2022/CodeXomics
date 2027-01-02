import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PDFDocument, StandardFonts } = require('pdf-lib');

const ProtocolPdfParser = require('../../src/shared/protocol-pdf-parser');
const ProtocolSchema = require('../../src/shared/protocol-schema');
const { ProtocolRegistryService } = require('../../src/main/protocol-registry-service');
const { registerRegistryIpcHandlers } = require('../../src/main/ipc-registry');
const ProtocolRecipeEvaluator = require('../../src/renderer/modules/protocol/ProtocolRecipeEvaluator');

async function buildSamplePdf(pageTexts) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  for (const lines of pageTexts) {
    const page = pdfDoc.addPage([600, 800]);
    let y = 740;
    for (const line of lines) {
      if (line) {
        page.drawText(line, { x: 45, y, size: 11, font });
      }
      y -= 18;
    }
  }
  return Buffer.from(await pdfDoc.save());
}

describe('Protocol PDF Auto-Recognition & Import Pipeline', () => {
  let tmpUserDir;
  let registry;

  beforeEach(() => {
    tmpUserDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codexomics-pdf-proto-'));
    registry = new ProtocolRegistryService({ userRoot: tmpUserDir });
  });

  afterEach(() => {
    fs.rmSync(tmpUserDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  describe('Heuristic PDF text recognition (vendor, catalog, reagents, thermocycler, steps)', () => {
    it('recognizes NEB PCR polymerase manual with thermocycler, reaction mix, and method steps', () => {
      const sampleText = `
[Page 1]
New England Biolabs
Q5 High-Fidelity 2X Master Mix
Cat. No. M0492S / M0492L
https://www.neb.com/en/protocols/q5-master-mix
Description:
Ultra-high-fidelity blunt-end proofreading DNA polymerase master mix for routine and long PCR amplification up to 20 kb.

Reaction Setup (50 uL total volume):
Q5 High-Fidelity 2X Master Mix   25 uL   1X
10 uM Forward Primer             2.5 uL  0.5 uM
10 uM Reverse Primer             2.5 uL  0.5 uM
Template DNA                     1 uL    < 1000 ng
Nuclease-Free Water              to 50 uL

Thermocycling Conditions:
Initial Denaturation  98°C  30 sec
30 cycles:
Denaturation          98°C  10 sec
Annealing             62°C  20 sec
Extension             72°C  30 sec/kb
Final Extension       72°C  2 min
Hold                  4°C

Protocol:
1. Thaw all components on ice and mix gently before pipetting.
2. Assemble all reaction components on ice in a 50 uL PCR tube.
3. Gently mix the reaction and briefly spin down droplets.
4. Transfer tubes to a preheated thermocycler and run the 30-cycle PCR program.
5. Analyze 5 uL of PCR product on a 1% agarose gel.

Note: Use Tm + 3°C for Q5 annealing temperature calculation.
      `;

      const parsed = ProtocolPdfParser.parseProtocolPdfText(sampleText, {
        fileName: 'NEB_Q5_M0492_Manual.pdf',
        pageCount: 2,
      });

      expect(parsed.success).toBe(true);
      const p = parsed.protocol;
      expect(p.vendor).toBe('NEB');
      expect(p.catalogNumber).toBe('M0492S / M0492L');
      expect(p.category).toBe('pcr_polymerase');
      expect(p.subcategory).toBe('high_fidelity');
      expect(p.officialUrl).toBe('https://www.neb.com/en/protocols/q5-master-mix');
      expect(p.compatibility.endType).toBe('blunt');
      expect(p.compatibility.proofreading).toBe(true);
      expect(p.compatibility.maxAmpliconBp).toBe(20000);
      expect(p.designConstraints.annealingRule?.offsetC).toBe(3);

      expect(p.benchTemplate.reactionVolumeUl).toBe(50);
      expect(p.benchTemplate.extensionSecPerKb).toBe(30);
      expect(p.benchTemplate.fillToVolumeReagent).toMatch(/Water/i);
      expect(p.benchTemplate.components.length).toBeGreaterThanOrEqual(4);
      expect(p.benchTemplate.components[0]).toMatchObject({
        name: 'Q5 High-Fidelity 2X Master Mix',
        volumeUl: 25,
        inMasterMix: true,
      });

      expect(p.benchTemplate.thermocycler).toMatchObject({
        initialDenaturation: { tempC: 98, sec: 30 },
        cycles: 30,
        denaturation: { tempC: 98, sec: 10 },
        extension: { tempC: 72, sec: '{{extensionSec}}' },
        finalExtension: { tempC: 72, sec: 120 },
        hold: { tempC: 4 },
      });

      expect(p.benchTemplate.procedureSteps).toHaveLength(5);
      expect(p.benchTemplate.procedureSteps[0]).toContain('Thaw all components');
      expect(p.benchTemplate.procedureSteps[3]).toContain('preheated thermocycler');
    });

    it('recognizes Chinese Vazyme seamless cloning manual and ignores competitor footnote mentions', () => {
      const zhText = `
[Page 1]
南京诺唯赞生物科技股份有限公司 Vazyme
ClonExpress Ultra One Step Cloning Kit V2
货号：C116-01 / C116-02
https://www.vazyme.com/product/C116.html
产品简介：
ClonExpress Ultra 是一步法多片段同源重组无缝克隆试剂盒，支持 1-5 个片段快速重组，同源臂长度 15-20 bp，载体:插入片段摩尔比 1:2。

反应体系（总体积 20 μL）：
2× ClonExpress Mix    10 μL    1X
线性化载体 DNA         2 μL     50 ng
插入片段 DNA           2 μL     100 ng
ddH2O                 补足至 20 μL

操作步骤：
1. 在冰上配制 20 μL 同源重组反应体系，轻柔吹打混匀。
2. 将反应管置于 50℃ 孵育 15 min（多片段重组建议 50℃ 孵育 30 min）。
3. 反应结束后立即冰浴 5 min，取 5 μL 重组产物转化至 100 μL DH5α 感受态细胞中。
4. 42℃ 热激 45 s，立即冰浴 2 min，加入 900 μL SOC 培养基 37℃ 摇床复苏 60 min。

注意：与传统 NEB 酶切连接法相比，无需酶切位点限制。
      `;

      const parsed = ProtocolPdfParser.parseProtocolPdfText(zhText, {
        fileName: '诺唯赞_C116_说明书.pdf',
        pageCount: 4,
      });

      expect(parsed.success).toBe(true);
      const p = parsed.protocol;
      expect(p.vendor).toBe('Vazyme');
      expect(p.catalogNumber).toBe('C116-01 / C116-02');
      expect(p.category).toBe('cloning_assembly');
      expect(p.subcategory).toBe('seamless_assembly');
      expect(ProtocolSchema.isSafeProtocolId(p.id)).toBe(true);
      expect(p.designConstraints.overlapLength).toMatchObject({ min: 15, max: 20 });
      expect(p.designConstraints.stoichiometry?.molarRatioByPartCount?.['1']).toBe(2);
      expect(p.benchTemplate.reactionVolumeUl).toBe(20);
      expect(p.benchTemplate.fillToVolumeReagent).toBe('ddH2O');
      expect(p.benchTemplate.components.some(c => c.name.includes('ClonExpress Mix') && c.volumeUl === 10)).toBe(true);
      expect(p.benchTemplate.procedureSteps).toHaveLength(4);
      expect(p.benchTemplate.incubation.length).toBeGreaterThanOrEqual(2);
      expect(p.benchTemplate.incubation.some(i => i.tempC === 50 && i.durationMin === 15)).toBe(true);
    });

    it('generates safe ASCII protocol IDs even for purely Chinese titles and resolves ID collisions', () => {
      const zhOnly = `
        天根生化科技
        高保真 PCR 扩增预混液
        货号：KT201
        反应体系：总体积 25 μL
        操作步骤：
        1. 冰上解冻所有试剂并混匀。
        2. 按体系加入模板与引物，95℃ 预变性 3 min。
      `;

      const parsed = ProtocolPdfParser.parseProtocolPdfText(zhOnly, {
        fileName: '天根高保真PCR.pdf',
        existingIds: ['tiangen_pcr_kt201'],
      });
      expect(parsed.success).toBe(true);
      expect(parsed.protocol.vendor).toBe('Tiangen');
      expect(ProtocolSchema.isSafeProtocolId(parsed.protocol.id)).toBe(true);
      expect(parsed.protocol.id).not.toBe('tiangen_pcr_kt201');
    });

    it('warns cleanly on scanned/image-only PDFs while still returning an editable valid draft', () => {
      const parsed = ProtocolPdfParser.parseProtocolPdfText('', {
        fileName: 'Takara_InFusion_Scanned.pdf',
        pageCount: 3,
        isScanned: true,
      });

      expect(parsed.success).toBe(true);
      expect(parsed.protocol.vendor).toBe('Takara');
      expect(parsed.extractionMeta.isScanned).toBe(true);
      expect(parsed.extractionMeta.warnings.some(w => /scanned/i.test(w))).toBe(true);
    });
  });

  describe('AI extraction prompt & merge helper', () => {
    it('parses fenced AI JSON with <think> block and merges cleanly with schema validation', () => {
      const heuristic = ProtocolPdfParser.parseProtocolPdfText('Thermo Scientific FastDigest EcoRI', {
        fileName: 'FD0274.pdf',
      }).protocol;

      const messages = ProtocolPdfParser.buildAiProtocolExtractionMessages('Full PDF manual text...', heuristic, 'FD0274.pdf');
      expect(messages).toHaveLength(2);
      expect(messages[0].role).toBe('system');
      expect(messages[1].content).toContain('FD0274.pdf');

      const aiResponse = `<think>Analyzing Thermo FastDigest EcoRI datasheet...</think>
\`\`\`json
{
  "id": "thermo_fastdigest_ecori_fd0274",
  "name": "Thermo Scientific FastDigest EcoRI",
  "vendor": "Thermo Fisher",
  "catalogNumber": "FD0274",
  "category": "restriction_digest",
  "description": "Fast 5-15 minute restriction digestion with universal 10X FastDigest Buffer.",
  "benchTemplate": {
    "reactionVolumeUl": 20,
    "components": [
      { "name": "10X FastDigest Green Buffer", "volumeUl": 2, "finalConc": "1X", "inMasterMix": true },
      { "name": "FastDigest EcoRI", "volumeUl": 1, "finalConc": "1 FDU", "inMasterMix": true },
      { "name": "Plasmid DNA", "volumeUl": 2, "finalConc": "1 ug", "inMasterMix": false }
    ],
    "fillToVolumeReagent": "Nuclease-free Water",
    "incubation": [
      { "step": "Digest DNA", "tempC": 37, "durationMin": 15 },
      { "step": "Thermal inactivation", "tempC": 80, "durationMin": 5 }
    ],
    "procedureSteps": [
      "Combine water, 10X FastDigest Buffer, DNA, and FastDigest EcoRI at room temperature.",
      "Mix gently and spin down.",
      "Incubate at 37°C for 15 minutes, then heat-inactivate at 80°C for 5 minutes."
    ]
  }
}
\`\`\``;

      const merged = ProtocolPdfParser.mergeAiExtractedProtocol(heuristic, aiResponse, {
        existingIds: ['neb_q5_2x_master_mix'],
      });
      expect(merged.success).toBe(true);
      expect(merged.protocol.vendor).toBe('Thermo Fisher');
      expect(merged.protocol.catalogNumber).toBe('FD0274');
      expect(merged.protocol.category).toBe('restriction_digest');
      expect(merged.protocol.benchTemplate.procedureSteps).toHaveLength(3);
      expect(merged.protocol.benchTemplate.incubation).toHaveLength(2);
    });
  });

  describe('End-to-end real PDF binary parsing, batch IPC, and RecipeEvaluator integration', () => {
    it('extracts and batch-imports real generated PDF manuals and renders procedure steps in bench sheet', async () => {
      const pdf1 = await buildSamplePdf([
        [
          'Takara Bio',
          'In-Fusion Snap Assembly Master Mix',
          'Cat. No. 638947',
          'Description:',
          'Seamless homologous recombination cloning kit for 1-5 fragments with 15 bp overlap.',
          'Reaction Setup (10 uL total volume):',
          '5X In-Fusion Snap Assembly Master Mix  2 uL  1X',
          'Linearized Vector  2 uL  50 ng',
          'Purified Insert Fragment  2 uL  100 ng',
          'Nuclease-free Water  to 10 uL',
          'Protocol:',
          '1. Mix linearized vector, insert, and 5X In-Fusion Master Mix on ice.',
          '2. Incubate at 50 C for 15 min in a thermal cycler.',
          '3. Place on ice and transform 2.5 uL into Stellar Competent Cells.',
        ],
      ]);

      const pdf2 = await buildSamplePdf([
        [
          'QIAGEN',
          'HotStarTaq Plus Master Mix Kit',
          'Cat. No. 203643',
          'PCR Reaction Setup (25 uL total volume):',
          '2X HotStarTaq Plus Master Mix  12.5 uL  1X',
          'Forward Primer  1 uL  0.4 uM',
          'Reverse Primer  1 uL  0.4 uM',
          'RNase-free Water  to 25 uL',
          'Thermocycling Conditions:',
          'Initial Denaturation  95 C  5 min',
          '35 cycles',
          'Denaturation  94 C  30 sec',
          'Annealing  60 C  30 sec',
          'Extension  72 C  60 sec/kb',
          'Final Extension  72 C  10 min',
          'Protocol:',
          '1. Thaw HotStarTaq Plus Master Mix and primers at room temperature.',
          '2. Prepare reaction mix and run 35 PCR cycles.',
        ],
      ]);

      const batch = await registry.parseProtocolPdfBatch([
        { fileName: 'Takara_InFusion_638947.pdf', buffer: pdf1 },
        { fileName: 'QIAGEN_HotStarTaq_203643.pdf', buffer: pdf2 },
      ]);

      expect(batch.success).toBe(true);
      expect(batch.parsedCount).toBe(2);
      expect(batch.errorCount).toBe(0);
      expect(batch.items[0].protocol.vendor).toBe('Takara');
      expect(batch.items[0].protocol.category).toBe('cloning_assembly');
      expect(batch.items[0].protocol.benchTemplate.procedureSteps.length).toBeGreaterThanOrEqual(3);
      expect(batch.items[1].protocol.vendor).toBe('QIAGEN');
      expect(batch.items[1].protocol.category).toBe('pcr_polymerase');
      expect(batch.items[1].protocol.benchTemplate.thermocycler.cycles).toBe(35);

      // Save both via batch save
      const saved = await registry.saveUserProtocolsBatch(batch.items.map(i => i.protocol));
      expect(saved.success).toBe(true);
      expect(saved.savedCount).toBe(2);
      expect(saved.snapshot.counts.user).toBe(2);

      // Verify RecipeEvaluator includes procedureSteps in generated Markdown
      const fullSaved = (await registry.getProtocol(saved.savedIds[0])).protocol;
      const mix = ProtocolRecipeEvaluator.calculateMix(fullSaved, { reactions: 2 });
      expect(mix.procedureSteps.length).toBeGreaterThanOrEqual(3);
      expect(mix.markdown).toContain('**Experimental Method Steps:**');
      expect(mix.markdown).toContain('1. Mix linearized vector');
    });

    it('wires protocol-registry:pick-pdf-files, parse-pdf-buffers, and save-batch IPC handlers', async () => {
      const pdfBytes = await buildSamplePdf([
        [
          'Agilent Technologies',
          'QuikChange Lightning Site-Directed Mutagenesis Kit',
          'Cat. No. 210518',
          'Protocol:',
          '1. Set up 50 uL mutagenesis PCR reaction with mutagenic primers.',
          '2. Digest parental DNA with DpnI at 37 C for 5 min.',
        ],
      ]);
      const pdfPath = path.join(tmpUserDir, 'agilent_sdm.pdf');
      fs.writeFileSync(pdfPath, pdfBytes);

      const handlers = new Map();
      const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
      const broadcast = vi.fn();
      const dialog = {
        showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [pdfPath] })),
      };

      registerRegistryIpcHandlers({
        ipcMain,
        protocolRegistryService: registry,
        broadcastProtocolRegistryUpdated: broadcast,
        dialog,
      });

      const pickRes = await handlers.get('protocol-registry:pick-pdf-files')({}, {});
      expect(pickRes.success).toBe(true);
      expect(pickRes.parsedCount).toBe(1);
      expect(pickRes.items[0].protocol.vendor).toBe('Agilent');
      expect(pickRes.items[0].protocol.category).toBe('mutagenesis');

      const dropRes = await handlers.get('protocol-registry:parse-pdf-buffers')({}, [
        { fileName: 'dropped_agilent.pdf', data: new Uint8Array(pdfBytes) },
      ]);
      expect(dropRes.success).toBe(true);
      expect(dropRes.items[0].protocol.vendor).toBe('Agilent');

      const saveRes = await handlers.get('protocol-registry:save-batch')({}, [pickRes.items[0].protocol]);
      expect(saveRes.success).toBe(true);
      expect(saveRes.savedCount).toBe(1);
      expect(broadcast).toHaveBeenCalledOnce();
    });
  });

  describe('ProtocolManagerUI PDF import workbench & Overview steps', () => {
    it('opens multi-PDF review workbench, syncs edited vendor/steps, saves batch, and renders procedure steps', async () => {
      document.body.innerHTML = `
        <button id="pmImportPdfBtn"></button>
        <div id="pmDropOverlay" hidden></div>
        <div id="pmProtocolList"></div>
        <div id="pmDetailHeader"></div>
        <div id="pmDetailQuickActions"></div>
        <div id="pmDetailBody"></div>
        <span id="pmStatusText"></span>
      `;
      vi.stubGlobal('ProtocolSchema', ProtocolSchema);
      vi.stubGlobal('ProtocolPdfParser', ProtocolPdfParser);
      vi.stubGlobal('ProtocolRecipeEvaluator', ProtocolRecipeEvaluator);

      const parsedA = ProtocolPdfParser.parseProtocolPdfText(
        'Vazyme Phanta Flash\nCat. No. P520\nProtocol:\n1. Thaw on ice.\n2. Run 30 cycles.',
        { fileName: 'Vazyme_P520.pdf', pageCount: 2 }
      );
      const parsedB = ProtocolPdfParser.parseProtocolPdfText(
        'NEB Q5 SDM Kit\nCat. No. E0554S\nProtocol:\n1. Amplify plasmid.\n2. Add KLD enzyme mix.',
        { fileName: 'NEB_E0554.pdf', pageCount: 3 }
      );

      const savedBatchSpy = vi.fn(async protocols => ({
        success: true,
        savedCount: protocols.length,
        savedIds: protocols.map(p => p.id),
        errors: [],
        snapshot: {
          success: true,
          categories: ProtocolSchema.PROTOCOL_CATEGORIES,
          builtinPresets: [],
          vendors: [...new Set(protocols.map(p => p.vendor))],
          counts: { total: protocols.length, builtin: 0, user: protocols.length, byCategory: {} },
          protocols: protocols.map(p => ProtocolSchema.summarizeProtocol(p)),
          protocolsById: Object.fromEntries(protocols.map(p => [p.id, ProtocolSchema.summarizeProtocol(p)])),
        },
      }));

      const api = {
        getProtocolRegistrySnapshot: vi.fn(async () => ({
          success: true,
          categories: ProtocolSchema.PROTOCOL_CATEGORIES,
          builtinPresets: [],
          vendors: [],
          counts: { total: 0, builtin: 0, user: 0, byCategory: {} },
          protocols: [],
          protocolsById: {},
        })),
        pickAndParseProtocolPdfs: vi.fn(async () => ({
          success: true,
          canceled: false,
          totalCount: 2,
          parsedCount: 2,
          errorCount: 0,
          items: [
            {
              success: true,
              fileName: 'Vazyme_P520.pdf',
              pageCount: 2,
              rawTextExcerpt: 'Vazyme Phanta Flash',
              protocol: parsedA.protocol,
              extractionMeta: parsedA.extractionMeta,
            },
            {
              success: true,
              fileName: 'NEB_E0554.pdf',
              pageCount: 3,
              rawTextExcerpt: 'NEB Q5 SDM Kit',
              protocol: parsedB.protocol,
              extractionMeta: parsedB.extractionMeta,
            },
          ],
        })),
        saveUserProtocolsBatch: savedBatchSpy,
        getProtocol: vi.fn(async id => ({
          success: true,
          protocol: id === parsedB.protocol.id ? parsedB.protocol : parsedA.protocol,
        })),
      };
      vi.stubGlobal('electronAPI', api);

      // Load ProtocolManagerUI fresh
      delete require.cache[require.resolve('../../src/renderer/modules/ProtocolManagerUI')];
      require('../../src/renderer/modules/ProtocolManagerUI');
      document.dispatchEvent(new Event('DOMContentLoaded'));
      const ui = window.protocolManagerUI;
      await vi.waitFor(() => expect(ui.snapshot).not.toBeNull());

      // Trigger Import PDF button
      await ui.startPdfImport();
      expect(ui.isPdfImportMode).toBe(true);
      expect(document.querySelectorAll('[data-pdf-tab]')).toHaveLength(2);
      expect(document.getElementById('pdfEdVendor').value).toBe('Vazyme');

      let respond;
      api.extractProtocolWithAI = vi.fn(() => new Promise(resolve => {
        respond = resolve;
      }));
      const pending = ui.runAiExtractForCurrentPdf();
      expect(document.getElementById('pdfEdVendor').disabled).toBe(true);
      document.querySelector('[data-pdf-tab="1"]').click();
      document.getElementById('pdfEdVendor').value = 'Unsaved second edit';
      respond({ protocol: { ...parsedA.protocol, vendor: 'Updated vendor' } });
      await pending;
      expect(document.getElementById('pdfEdVendor').value).toBe('Unsaved second edit');
      document.querySelector('[data-pdf-tab="0"]').click();
      expect(document.getElementById('pdfEdVendor').value).toBe('Updated vendor');
      expect(savedBatchSpy).not.toHaveBeenCalled();
      api.extractProtocolWithAI.mockResolvedValueOnce({ error: 'Cancelled' });
      await ui.runAiExtractForCurrentPdf();
      expect(document.getElementById('pdfEdVendor').value).toBe('Updated vendor');
      expect(document.getElementById('pdfEdVendor').disabled).toBe(false);
      expect(document.getElementById('pmDetailBody').textContent).toContain('Cancelled');

      // Edit vendor & first step in UI form, then save all
      document.getElementById('pdfEdVendor').value = 'Vazyme Biotech';
      const firstStep = document.querySelector('#pdfStepsEditor textarea[data-step-idx="0"]');
      firstStep.value = 'Thaw 2X Phanta Flash Master Mix on ice.';

      await ui.saveAllPdfDrafts();
      expect(savedBatchSpy).toHaveBeenCalledOnce();
      const savedPayload = savedBatchSpy.mock.calls[0][0];
      expect(savedPayload).toHaveLength(2);
      expect(savedPayload[0].vendor).toBe('Vazyme Biotech');
      expect(savedPayload[0].benchTemplate.procedureSteps[0]).toBe('Thaw 2X Phanta Flash Master Mix on ice.');
      expect(ui.isPdfImportMode).toBe(false);

      // Wait for async renderDetail() triggered by saveAllPdfDrafts() to settle
      await vi.waitFor(() => expect(api.getProtocol).toHaveBeenCalled());

      // Render overview for protocol with procedureSteps and verify ordered list renders
      ui.renderOverview(savedPayload[0]);
      expect(document.getElementById('pmDetailBody').textContent).toContain('Experimental Method Steps');
      expect(document.getElementById('pmDetailBody').textContent).toContain('Thaw 2X Phanta Flash Master Mix on ice.');

      vi.unstubAllGlobals();
      document.body.replaceChildren();
      delete window.protocolManagerUI;
    });
  });
});
