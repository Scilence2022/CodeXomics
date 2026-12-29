/**
 * Shared file-opening strategy classifier for Project Manager.
 *
 * Pure UMD module (no DOM or Electron dependencies) so both the main process
 * (`src/main/project-ipc.js`), the renderer (`ProjectManagerWindow.js`), and
 * unit tests share one authoritative routing table.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ProjectFileOpener = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const GENOME_EXTENSIONS = new Set([
    '.fasta',
    '.fa',
    '.fas',
    '.fna',
    '.ffn',
    '.gb',
    '.gbk',
    '.gbff',
    '.genbank',
  ]);

  const GENOME_TRACK_EXTENSIONS = new Set([
    '.gff',
    '.gff3',
    '.gtf',
    '.bed',
    '.vcf',
    '.sam',
    '.bam',
    '.wig',
    '.bw',
    '.bigwig',
    '.bedgraph',
    '.bdg',
  ]);

  const GZIPPABLE_GENOME_EXTENSIONS = new Set([
    '.fasta',
    '.fa',
    '.fas',
    '.fna',
    '.ffn',
    '.gb',
    '.gbk',
    '.gbff',
    '.genbank',
  ]);

  const GZIPPABLE_TRACK_EXTENSIONS = new Set([
    '.gff',
    '.gff3',
    '.gtf',
    '.bed',
    '.vcf',
    '.sam',
    '.wig',
    '.bedgraph',
    '.bdg',
  ]);

  const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown']);
  const SVG_EXTENSIONS = new Set(['.svg']);
  const RASTER_IMAGE_MIME = Object.freeze({
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.ico': 'image/x-icon',
  });
  const JSON_EXTENSIONS = new Set(['.json']);
  const TABLE_EXTENSIONS = new Set(['.csv', '.tsv', '.tab']);
  const TEXT_EXTENSIONS = new Set([
    '.txt',
    '.log',
    '.xml',
    '.yaml',
    '.yml',
    '.faa',
    '.pep',
    '.fastq',
    '.fq',
    '.seq',
    '.ini',
    '.cfg',
    '.conf',
    '.env',
    '.sh',
    '.bash',
    '.zsh',
    '.py',
    '.js',
    '.mjs',
    '.cjs',
    '.ts',
    '.tsx',
    '.jsx',
    '.css',
    '.scss',
    '.r',
    '.sql',
    '.tex',
    '.bib',
    '.nwk',
    '.newick',
    '.aln',
    '.clustal',
    '.sto',
    '.stockholm',
    '.embl',
  ]);
  const PROJECT_EXTENSIONS = new Set(['.gai', '.genomeproj']);

  function getBaseName(filePath) {
    if (typeof filePath !== 'string' || !filePath) return '';
    const trimmed = filePath.replace(/[/\\]+$/, '');
    const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
    return idx < 0 ? trimmed : trimmed.slice(idx + 1);
  }

  /**
   * Extract normalized extension info, recognizing `.gz` compressed genomics files.
   */
  function parseFileExtension(filePath) {
    const base = getBaseName(filePath).toLowerCase();
    if (!base) return { ext: '', innerExt: '', isGzipped: false };

    const dot = base.lastIndexOf('.');
    if (dot <= 0) return { ext: '', innerExt: '', isGzipped: false };

    const ext = base.slice(dot);
    if (ext === '.gz') {
      const withoutGz = base.slice(0, dot);
      const innerDot = withoutGz.lastIndexOf('.');
      const innerExt = innerDot > 0 ? withoutGz.slice(innerDot) : '';
      return { ext, innerExt, isGzipped: true };
    }

    return { ext, innerExt: ext, isGzipped: false };
  }

  function isPlasmidFolder(folder) {
    if (Array.isArray(folder) && folder.length > 0) {
      const root = String(folder[0] || '').toLowerCase();
      return root === 'plasmids' || root === 'plasmid';
    }
    if (typeof folder === 'string') {
      const root = folder.replace(/^[/\\]+/, '').split(/[/\\]/)[0].toLowerCase();
      return root === 'plasmids' || root === 'plasmid';
    }
    return false;
  }

  /**
   * Classify how a project file should be opened.
   *
   * @param {string|object} fileOrPath File path string or project file record (`{ name, path, absolutePath, folder }`)
   * @param {object} [options]
   * @param {string[]|string} [options.folder] Optional project folder path
   * @param {boolean} [options.openPlasmidView] Explicit plasmid view override
   * @returns {{
   *   target: 'genome'|'genome-track'|'markdown'|'svg'|'image'|'json'|'table'|'text'|'project'|'external',
   *   viewer: string,
   *   actionLabel: string,
   *   viewerName: string,
   *   extension: string,
   *   isGzipped: boolean,
   *   mimeType: string|null,
   *   openPlasmidView: boolean,
   *   delimiter: string|null,
   * }}
   */
  function classifyProjectFileOpen(fileOrPath, options = {}) {
    const filePath =
      typeof fileOrPath === 'string'
        ? fileOrPath
        : fileOrPath?.absolutePath || fileOrPath?.path || fileOrPath?.name || '';
    const folder = options.folder !== undefined ? options.folder : fileOrPath?.folder;
    const { ext, innerExt, isGzipped } = parseFileExtension(filePath);
    const effectiveExt = isGzipped ? innerExt : ext;

    // 1. Primary genome / plasmid sequences
    if ((!isGzipped && GENOME_EXTENSIONS.has(ext)) || (isGzipped && GZIPPABLE_GENOME_EXTENSIONS.has(innerExt))) {
      const openPlasmidView =
        options.openPlasmidView === true || (options.openPlasmidView !== false && isPlasmidFolder(folder));
      return {
        target: 'genome',
        viewer: openPlasmidView ? 'plasmid-viewer' : 'genome-viewer',
        actionLabel: openPlasmidView ? 'Open in Plasmid View' : 'Open in Genome Viewer',
        viewerName: openPlasmidView ? 'Plasmid View' : 'GenomeExplorer',
        extension: effectiveExt,
        isGzipped,
        mimeType: null,
        openPlasmidView,
        delimiter: null,
      };
    }

    // 2. Genomic track / annotation / alignment overlays
    if (
      (!isGzipped && GENOME_TRACK_EXTENSIONS.has(ext)) ||
      (isGzipped && GZIPPABLE_TRACK_EXTENSIONS.has(innerExt))
    ) {
      return {
        target: 'genome-track',
        viewer: 'genome-track',
        actionLabel: 'Load Track in Genome Viewer',
        viewerName: 'GenomeExplorer',
        extension: effectiveExt,
        isGzipped,
        mimeType: null,
        openPlasmidView: false,
        delimiter: null,
      };
    }

    // 3. Markdown documents
    if (MARKDOWN_EXTENSIONS.has(ext)) {
      return {
        target: 'markdown',
        viewer: 'markdown-viewer',
        actionLabel: 'Open in Markdown Viewer',
        viewerName: 'Markdown Viewer',
        extension: ext,
        isGzipped: false,
        mimeType: 'text/markdown',
        openPlasmidView: false,
        delimiter: null,
      };
    }

    // 4. SVG vector graphics (dedicated SVG Reader module)
    if (SVG_EXTENSIONS.has(ext)) {
      return {
        target: 'svg',
        viewer: 'svg-viewer',
        actionLabel: 'Open in SVG Viewer',
        viewerName: 'SVG Viewer',
        extension: ext,
        isGzipped: false,
        mimeType: 'image/svg+xml',
        openPlasmidView: false,
        delimiter: null,
      };
    }

    // 5. Raster images supported natively by Chromium
    if (Object.prototype.hasOwnProperty.call(RASTER_IMAGE_MIME, ext)) {
      return {
        target: 'image',
        viewer: 'svg-viewer',
        actionLabel: 'Open in Image Viewer',
        viewerName: 'Image Viewer',
        extension: ext,
        isGzipped: false,
        mimeType: RASTER_IMAGE_MIME[ext],
        openPlasmidView: false,
        delimiter: null,
      };
    }

    // 6. JSON documents (built-in interactive JSON tree & raw viewer)
    if (JSON_EXTENSIONS.has(ext)) {
      return {
        target: 'json',
        viewer: 'json-viewer',
        actionLabel: 'Open in JSON Viewer',
        viewerName: 'JSON Viewer',
        extension: ext,
        isGzipped: false,
        mimeType: 'application/json',
        openPlasmidView: false,
        delimiter: null,
      };
    }

    // 7. Delimited tabular data (CSV / TSV)
    if (TABLE_EXTENSIONS.has(ext)) {
      return {
        target: 'table',
        viewer: 'text-viewer',
        actionLabel: 'Open in Table Viewer',
        viewerName: 'Table Viewer',
        extension: ext,
        isGzipped: false,
        mimeType: ext === '.csv' ? 'text/csv' : 'text/tab-separated-values',
        openPlasmidView: false,
        delimiter: ext === '.csv' ? ',' : '\t',
      };
    }

    // 8. Structured text / logs / sequence text / scripts
    if (TEXT_EXTENSIONS.has(ext)) {
      return {
        target: 'text',
        viewer: 'text-viewer',
        actionLabel: 'Open in Text Viewer',
        viewerName: 'Text Viewer',
        extension: ext,
        isGzipped: false,
        mimeType: 'text/plain',
        openPlasmidView: false,
        delimiter: null,
      };
    }

    // 9. CodeXomics project manifests
    if (PROJECT_EXTENSIONS.has(ext)) {
      return {
        target: 'project',
        viewer: 'project-manager',
        actionLabel: 'Open Project',
        viewerName: 'Project Manager',
        extension: ext,
        isGzipped: false,
        mimeType: 'application/xml',
        openPlasmidView: false,
        delimiter: null,
      };
    }

    // 10. Everything else (PDF, Office docs, HTML, SnapGene .dna, Sanger .ab1, PDB, TIFF, unknown binaries)
    return {
      target: 'external',
      viewer: 'external',
      actionLabel: 'Open with Default App',
      viewerName: 'Default Application',
      extension: ext,
      isGzipped,
      mimeType: null,
      openPlasmidView: false,
      delimiter: null,
    };
  }

  return {
    GENOME_EXTENSIONS,
    GENOME_TRACK_EXTENSIONS,
    MARKDOWN_EXTENSIONS,
    SVG_EXTENSIONS,
    RASTER_IMAGE_MIME,
    JSON_EXTENSIONS,
    TABLE_EXTENSIONS,
    TEXT_EXTENSIONS,
    PROJECT_EXTENSIONS,
    parseFileExtension,
    classifyProjectFileOpen,
  };
});
