// @vitest-environment node
import { EventEmitter } from 'node:events';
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
  attachPdfResponseCapture,
  getCapturedPdfBuffer,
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

describe('GenBank document excerpts', () => {
  it('keeps the existing IPC path guard and reports unsupported formats by code', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'document-ipc-'));
    try {
      const allowed = path.join(dir, 'approved');
      await fs.mkdir(allowed);
      const handlers = new Map();
      registerWorkspaceChatIpcHandlers({
        ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
        app: { getPath: () => allowed },
        sessionStore: {},
        windowRegistry: new Map(),
        BrowserWindow: { fromWebContents: () => null },
      });
      const event = { sender: new EventEmitter() };
      const read = filePath => handlers.get('read-document')(event, { filePath, maxChars: 9000 });
      const raw = 'LOCUS       demo\r\n//\r\n';
      const file = path.join(allowed, 'record.gbk');
      const denied = path.join(dir, 'unapproved.gbk');
      const other = path.join(allowed, 'unknown.bin');
      for (const f of [file, denied, other]) await fs.writeFile(f, raw);
      expect(await read(file)).toMatchObject({ success: true, source: 'file', format: 'genbank', text: raw });
      expect(await read(denied)).toMatchObject({ success: false, error: expect.stringContaining('Blocked') });
      expect(await read(other)).toMatchObject({ success: false, errorCode: 'UNSUPPORTED_DOCUMENT_FORMAT' });
      const attachment = await handlers.get('parse-chat-attachment')(event, {
        data: Buffer.from(raw),
        fileName: 'attached.gbk',
        mimeType: 'text/plain',
      });
      expect(attachment).toMatchObject({ success: true, format: 'genbank', text: raw });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it.each(['gb', 'GBK', 'gbff', 'genbank'])('reads .%s with fixed columns and stable offsets', async ext => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'document-test-'));
    try {
      const file = path.join(dir, 'record.' + ext);
      const raw = 'LOCUS       demo\n' + 'COMMENT     filler\n'.repeat(30) + '                     /label="Item"\n//\n';
      await fs.writeFile(file, raw);
      const parsed = await extractDocumentFromFile(file);
      expect(parsed.format).toBe('genbank');
      const first = sliceExtractedDocument(parsed, { maxChars: 500 });
      expect(first.truncated).toBe(true);
      expect(first.text + sliceExtractedDocument(parsed, { offset: first.returnedChars }).text).toBe(raw);
      expect(sliceExtractedDocument(parsed, { search: 'item' }).matches[0].offset).toBe(raw.indexOf('Item'));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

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

    await expect(extractDocumentFromBuffer(Buffer.from('legacy binary'), { filePath: 'old.doc' })).rejects.toThrow(
      /\.docx or \.pdf/i
    );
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
      arrayBuffer: async () =>
        pdfBuffer.buffer.slice(pdfBuffer.byteOffset, pdfBuffer.byteOffset + pdfBuffer.byteLength),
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

  it('captures PDF bytes passively via CDP on initial load and reads without refetching', async () => {
    const pdfBuffer = await buildSamplePdf([
      ['Journal of Molecular Biology (1979) 131, 169-189', 'Ribosomal Protein Modification in Escherichia coli'],
      ['The rimJ mutation maps at 31 minutes on the E. coli genetic map.'],
    ]);
    const pdfUrl = 'https://pdf.sciencedirectassets.com/272582/main.pdf?X-Amz-Security-Token=single-use';

    let attached = false;
    const dbg = Object.assign(new EventEmitter(), {
      isAttached: () => attached,
      attach: vi.fn(() => {
        attached = true;
      }),
      detach: vi.fn(() => {
        attached = false;
      }),
      sendCommand: vi.fn(async (method, params) => {
        if (method === 'Fetch.getResponseBody' && params?.requestId === 'req-pdf') {
          return { body: pdfBuffer.toString('base64'), base64Encoded: true };
        }
        return {};
      }),
    });

    const sessionFetch = vi.fn().mockRejectedValue(new Error('Should never refetch captured PDF'));
    const wc = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      getURL: () => `${pdfUrl}#page=1`,
      executeJavaScript: vi.fn().mockResolvedValue({
        text: '',
        totalTextLength: 0,
        contentType: 'application/pdf',
        url: `${pdfUrl}#page=1`,
        title: 'PII: 0022-2836(79)90072-X',
        pdfEmbedSrc: '',
        hasPdfEmbed: true,
      }),
      session: { fetch: sessionFetch },
      debugger: dbg,
    });

    expect(attachPdfResponseCapture(wc)).toBe(true);
    expect(dbg.attach).toHaveBeenCalledWith('1.3');
    expect(dbg.sendCommand).toHaveBeenCalledWith(
      'Fetch.enable',
      expect.objectContaining({ patterns: expect.any(Array) })
    );

    // Non-PDF HTML response should continue immediately without reading body
    dbg.emit('message', {}, 'Fetch.requestPaused', {
      requestId: 'req-html',
      request: { url: 'https://www.sciencedirect.com/science/article/pii/002228367990072X' },
      responseStatusCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
    });

    // Errored response should call Fetch.failRequest without hanging
    dbg.emit('message', {}, 'Fetch.requestPaused', {
      requestId: 'req-err',
      request: { url: 'https://example.org/broken.pdf' },
      responseErrorReason: 'ConnectionRefused',
    });

    // PDF response with Cache-Control: no-store should be captured and continued
    dbg.emit('message', {}, 'Fetch.requestPaused', {
      requestId: 'req-pdf',
      request: { url: pdfUrl },
      responseStatusCode: 200,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/pdf' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
    });

    await new Promise(resolve => setImmediate(resolve));

    expect(dbg.sendCommand).toHaveBeenCalledWith('Fetch.continueResponse', { requestId: 'req-html' });
    expect(dbg.sendCommand).toHaveBeenCalledWith('Fetch.failRequest', {
      requestId: 'req-err',
      errorReason: 'ConnectionRefused',
    });
    expect(dbg.sendCommand).toHaveBeenCalledWith('Fetch.getResponseBody', { requestId: 'req-pdf' });
    expect(dbg.sendCommand).toHaveBeenCalledWith('Fetch.continueResponse', { requestId: 'req-pdf' });
    expect(getCapturedPdfBuffer(wc, [`${pdfUrl}#page=1`])?.buffer.equals(pdfBuffer)).toBe(true);

    const doc = {
      contextId: 'document-sd-pdf',
      title: 'PII: 0022-2836(79)90072-X',
      kind: 'citation',
      isDestroyed: () => false,
      webContents: wc,
    };

    const result = await readWorkspaceDocumentTab(doc, { maxChars: 16000 });
    expect(result.format).toBe('pdf');
    expect(result.pageCount).toBe(2);
    expect(result.text).toContain('Ribosomal Protein Modification in Escherichia coli');
    expect(result.text).toContain('rimJ mutation maps at 31 minutes');
    expect(sessionFetch).not.toHaveBeenCalled();

    // Simulate DevTools detaching and closing -> capture should re-attach automatically
    attached = false;
    wc.emit('devtools-closed');
    expect(dbg.attach).toHaveBeenCalledTimes(2);

    wc.emit('destroyed');
    expect(dbg.detach).toHaveBeenCalled();
  });

  it('falls back to page-context force-cache fetch when CDP capture is unavailable', async () => {
    const pdfBuffer = await buildSamplePdf([['Cached in Chromium HTTP cache: rimJ acetyltransferase']]);
    const pdfUrl = 'https://pdf.sciencedirectassets.com/cached/main.pdf';
    const sessionFetch = vi.fn().mockRejectedValue(new Error('Should not hit session.fetch when page cache succeeds'));

    const executeJavaScript = vi
      .fn()
      .mockResolvedValueOnce({
        text: '',
        totalTextLength: 0,
        contentType: 'application/pdf',
        url: pdfUrl,
        title: 'main.pdf',
        pdfEmbedSrc: '',
        hasPdfEmbed: true,
      })
      .mockResolvedValueOnce({
        base64: pdfBuffer.toString('base64'),
        contentType: 'application/pdf',
        finalUrl: pdfUrl,
      });

    const doc = {
      contextId: 'document-page-cache',
      title: 'main.pdf',
      kind: 'citation',
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        getURL: () => pdfUrl,
        executeJavaScript,
        session: { fetch: sessionFetch },
      },
    };

    const result = await readWorkspaceDocumentTab(doc, { maxChars: 16000 });
    expect(result.format).toBe('pdf');
    expect(result.text).toContain('rimJ acetyltransferase');
    expect(sessionFetch).not.toHaveBeenCalled();
  });

  it('rejects anti-bot HTML verification pages returned for a PDF tab without caching them', async () => {
    const pdfBuffer = await buildSamplePdf([['Actual PDF body after reload']]);
    const pdfUrl = 'https://pdf.sciencedirectassets.com/protected/main.pdf?token=expired';
    const antiBotHtml = Buffer.from(
      '<html><body><h1>Security verification</h1><p>Request Verification: In Progress</p></body></html>'
    );

    const sessionFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        url: pdfUrl,
        headers: { get: name => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
        arrayBuffer: async () =>
          antiBotHtml.buffer.slice(antiBotHtml.byteOffset, antiBotHtml.byteOffset + antiBotHtml.byteLength),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        url: pdfUrl,
        headers: { get: name => (name.toLowerCase() === 'content-type' ? 'application/pdf' : null) },
        arrayBuffer: async () =>
          pdfBuffer.buffer.slice(pdfBuffer.byteOffset, pdfBuffer.byteOffset + pdfBuffer.byteLength),
      });

    const doc = {
      contextId: 'document-antibot-pdf',
      title: 'protected.pdf',
      kind: 'citation',
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        getURL: () => pdfUrl,
        executeJavaScript: vi.fn().mockImplementation(script => {
          if (String(script).includes('document.querySelector')) {
            return Promise.resolve({
              text: '',
              totalTextLength: 0,
              contentType: 'application/pdf',
              url: pdfUrl,
              title: 'protected.pdf',
              pdfEmbedSrc: '',
              hasPdfEmbed: true,
            });
          }
          return Promise.resolve(null);
        }),
        session: { fetch: sessionFetch },
      },
    };

    const blocked = await readWorkspaceDocumentTab(doc, { maxChars: 16000 });
    expect(blocked.format).toBe('pdf');
    expect(blocked.text).toBe('');
    expect(blocked.note).toMatch(/security verification|anti-bot/i);

    // Subsequent attempt must not be poisoned by the failed anti-bot HTML response
    const recovered = await readWorkspaceDocumentTab(doc, { maxChars: 16000 });
    expect(recovered.format).toBe('pdf');
    expect(recovered.text).toContain('Actual PDF body after reload');
  });

  it('parses chat PDF attachments over IPC and serves follow-up read_document calls by documentId, filePath, or default fallback', async () => {
    const handlers = new Map();
    const ipcMain = {
      handle: (channel, fn) => handlers.set(channel, fn),
    };
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-chat-att-'));
    try {
      const app = { getPath: () => tempDir };
      registerWorkspaceChatIpcHandlers({
        ipcMain,
        app,
        BrowserWindow: { fromWebContents: () => null },
        windowRegistry: new Map(),
        toolGateway: null,
        getCurrentMainWindow: () => null,
      });

      const parseAttachment = handlers.get('parse-chat-attachment');
      const readDocument = handlers.get('read-document');
      expect(typeof parseAttachment).toBe('function');
      expect(typeof readDocument).toBe('function');

      const pdfBuffer = await buildSamplePdf([
        ['Efficient trace reconstruction in DNA storage systems', 'Abstract: We study nanopore trace reconstruction.'],
        ['Methods', 'Dynamic programming alignment with deletion and insertion channels.'],
        ['Conclusion', 'Our algorithm reduces decoding error rate by 40 percent.'],
      ]);

      const sender = new EventEmitter();
      const event = { sender };
      const unapprovedPath = '/Users/example/Downloads/Efficient_trace_reconstruction_in_DNA_storage_syst.pdf';

      const parsed = await parseAttachment(event, {
        data: new Uint8Array(pdfBuffer),
        fileName: 'Efficient_trace_reconstruction_in_DNA_storage_syst.pdf',
        mimeType: 'application/pdf',
        filePath: unapprovedPath,
        maxChars: 30000,
      });

      expect(parsed.success).toBe(true);
      expect(parsed.source).toBe('attachment');
      expect(parsed.documentId).toMatch(/^attachment-/);
      expect(parsed.format).toBe('pdf');
      expect(parsed.pageCount).toBe(3);
      expect(parsed.text).toContain('Efficient trace reconstruction in DNA storage systems');
      expect(parsed.text).toContain('reduces decoding error rate by 40 percent');

      // Follow-up read_document with explicit documentId and page range
      const page2 = await readDocument(event, {
        documentId: parsed.documentId,
        startPage: 2,
        endPage: 2,
      });
      expect(page2.success).toBe(true);
      expect(page2.source).toBe('attachment');
      expect(page2.text).toContain('Dynamic programming alignment');
      expect(page2.text).not.toContain('Abstract:');

      // Follow-up read_document with the attached filePath (even outside approved dialog dirs)
      const byPath = await readDocument(event, {
        filePath: unapprovedPath,
        search: '40 percent',
      });
      expect(byPath.success).toBe(true);
      expect(byPath.source).toBe('attachment');
      expect(byPath.matchCount).toBe(1);
      expect(byPath.matches[0].page).toBe(3);

      // Follow-up read_document with neither documentId nor filePath falls back to latest attachment when no doc tab is active
      const fallback = await readDocument(event, { maxChars: 30000 });
      expect(fallback.success).toBe(true);
      expect(fallback.source).toBe('attachment');
      expect(fallback.documentId).toBe(parsed.documentId);
      expect(fallback.text).toContain('Efficient trace reconstruction in DNA storage systems');

      // Destroying sender clears cached attachments
      sender.emit('destroyed');
      const afterDestroy = await readDocument(event, { maxChars: 30000 });
      expect(afterDestroy.success).toBe(false);
      expect(afterDestroy.error).toContain('No active document tab found');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
