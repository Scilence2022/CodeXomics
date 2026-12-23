// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
const { PDFDocument, StandardFonts } = require('pdf-lib');

const {
  extractPdfFromBuffer,
  extractDocxFromBuffer,
  extractXlsxFromBuffer,
  extractPptxFromBuffer,
  extractDocumentFromBuffer,
  extractDocumentFromFile,
  sliceExtractedDocument,
  readWorkspaceDocumentTab,
} = require('../../src/main/document-reader');
const { registerWorkspaceChatIpcHandlers } = require('../../src/main/ipc-workspace-chat');
const workspaceHostManager = require('../../src/main/workspace-host-manager');
const { isReadOnlyToolName } = require('../../src/shared/tool-side-effects');
const BuiltInToolsIntegration = require('../../tools_registry/builtin_tools_integration');

async function buildSamplePdf(pageTexts) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  for (const lines of pageTexts) {
    const page = pdfDoc.addPage([600, 800]);
    let y = 740;
    for (const line of lines) {
      if (line) {
        page.drawText(line, { x: 50, y, size: 12, font });
      }
      y -= 20;
    }
  }
  return Buffer.from(await pdfDoc.save());
}

function buildSampleDocx() {
  const zip = new AdmZip();
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:body>
      <w:p><w:r><w:t>Threonine Operon Protocol</w:t></w:r></w:p>
      <w:p><w:r><w:t>Step 1: Culture E. coli K-12 overnight.</w:t></w:r></w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p><w:r><w:t>Gene</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Product</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>thrC</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Threonine synthase</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    </w:body>
  </w:document>`;
  zip.addFile('word/document.xml', Buffer.from(xml, 'utf8'));
  return zip.toBuffer();
}

function buildSampleXlsx() {
  const zip = new AdmZip();
  zip.addFile(
    'xl/workbook.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
      <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheets>
          <sheet name="Genes" sheetId="1" r:id="rId1"/>
          <sheet name="Summary" sheetId="2" r:id="rId2"/>
        </sheets>
      </workbook>`,
      'utf8'
    )
  );
  zip.addFile(
    'xl/_rels/workbook.xml.rels',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
        <Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
      </Relationships>`,
      'utf8'
    )
  );
  zip.addFile(
    'xl/sharedStrings.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>Gene</t></si>
        <si><t>Length</t></si>
        <si><t>thrC</t></si>
        <si><t>Total</t></si>
      </sst>`,
      'utf8'
    )
  );
  zip.addFile(
    'xl/worksheets/sheet1.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
          <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1287</v></c></row>
        </sheetData>
      </worksheet>`,
      'utf8'
    )
  );
  zip.addFile(
    'xl/worksheets/sheet2.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1"><c r="A1" t="s"><v>3</v></c><c r="B1"><v>1</v></c></row>
        </sheetData>
      </worksheet>`,
      'utf8'
    )
  );
  return zip.toBuffer();
}

function buildSamplePptx() {
  const zip = new AdmZip();
  zip.addFile(
    'ppt/slides/slide1.xml',
    Buffer.from(
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody>
          <a:p><a:r><a:t>Slide One Title</a:t></a:r></a:p>
          <a:p><a:r><a:t>Threonine biosynthesis overview</a:t></a:r></a:p>
        </p:txBody></p:sp></p:spTree></p:cSld>
      </p:sld>`,
      'utf8'
    )
  );
  zip.addFile(
    'ppt/slides/slide2.xml',
    Buffer.from(
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody>
          <a:p><a:r><a:t>Slide Two Conclusions</a:t></a:r></a:p>
          <a:p><a:r><a:t>Rho-independent terminator identified</a:t></a:r></a:p>
        </p:txBody></p:sp></p:spTree></p:cSld>
      </p:sld>`,
      'utf8'
    )
  );
  return zip.toBuffer();
}

describe('document-reader', () => {
  it('extracts multi-page PDF text, supports page ranges, and searches by keyword', async () => {
    const pdfBuffer = await buildSamplePdf([
      ['Nucleotide sequence of thrC in Escherichia coli K12', 'Abstract: The entire threonine operon was cloned.'],
      ['Materials and Methods', 'DNA sequencing was performed using the Sanger method.'],
      ['Discussion', 'A potential rho-independent transcription termination signal was found.'],
    ]);

    const parsed = await extractPdfFromBuffer(pdfBuffer);
    expect(parsed.format).toBe('pdf');
    expect(parsed.pageCount).toBe(3);
    expect(parsed.isScanned).toBe(false);
    expect(parsed.fullText).toContain('Nucleotide sequence of thrC');
    expect(parsed.fullText).toContain('Sanger method');
    expect(parsed.fullText).toContain('rho-independent transcription termination');

    const page2to3 = sliceExtractedDocument(parsed, { startPage: 2, endPage: 3 });
    expect(page2to3.pageRange).toEqual({ start: 2, end: 3 });
    expect(page2to3.text).toContain('[Page 2]');
    expect(page2to3.text).toContain('[Page 3]');
    expect(page2to3.text).not.toContain('Abstract:');

    const searchHit = sliceExtractedDocument(parsed, { search: 'rho-independent' });
    expect(searchHit.matchCount).toBe(1);
    expect(searchHit.matches[0].page).toBe(3);
    expect(searchHit.text).toContain('rho-independent');
  });

  it('detects image-only / scanned PDFs without extractable text', async () => {
    const blankPdf = await buildSamplePdf([['']]);
    const parsed = await extractPdfFromBuffer(blankPdf);
    expect(parsed.pageCount).toBe(1);
    expect(parsed.isScanned).toBe(true);
    const sliced = sliceExtractedDocument(parsed);
    expect(sliced.isScanned).toBe(true);
    expect(sliced.note).toMatch(/scanned images/i);
  });

  it('extracts DOCX, XLSX, PPTX, HTML, RTF, and rejects legacy .doc cleanly', async () => {
    const docx = extractDocxFromBuffer(buildSampleDocx());
    expect(docx.format).toBe('docx');
    expect(docx.fullText).toContain('Threonine Operon Protocol');
    expect(docx.fullText).toContain('thrC | Threonine synthase');

    const xlsx = extractXlsxFromBuffer(buildSampleXlsx());
    expect(xlsx.format).toBe('xlsx');
    expect(xlsx.sheetNames).toEqual(['Genes', 'Summary']);
    expect(xlsx.fullText).toContain('thrC\t1287');

    const sheet2 = sliceExtractedDocument(xlsx, { sheet: 'Summary' });
    expect(sheet2.selectedSheet).toBe('Summary');
    expect(sheet2.text).toContain('Total\t1');
    expect(sheet2.text).not.toContain('thrC');

    const pptx = extractPptxFromBuffer(buildSamplePptx());
    expect(pptx.format).toBe('pptx');
    expect(pptx.pageCount).toBe(2);
    const slide2 = sliceExtractedDocument(pptx, { startPage: 2, endPage: 2 });
    expect(slide2.text).toContain('[Slide 2]');
    expect(slide2.text).toContain('Rho-independent terminator');
    expect(slide2.text).not.toContain('Slide One');

    const html = await extractDocumentFromBuffer(
      Buffer.from('<html><body><script>ignore()</script><h1>Title</h1><p>Hello &amp; world</p></body></html>'),
      { filePath: 'report.html' }
    );
    expect(html.format).toBe('html');
    expect(html.fullText).toBe('Title\nHello & world');

    const rtf = await extractDocumentFromBuffer(
      Buffer.from('{\\rtf1\\ansi{\\fonttbl\\f0 Helvetica;}Hello\\par World}'),
      { filePath: 'notes.rtf' }
    );
    expect(rtf.format).toBe('rtf');
    expect(rtf.fullText).toContain('Hello');
    expect(rtf.fullText).toContain('World');

    await expect(
      extractDocumentFromBuffer(Buffer.from('legacy binary'), { filePath: 'old.doc' })
    ).rejects.toThrow(/\.docx or \.pdf/i);
  });

  it('extracts PDF text from a Chromium PDF viewer citation tab using session.fetch and caches it', async () => {
    const pdfBuffer = await buildSamplePdf([
      ['Volume 11 Number 21 1983 Nucleic Acids Research', 'Nucleotide sequence of thrC'],
      ['Page 2 Results', 'The thrC gene encodes 428 amino acid residues.'],
    ]);

    const sessionFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: 'https://watermark02.silverchair.com/11-21-7331.pdf?token=abc',
      headers: { get: name => (name.toLowerCase() === 'content-type' ? 'application/pdf' : null) },
      arrayBuffer: async () => pdfBuffer.buffer.slice(pdfBuffer.byteOffset, pdfBuffer.byteOffset + pdfBuffer.byteLength),
    });

    const doc = {
      contextId: 'document-pdf-1',
      title: '11-21-7331.pdf',
      kind: 'citation',
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        getURL: () => 'https://watermark02.silverchair.com/11-21-7331.pdf?token=abc',
        executeJavaScript: vi.fn().mockResolvedValue({
          text: '',
          totalTextLength: 0,
          contentType: 'application/pdf',
          url: 'https://watermark02.silverchair.com/11-21-7331.pdf?token=abc',
          title: '11-21-7331.pdf',
          pdfEmbedSrc: '',
          hasPdfEmbed: true,
        }),
        session: { fetch: sessionFetch },
      },
    };

    const first = await readWorkspaceDocumentTab(doc, { maxChars: 16000 });
    expect(first.format).toBe('pdf');
    expect(first.pageCount).toBe(2);
    expect(first.text).toContain('Nucleotide sequence of thrC');
    expect(first.text).toContain('428 amino acid residues');
    expect(sessionFetch).toHaveBeenCalledTimes(1);

    // Second call (e.g. paginated read_document) should hit the cache without refetching
    const second = await readWorkspaceDocumentTab(doc, { startPage: 2, endPage: 2 });
    expect(second.pageRange).toEqual({ start: 2, end: 2 });
    expect(second.text).toContain('428 amino acid residues');
    expect(second.text).not.toContain('Volume 11');
    expect(sessionFetch).toHaveBeenCalledTimes(1);
  });

  it('wires PDF tab extraction into workspace-chat:begin-turn and read-document IPC', async () => {
    const pdfBuffer = await buildSamplePdf([
      ['Page 1 Abstract', 'Operon thrABC study'],
      ['Page 2 Conclusion', 'Terminator motif verified'],
    ]);
    const handlers = new Map();
    const fakeWin = () => ({
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: vi.fn(), once: vi.fn(), removeListener: vi.fn() },
    });
    const host = {
      workspaceId: 'workspace_host_pdf_test',
      window: fakeWin(),
      viewIds: [],
      documents: new Map(),
      stripOrder: [],
      chatView: fakeWin(),
      activeDocumentId: 99,
    };
    const doc = {
      contextId: 'document-pdf-ipc',
      title: '11-21-7331.pdf',
      kind: 'citation',
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        getURL: () => 'https://watermark02.silverchair.com/11-21-7331.pdf?token=xyz',
        executeJavaScript: vi.fn().mockResolvedValue({
          text: '',
          totalTextLength: 0,
          contentType: 'application/pdf',
          url: 'https://watermark02.silverchair.com/11-21-7331.pdf?token=xyz',
          title: '11-21-7331.pdf',
          pdfEmbedSrc: '',
          hasPdfEmbed: true,
        }),
        session: {
          fetch: vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            url: 'https://watermark02.silverchair.com/11-21-7331.pdf?token=xyz',
            headers: { get: () => 'application/pdf' },
            arrayBuffer: async () =>
              pdfBuffer.buffer.slice(pdfBuffer.byteOffset, pdfBuffer.byteOffset + pdfBuffer.byteLength),
          }),
        },
      },
    };
    host.documents.set(99, doc);
    workspaceHostManager.workspaces.set(host.workspaceId, host);

    try {
      registerWorkspaceChatIpcHandlers({
        ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
        toolGateway: { sendToWindow: vi.fn() },
        windowRegistry: new Map(),
        sessionStore: {},
      });

      const senderEvent = { sender: host.chatView.webContents };
      const turn = await handlers.get('workspace-chat:begin-turn')(senderEvent, { mode: 'active' });
      expect(turn.documentContext).toHaveLength(1);
      expect(turn.documentContext[0].format).toBe('pdf');
      expect(turn.documentContext[0].pageCount).toBe(2);
      expect(turn.documentContext[0].text).toContain('Operon thrABC study');

      const page2 = await handlers.get('read-document')(senderEvent, {
        documentId: 'document-pdf-ipc',
        startPage: 2,
        endPage: 2,
      });
      expect(page2.success).toBe(true);
      expect(page2.source).toBe('tab');
      expect(page2.text).toContain('Terminator motif verified');
      expect(page2.text).not.toContain('Operon thrABC study');
    } finally {
      workspaceHostManager.workspaces.delete(host.workspaceId);
    }
  });

  it('extracts local PDF files from disk and marks read_document as read-only & discoverable', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-doc-test-'));
    try {
      const pdfPath = path.join(tmpDir, 'paper.pdf');
      await fs.writeFile(pdfPath, await buildSamplePdf([['Local PDF content for thrC']]));
      const parsed = await extractDocumentFromFile(pdfPath);
      expect(parsed.format).toBe('pdf');
      expect(parsed.fullText).toContain('Local PDF content for thrC');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }

    expect(isReadOnlyToolName('read_document')).toBe(true);

    const integration = new BuiltInToolsIntegration();
    const zhHits = integration.analyzeBuiltInToolRelevance('总结文献');
    expect(zhHits.some(t => t.name === 'read_document')).toBe(true);
    const enHits = integration.analyzeBuiltInToolRelevance('Please summarize this PDF paper');
    expect(enHits.some(t => t.name === 'read_document')).toBe(true);
  });
});
