/**
 * ProjectUtils - Shared pure utility functions for the project management module.
 *
 * This module is intentionally free of DOM/IPC dependencies so it can be unit
 * tested in isolation. In the renderer it is exposed as `window.ProjectUtils`;
 * under Node/Vitest it is exported via `module.exports`.
 */
(function (root, factory) {
  const utils = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = utils;
  }
  if (root) {
    root.ProjectUtils = utils;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  /**
   * Canonical folders created for every new project. This is the single source
   * of truth — previously copy-pasted across ProjectManager,
   * ProjectManagerWindow and ProjectXMLHandler.
   */
  const DEFAULT_PROJECT_FOLDERS = [
    { name: 'Genomes', icon: '🧬', path: ['genomes'] },
    { name: 'Plasmids', icon: '⭕', path: ['plasmids'] },
    { name: 'Annotations', icon: '📋', path: ['annotations'] },
    { name: 'Variants', icon: '🔄', path: ['variants'] },
    { name: 'Reads', icon: '📊', path: ['reads'] },
    { name: 'Alignments', icon: '🔗', path: ['alignments'] },
    { name: 'Metadata', icon: '🗂️', path: ['metadata'] },
    { name: 'Analysis', icon: '📈', path: ['analysis'] },
    { name: 'Documents', icon: '📄', path: ['documents'] },
  ];

  const EXTRA_TEMPLATE_FOLDERS = {
    traces: { name: 'Traces', icon: '📈', path: ['traces'] },
    assays: { name: 'Assays', icon: '🧫', path: ['assays'] },
    proteins: { name: 'Proteins', icon: '🧪', path: ['proteins'] },
  };

  const CANONICAL_FOLDER_NAMES = new Map([
    ...DEFAULT_PROJECT_FOLDERS.map(folder => [folder.path[0], folder.name]),
    ...Object.entries(EXTRA_TEMPLATE_FOLDERS).map(([key, folder]) => [key, folder.name]),
  ]);

  function getCanonicalFolderKey(folder) {
    if (!folder || typeof folder !== 'object') return null;
    const pathKey =
      Array.isArray(folder.path) && folder.path.length === 1
        ? String(folder.path[0] || '')
            .trim()
            .toLowerCase()
        : '';
    if (!pathKey || !CANONICAL_FOLDER_NAMES.has(pathKey)) return null;
    const defaultName = CANONICAL_FOLDER_NAMES.get(pathKey);
    const rawName = typeof folder.name === 'string' ? folder.name.trim() : '';
    if (!rawName || rawName.toLowerCase() === defaultName.toLowerCase() || rawName.toLowerCase() === pathKey) {
      return pathKey;
    }
    return null;
  }

  function getFolderDisplayName(folder, i18n = null) {
    if (!folder || typeof folder !== 'object') return '';
    const fallback =
      typeof folder.name === 'string' && folder.name.trim()
        ? folder.name
        : Array.isArray(folder.path) && folder.path.length > 0
          ? String(folder.path[folder.path.length - 1] || '')
          : '';
    const canonicalKey = getCanonicalFolderKey(folder);
    if (!canonicalKey) return fallback;
    const translationKey = `common:projectFolders.${canonicalKey}`;
    const translated = typeof i18n?.t === 'function' ? i18n.t(translationKey, { defaultValue: fallback }) : fallback;
    return translated && translated !== translationKey ? translated : fallback;
  }

  /**
   * Project templates tailored to common computational and wet-lab workflows.
   * `genomics` preserves the exact 9 DEFAULT_PROJECT_FOLDERS for full backward compatibility.
   */
  const PROJECT_TEMPLATES = {
    genomics: {
      id: 'genomics',
      name: 'Genomics / Bioinformatics',
      description: 'Standard genome, plasmid, annotation, variant, read and alignment workspace',
      folders: DEFAULT_PROJECT_FOLDERS.map(f => f.path[0]),
      recommendedRegistries: ['primers', 'experiments'],
    },
    'molecular-cloning': {
      id: 'molecular-cloning',
      name: 'Molecular Cloning',
      description: 'Plasmids, primers, constructs, Sanger traces, gel/plate assays and protocols',
      folders: ['plasmids', 'genomes', 'traces', 'assays', 'analysis', 'documents'],
      recommendedRegistries: ['primers', 'constructs', 'strains', 'experiments'],
    },
    microbiology: {
      id: 'microbiology',
      name: 'Microbiology / Strain Engineering',
      description: 'Host genomes, strains, plasmids, primers, growth/phenotyping assays and isolates',
      folders: ['genomes', 'plasmids', 'traces', 'assays', 'metadata', 'analysis', 'documents'],
      recommendedRegistries: ['strains', 'primers', 'constructs', 'samples', 'experiments'],
    },
    'protein-expression': {
      id: 'protein-expression',
      name: 'Protein Expression & Purification',
      description: 'Expression plasmids, protein sequences/structures, gels/assays and sequencing traces',
      folders: ['plasmids', 'proteins', 'traces', 'assays', 'analysis', 'documents'],
      recommendedRegistries: ['primers', 'strains', 'constructs', 'experiments'],
    },
  };

  const FOLDER_ICON_META = {
    genomes: { iconClass: 'fa-solid fa-dna', category: 'genomes' },
    genome: { iconClass: 'fa-solid fa-dna', category: 'genomes' },
    plasmids: { iconClass: 'fa-solid fa-circle-notch', category: 'plasmids' },
    plasmid: { iconClass: 'fa-solid fa-circle-notch', category: 'plasmids' },
    annotations: { iconClass: 'fa-solid fa-tags', category: 'annotations' },
    annotation: { iconClass: 'fa-solid fa-tags', category: 'annotations' },
    variants: { iconClass: 'fa-solid fa-code-branch', category: 'variants' },
    variant: { iconClass: 'fa-solid fa-code-branch', category: 'variants' },
    reads: { iconClass: 'fa-solid fa-wave-square', category: 'reads' },
    read: { iconClass: 'fa-solid fa-wave-square', category: 'reads' },
    alignments: { iconClass: 'fa-solid fa-bars-staggered', category: 'alignments' },
    alignment: { iconClass: 'fa-solid fa-bars-staggered', category: 'alignments' },
    traces: { iconClass: 'fa-solid fa-chart-area', category: 'traces' },
    trace: { iconClass: 'fa-solid fa-chart-area', category: 'traces' },
    sanger: { iconClass: 'fa-solid fa-chart-area', category: 'traces' },
    sequencing: { iconClass: 'fa-solid fa-chart-area', category: 'traces' },
    assays: { iconClass: 'fa-solid fa-microscope', category: 'assays' },
    assay: { iconClass: 'fa-solid fa-microscope', category: 'assays' },
    gels: { iconClass: 'fa-solid fa-image', category: 'assays' },
    plates: { iconClass: 'fa-solid fa-circle-dot', category: 'assays' },
    images: { iconClass: 'fa-solid fa-image', category: 'assays' },
    proteins: { iconClass: 'fa-solid fa-cubes', category: 'proteins' },
    protein: { iconClass: 'fa-solid fa-cubes', category: 'proteins' },
    structures: { iconClass: 'fa-solid fa-cubes', category: 'proteins' },
    metadata: { iconClass: 'fa-solid fa-table-list', category: 'metadata' },
    meta: { iconClass: 'fa-solid fa-table-list', category: 'metadata' },
    analysis: { iconClass: 'fa-solid fa-chart-line', category: 'analysis' },
    analyses: { iconClass: 'fa-solid fa-chart-line', category: 'analysis' },
    results: { iconClass: 'fa-solid fa-chart-line', category: 'analysis' },
    documents: { iconClass: 'fa-regular fa-file-lines', category: 'documents' },
    document: { iconClass: 'fa-regular fa-file-lines', category: 'documents' },
    docs: { iconClass: 'fa-regular fa-file-lines', category: 'documents' },
  };

  function getFolderIconMeta(folder, isExpanded = false) {
    const pathLeaf =
      Array.isArray(folder?.path) && folder.path.length > 0
        ? String(folder.path[folder.path.length - 1] || '').toLowerCase()
        : '';
    const nameKey = typeof folder?.name === 'string' ? folder.name.trim().toLowerCase() : '';
    const matched = FOLDER_ICON_META[pathLeaf] || FOLDER_ICON_META[nameKey];
    if (matched) {
      return {
        iconClass: `${matched.iconClass} folder-type-icon folder-type-${matched.category}`,
        category: matched.category,
        isTyped: true,
      };
    }
    return {
      iconClass: `${isExpanded ? 'fa-solid fa-folder-open' : 'fa-regular fa-folder'} folder-type-icon folder-type-default`,
      category: 'default',
      isTyped: false,
    };
  }

  function createStandardFolders() {
    return DEFAULT_PROJECT_FOLDERS.map(folder => ({ ...folder, path: [...folder.path], files: [] }));
  }

  function getProjectTemplate(templateId) {
    if (typeof templateId === 'string' && Object.hasOwn(PROJECT_TEMPLATES, templateId)) {
      return PROJECT_TEMPLATES[templateId];
    }
    return PROJECT_TEMPLATES.genomics;
  }

  function createTemplateFolders(templateId = 'genomics') {
    const template = getProjectTemplate(templateId);
    const catalog = new Map(DEFAULT_PROJECT_FOLDERS.map(folder => [folder.path[0], folder]));
    for (const [key, folder] of Object.entries(EXTRA_TEMPLATE_FOLDERS)) {
      catalog.set(key, folder);
    }
    return template.folders
      .map(key => catalog.get(key))
      .filter(Boolean)
      .map(folder => ({ ...folder, path: [...folder.path], files: [] }));
  }

  /** Additive catalog operation only. Case variants and existing user labels
   * are preserved, even on filesystems with case-insensitive directory names. */
  function missingStandardFolders(folders) {
    const existing = Array.isArray(folders) ? folders : [];
    const rootKeys = new Set(
      existing
        .filter(folder => Array.isArray(folder?.path) && folder.path.length === 1)
        .map(folder => String(folder.path[0]).toLowerCase())
    );
    const rootNames = new Set(
      existing
        .filter(folder => Array.isArray(folder?.path) && folder.path.length === 1)
        .map(folder => String(folder.name || '').toLowerCase())
    );
    return createStandardFolders().filter(
      folder => !rootKeys.has(folder.path[0]) && !rootNames.has(folder.name.toLowerCase())
    );
  }

  /** A manually chosen category cannot be inferred reliably from file suffixes.
   * Never dissolve these placements when the user runs type-based sorting. */
  function isExplicitCategoryFolder(folderPath) {
    return (
      Array.isArray(folderPath) &&
      ['plasmids', 'alignments', 'metadata', 'documents', 'traces', 'assays', 'proteins'].includes(
        String(folderPath[0] || '').toLowerCase()
      )
    );
  }

  /**
   * File type registry: display icon/color plus the recognized extensions
   * (lowercase, leading dot). The `extensions` arrays are required by
   * `detectFileType` — omitting them used to silently break type detection.
   */
  const FILE_TYPES = {
    fasta: {
      icon: 'FA',
      faIcon: 'fa-solid fa-dna',
      title: 'FASTA Sequence',
      color: '#28a745',
      extensions: ['.fasta', '.fa', '.fas', '.fna', '.ffn'],
    },
    genbank: {
      icon: 'GB',
      faIcon: 'fa-solid fa-dna',
      title: 'GenBank Annotated Sequence',
      color: '#17a2b8',
      extensions: ['.gb', '.gbk', '.gbff', '.genbank'],
    },
    gff: {
      icon: 'GFF',
      faIcon: 'fa-solid fa-tags',
      title: 'GFF / GTF Annotation',
      color: '#007bff',
      extensions: ['.gff', '.gff3', '.gtf'],
    },
    bed: {
      icon: 'BED',
      faIcon: 'fa-solid fa-sliders',
      title: 'BED Genomic Intervals',
      color: '#fd7e14',
      extensions: ['.bed'],
    },
    vcf: {
      icon: 'VCF',
      faIcon: 'fa-solid fa-code-branch',
      title: 'VCF / BCF Variants',
      color: '#6f42c1',
      extensions: ['.vcf', '.bcf'],
    },
    sam: {
      icon: 'SAM',
      faIcon: 'fa-solid fa-bars-staggered',
      title: 'SAM Alignment',
      color: '#e83e8c',
      extensions: ['.sam'],
    },
    bam: {
      icon: 'BAM',
      faIcon: 'fa-solid fa-bars-staggered',
      title: 'BAM / CRAM Alignment',
      color: '#dc3545',
      extensions: ['.bam', '.cram'],
    },
    fastq: {
      icon: 'FQ',
      faIcon: 'fa-solid fa-wave-square',
      title: 'FASTQ Sequencing Reads',
      color: '#20c997',
      extensions: ['.fastq', '.fq'],
    },
    wig: {
      icon: 'WIG',
      faIcon: 'fa-solid fa-chart-area',
      title: 'WIG / BigWig Signal Track',
      color: '#6610f2',
      extensions: ['.wig', '.bw', '.bigwig', '.bedgraph', '.bdg', '.bedgraph.gz', '.bdg.gz'],
    },
    txt: {
      icon: 'TXT',
      faIcon: 'fa-regular fa-file-lines',
      title: 'Text / Markdown Document',
      color: '#6c757d',
      extensions: ['.txt', '.md'],
    },
    csv: {
      icon: 'CSV',
      faIcon: 'fa-solid fa-table',
      title: 'CSV Table',
      color: '#198754',
      extensions: ['.csv'],
    },
    tsv: {
      icon: 'TSV',
      faIcon: 'fa-solid fa-table-columns',
      title: 'TSV Table',
      color: '#198754',
      extensions: ['.tsv', '.tab'],
    },
    json: {
      icon: 'JSON',
      faIcon: 'fa-solid fa-file-code',
      title: 'JSON Data',
      color: '#d97706',
      extensions: ['.json'],
    },
    xml: {
      icon: 'XML',
      faIcon: 'fa-solid fa-file-code',
      title: 'XML Document',
      color: '#0d6efd',
      extensions: ['.xml'],
    },
    html: {
      icon: 'HTM',
      faIcon: 'fa-solid fa-file-code',
      title: 'HTML Document',
      color: '#fd7e14',
      extensions: ['.html', '.htm'],
    },
    pdf: {
      icon: 'PDF',
      faIcon: 'fa-regular fa-file-pdf',
      title: 'PDF Document',
      color: '#dc3545',
      extensions: ['.pdf'],
    },
    log: {
      icon: 'LOG',
      faIcon: 'fa-solid fa-terminal',
      title: 'Log File',
      color: '#6c757d',
      extensions: ['.log'],
    },
    trace: {
      icon: 'AB1',
      faIcon: 'fa-solid fa-chart-area',
      title: 'Sanger Sequencing Trace',
      color: '#0ea5e9',
      extensions: ['.ab1', '.scf', '.seq'],
    },
    snapgene: {
      icon: 'DNA',
      faIcon: 'fa-solid fa-circle-notch',
      title: 'SnapGene Sequence',
      color: '#0891b2',
      extensions: ['.dna'],
    },
    protein: {
      icon: 'FAA',
      faIcon: 'fa-solid fa-cubes',
      title: 'Protein Sequence',
      color: '#7c3aed',
      extensions: ['.faa', '.pep'],
    },
    structure: {
      icon: 'PDB',
      faIcon: 'fa-solid fa-cubes',
      title: '3D Protein Structure',
      color: '#9333ea',
      extensions: ['.pdb', '.cif', '.mmcif'],
    },
    spreadsheet: {
      icon: 'XLS',
      faIcon: 'fa-solid fa-file-excel',
      title: 'Spreadsheet / Assay Table',
      color: '#15803d',
      extensions: ['.xlsx', '.xls', '.ods'],
    },
    image: {
      icon: 'IMG',
      faIcon: 'fa-regular fa-image',
      title: 'Gel / Plate / Microscopy Image',
      color: '#db2777',
      extensions: ['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp', '.webp', '.svg'],
    },
  };

  /**
   * Resolve professional icon class, short label, color, and tooltip title for a project file.
   */
  function getFileIconMeta(file) {
    const fileName = typeof file === 'string' ? file : file?.name || '';
    const type = detectFileType(fileName);
    const config = FILE_TYPES[type];
    const missing = typeof file === 'object' && file !== null && file.fileExists === false;
    if (missing) {
      return {
        type,
        iconClass: 'fa-solid fa-triangle-exclamation',
        label: '!',
        color: 'var(--pm-danger)',
        title: 'File missing on disk',
        missing: true,
      };
    }

    const folderRoot =
      typeof file === 'object' && Array.isArray(file?.folder) && file.folder.length > 0
        ? String(file.folder[0] || '').toLowerCase()
        : '';
    const isPlasmidSequence = folderRoot === 'plasmids' && (type === 'genbank' || type === 'fasta');
    const isMarkdown = type === 'txt' && getExtension(fileName) === '.md';
    const isSvg = type === 'image' && getExtension(fileName) === '.svg';

    return {
      type,
      iconClass: isPlasmidSequence
        ? 'fa-solid fa-circle-notch'
        : isSvg
          ? 'fa-solid fa-bezier-curve'
          : config?.faIcon || 'fa-regular fa-file',
      label: isMarkdown ? 'MD' : isSvg ? 'SVG' : config?.icon || 'FILE',
      color: config?.color || 'var(--pm-text-secondary)',
      title: isPlasmidSequence
        ? 'Plasmid Construct'
        : isMarkdown
          ? 'Markdown Document'
          : isSvg
            ? 'SVG Vector Graphic'
            : config?.title || 'Project File',
      missing: false,
    };
  }

  /** Paired-end read token pairs, forward token first. */
  const PAIRED_READ_TOKENS = [
    ['_R1', '_R2'],
    ['_r1', '_r2'],
    ['_1', '_2'],
  ];

  /**
   * Extract the lowercase extension (with leading dot) from a file name.
   * Returns '' for extensionless names and dotfiles (`.gitignore`).
   */
  function getExtension(fileName) {
    if (!fileName || typeof fileName !== 'string') return '';
    const base = getBaseName(fileName);
    const dot = base.lastIndexOf('.');
    if (dot <= 0) return '';
    return base.slice(dot).toLowerCase();
  }

  /**
   * Detect the file type key from a file name.
   * Contract (kept from the original implementation): names without an
   * extension return 'text', unrecognized extensions return 'unknown'.
   */
  function detectFileType(fileName) {
    if (!fileName || typeof fileName !== 'string') {
      return 'unknown';
    }
    const ext = fileName.toLowerCase().match(/\.(?:bedgraph|bdg)\.gz$/)?.[0] || getExtension(fileName);
    if (!ext) {
      return 'text';
    }
    for (const [type, config] of Object.entries(FILE_TYPES)) {
      if (config.extensions.includes(ext)) {
        return type;
      }
    }
    return 'unknown';
  }

  /** Escape a value for safe interpolation into HTML markup/attributes. */
  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, ch => {
      switch (ch) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        case "'":
          return '&#39;';
        default:
          return ch;
      }
    });
  }

  /** Escape a string so it can be embedded in a RegExp literally. */
  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Escape a value for use inside a single-quoted JavaScript string literal.
   * Needed when building inline event-handler attributes; combine with
   * escapeHtml for the attribute layer.
   */
  function escapeJsString(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n');
  }

  /**
   * Format a byte count. Guards against non-numeric/negative input and clamps
   * the unit index so TB+ sizes no longer render as "12.3 undefined".
   */
  function formatFileSize(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const i = Math.min(Math.floor(Math.log(value) / Math.log(1024)), sizes.length - 1);
    return Math.round((value / Math.pow(1024, i)) * 10) / 10 + ' ' + sizes[i];
  }

  /** Format a date-ish value; invalid/empty input renders as '—'. */
  function formatDate(dateInput) {
    if (!dateInput) return '—';
    const date = new Date(dateInput);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString();
  }

  /**
   * Return the parent directory of a path, accepting both '/' and '\'
   * separators (renderer code cannot rely on Node's path module).
   */
  function getParentPath(filePath) {
    if (!filePath || typeof filePath !== 'string') return '';
    const trimmed = filePath.replace(/[/\\]+$/, '');
    const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
    if (idx < 0) return '';
    if (idx === 0) return trimmed.slice(0, 1); // filesystem root '/'
    return trimmed.slice(0, idx);
  }

  /** Return the final component of a path, separator-agnostic. */
  function getBaseName(filePath) {
    if (!filePath || typeof filePath !== 'string') return '';
    const trimmed = filePath.replace(/[/\\]+$/, '');
    const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
    return idx < 0 ? trimmed : trimmed.slice(idx + 1);
  }

  /**
   * Join path segments with the separator already used by the first absolute
   * segment ('\' when present, otherwise '/'). Collapses duplicate separators
   * at the joins and strips meaningless trailing separators.
   */
  function joinPath(...segments) {
    const parts = segments.filter(p => p !== null && p !== undefined && p !== '');
    if (parts.length === 0) return '';

    const separator = String(parts[0]).indexOf('\\') !== -1 ? '\\' : '/';
    const rootMatch = String(parts[0]).match(/^([/\\]+)/);
    const first = String(parts[0]).replace(/[/\\]+$/, '') || (rootMatch ? rootMatch[1][0] : '');
    const rest = parts.slice(1).map(p => String(p).replace(/^[/\\]+|[/\\]+$/g, ''));

    return [first, ...rest]
      .filter(p => p !== '')
      .join(separator)
      .replace(/[/\\]{2,}/g, separator);
  }

  /**
   * Detect the on-disk project format from the file name and/or content.
   * Unified replacement for the two divergent sniffers that lived in
   * ProjectManager (content-based) and ProjectManagerWindow (name-based).
   * Returns 'xml' or 'json'.
   */
  function detectProjectFormat(fileName, content) {
    const name = (fileName || '').toLowerCase();
    if (name.endsWith('.gai') || name.endsWith('.xml')) return 'xml';
    if (name.endsWith('.json') || name.endsWith('.genomeproj')) return 'json';
    if (typeof content === 'string') {
      const trimmed = content.trimStart();
      if (trimmed.startsWith('<?xml') || content.includes('<GenomeExplorerProject')) return 'xml';
      if (trimmed.startsWith('{')) return 'json';
    }
    // Default to the current canonical format.
    return 'xml';
  }

  /**
   * Find the mate file of a paired-end read file. The candidate mate name is
   * derived by literal token replacement (no dynamic RegExp construction,
   * which previously escaped the alternation into a literal and never
   * matched) and checked against the provided set of lowercase names.
   *
   * @param {string} fileName name of the read file (e.g. "sample_R1.fastq")
   * @param {Set<string>} lowerCaseNames lowercase names of all candidate files
   * @returns {string|null} the matching mate name (original casing) or null
   */
  function findPairedReadName(fileName, lowerCaseNames) {
    if (!fileName || !(lowerCaseNames instanceof Set)) return null;
    for (const [forward, reverse] of PAIRED_READ_TOKENS) {
      let candidate = null;
      if (fileName.includes(forward)) {
        candidate = fileName.replace(forward, reverse);
      } else if (fileName.includes(reverse)) {
        candidate = fileName.replace(reverse, forward);
      }
      if (candidate && candidate !== fileName && lowerCaseNames.has(candidate.toLowerCase())) {
        return candidate;
      }
    }
    return null;
  }

  /** Deep clone with structuredClone and a JSON fallback. */
  function deepClone(value) {
    if (typeof structuredClone === 'function') {
      return structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value));
  }

  // Rebase only members proven to belong to the original directory. Older
  // scans stored both a relative path and an absolute cache of that same path.
  function relocateMembers(project, previousRoot) {
    if (!previousRoot || !project.dataFolderPath || previousRoot === project.dataFolderPath) return;
    const root = previousRoot.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    for (const file of project.files) {
      if (!file?.path || file.locationKind === 'external') continue;
      const stored = file.path.replace(/\\/g, '/');
      const internal = file.locationKind === 'internal';
      const relative = internal && stored.startsWith(root) ? stored.slice(root.length) : stored;
      if (
        !relative ||
        /^(?:\/|[A-Za-z]:)/.test(relative) ||
        relative.split('/').some(part => !part || part === '.' || part === '..')
      ) {
        continue;
      }
      if (!internal && file.absolutePath?.replace(/\\/g, '/') !== root + relative) continue;
      file.path = relative;
      file.absolutePath = joinPath(project.dataFolderPath, ...relative.split('/'));
      file.locationKind = 'internal';
    }
  }

  /** Generate a collision-resistant id (replaces deprecated `substr` usage). */
  function generateId(prefix) {
    return `${prefix || 'id'}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  /**
   * Normalize a freshly loaded/restored project object so downstream code can
   * rely on the presence of the standard containers and metadata fields.
   * Older JSON project files frequently lack `metadata`, `settings`, etc.
   */
  function normalizeProject(project) {
    if (!project || typeof project !== 'object') return project;
    if (!Array.isArray(project.files)) project.files = [];
    if (!Array.isArray(project.folders)) project.folders = [];
    if (!Array.isArray(project.history)) project.history = [];
    if (project.primers !== undefined && !Array.isArray(project.primers)) project.primers = [];
    if (project.primerPairs !== undefined && !Array.isArray(project.primerPairs)) project.primerPairs = [];
    if (project.strains !== undefined && !Array.isArray(project.strains)) project.strains = [];
    if (project.constructs !== undefined && !Array.isArray(project.constructs)) project.constructs = [];
    if (project.samples !== undefined && !Array.isArray(project.samples)) project.samples = [];
    if (!project.settings || typeof project.settings !== 'object') {
      project.settings = { fileFilters: [], customAnnotations: [] };
    }
    if (!project.metadata || typeof project.metadata !== 'object') {
      project.metadata = {};
    }
    if (typeof project.metadata.totalFiles !== 'number') project.metadata.totalFiles = project.files.length;
    if (typeof project.metadata.totalSize !== 'number') {
      project.metadata.totalSize = project.files.reduce((sum, f) => sum + (Number(f && f.size) || 0), 0);
    }
    if (!project.metadata.lastOpened) project.metadata.lastOpened = new Date().toISOString();
    return project;
  }

  return {
    DEFAULT_PROJECT_FOLDERS,
    EXTRA_TEMPLATE_FOLDERS,
    PROJECT_TEMPLATES,
    FOLDER_ICON_META,
    getCanonicalFolderKey,
    getFolderDisplayName,
    getFolderIconMeta,
    createStandardFolders,
    getProjectTemplate,
    createTemplateFolders,
    missingStandardFolders,
    isExplicitCategoryFolder,
    FILE_TYPES,
    getFileIconMeta,
    PAIRED_READ_TOKENS,
    getExtension,
    detectFileType,
    escapeHtml,
    escapeRegExp,
    escapeJsString,
    formatFileSize,
    formatDate,
    getParentPath,
    getBaseName,
    joinPath,
    detectProjectFormat,
    findPairedReadName,
    deepClone,
    generateId,
    normalizeProject,
    relocateMembers,
  };
});
