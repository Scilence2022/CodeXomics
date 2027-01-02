'use strict';
// @ts-check

const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const AdmZip = require('adm-zip');
const { parseExternalToolURL } = require('./security-utils');

const MAX_DOCUMENT_BYTES = 30 * 1024 * 1024; // 30 MB
const DEFAULT_EXCERPT_CHARS = 16000;
const MAX_EXCERPT_CHARS = 60000;
const DEFAULT_FETCH_TIMEOUT_MS = 15000;
const PROBE_TIMEOUT_MS = 2500;
const MAX_XLSX_ROWS_PER_SHEET = 500;
const MAX_XLSX_COLS_PER_ROW = 50;
const MAX_CAPTURED_PDFS_PER_TAB = 3;

const CDP_PDF_FETCH_PATTERNS = Object.freeze([
  { urlPattern: 'http://*', resourceType: 'Document', requestStage: 'Response' },
  { urlPattern: 'https://*', resourceType: 'Document', requestStage: 'Response' },
  { urlPattern: 'http://*', resourceType: 'Other', requestStage: 'Response' },
  { urlPattern: 'https://*', resourceType: 'Other', requestStage: 'Response' },
  { urlPattern: 'http://*.pdf*', requestStage: 'Response' },
  { urlPattern: 'https://*.pdf*', requestStage: 'Response' },
]);

const SUPPORTED_EXTENSIONS = Object.freeze({
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.xlsx': 'xlsx',
  '.pptx': 'pptx',
  '.txt': 'text',
  '.gb': 'genbank',
  '.gbk': 'genbank',
  '.gbff': 'genbank',
  '.genbank': 'genbank',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.csv': 'csv',
  '.tsv': 'tsv',
  '.html': 'html',
  '.htm': 'html',
  '.xml': 'xml',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.rtf': 'rtf',
  '.log': 'text',
});

const UNSUPPORTED_LEGACY_EXTENSIONS = Object.freeze({
  '.doc': '.docx or .pdf',
  '.xls': '.xlsx or .csv',
  '.ppt': '.pptx or .pdf',
});

const MIME_TO_FORMAT = Object.freeze({
  'application/pdf': 'pdf',
  'application/x-pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/html': 'html',
  'application/xhtml+xml': 'html',
  'text/markdown': 'markdown',
  'text/csv': 'csv',
  'text/tab-separated-values': 'tsv',
  'application/json': 'json',
  'text/json': 'json',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'text/plain': 'text',
});

/** @type {Promise<any> | null} */
let pdfjsPromise = null;

/** Cache parsed documents per WebContents so follow-up turns / paginated reads are instant. */
const tabDocumentCache = new WeakMap();

/** Passively captured PDF response buffers per WebContents (zero-refetch, survives Cache-Control: no-store). */
const tabPdfCaptureCache = new WeakMap();

/** Track WebContents instances that already have CDP PDF capture attached. */
const attachedPdfCaptureWebContents = new WeakSet();

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').catch(error => {
      pdfjsPromise = null;
      throw error;
    });
  }
  return pdfjsPromise;
}

function getPdfJsAssetUrls() {
  try {
    const pkgPath = require.resolve('pdfjs-dist/package.json');
    const pkgDir = path.dirname(pkgPath);
    return {
      cMapUrl: pathToFileURL(path.join(pkgDir, 'cmaps') + path.sep).href,
      standardFontDataUrl: pathToFileURL(path.join(pkgDir, 'standard_fonts') + path.sep).href,
    };
  } catch {
    return {};
  }
}

function decodeXmlEntities(text) {
  if (!text) return '';
  return String(text)
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replaceAll('\0', '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function hasPdfMagic(buffer) {
  if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) return false;
  const head = Buffer.from(buffer.subarray(0, Math.min(buffer.length, 1024))).toString('latin1');
  return head.includes('%PDF-');
}

function detectFormat({ filePath = '', url = '', contentType = '', buffer = null } = {}) {
  const mime = String(contentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (mime === 'text/plain' && SUPPORTED_EXTENSIONS[path.extname(String(filePath)).toLowerCase()] === 'genbank') {
    return 'genbank';
  }
  if (mime && MIME_TO_FORMAT[mime]) {
    return MIME_TO_FORMAT[mime];
  }

  let ext = '';
  if (filePath) {
    ext = path.extname(String(filePath)).toLowerCase();
  } else if (url) {
    try {
      const parsed = new URL(url);
      ext = path.extname(parsed.pathname || '').toLowerCase();
    } catch {
      ext = path.extname(String(url).split(/[?#]/)[0]).toLowerCase();
    }
  }

  if (ext && UNSUPPORTED_LEGACY_EXTENSIONS[ext]) {
    return `unsupported:${ext}`;
  }
  if (ext && SUPPORTED_EXTENSIONS[ext]) {
    return SUPPORTED_EXTENSIONS[ext];
  }
  if (buffer && hasPdfMagic(buffer)) {
    return 'pdf';
  }
  return null;
}

/**
 * Extract text page-by-page from a PDF buffer using pdfjs-dist.
 * @param {Buffer|Uint8Array} buffer
 */
async function extractPdfFromBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? new Uint8Array(buffer) : new Uint8Array(Buffer.from(buffer));
  if (bytes.byteLength === 0) {
    throw new Error('PDF document is empty (0 bytes).');
  }
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new Error(`PDF exceeds the maximum supported size of ${Math.round(MAX_DOCUMENT_BYTES / (1024 * 1024))} MB.`);
  }
  if (!hasPdfMagic(bytes)) {
    throw new Error('Content is not a valid PDF document (missing %PDF- header).');
  }

  const pdfjs = await loadPdfJs();
  const assetUrls = getPdfJsAssetUrls();
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    cMapPacked: true,
    verbosity: 0,
    ...assetUrls,
  });

  const pdfDoc = await loadingTask.promise;
  const pages = [];
  try {
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        const parts = [];
        let lastY = null;
        for (const item of textContent.items || []) {
          if (!item || typeof item.str !== 'string') continue;
          const y = Array.isArray(item.transform) ? item.transform[5] : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 4 && parts.length > 0) {
            if (!parts[parts.length - 1].endsWith('\n')) {
              parts.push('\n');
            }
          }
          parts.push(item.str);
          if (item.hasEOL) {
            parts.push('\n');
          } else if (item.str && !item.str.endsWith(' ') && !item.str.endsWith('\n')) {
            parts.push(' ');
          }
          if (y !== null) lastY = y;
        }
        pages.push(normalizeWhitespace(parts.join('')));
      } finally {
        page.cleanup?.();
      }
    }
  } finally {
    await pdfDoc.destroy?.();
  }

  const nonEmptyPages = pages.filter(p => p.length > 0).length;
  const isScanned = pages.length > 0 && nonEmptyPages === 0;
  const fullText = pages
    .map((pageText, index) => (pageText ? `[Page ${index + 1}]\n${pageText}` : ''))
    .filter(Boolean)
    .join('\n\n');

  return {
    format: 'pdf',
    pageCount: pages.length,
    pages,
    isScanned,
    fullText,
    totalChars: fullText.length,
  };
}

/**
 * Extract paragraphs and tables from a .docx buffer using adm-zip.
 * @param {Buffer} buffer
 */
function extractDocxFromBuffer(buffer) {
  const zip = new AdmZip(Buffer.from(buffer));
  const docEntry = zip.getEntry('word/document.xml');
  if (!docEntry) {
    throw new Error('Invalid DOCX archive: missing word/document.xml.');
  }

  const extractWordXml = xml => {
    const blocks = [];
    // Process tables and paragraphs in document order by tokenizing <w:tbl> and <w:p>.
    const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i.exec(xml);
    const body = bodyMatch ? bodyMatch[1] : xml;

    const extractParagraphText = pXml => {
      const cleaned = pXml.replace(/<w:tab\b[^>]*\/>/gi, '\t').replace(/<w:(?:br|cr)\b[^>]*\/>/gi, '\n');
      const runs = [];
      const textRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi;
      let m;
      while ((m = textRe.exec(cleaned)) !== null) {
        runs.push(decodeXmlEntities(m[1]));
      }
      return runs.join('').trim();
    };

    const tokenRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi;
    let token;
    while ((token = tokenRe.exec(body)) !== null) {
      const chunk = token[0];
      if (chunk.startsWith('<w:tbl')) {
        const rows = [];
        const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gi;
        let r;
        while ((r = rowRe.exec(chunk)) !== null) {
          const cells = [];
          const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gi;
          let c;
          while ((c = cellRe.exec(r[1])) !== null) {
            const cellParas = [];
            const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gi;
            let p;
            while ((p = pRe.exec(c[1])) !== null) {
              const t = extractParagraphText(p[0]);
              if (t) cellParas.push(t);
            }
            cells.push(cellParas.join(' '));
          }
          if (cells.some(Boolean)) rows.push(cells.join(' | '));
        }
        if (rows.length) blocks.push(rows.join('\n'));
      } else {
        const text = extractParagraphText(chunk);
        if (text) blocks.push(text);
      }
    }
    return blocks.join('\n\n');
  };

  const sections = [extractWordXml(docEntry.getData().toString('utf8'))];
  const footnotesEntry = zip.getEntry('word/footnotes.xml');
  if (footnotesEntry) {
    const fnText = extractWordXml(footnotesEntry.getData().toString('utf8'));
    if (fnText) sections.push('[Footnotes]\n' + fnText);
  }

  const fullText = normalizeWhitespace(sections.filter(Boolean).join('\n\n'));
  return {
    format: 'docx',
    fullText,
    totalChars: fullText.length,
  };
}

function columnLettersToIndex(letters) {
  let idx = 0;
  for (const ch of letters.toUpperCase()) {
    idx = idx * 26 + (ch.charCodeAt(0) - 64);
  }
  return idx - 1;
}

/**
 * Extract worksheets from an .xlsx buffer using adm-zip.
 * @param {Buffer} buffer
 */
function extractXlsxFromBuffer(buffer) {
  const zip = new AdmZip(Buffer.from(buffer));

  // Shared strings table
  const sharedStrings = [];
  const ssEntry = zip.getEntry('xl/sharedStrings.xml');
  if (ssEntry) {
    const ssXml = ssEntry.getData().toString('utf8');
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
    let si;
    while ((si = siRe.exec(ssXml)) !== null) {
      const parts = [];
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
      let t;
      while ((t = tRe.exec(si[1])) !== null) {
        parts.push(decodeXmlEntities(t[1]));
      }
      sharedStrings.push(parts.join(''));
    }
  }

  // Relationship map (rId -> target path)
  const rels = new Map();
  const relsEntry = zip.getEntry('xl/_rels/workbook.xml.rels');
  if (relsEntry) {
    const relsXml = relsEntry.getData().toString('utf8');
    const relRe = /<Relationship\b[^>]*>/gi;
    let m;
    while ((m = relRe.exec(relsXml)) !== null) {
      const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
      const target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
      if (id && target) rels.set(id, target);
    }
  }

  // Sheet metadata from workbook.xml
  const sheetDefs = [];
  const wbEntry = zip.getEntry('xl/workbook.xml');
  if (wbEntry) {
    const wbXml = wbEntry.getData().toString('utf8');
    const sheetRe = /<sheet\b[^>]*>/gi;
    let m;
    while ((m = sheetRe.exec(wbXml)) !== null) {
      const name = decodeXmlEntities(/\bname="([^"]+)"/.exec(m[0])?.[1] || `Sheet${sheetDefs.length + 1}`);
      const rId = /\br:id="([^"]+)"/.exec(m[0])?.[1];
      let target = rId ? rels.get(rId) : null;
      if (target) {
        target = target.replace(/^\/+/, '');
        if (!target.startsWith('xl/')) target = 'xl/' + target;
      }
      sheetDefs.push({ name, entryPath: target || `xl/worksheets/sheet${sheetDefs.length + 1}.xml` });
    }
  }

  if (sheetDefs.length === 0) {
    const fallbackEntries = zip
      .getEntries()
      .filter(e => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.entryName))
      .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }));
    for (let i = 0; i < fallbackEntries.length; i++) {
      sheetDefs.push({ name: `Sheet${i + 1}`, entryPath: fallbackEntries[i].entryName });
    }
  }

  if (sheetDefs.length === 0) {
    throw new Error('Invalid XLSX archive: no worksheets found.');
  }

  const sheets = [];
  for (const def of sheetDefs) {
    const entry = zip.getEntry(def.entryPath);
    if (!entry) continue;
    const sheetXml = entry.getData().toString('utf8');
    const rows = [];
    let totalRows = 0;
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
    let rowMatch;
    while ((rowMatch = rowRe.exec(sheetXml)) !== null) {
      totalRows += 1;
      if (rows.length >= MAX_XLSX_ROWS_PER_SHEET) continue;
      const cells = [];
      const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
      let cellMatch;
      while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
        const attrs = cellMatch[1];
        const body = cellMatch[2];
        const ref = /\br="([A-Z]+)\d+"/i.exec(attrs)?.[1];
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1] || '';
        const colIdx = ref ? columnLettersToIndex(ref) : cells.length;
        if (colIdx >= MAX_XLSX_COLS_PER_ROW) continue;

        let value = '';
        if (type === 'inlineStr') {
          const parts = [];
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
          let t;
          while ((t = tRe.exec(body)) !== null) parts.push(decodeXmlEntities(t[1]));
          value = parts.join('');
        } else {
          const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body);
          const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : '';
          if (type === 's') {
            const idx = Number.parseInt(rawVal, 10);
            value = Number.isInteger(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : rawVal;
          } else if (type === 'b') {
            value = rawVal === '1' ? 'TRUE' : 'FALSE';
          } else {
            value = rawVal;
          }
        }
        while (cells.length < colIdx) cells.push('');
        cells[colIdx] = String(value)
          .replace(/[\r\n\t]+/g, ' ')
          .trim();
      }
      if (cells.some(Boolean)) {
        rows.push(cells.join('\t'));
      }
    }
    const truncatedRows = totalRows > rows.length;
    const text =
      rows.join('\n') +
      (truncatedRows ? `\n... (${totalRows - rows.length} additional rows truncated; total ${totalRows} rows)` : '');
    sheets.push({
      name: def.name,
      totalRows,
      returnedRows: rows.length,
      text: normalizeWhitespace(text),
    });
  }

  const fullText = sheets.map(s => `[Sheet: ${s.name} (${s.totalRows} rows)]\n${s.text}`).join('\n\n');

  return {
    format: 'xlsx',
    sheetNames: sheets.map(s => s.name),
    sheets,
    fullText,
    totalChars: fullText.length,
  };
}

/**
 * Extract slide text from a .pptx buffer using adm-zip.
 * @param {Buffer} buffer
 */
function extractPptxFromBuffer(buffer) {
  const zip = new AdmZip(Buffer.from(buffer));
  const slideEntries = zip
    .getEntries()
    .filter(e => /^ppt\/slides\/slide\d+\.xml$/i.test(e.entryName))
    .sort((a, b) => {
      const aNum = Number.parseInt(/slide(\d+)\.xml/i.exec(a.entryName)?.[1] || '0', 10);
      const bNum = Number.parseInt(/slide(\d+)\.xml/i.exec(b.entryName)?.[1] || '0', 10);
      return aNum - bNum;
    });

  if (slideEntries.length === 0) {
    throw new Error('Invalid PPTX archive: no slides found.');
  }

  const pages = slideEntries.map(entry => {
    const xml = entry.getData().toString('utf8');
    const paragraphs = [];
    const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gi;
    let p;
    while ((p = pRe.exec(xml)) !== null) {
      const runs = [];
      const tRe = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi;
      let t;
      while ((t = tRe.exec(p[1])) !== null) {
        runs.push(decodeXmlEntities(t[1]));
      }
      const line = runs.join('').trim();
      if (line) paragraphs.push(line);
    }
    return normalizeWhitespace(paragraphs.join('\n'));
  });

  const fullText = pages
    .map((slideText, index) => (slideText ? `[Slide ${index + 1}]\n${slideText}` : ''))
    .filter(Boolean)
    .join('\n\n');

  return {
    format: 'pptx',
    pageCount: pages.length,
    pages,
    fullText,
    totalChars: fullText.length,
  };
}

function extractHtmlText(rawHtml) {
  const stripped = String(rawHtml || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(?:p|div|section|article|header|footer|h[1-6]|li|tr|blockquote|pre)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:td|th)>/gi, '\t')
    .replace(/<[^>]+>/g, ' ');
  return normalizeWhitespace(
    decodeXmlEntities(stripped)
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n[ \t]+/g, '\n')
  );
}

function extractRtfText(rawRtf) {
  let text = String(rawRtf || '');
  // Remove common non-body RTF groups
  text = text.replace(/\{\\\*?[a-z]+[^}]*\}/gi, match => {
    if (/^\{\\\*?(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer)/i.test(match)) {
      return '';
    }
    return match;
  });
  text = text
    .replace(/\\par\b\s?/g, '\n')
    .replace(/\\line\b\s?/g, '\n')
    .replace(/\\tab\b\s?/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_m, code) => {
      const n = Number.parseInt(code, 10);
      return String.fromCharCode(n < 0 ? n + 65536 : n);
    })
    .replace(/\\[a-z]+-?\d*\s?/gi, '')
    .replace(/[{}]/g, '');
  return normalizeWhitespace(text);
}

/**
 * Extract structured text from a raw document buffer.
 * @param {Buffer|Uint8Array} buffer
 * @param {{ filePath?: string, url?: string, contentType?: string, title?: string }} [meta]
 */
async function extractDocumentFromBuffer(buffer, meta = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.byteLength > MAX_DOCUMENT_BYTES) {
    throw new Error(
      `Document size (${(buf.byteLength / (1024 * 1024)).toFixed(1)} MB) exceeds the ${Math.round(
        MAX_DOCUMENT_BYTES / (1024 * 1024)
      )} MB limit.`
    );
  }

  const format = detectFormat({ ...meta, buffer: buf });
  if (!format) {
    throw Object.assign(
      new Error(
        'Unsupported document format. Supported formats: PDF, DOCX, XLSX, PPTX, Markdown, text, CSV/TSV, HTML, XML, JSON, YAML, RTF, GenBank (.gb, .gbk, .gbff, .genbank).'
      ),
      { errorCode: 'UNSUPPORTED_DOCUMENT_FORMAT' }
    );
  }
  if (format.startsWith('unsupported:')) {
    const ext = format.slice('unsupported:'.length);
    throw new Error(
      `Legacy binary format '${ext}' is not supported directly. Convert it to ${UNSUPPORTED_LEGACY_EXTENSIONS[ext]} to read its content.`
    );
  }

  if (format === 'pdf') return await extractPdfFromBuffer(buf);
  if (format === 'docx') return extractDocxFromBuffer(buf);
  if (format === 'xlsx') return extractXlsxFromBuffer(buf);
  if (format === 'pptx') return extractPptxFromBuffer(buf);

  const rawText = buf.toString('utf8');
  let fullText;
  // Preserve fixed columns, line endings and offsets for flat-file excerpts.
  if (format === 'genbank') fullText = rawText;
  else if (format === 'html') fullText = extractHtmlText(rawText);
  else if (format === 'rtf') fullText = extractRtfText(rawText);
  else fullText = normalizeWhitespace(rawText);

  return {
    format,
    fullText,
    totalChars: fullText.length,
  };
}

/**
 * Extract a document from a local file path (caller must validate path permissions first).
 * @param {string} safeFilePath
 */
async function extractDocumentFromFile(safeFilePath) {
  const stats = await fs.stat(safeFilePath);
  if (!stats.isFile()) {
    throw new Error(`Path is not a file: ${safeFilePath}`);
  }
  if (stats.size > MAX_DOCUMENT_BYTES) {
    throw new Error(
      `File size (${(stats.size / (1024 * 1024)).toFixed(1)} MB) exceeds the ${Math.round(
        MAX_DOCUMENT_BYTES / (1024 * 1024)
      )} MB limit.`
    );
  }
  const buffer = await fs.readFile(safeFilePath);
  const parsed = await extractDocumentFromBuffer(buffer, { filePath: safeFilePath });
  return {
    ...parsed,
    filePath: safeFilePath,
    title: path.basename(safeFilePath),
    sizeBytes: stats.size,
  };
}

/**
 * Format an extracted document with optional page range, sheet selection, search, and char budget.
 */
function sliceExtractedDocument(parsed, options = {}) {
  const maxChars = Math.max(
    500,
    Math.min(
      MAX_EXCERPT_CHARS,
      Number.isFinite(Number(options.maxChars)) ? Number(options.maxChars) : DEFAULT_EXCERPT_CHARS
    )
  );
  const offset = Math.max(0, Number.isFinite(Number(options.offset)) ? Math.floor(Number(options.offset)) : 0);
  const search = typeof options.search === 'string' ? options.search.trim() : '';

  const result = {
    format: parsed.format,
    title: parsed.title || '',
    ...(parsed.url ? { url: parsed.url } : {}),
    ...(parsed.filePath ? { filePath: parsed.filePath } : {}),
    ...(parsed.pageCount != null ? { pageCount: parsed.pageCount } : {}),
    ...(parsed.sheetNames ? { sheetNames: parsed.sheetNames } : {}),
    ...(parsed.isScanned ? { isScanned: true } : {}),
    totalChars: parsed.totalChars,
  };

  // Search mode: find matching passages across pages/sheets/lines
  if (search) {
    const needle = search.toLowerCase();
    const matches = [];
    if (Array.isArray(parsed.pages) && parsed.pages.length > 0) {
      for (let i = 0; i < parsed.pages.length; i++) {
        const pageText = parsed.pages[i] || '';
        const lower = pageText.toLowerCase();
        let pos = lower.indexOf(needle);
        while (pos !== -1 && matches.length < 25) {
          const start = Math.max(0, pos - 140);
          const end = Math.min(pageText.length, pos + needle.length + 220);
          matches.push({
            page: i + 1,
            snippet: (start > 0 ? '…' : '') + pageText.slice(start, end).trim() + (end < pageText.length ? '…' : ''),
          });
          pos = lower.indexOf(needle, pos + needle.length);
        }
      }
    } else {
      const full = parsed.fullText || '';
      const lower = full.toLowerCase();
      let pos = lower.indexOf(needle);
      while (pos !== -1 && matches.length < 25) {
        const start = Math.max(0, pos - 140);
        const end = Math.min(full.length, pos + needle.length + 220);
        matches.push({
          offset: pos,
          snippet: (start > 0 ? '…' : '') + full.slice(start, end).trim() + (end < full.length ? '…' : ''),
        });
        pos = lower.indexOf(needle, pos + needle.length);
      }
    }
    const text = matches
      .map(m => (m.page ? `[Page ${m.page}] ${m.snippet}` : m.snippet))
      .join('\n\n')
      .slice(0, maxChars);
    return {
      ...result,
      search,
      matchCount: matches.length,
      matches,
      text,
      returnedChars: text.length,
      truncated: false,
    };
  }

  // Sheet selection for XLSX
  if (
    parsed.format === 'xlsx' &&
    Array.isArray(parsed.sheets) &&
    options.sheet !== undefined &&
    options.sheet !== null &&
    options.sheet !== ''
  ) {
    const sheetParam = options.sheet;
    let selected = null;
    if (typeof sheetParam === 'number' || /^\d+$/.test(String(sheetParam))) {
      const idx = Number(sheetParam) - 1;
      selected = parsed.sheets[idx] || null;
    } else {
      selected = parsed.sheets.find(s => s.name.toLowerCase() === String(sheetParam).trim().toLowerCase()) || null;
    }
    if (!selected) {
      throw new Error(`Sheet '${sheetParam}' not found. Available sheets: ${parsed.sheetNames.join(', ')}`);
    }
    const sliced = selected.text.slice(offset, offset + maxChars);
    const truncated = offset + sliced.length < selected.text.length;
    return {
      ...result,
      selectedSheet: selected.name,
      totalChars: selected.text.length,
      offset,
      returnedChars: sliced.length,
      truncated,
      text: sliced,
    };
  }

  // Page/slide range selection for PDF and PPTX
  if (
    Array.isArray(parsed.pages) &&
    parsed.pages.length > 0 &&
    (options.startPage != null || options.endPage != null)
  ) {
    const startPage = Math.max(1, Math.min(parsed.pages.length, Math.floor(Number(options.startPage) || 1)));
    const endPage = Math.max(
      startPage,
      Math.min(parsed.pages.length, Math.floor(Number(options.endPage) || parsed.pages.length))
    );
    const label = parsed.format === 'pptx' ? 'Slide' : 'Page';
    const rangeText = parsed.pages
      .slice(startPage - 1, endPage)
      .map((pageText, idx) => `[${label} ${startPage + idx}]\n${pageText || '(no extractable text on this page)'}`)
      .join('\n\n');
    const sliced = rangeText.slice(offset, offset + maxChars);
    const truncated = offset + sliced.length < rangeText.length;
    return {
      ...result,
      pageRange: { start: startPage, end: endPage },
      offset,
      returnedChars: sliced.length,
      truncated,
      text: sliced,
    };
  }

  // Default full-text slice
  const full = parsed.fullText || '';
  const sliced = full.slice(offset, offset + maxChars);
  const truncated = offset + sliced.length < full.length;
  let note;
  if (parsed.isScanned) {
    note =
      'This PDF contains no extractable text layer (it appears to be scanned images). OCR or manual text input is needed.';
  } else if (truncated && parsed.pageCount > 1) {
    note = `Excerpt truncated (${sliced.length} of ${full.length} chars across ${parsed.pageCount} pages). Call read_document with startPage/endPage or search to read remaining pages.`;
  } else if (truncated) {
    note = `Excerpt truncated (${sliced.length} of ${full.length} chars). Call read_document with offset=${offset + sliced.length} or search to read more.`;
  }

  return {
    ...result,
    offset,
    returnedChars: sliced.length,
    truncated,
    ...(note ? { note } : {}),
    text: sliced,
  };
}

function normalizeCacheUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return rawUrl.split('#')[0];
  }
}

function getHeaderValue(headers, targetName) {
  if (!Array.isArray(headers)) return '';
  const lower = targetName.toLowerCase();
  for (const header of headers) {
    if (String(header?.name || '').toLowerCase() === lower) {
      return String(header?.value || '');
    }
  }
  return '';
}

function isPdfResponseHeaders(responseHeaders, requestUrl) {
  const contentLength = Number(getHeaderValue(responseHeaders, 'content-length') || 0);
  if (contentLength > MAX_DOCUMENT_BYTES) return false;

  const mime = getHeaderValue(responseHeaders, 'content-type').split(';')[0].trim().toLowerCase();
  if (mime === 'application/pdf' || mime === 'application/x-pdf') return true;
  if ((!mime || mime === 'application/octet-stream') && detectFormat({ url: requestUrl }) === 'pdf') {
    return true;
  }
  return false;
}

function recordCapturedPdfBuffer(webContents, { url, buffer, contentType = 'application/pdf' }) {
  if (!webContents || !url) return false;
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (buf.byteLength === 0 || buf.byteLength > MAX_DOCUMENT_BYTES || !hasPdfMagic(buf)) {
    return false;
  }

  const normalized = normalizeCacheUrl(url);
  if (!normalized) return false;

  let store = tabPdfCaptureCache.get(webContents);
  if (!store) {
    store = { entries: new Map(), lastUrl: null };
    tabPdfCaptureCache.set(webContents, store);
  }

  if (store.entries.has(normalized)) {
    store.entries.delete(normalized);
  }
  store.entries.set(normalized, {
    buffer: buf,
    contentType: contentType || 'application/pdf',
    url: normalized,
    capturedAt: Date.now(),
  });
  store.lastUrl = normalized;

  while (store.entries.size > MAX_CAPTURED_PDFS_PER_TAB) {
    const oldestKey = store.entries.keys().next().value;
    store.entries.delete(oldestKey);
  }

  // Invalidate any stale parsed cache for this URL so the freshly captured PDF is parsed.
  const parsedCached = tabDocumentCache.get(webContents);
  if (parsedCached && normalizeCacheUrl(parsedCached.url) === normalized) {
    tabDocumentCache.delete(webContents);
  }

  return true;
}

function getCapturedPdfBuffer(webContents, candidateUrls = []) {
  const store = webContents ? tabPdfCaptureCache.get(webContents) : null;
  if (!store || store.entries.size === 0) return null;

  for (const candidate of candidateUrls) {
    const normalized = normalizeCacheUrl(candidate);
    if (!normalized) continue;
    const entry = store.entries.get(normalized);
    if (entry) {
      return {
        buffer: entry.buffer,
        contentType: entry.contentType,
        finalUrl: entry.url,
        source: 'cdp-capture',
      };
    }
  }
  return null;
}

/**
 * Attach passive CDP response capture to a citation/document WebContents so PDF bytes are
 * captured directly from Chromium's own initial response without issuing a second network request.
 * Works even when the remote server sends `Cache-Control: no-store` or single-use signed tokens.
 */
function attachPdfResponseCapture(webContents) {
  if (
    !webContents ||
    webContents.isDestroyed?.() ||
    !webContents.debugger ||
    typeof webContents.debugger.attach !== 'function' ||
    typeof webContents.debugger.sendCommand !== 'function'
  ) {
    return false;
  }
  if (attachedPdfCaptureWebContents.has(webContents)) return true;

  const dbg = webContents.debugger;
  const enableCapture = () => {
    if (webContents.isDestroyed?.()) return false;
    try {
      if (!dbg.isAttached?.()) {
        dbg.attach('1.3');
      }
      Promise.resolve(
        dbg.sendCommand('Fetch.enable', {
          patterns: CDP_PDF_FETCH_PATTERNS,
        })
      ).catch(() => {});
      return true;
    } catch {
      return false;
    }
  };

  const onMessage = async (_event, method, params) => {
    if (method !== 'Fetch.requestPaused' || webContents.isDestroyed?.()) return;
    const { requestId, request, responseStatusCode, responseHeaders = [], responseErrorReason } = params || {};
    if (!requestId) return;

    if (responseErrorReason) {
      try {
        await dbg.sendCommand('Fetch.failRequest', {
          requestId,
          errorReason: responseErrorReason,
        });
      } catch {
        // Ignore if target closed or debugger detached.
      }
      return;
    }

    try {
      const requestUrl = request?.url || '';
      if (responseStatusCode >= 200 && responseStatusCode < 300 && isPdfResponseHeaders(responseHeaders, requestUrl)) {
        const body = await dbg.sendCommand('Fetch.getResponseBody', { requestId });
        if (body && typeof body.body === 'string') {
          const buffer = body.base64Encoded ? Buffer.from(body.body, 'base64') : Buffer.from(body.body, 'utf8');
          const contentType = getHeaderValue(responseHeaders, 'content-type') || 'application/pdf';
          recordCapturedPdfBuffer(webContents, { url: requestUrl, buffer, contentType });
        }
      }
    } catch {
      // Never block or break page loading if response body capture fails.
    } finally {
      try {
        await dbg.sendCommand('Fetch.continueResponse', { requestId });
      } catch {
        // Ignore if target closed or debugger detached.
      }
    }
  };

  const onDevToolsClosed = () => {
    enableCapture();
  };

  const cleanup = () => {
    try {
      dbg.removeListener?.('message', onMessage);
      webContents.removeListener?.('devtools-closed', onDevToolsClosed);
      if (dbg.isAttached?.()) dbg.detach?.();
    } catch {
      // Ignore cleanup errors on destroyed targets.
    }
  };

  dbg.on?.('message', onMessage);
  webContents.on?.('devtools-closed', onDevToolsClosed);
  webContents.once?.('destroyed', cleanup);

  if (!enableCapture()) {
    cleanup();
    return false;
  }

  attachedPdfCaptureWebContents.add(webContents);
  return true;
}

async function fetchDocumentBytesFromPageContext(webContents, rawUrl, { timeoutMs = DEFAULT_FETCH_TIMEOUT_MS } = {}) {
  if (!webContents || typeof webContents.executeJavaScript !== 'function') return null;
  const safeUrl = parseExternalToolURL(rawUrl);
  if (!safeUrl) return null;

  let timer;
  try {
    const result = await Promise.race([
      webContents.executeJavaScript(
        `(async () => {
          try {
            const resp = await fetch(${JSON.stringify(safeUrl.href)}, {
              method: 'GET',
              cache: 'force-cache',
              credentials: 'include',
            });
            if (!resp.ok) return null;
            const buf = await resp.arrayBuffer();
            if (!buf || buf.byteLength === 0 || buf.byteLength > ${MAX_DOCUMENT_BYTES}) return null;
            const bytes = new Uint8Array(buf);
            const chunkSize = 0x8000;
            const chunks = [];
            for (let i = 0; i < bytes.length; i += chunkSize) {
              chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
            }
            return {
              base64: btoa(chunks.join('')),
              contentType: resp.headers.get('content-type') || '',
              finalUrl: resp.url || ${JSON.stringify(safeUrl.href)},
            };
          } catch {
            return null;
          }
        })()`
      ),
      new Promise(resolve => {
        timer = setTimeout(() => resolve(null), Math.min(timeoutMs, 10000));
      }),
    ]);

    if (!result || typeof result !== 'object' || typeof result.base64 !== 'string' || !result.base64) {
      return null;
    }
    const buffer = Buffer.from(result.base64, 'base64');
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_DOCUMENT_BYTES) return null;
    return {
      buffer,
      contentType: result.contentType || '',
      finalUrl: result.finalUrl || safeUrl.href,
      source: 'page-cache-fetch',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDocumentBytesFromWebContents(
  webContents,
  rawUrl,
  { timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, referer = '' } = {}
) {
  const safeUrl = parseExternalToolURL(rawUrl);
  if (!safeUrl) {
    throw new Error('Only HTTP(S) document URLs can be fetched from a reader tab.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Document fetch timed out.')), timeoutMs);
  try {
    const fetcher =
      typeof webContents?.session?.fetch === 'function'
        ? (u, init) => webContents.session.fetch(u, init)
        : (u, init) => globalThis.fetch(u, init);

    const headers = {
      Accept: 'application/pdf,application/octet-stream,*/*;q=0.8',
      ...(referer && parseExternalToolURL(referer) ? { Referer: referer } : {}),
    };

    const response = await fetcher(safeUrl.href, {
      method: 'GET',
      cache: 'force-cache',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while fetching document from tab.`);
    }
    const contentLength = Number(response.headers?.get?.('content-length') || 0);
    if (contentLength > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Document size (${(contentLength / (1024 * 1024)).toFixed(1)} MB) exceeds the ${Math.round(
          MAX_DOCUMENT_BYTES / (1024 * 1024)
        )} MB limit.`
      );
    }
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.byteLength > MAX_DOCUMENT_BYTES) {
      throw new Error(
        `Document size (${(buffer.byteLength / (1024 * 1024)).toFixed(1)} MB) exceeds the ${Math.round(
          MAX_DOCUMENT_BYTES / (1024 * 1024)
        )} MB limit.`
      );
    }
    return {
      buffer,
      contentType: response.headers?.get?.('content-type') || '',
      finalUrl: response.url || safeUrl.href,
      source: 'session-fetch',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeWebContents(webContents) {
  let timer;
  try {
    const result = await Promise.race([
      webContents.executeJavaScript(
        `(() => {
          const embed = document.querySelector('embed[type="application/pdf"], embed[type="application/x-google-chrome-pdf"]');
          const iframe = !embed ? document.querySelector('iframe[src*=".pdf"]') : null;
          const bodyText = document.body?.innerText || '';
          return {
            text: bodyText.slice(0, ${MAX_EXCERPT_CHARS}),
            totalTextLength: bodyText.length,
            contentType: document.contentType || '',
            url: location.href || '',
            title: document.title || '',
            pdfEmbedSrc: embed?.src || iframe?.src || '',
            hasPdfEmbed: Boolean(embed),
          };
        })()`
      ),
      new Promise(resolve => {
        timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS);
      }),
    ]);

    // Back-compat with lightweight test doubles that return a plain string.
    if (typeof result === 'string') {
      return {
        text: result,
        totalTextLength: result.length,
        contentType: 'text/html',
        url: typeof webContents.getURL === 'function' ? webContents.getURL() : '',
        title: '',
        pdfEmbedSrc: '',
        hasPdfEmbed: false,
      };
    }
    return result && typeof result === 'object' ? result : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function shouldFetchBinaryDocument(probe, fallbackUrl) {
  const mime = String(probe?.contentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (mime === 'application/pdf' || mime === 'application/x-pdf') return true;
  if (probe?.hasPdfEmbed) return true;

  const targetUrl = probe?.pdfEmbedSrc || probe?.url || fallbackUrl || '';
  const bodyEmpty = !String(probe?.text || '').trim();
  if (!bodyEmpty) return false;

  const detected = detectFormat({ url: targetUrl, contentType: mime });
  return detected === 'pdf' || detected === 'docx' || detected === 'xlsx' || detected === 'pptx';
}

// Internal workbench content is not a document. Deny by default for new
// surfaces rather than inferring access from titles, URLs or DOM structure.
const READABLE_DOCUMENT_KINDS = Object.freeze(new Set(['citation', 'markdown']));

const INTERNAL_DOCUMENT_LABELS = Object.freeze({
  actions: 'Molecular Actions',
  protein: 'Protein viewer',
  gel: 'Gel viewer',
  markers: 'Marker panel',
  enzymes: 'Enzyme panel',
  research: 'Research workbench',
  knowledge: 'Knowledge Base',
  protocol: 'Protocol Manager',
  settings: 'Settings',
  skills: 'Skills Manager',
  project: 'Project Manager',
  circular: 'Circular Genome Plotter',
  svg: 'SVG viewer',
  image: 'Image viewer',
  json: 'JSON viewer',
  table: 'Table viewer',
  text: 'Text viewer',
});

function isReadableDocumentKind(kind) {
  return READABLE_DOCUMENT_KINDS.has(kind);
}

function getWorkspaceDocumentMetadata(doc) {
  if (isReadableDocumentKind(doc?.kind)) {
    return {
      id: doc.contextId,
      title: String(doc.title || '').slice(0, 200),
      kind: doc.kind,
      ...(doc.kind === 'markdown' && typeof doc.filePath === 'string' && doc.filePath
        ? { filePath: doc.filePath }
        : {}),
    };
  }
  // The window handle keeps its legacy kind. Workspace metadata is also
  // displayed in ChatBox and sent to the model, so use the public name here.
  const publicKind = doc?.kind === 'circos' ? 'circular' : doc?.kind;
  const kind = Object.hasOwn(INTERNAL_DOCUMENT_LABELS, publicKind) ? publicKind : 'internal';
  return {
    id: doc?.contextId,
    kind,
    title: INTERNAL_DOCUMENT_LABELS[kind] || 'Internal workspace tab',
    metadataOnly: true,
  };
}

const INTERNAL_DOCUMENT_ERROR =
  'Internal workspace tabs expose metadata only. Share reviewed content manually if needed.';

/**
 * Read a workspace document tab (HTML page, Chromium PDF viewer tab, Markdown viewer tab, or direct document URL).
 * Caches parsed binary documents per (webContents, url) so follow-up turns and paginated reads are instant.
 *
 * @param {object} doc Workspace document handle ({ contextId, title, kind, webContents, markdownContent, filePath })
 * @param {{ maxChars?: number, startPage?: number, endPage?: number, sheet?: string|number, search?: string, offset?: number }} [options]
 */
async function readWorkspaceDocumentTab(doc, options = {}) {
  const maxChars = Number.isFinite(Number(options.maxChars)) ? Number(options.maxChars) : DEFAULT_EXCERPT_CHARS;
  const baseSnapshot = getWorkspaceDocumentMetadata(doc);
  // Do not even obtain a URL, probe DOM, look in a cache or attempt a fetch
  // for internal surfaces. The explicit reviewed sharing UI is separate.
  if (baseSnapshot.metadataOnly) return baseSnapshot;

  if (baseSnapshot.kind === 'markdown') {
    const rawContent = typeof doc?.markdownContent === 'string' ? doc.markdownContent : null;
    if (rawContent !== null) {
      // Strip oversized inline base64 data URIs (e.g. embedded diagnostic gel SVGs)
      // so the LLM receives report tables and protocols rather than base64 noise.
      const cleaned = rawContent.replace(
        /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]{256,}/gi,
        '[embedded-image-omitted]'
      );
      const fullText = normalizeWhitespace(cleaned);
      const parsed = {
        format: 'markdown',
        title: baseSnapshot.title || '',
        ...(doc?.filePath ? { filePath: doc.filePath } : {}),
        fullText,
        totalChars: fullText.length,
      };
      const sliced = sliceExtractedDocument(parsed, { ...options, maxChars });
      return {
        ...baseSnapshot,
        ...sliced,
        title: baseSnapshot.title || sliced.title,
      };
    }
    return { ...baseSnapshot, format: 'markdown', note: 'Markdown document has no readable content.' };
  }

  const webContents = doc?.webContents;
  if (!webContents || webContents.isDestroyed?.()) {
    return baseSnapshot;
  }

  const fallbackUrl = typeof webContents.getURL === 'function' ? webContents.getURL() : '';
  if (!parseExternalToolURL(fallbackUrl)) {
    return { ...baseSnapshot, note: 'Citation reader has no readable external document.' };
  }
  const probe = await probeWebContents(webContents);
  const tabUrl = probe?.pdfEmbedSrc || probe?.url || fallbackUrl || '';
  const capturedPdf = getCapturedPdfBuffer(webContents, [tabUrl, fallbackUrl, probe?.pdfEmbedSrc]);
  const expectsPdf =
    Boolean(capturedPdf) ||
    probe?.hasPdfEmbed ||
    ['application/pdf', 'application/x-pdf'].includes(
      String(probe?.contentType || '')
        .split(';')[0]
        .trim()
        .toLowerCase()
    ) ||
    detectFormat({ url: tabUrl, contentType: probe?.contentType || '' }) === 'pdf';

  if ((capturedPdf || shouldFetchBinaryDocument(probe, fallbackUrl)) && tabUrl) {
    try {
      const normalizedTabUrl = normalizeCacheUrl(tabUrl);
      const cached = tabDocumentCache.get(webContents);
      let parsed;
      if (cached && normalizeCacheUrl(cached.url) === normalizedTabUrl) {
        parsed = cached.parsed;
      } else {
        let fetched = capturedPdf;
        if (!fetched && options.cachedOnly) {
          return { ...baseSnapshot, note: 'Document bytes are not cached.' };
        }
        if (!fetched) {
          const fromPage = await fetchDocumentBytesFromPageContext(webContents, tabUrl);
          if (fromPage && (!expectsPdf || hasPdfMagic(fromPage.buffer))) {
            fetched = fromPage;
          }
        }
        if (!fetched) {
          fetched = await fetchDocumentBytesFromWebContents(webContents, tabUrl, {
            referer: fallbackUrl || probe?.url || '',
          });
        }
        if (expectsPdf && !hasPdfMagic(fetched.buffer)) {
          const responseFormat = detectFormat({
            contentType: fetched.contentType || '',
            buffer: fetched.buffer,
          });
          const detail =
            responseFormat === 'html'
              ? 'The remote server returned an HTML page (likely a security verification or anti-bot challenge) instead of the PDF binary.'
              : 'The fetched response is not a valid PDF document (missing %PDF- header).';
          throw new Error(
            `${detail} Reload the PDF tab so CodeXomics captures it on load, or download the PDF locally and read it via filePath.`
          );
        }
        parsed = await extractDocumentFromBuffer(fetched.buffer, {
          url: fetched.finalUrl || tabUrl,
          contentType: fetched.contentType || probe?.contentType || '',
        });
        parsed = {
          ...parsed,
          url: fetched.finalUrl || tabUrl,
          title: baseSnapshot.title || probe?.title || '',
        };
        tabDocumentCache.set(webContents, { url: normalizedTabUrl, parsed, cachedAt: Date.now() });
      }
      const sliced = sliceExtractedDocument(parsed, { ...options, maxChars });
      return {
        ...baseSnapshot,
        ...sliced,
        title: baseSnapshot.title || sliced.title,
      };
    } catch (error) {
      return {
        ...baseSnapshot,
        format: 'pdf',
        url: tabUrl,
        text: '',
        note: `Could not extract PDF text from tab: ${error.message}`,
      };
    }
  }

  // Regular HTML/web document tab
  if (probe && typeof probe.text === 'string') {
    const parsed = {
      format: 'html',
      title: baseSnapshot.title || probe.title || '',
      url: tabUrl || undefined,
      fullText: probe.text,
      totalChars: probe.totalTextLength || probe.text.length,
    };
    const hasQuery =
      options.search ||
      (options.offset != null && Number(options.offset) > 0) ||
      options.startPage != null ||
      options.endPage != null;
    if (hasQuery) {
      const sliced = sliceExtractedDocument(parsed, { ...options, maxChars });
      return { ...baseSnapshot, ...sliced, title: baseSnapshot.title || sliced.title };
    }
    const text = probe.text.slice(0, maxChars);
    const truncated = (probe.totalTextLength || probe.text.length) > text.length;
    return {
      ...baseSnapshot,
      ...(tabUrl ? { url: tabUrl } : {}),
      text,
      ...(truncated
        ? {
            totalChars: probe.totalTextLength || probe.text.length,
            truncated: true,
          }
        : {}),
    };
  }

  return baseSnapshot;
}

module.exports = {
  MAX_DOCUMENT_BYTES,
  DEFAULT_EXCERPT_CHARS,
  MAX_EXCERPT_CHARS,
  SUPPORTED_EXTENSIONS,
  detectFormat,
  hasPdfMagic,
  extractPdfFromBuffer,
  extractDocxFromBuffer,
  extractXlsxFromBuffer,
  extractPptxFromBuffer,
  extractHtmlText,
  extractRtfText,
  extractDocumentFromBuffer,
  extractDocumentFromFile,
  sliceExtractedDocument,
  readWorkspaceDocumentTab,
  getWorkspaceDocumentMetadata,
  isReadableDocumentKind,
  INTERNAL_DOCUMENT_ERROR,
  attachPdfResponseCapture,
  recordCapturedPdfBuffer,
  getCapturedPdfBuffer,
};
