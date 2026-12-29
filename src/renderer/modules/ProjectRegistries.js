'use strict';

/**
 * ProjectRegistries - Structured, non-folder project-level registries for
 * molecular biology and microbiology workflows:
 *   1. Primers & Primer Pairs (project.primers, project.primerPairs)
 *   2. Strains & Cell Lines (project.strains)
 *   3. Constructs & Cloning Lineage (project.constructs)
 *   4. Samples & Isolates (project.samples)
 *
 * Persisted inside the project catalog / .prj.GAI manifest via
 * `manager.persistProjectEdit(...)`, never as loose files in folders.
 */
class ProjectRegistries {
  static PRIMER_PURPOSES = ['PCR', 'Sequencing', 'Cloning', 'qPCR', 'gRNA', 'Probe', 'Mutagenesis', 'Other'];
  static ORDER_STATUSES = ['Designed', 'Ordered', 'In Stock', 'Depleted'];
  static STRAIN_STATUSES = ['Active', 'Glycerol Stock', 'Archived', 'Discarded'];
  static ASSEMBLY_METHODS = [
    'Gibson',
    'Golden Gate',
    'Restriction-Ligation',
    'PCR / IVA',
    'CRISPR / HR',
    'Site-Directed Mutagenesis',
    'De Novo Synthesis',
    'Other',
  ];
  static VERIFICATION_STATUSES = [
    'Planned',
    'In Progress',
    'Colony PCR',
    'Digestion',
    'Sanger Verified',
    'Whole-Plasmid Verified',
    'Failed',
  ];
  static SAMPLE_TYPES = [
    'Isolate',
    'Culture',
    'Sequencing Library',
    'Assay Sample',
    'Tissue',
    'Environmental',
    'Other',
  ];

  static normalizeSequence(raw) {
    if (typeof raw !== 'string') return '';
    return raw.toUpperCase().replace(/[^ACGTURYSWKMBDHVN]/g, '');
  }

  static computeOligoMetrics(sequence) {
    const seq = ProjectRegistries.normalizeSequence(sequence);
    const length = seq.length;
    if (!length) return { length: 0, gc: 0, tm: 0 };
    let a = 0;
    let t = 0;
    let g = 0;
    let c = 0;
    for (const ch of seq) {
      if (ch === 'A') a++;
      else if (ch === 'T' || ch === 'U') t++;
      else if (ch === 'G') g++;
      else if (ch === 'C') c++;
    }
    const gc = Math.round(((g + c) / length) * 1000) / 10;
    // Standard Wallace rule for < 14 nt, salt-adjusted Marmur-Doty for >= 14 nt
    const tmRaw = length < 14 ? 2 * (a + t) + 4 * (g + c) : 64.9 + (41 * (g + c - 16.4)) / length;
    const tm = Math.round(tmRaw * 10) / 10;
    return { length, gc, tm };
  }

  static parseCsvLine(line) {
    const out = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',' || ch === '\t') {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  }

  static escapeCsvField(value) {
    const text = String(value ?? '');
    return /[,"\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  static normalizeTags(raw) {
    if (Array.isArray(raw)) {
      return [...new Set(raw.map(item => String(item ?? '').trim()).filter(Boolean))];
    }
    if (typeof raw === 'string') {
      return [
        ...new Set(
          raw
            .split(/[,;]+/)
            .map(item => item.trim())
            .filter(Boolean)
        ),
      ];
    }
    return [];
  }

  static normalizeIdList(raw) {
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map(item => (typeof item === 'string' ? item.trim() : '')).filter(Boolean))];
  }

  static normalizePrimer(raw, existing = null) {
    const now = new Date().toISOString();
    const name = String(raw?.name ?? existing?.name ?? '').trim();
    const sequence = ProjectRegistries.normalizeSequence(
      raw?.sequence ?? raw?.primerSequence ?? raw?.oligoSequence ?? existing?.sequence ?? ''
    );
    if (!name) throw new Error('Primer name is required.');
    if (!sequence) throw new Error('Primer sequence is required.');
    const fivePrimeTail = ProjectRegistries.normalizeSequence(raw?.fivePrimeTail ?? existing?.fivePrimeTail ?? '');
    const metrics = ProjectRegistries.computeOligoMetrics(sequence);
    const modification = String(raw?.modification ?? existing?.modification ?? '').trim();
    const fivePrimePhosphate = Boolean(
      raw?.fivePrimePhosphate ??
        existing?.fivePrimePhosphate ??
        /(?:^|[\s,;])5['’]?-?phos/i.test(modification)
    );
    const purpose = ProjectRegistries.PRIMER_PURPOSES.includes(raw?.purpose)
      ? raw.purpose
      : ProjectRegistries.PRIMER_PURPOSES.includes(existing?.purpose)
        ? existing.purpose
        : 'PCR';
    const orderStatus = ProjectRegistries.ORDER_STATUSES.includes(raw?.orderStatus)
      ? raw.orderStatus
      : ProjectRegistries.ORDER_STATUSES.includes(existing?.orderStatus)
        ? existing.orderStatus
        : 'Designed';
    return {
      id: existing?.id || (typeof raw?.id === 'string' && raw.id.trim()) || `primer_${crypto.randomUUID().slice(0, 12)}`,
      name,
      sequence,
      purpose,
      fivePrimeTail,
      modification,
      fivePrimePhosphate,
      length: metrics.length,
      gc: metrics.gc,
      tm: Number.isFinite(Number(raw?.tm)) && Number(raw.tm) > 0 ? Number(raw.tm) : metrics.tm,
      stockLocation: String(raw?.stockLocation ?? existing?.stockLocation ?? '').trim(),
      vendor: String(raw?.vendor ?? existing?.vendor ?? '').trim(),
      orderStatus,
      tags: ProjectRegistries.normalizeTags(raw?.tags ?? existing?.tags ?? []),
      color: String(raw?.color ?? existing?.color ?? '#a21caf').trim() || '#a21caf',
      notes: String(raw?.notes ?? raw?.description ?? existing?.notes ?? '').trim(),
      createdAt: existing?.createdAt || raw?.createdAt || now,
      updatedAt: now,
    };
  }

  static normalizePrimerPair(raw, primers, existing = null) {
    const now = new Date().toISOString();
    const name = String(raw?.name ?? existing?.name ?? '').trim();
    const forwardPrimerId = String(raw?.forwardPrimerId ?? existing?.forwardPrimerId ?? '').trim();
    const reversePrimerId = String(raw?.reversePrimerId ?? existing?.reversePrimerId ?? '').trim();
    if (!name) throw new Error('Primer pair name is required.');
    if (!forwardPrimerId || !reversePrimerId) throw new Error('Both forward and reverse primers are required.');
    if (forwardPrimerId === reversePrimerId) throw new Error('Forward and reverse primers must be distinct.');
    const ids = new Set((primers || []).map(p => p.id));
    if (!ids.has(forwardPrimerId) || !ids.has(reversePrimerId)) {
      throw new Error('Unknown primer reference in primer pair.');
    }
    const rawBp = raw?.expectedAmpliconBp ?? existing?.expectedAmpliconBp;
    const parsedBp = rawBp === '' || rawBp === null || rawBp === undefined ? null : Number.parseInt(rawBp, 10);
    return {
      id: existing?.id || (typeof raw?.id === 'string' && raw.id.trim()) || `pair_${crypto.randomUUID().slice(0, 12)}`,
      name,
      forwardPrimerId,
      reversePrimerId,
      targetName: String(raw?.targetName ?? existing?.targetName ?? '').trim(),
      expectedAmpliconBp: Number.isFinite(parsedBp) && parsedBp > 0 ? parsedBp : null,
      purpose: ProjectRegistries.PRIMER_PURPOSES.includes(raw?.purpose)
        ? raw.purpose
        : ProjectRegistries.PRIMER_PURPOSES.includes(existing?.purpose)
          ? existing.purpose
          : 'PCR',
      notes: String(raw?.notes ?? existing?.notes ?? '').trim(),
      createdAt: existing?.createdAt || raw?.createdAt || now,
      updatedAt: now,
    };
  }

  static normalizeStrain(raw, project, existing = null) {
    const now = new Date().toISOString();
    const name = String(raw?.name ?? existing?.name ?? '').trim();
    if (!name) throw new Error('Strain name is required.');
    const id = existing?.id || (typeof raw?.id === 'string' && raw.id.trim()) || `strain_${crypto.randomUUID().slice(0, 12)}`;
    const parentStrainId = String(raw?.parentStrainId ?? existing?.parentStrainId ?? '').trim();
    if (parentStrainId) {
      if (parentStrainId === id) throw new Error('A strain cannot be its own parent.');
      const strainIds = new Set((project?.strains || []).map(s => s.id));
      if (!strainIds.has(parentStrainId)) throw new Error('Unknown parentStrainId.');
    }
    const fileIds = new Set((project?.files || []).map(f => f.id));
    const plasmidFileIds = ProjectRegistries.normalizeIdList(raw?.plasmidFileIds ?? existing?.plasmidFileIds);
    if (raw?.plasmidFileIds !== undefined && plasmidFileIds.some(fid => !fileIds.has(fid))) {
      throw new Error('Unknown plasmidFileId reference.');
    }
    const status = ProjectRegistries.STRAIN_STATUSES.includes(raw?.status)
      ? raw.status
      : ProjectRegistries.STRAIN_STATUSES.includes(existing?.status)
        ? existing.status
        : 'Active';
    return {
      id,
      name,
      organism: String(raw?.organism ?? existing?.organism ?? '').trim(),
      genotype: String(raw?.genotype ?? existing?.genotype ?? '').trim(),
      resistanceMarkers: ProjectRegistries.normalizeTags(raw?.resistanceMarkers ?? existing?.resistanceMarkers ?? []),
      parentStrainId,
      plasmidFileIds,
      plasmidNotes: String(raw?.plasmidNotes ?? existing?.plasmidNotes ?? '').trim(),
      stockLocation: String(raw?.stockLocation ?? existing?.stockLocation ?? '').trim(),
      storedDate: String(raw?.storedDate ?? existing?.storedDate ?? '').trim(),
      status,
      notes: String(raw?.notes ?? existing?.notes ?? '').trim(),
      createdAt: existing?.createdAt || raw?.createdAt || now,
      updatedAt: now,
    };
  }

  static normalizeConstruct(raw, project, existing = null) {
    const now = new Date().toISOString();
    const name = String(raw?.name ?? existing?.name ?? '').trim();
    if (!name) throw new Error('Construct name is required.');
    const fileIds = new Set((project?.files || []).map(f => f.id));
    const primerSet = new Set((project?.primers || []).map(p => p.id));
    const pairSet = new Set((project?.primerPairs || []).map(p => p.id));
    const strainSet = new Set((project?.strains || []).map(s => s.id));

    const plasmidFileId = String(raw?.plasmidFileId ?? existing?.plasmidFileId ?? '').trim();
    const backboneFileId = String(raw?.backboneFileId ?? existing?.backboneFileId ?? '').trim();
    const strainId = String(raw?.strainId ?? existing?.strainId ?? '').trim();
    const primerIds = ProjectRegistries.normalizeIdList(raw?.primerIds ?? existing?.primerIds);
    const primerPairIds = ProjectRegistries.normalizeIdList(raw?.primerPairIds ?? existing?.primerPairIds);
    const verificationFileIds = ProjectRegistries.normalizeIdList(
      raw?.verificationFileIds ?? existing?.verificationFileIds
    );

    if (raw?.plasmidFileId !== undefined && plasmidFileId && !fileIds.has(plasmidFileId)) {
      throw new Error('Unknown plasmidFileId reference.');
    }
    if (raw?.backboneFileId !== undefined && backboneFileId && !fileIds.has(backboneFileId)) {
      throw new Error('Unknown backboneFileId reference.');
    }
    if (raw?.strainId !== undefined && strainId && !strainSet.has(strainId)) {
      throw new Error('Unknown strainId reference.');
    }
    if (raw?.primerIds !== undefined && primerIds.some(pid => !primerSet.has(pid))) {
      throw new Error('Unknown primerId reference.');
    }
    if (raw?.primerPairIds !== undefined && primerPairIds.some(pid => !pairSet.has(pid))) {
      throw new Error('Unknown primerPairId reference.');
    }
    if (raw?.verificationFileIds !== undefined && verificationFileIds.some(fid => !fileIds.has(fid))) {
      throw new Error('Unknown verificationFileId reference.');
    }

    const assemblyMethod = ProjectRegistries.ASSEMBLY_METHODS.includes(raw?.assemblyMethod)
      ? raw.assemblyMethod
      : ProjectRegistries.ASSEMBLY_METHODS.includes(existing?.assemblyMethod)
        ? existing.assemblyMethod
        : 'Gibson';
    const verificationStatus = ProjectRegistries.VERIFICATION_STATUSES.includes(raw?.verificationStatus)
      ? raw.verificationStatus
      : ProjectRegistries.VERIFICATION_STATUSES.includes(existing?.verificationStatus)
        ? existing.verificationStatus
        : 'Planned';

    return {
      id: existing?.id || (typeof raw?.id === 'string' && raw.id.trim()) || `construct_${crypto.randomUUID().slice(0, 12)}`,
      name,
      plasmidFileId,
      backboneFileId,
      backboneName: String(raw?.backboneName ?? existing?.backboneName ?? '').trim(),
      assemblyMethod,
      insertDescription: String(raw?.insertDescription ?? existing?.insertDescription ?? '').trim(),
      primerIds,
      primerPairIds,
      strainId,
      verificationStatus,
      verificationFileIds,
      notes: String(raw?.notes ?? existing?.notes ?? '').trim(),
      createdAt: existing?.createdAt || raw?.createdAt || now,
      updatedAt: now,
    };
  }

  static normalizeSample(raw, project, existing = null) {
    const now = new Date().toISOString();
    const name = String(raw?.name ?? existing?.name ?? '').trim();
    if (!name) throw new Error('Sample name is required.');
    const fileIds = new Set((project?.files || []).map(f => f.id));
    const strainSet = new Set((project?.strains || []).map(s => s.id));
    const strainId = String(raw?.strainId ?? existing?.strainId ?? '').trim();
    const linkedFiles = ProjectRegistries.normalizeIdList(raw?.fileIds ?? existing?.fileIds);

    if (raw?.strainId !== undefined && strainId && !strainSet.has(strainId)) {
      throw new Error('Unknown strainId reference.');
    }
    if (raw?.fileIds !== undefined && linkedFiles.some(fid => !fileIds.has(fid))) {
      throw new Error('Unknown fileId reference.');
    }
    const sampleType = ProjectRegistries.SAMPLE_TYPES.includes(raw?.sampleType)
      ? raw.sampleType
      : ProjectRegistries.SAMPLE_TYPES.includes(existing?.sampleType)
        ? existing.sampleType
        : 'Isolate';
    return {
      id: existing?.id || (typeof raw?.id === 'string' && raw.id.trim()) || `sample_${crypto.randomUUID().slice(0, 12)}`,
      name,
      sampleType,
      strainId,
      organism: String(raw?.organism ?? existing?.organism ?? '').trim(),
      condition: String(raw?.condition ?? existing?.condition ?? '').trim(),
      replicate: String(raw?.replicate ?? existing?.replicate ?? '').trim(),
      collectionDate: String(raw?.collectionDate ?? existing?.collectionDate ?? '').trim(),
      timepoint: String(raw?.timepoint ?? existing?.timepoint ?? '').trim(),
      fileIds: linkedFiles,
      notes: String(raw?.notes ?? existing?.notes ?? '').trim(),
      createdAt: existing?.createdAt || raw?.createdAt || now,
      updatedAt: now,
    };
  }

  static exportPrimersCSV(primers = []) {
    const header = [
      'Name',
      'Sequence',
      'Purpose',
      '5PrimeTail',
      'Modification',
      'Length',
      'GC%',
      'Tm',
      'StockLocation',
      'Vendor',
      'OrderStatus',
      'Tags',
      'Notes',
    ].join(',');
    const rows = primers.map(p =>
      [
        p.name,
        p.sequence,
        p.purpose || 'PCR',
        p.fivePrimeTail || '',
        p.modification || '',
        p.length ?? ProjectRegistries.computeOligoMetrics(p.sequence).length,
        p.gc ?? ProjectRegistries.computeOligoMetrics(p.sequence).gc,
        p.tm ?? ProjectRegistries.computeOligoMetrics(p.sequence).tm,
        p.stockLocation || '',
        p.vendor || '',
        p.orderStatus || 'Designed',
        (p.tags || []).join(';'),
        p.notes || '',
      ]
        .map(ProjectRegistries.escapeCsvField)
        .join(',')
    );
    return [header, ...rows].join('\n');
  }

  static exportPrimersFASTA(primers = []) {
    return primers
      .map(p => {
        const meta = [p.purpose, p.tm ? `Tm=${p.tm}C` : '', p.stockLocation, p.notes].filter(Boolean).join(' | ');
        return `>${p.name}${meta ? ' ' + meta : ''}\n${p.sequence}`;
      })
      .join('\n');
  }

  static importPrimersText(text) {
    if (typeof text !== 'string' || !text.trim()) return [];
    const trimmed = text.trim();
    const imported = [];
    if (trimmed.startsWith('>')) {
      let currentName = '';
      let currentNotes = '';
      let seqLines = [];
      const flush = () => {
        if (!currentName || !seqLines.length) return;
        const seq = ProjectRegistries.normalizeSequence(seqLines.join(''));
        if (seq) imported.push(ProjectRegistries.normalizePrimer({ name: currentName, sequence: seq, notes: currentNotes }));
      };
      for (const rawLine of trimmed.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('>')) {
          flush();
          const header = line.slice(1).trim();
          const space = header.search(/\s/);
          currentName = space === -1 ? header : header.slice(0, space);
          currentNotes = space === -1 ? '' : header.slice(space + 1).trim();
          seqLines = [];
        } else {
          seqLines.push(line);
        }
      }
      flush();
      return imported;
    }

    const lines = trimmed.split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) return [];
    const firstCols = ProjectRegistries.parseCsvLine(lines[0]).map(c => c.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const hasHeader = firstCols.some(c => ['name', 'oligo', 'oligoname', 'primer', 'primername', 'sequence', 'seq'].includes(c));
    const colIndex = candidates => firstCols.findIndex(c => candidates.includes(c));
    const idx = hasHeader
      ? {
          name: colIndex(['name', 'oligo', 'oligoname', 'primer', 'primername', 'id']),
          sequence: colIndex(['sequence', 'seq', 'oligosequence', 'primersequence']),
          purpose: colIndex(['purpose', 'type', 'application']),
          fivePrimeTail: colIndex(['5primetail', 'fiveprimetail', 'tail', 'overhang']),
          modification: colIndex(['modification', 'mod', 'modifications']),
          stockLocation: colIndex(['stocklocation', 'location', 'box', 'well', 'tube']),
          vendor: colIndex(['vendor', 'supplier']),
          orderStatus: colIndex(['orderstatus', 'status']),
          tags: colIndex(['tags', 'tag']),
          notes: colIndex(['notes', 'note', 'description', 'comment']),
        }
      : { name: 0, sequence: 1, purpose: 2, fivePrimeTail: -1, modification: -1, stockLocation: -1, vendor: -1, orderStatus: -1, tags: -1, notes: 3 };

    const startRow = hasHeader ? 1 : 0;
    for (let i = startRow; i < lines.length; i++) {
      const cols = ProjectRegistries.parseCsvLine(lines[i]);
      const name = idx.name >= 0 ? cols[idx.name] : '';
      const sequence = idx.sequence >= 0 ? cols[idx.sequence] : '';
      if (!name || !ProjectRegistries.normalizeSequence(sequence)) continue;
      imported.push(
        ProjectRegistries.normalizePrimer({
          name,
          sequence,
          purpose: idx.purpose >= 0 ? cols[idx.purpose] : undefined,
          fivePrimeTail: idx.fivePrimeTail >= 0 ? cols[idx.fivePrimeTail] : undefined,
          modification: idx.modification >= 0 ? cols[idx.modification] : undefined,
          stockLocation: idx.stockLocation >= 0 ? cols[idx.stockLocation] : undefined,
          vendor: idx.vendor >= 0 ? cols[idx.vendor] : undefined,
          orderStatus: idx.orderStatus >= 0 ? cols[idx.orderStatus] : undefined,
          tags: idx.tags >= 0 ? cols[idx.tags] : undefined,
          notes: idx.notes >= 0 ? cols[idx.notes] : undefined,
        })
      );
    }
    return imported;
  }

  constructor(manager) {
    this.manager = manager;
    this.activeTab = 'primers';
    this.saving = false;
    this.dirty = false;
    this.project = null;
    if (typeof document !== 'undefined') {
      this.dialog = document.createElement('dialog');
      this.dialog.className = 'modal-content registry-dialog';
      this.dialog.setAttribute('aria-labelledby', 'registryDialogTitle');
      document.body.append(this.dialog);
      this.dialog.oncancel = event => {
        if (this.dialog.inert || (this.dirty && !window.confirm(this.copy('Discard unsaved changes?')))) {
          event.preventDefault();
        }
      };
    }
  }

  copy(text) {
    return (typeof window !== 'undefined' && window.i18nManager?.copy(text)) || text;
  }

  close() {
    if (this.dialog?.open) this.dialog.close();
    this.project = null;
    this.dirty = false;
  }

  persistCollection(project, key, updated, message) {
    return this.persistChanges(project, { [key]: updated }, message);
  }

  async persistChanges(project, changes, message) {
    if (this.saving || this.manager.currentProject !== project) {
      throw new Error(this.copy('Reopen the registry to refresh.'));
    }
    // Publish all related collections together so the catalog and manifest
    // never receive an intermediate snapshot containing dangling references.
    const previous = new Map(Object.keys(changes).map(key => [key, project[key]]));
    this.saving = true;
    try {
      Object.assign(project, changes);
      const ok = await this.manager.persistProjectEdit(this.copy(message), project);
      if (ok === false) throw new Error(this.copy('Could not save registry changes.'));
    } catch (error) {
      for (const [key, value] of previous) {
        if (project[key] !== changes[key]) continue;
        if (value === undefined) delete project[key];
        else project[key] = value;
      }
      this.manager.resources?.refresh(project);
      throw error;
    } finally {
      this.saving = false;
      if (this.manager.currentProject === project) this.updateTreeCounts(project);
    }
  }

  // Only live links change. Experiment versions keep their reference snapshots.
  async removePrimerLinks(project, primerId, pairIds, message) {
    const changes = {};
    if (primerId) changes.primers = project.primers.filter(item => item.id !== primerId);
    if (pairIds.size) changes.primerPairs = project.primerPairs.filter(item => !pairIds.has(item.id));
    if (project.constructs?.length) {
      changes.constructs = project.constructs.map(item => {
        const update = {};
        if (primerId && item.primerIds?.includes(primerId)) {
          update.primerIds = item.primerIds.filter(id => id !== primerId);
        }
        if (item.primerPairIds?.some(id => pairIds.has(id))) {
          update.primerPairIds = item.primerPairIds.filter(id => !pairIds.has(id));
        }
        return Object.keys(update).length ? { ...item, ...update, updatedAt: new Date().toISOString() } : item;
      });
    }
    await this.persistChanges(project, changes, message);
  }

  updateTreeCounts(project = this.manager?.currentProject) {
    if (typeof document === 'undefined') return;
    const primersCount = document.getElementById('projectPrimersCount');
    if (primersCount) {
      const n = Array.isArray(project?.primers) ? project.primers.length : 0;
      primersCount.textContent = String(n);
    }
    const registriesCount = document.getElementById('projectLabRegistriesCount');
    if (registriesCount) {
      const n =
        (Array.isArray(project?.strains) ? project.strains.length : 0) +
        (Array.isArray(project?.constructs) ? project.constructs.length : 0) +
        (Array.isArray(project?.samples) ? project.samples.length : 0);
      registriesCount.textContent = String(n);
    }
  }

  // --- AI / programmatic action handler ------------------------------------

  async handleAction(input, page) {
    const project = this.manager.currentProject;
    if (!project || (input.projectId && project.id !== input.projectId) || this.saving) {
      throw new Error('Check the active project and retry.');
    }
    const query = String(input.query || '').trim().toLowerCase();
    const matchText = parts => !query || parts.filter(Boolean).join(' ').toLowerCase().includes(query);

    // Filter only fields that the caller may see, including for empty-result counts.
    const list = (records, fields, detailFields) => {
      const details = input.includeDetails === true;
      const visible = details ? [...fields, ...detailFields] : fields;
      const items = (records || []).filter(item =>
        matchText(visible.map(key => details || typeof item[key] === 'string' ? item[key] : null))
      );
      const result = page(items, input);
      if (!details) {
        result.items = result.items.map(item =>
          Object.fromEntries(fields.filter(key => typeof item[key] === 'string').map(key => [key, item[key]]))
        );
      }
      return { ...result, includeDetails: details };
    };

    switch (input.action) {
      case 'list_primers':
        return list(project.primers, ['id', 'name', 'purpose', 'orderStatus'], ['sequence', 'stockLocation', 'vendor', 'notes', 'tags']);
      case 'save_primer': {
        const current = project.primers || [];
        const existing = input.primerId ? current.find(p => p.id === input.primerId) : null;
        if (input.primerId && !existing) throw new Error('Unknown primerId.');
        const normalized = ProjectRegistries.normalizePrimer(
          {
            id: input.primerId,
            name: input.name,
            sequence: input.sequence,
            purpose: input.purpose,
            fivePrimeTail: input.fivePrimeTail,
            modification: input.modification,
            stockLocation: input.stockLocation,
            vendor: input.vendor,
            orderStatus: input.orderStatus,
            tags: input.tags,
            notes: input.notes ?? input.description,
          },
          existing
        );
        const updated = existing
          ? current.map(p => (p.id === existing.id ? normalized : p))
          : [...current, normalized];
        await this.persistCollection(project, 'primers', updated, 'Project primer saved');
        return { primer: normalized, saved: true };
      }
      case 'delete_primer': {
        const current = project.primers || [];
        if (!input.primerId || !current.some(p => p.id === input.primerId)) {
          throw new Error('Unknown primerId.');
        }
        const pairIds = new Set(
          (project.primerPairs || [])
            .filter(pair => pair.forwardPrimerId === input.primerId || pair.reversePrimerId === input.primerId)
            .map(pair => pair.id)
        );
        await this.removePrimerLinks(project, input.primerId, pairIds, 'Project primer deleted');
        return { deletedPrimerId: input.primerId, deleted: true };
      }

      case 'list_primer_pairs':
        return list(project.primerPairs, ['id', 'name', 'purpose'], ['targetName', 'notes']);
      case 'save_primer_pair': {
        const current = project.primerPairs || [];
        const existing = input.primerPairId ? current.find(p => p.id === input.primerPairId) : null;
        if (input.primerPairId && !existing) throw new Error('Unknown primerPairId.');
        const normalized = ProjectRegistries.normalizePrimerPair(
          {
            id: input.primerPairId,
            name: input.name,
            forwardPrimerId: input.forwardPrimerId,
            reversePrimerId: input.reversePrimerId,
            targetName: input.targetName,
            expectedAmpliconBp: input.expectedAmpliconBp,
            purpose: input.purpose,
            notes: input.notes ?? input.description,
          },
          project.primers || [],
          existing
        );
        const updated = existing
          ? current.map(p => (p.id === existing.id ? normalized : p))
          : [...current, normalized];
        await this.persistCollection(project, 'primerPairs', updated, 'Primer pair saved');
        return { primerPair: normalized, saved: true };
      }
      case 'delete_primer_pair': {
        const current = project.primerPairs || [];
        if (!input.primerPairId || !current.some(p => p.id === input.primerPairId)) {
          throw new Error('Unknown primerPairId.');
        }
        await this.removePrimerLinks(project, null, new Set([input.primerPairId]), 'Primer pair deleted');
        return { deletedPrimerPairId: input.primerPairId, deleted: true };
      }

      case 'list_strains':
        return list(project.strains, ['id', 'name', 'status'], ['organism', 'genotype', 'stockLocation', 'notes', 'resistanceMarkers']);
      case 'save_strain': {
        const current = project.strains || [];
        const existing = input.strainId ? current.find(s => s.id === input.strainId) : null;
        if (input.strainId && !existing) throw new Error('Unknown strainId.');
        const normalized = ProjectRegistries.normalizeStrain(
          {
            id: input.strainId,
            name: input.name,
            organism: input.organism,
            genotype: input.genotype,
            resistanceMarkers: input.resistanceMarkers,
            parentStrainId: input.parentStrainId,
            plasmidFileIds: input.plasmidFileIds,
            plasmidNotes: input.plasmidNotes,
            stockLocation: input.stockLocation,
            storedDate: input.storedDate,
            status: input.status,
            notes: input.notes ?? input.description,
          },
          project,
          existing
        );
        const updated = existing
          ? current.map(s => (s.id === existing.id ? normalized : s))
          : [...current, normalized];
        await this.persistCollection(project, 'strains', updated, 'Project strain saved');
        return { strain: normalized, saved: true };
      }
      case 'delete_strain': {
        const current = project.strains || [];
        if (!input.strainId || !current.some(s => s.id === input.strainId)) {
          throw new Error('Unknown strainId.');
        }
        const dependents = [
          ...current.filter(item => item.parentStrainId === input.strainId),
          ...(project.constructs || []).filter(item => item.strainId === input.strainId),
          ...(project.samples || []).filter(item => item.strainId === input.strainId),
        ];
        if (dependents.length) {
          throw new Error(`Strain is referenced by ${dependents.length} record(s). Unlink them before deleting.`);
        }
        const updated = current.filter(s => s.id !== input.strainId);
        await this.persistCollection(project, 'strains', updated, 'Project strain deleted');
        return { deletedStrainId: input.strainId, deleted: true };
      }

      case 'list_constructs':
        return list(project.constructs, ['id', 'name', 'assemblyMethod', 'verificationStatus'], ['backboneName', 'insertDescription', 'notes']);
      case 'save_construct': {
        const current = project.constructs || [];
        const existing = input.constructId ? current.find(c => c.id === input.constructId) : null;
        if (input.constructId && !existing) throw new Error('Unknown constructId.');
        const normalized = ProjectRegistries.normalizeConstruct(
          {
            id: input.constructId,
            name: input.name,
            plasmidFileId: input.plasmidFileId,
            backboneFileId: input.backboneFileId,
            backboneName: input.backboneName,
            assemblyMethod: input.assemblyMethod,
            insertDescription: input.insertDescription,
            primerIds: input.primerIds,
            primerPairIds: input.primerPairIds,
            strainId: input.strainId,
            verificationStatus: input.verificationStatus,
            verificationFileIds: input.verificationFileIds,
            notes: input.notes ?? input.description,
          },
          project,
          existing
        );
        const updated = existing
          ? current.map(c => (c.id === existing.id ? normalized : c))
          : [...current, normalized];
        await this.persistCollection(project, 'constructs', updated, 'Project construct saved');
        return { construct: normalized, saved: true };
      }
      case 'delete_construct': {
        const current = project.constructs || [];
        if (!input.constructId || !current.some(c => c.id === input.constructId)) {
          throw new Error('Unknown constructId.');
        }
        const updated = current.filter(c => c.id !== input.constructId);
        await this.persistCollection(project, 'constructs', updated, 'Project construct deleted');
        return { deletedConstructId: input.constructId, deleted: true };
      }

      case 'list_samples':
        return list(project.samples, ['id', 'name', 'sampleType'], ['organism', 'condition', 'replicate', 'timepoint', 'notes']);
      case 'save_sample': {
        const current = project.samples || [];
        const existing = input.sampleId ? current.find(s => s.id === input.sampleId) : null;
        if (input.sampleId && !existing) throw new Error('Unknown sampleId.');
        const normalized = ProjectRegistries.normalizeSample(
          {
            id: input.sampleId,
            name: input.name,
            sampleType: input.sampleType,
            strainId: input.strainId,
            organism: input.organism,
            condition: input.condition,
            replicate: input.replicate,
            collectionDate: input.collectionDate,
            timepoint: input.timepoint,
            fileIds: input.fileIds,
            notes: input.notes ?? input.description,
          },
          project,
          existing
        );
        const updated = existing
          ? current.map(s => (s.id === existing.id ? normalized : s))
          : [...current, normalized];
        await this.persistCollection(project, 'samples', updated, 'Project sample saved');
        return { sample: normalized, saved: true };
      }
      case 'delete_sample': {
        const current = project.samples || [];
        if (!input.sampleId || !current.some(s => s.id === input.sampleId)) {
          throw new Error('Unknown sampleId.');
        }
        const updated = current.filter(s => s.id !== input.sampleId);
        await this.persistCollection(project, 'samples', updated, 'Project sample deleted');
        return { deletedSampleId: input.sampleId, deleted: true };
      }

      default:
        throw new Error(`Unknown registry action: ${input.action}`);
    }
  }

  // --- Dialog UI -----------------------------------------------------------

  open(tab = 'primers', record = null, editing = false, subMode = null) {
    this.project = this.manager.currentProject;
    if (!this.project || !this.dialog) return;
    if (['primers', 'strains', 'constructs', 'samples'].includes(tab)) {
      this.activeTab = tab;
    }
    this.directEdit = editing;
    this.render(record, editing, subMode);
    if (!this.dialog.open) this.dialog.showModal();
  }

  render(editingRecord = null, isForm = false, subMode = null) {
    const project = this.project;
    const dialog = this.dialog;
    if (!project || !dialog) return;
    if (this.directEdit && !isForm) return this.close();
    this.dirty = false;
    dialog.replaceChildren();

    const el = (parent, tag, text = '') => {
      const node = document.createElement(tag);
      if (text !== '') node.textContent = text;
      parent.append(node);
      return node;
    };
    const btn = (parent, label, onclick, cls = 'btn') => {
      const node = el(parent, 'button', this.copy(label));
      node.type = 'button';
      node.className = cls;
      node.onclick = onclick;
      return node;
    };
    const leave = () => !this.dirty || window.confirm(this.copy('Discard unsaved changes?'));

    const header = el(dialog, 'header');
    header.className = 'modal-header';
    const titleEl = el(header, 'h3', this.copy(this.activeTab === 'primers' ? 'Primers' : 'Lab Registries'));
    titleEl.id = 'registryDialogTitle';
    btn(header, 'Close', () => {
      if (leave()) this.close();
    });

    // Tab bar
    const tabs = el(dialog, 'nav');
    tabs.className = 'registry-tabs';
    tabs.hidden = this.directEdit;
    tabs.setAttribute('role', 'tablist');
    const tabDefs = [
      { id: 'primers', label: 'Primers', count: (project.primers || []).length },
      { id: 'strains', label: 'Strains', count: (project.strains || []).length },
      { id: 'constructs', label: 'Constructs', count: (project.constructs || []).length },
      { id: 'samples', label: 'Samples', count: (project.samples || []).length },
    ];
    for (const tab of tabDefs) {
      const tabBtn = el(tabs, 'button', `${this.copy(tab.label)} (${tab.count})`);
      tabBtn.type = 'button';
      tabBtn.setAttribute('role', 'tab');
      tabBtn.setAttribute('aria-selected', String(this.activeTab === tab.id));
      tabBtn.className = this.activeTab === tab.id ? 'registry-tab active' : 'registry-tab';
      tabBtn.onclick = () => {
        if (!leave()) return;
        this.activeTab = tab.id;
        this.render(null, false);
      };
    }

    const body = el(dialog, 'div');
    body.className = 'modal-body';
    const status = el(dialog, 'div');
    status.setAttribute('role', 'alert');
    const footer = el(dialog, 'footer');
    footer.className = 'modal-footer';

    const run = async fn => {
      if (dialog.inert || this.project !== project || this.manager.currentProject !== project || !dialog.open) return;
      dialog.inert = true;
      status.textContent = '';
      try {
        await fn();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        dialog.inert = false;
      }
    };

    const field = (label, value = '', options = {}) => {
      const wrapper = el(body, 'label', this.copy(label));
      let input;
      if (options.choices) {
        input = el(wrapper, 'select');
        if (options.allowEmpty) {
          const emptyOpt = el(input, 'option', this.copy(options.emptyLabel || '— None —'));
          emptyOpt.value = '';
        }
        for (const choice of options.choices) {
          const val = typeof choice === 'string' ? choice : choice.value;
          const text = typeof choice === 'string' ? choice : choice.label;
          const opt = el(input, 'option', text);
          opt.value = val;
          if (val === value) opt.selected = true;
        }
      } else {
        input = el(wrapper, options.multi ? 'textarea' : 'input');
        input.value = value ?? '';
        if (options.placeholder) input.placeholder = this.copy(options.placeholder);
        if (options.type) input.type = options.type;
      }
      input.oninput = () => {
        this.dirty = true;
      };
      return input;
    };

    const multiSelect = (label, items, selectedIds = [], format = item => item.name) => {
      const group = el(body, 'fieldset');
      el(group, 'legend', this.copy(label));
      const rows = el(group, 'div');
      const selected = new Set(selectedIds || []);
      const boxes = [];
      for (const item of items || []) {
        const row = el(rows, 'label');
        const box = el(row, 'input');
        box.type = 'checkbox';
        box.checked = selected.has(item.id);
        box.onchange = () => {
          this.dirty = true;
        };
        row.append(format(item));
        boxes.push([box, item.id]);
      }
      if (!boxes.length) el(rows, 'small', this.copy('No items available in this project yet.'));
      return () => boxes.filter(([b]) => b.checked).map(([, id]) => id);
    };

    if (this.activeTab === 'primers') {
      if (isForm && subMode === 'pair') {
        this._renderPrimerPairForm({ project, editingRecord, body, footer, el, btn, field, leave, run });
      } else if (isForm) {
        this._renderPrimerForm({ project, editingRecord, body, footer, el, btn, field, leave, run });
      } else {
        this._renderPrimersList({ project, body, footer, el, btn, run });
      }
      return;
    }

    if (this.activeTab === 'strains') {
      if (isForm) {
        this._renderStrainForm({ project, editingRecord, body, footer, el, btn, field, multiSelect, leave, run });
      } else {
        this._renderStrainsList({ project, body, footer, el, btn, run });
      }
      return;
    }

    if (this.activeTab === 'constructs') {
      if (isForm) {
        this._renderConstructForm({ project, editingRecord, body, footer, el, btn, field, multiSelect, leave, run });
      } else {
        this._renderConstructsList({ project, body, footer, el, btn, run });
      }
      return;
    }

    if (this.activeTab === 'samples') {
      if (isForm) {
        this._renderSampleForm({ project, editingRecord, body, footer, el, btn, field, multiSelect, leave, run });
      } else {
        this._renderSamplesList({ project, body, footer, el, btn, run });
      }
    }
  }

  primerTransfers({ project, body, footer, el, btn, run }, onImport) {
    // Hidden file input for CSV/FASTA import
    const fileInput = el(body, 'input');
    fileInput.type = 'file';
    fileInput.accept = '.csv,.tsv,.fa,.fasta,.txt';
    fileInput.hidden = true;
    fileInput.onchange = () =>
      run(async () => {
        const file = fileInput.files[0];
        if (!file) return;
        fileInput.value = '';
        const text = await file.text();
        const imported = ProjectRegistries.importPrimersText(text);
        if (!imported.length) throw new Error(this.copy('No valid primers found in file.'));
        const existing = project.primers || [];
        const byName = new Map(existing.map(p => [p.name.toLowerCase(), p]));
        const merged = [...existing];
        for (const p of imported) {
          const prev = byName.get(p.name.toLowerCase());
          if (prev) {
            const idx = merged.indexOf(prev);
            merged[idx] = { ...p, id: prev.id, createdAt: prev.createdAt };
          } else {
            merged.push(p);
          }
        }
        await this.persistCollection(project, 'primers', merged, `Imported ${imported.length} primers`);
        onImport();
      });

    btn(footer, 'Import CSV / FASTA', () => fileInput.click());
    btn(footer, 'Export CSV', () =>
      run(async () => {
        const csv = ProjectRegistries.exportPrimersCSV(project.primers || []);
        await window.electronAPI?.saveFile(`${project.name || 'project'}-primers.csv`, csv);
      })
    );
    btn(footer, 'Export FASTA', () =>
      run(async () => {
        const fasta = ProjectRegistries.exportPrimersFASTA(project.primers || []);
        await window.electronAPI?.saveFile(`${project.name || 'project'}-primers.fasta`, fasta);
      })
    );
  }

  _renderPrimersList({ project, body, footer, el, btn, run }) {
    const search = el(body, 'input');
    search.type = 'search';
    search.placeholder = this.copy('Search primers by name, sequence, purpose, stock location...');
    const list = el(body, 'section');
    const pairsSection = el(body, 'section');

    const renderItems = () => {
      list.replaceChildren();
      const q = search.value.trim().toLowerCase();
      const primers = (project.primers || []).filter(p =>
        !q || [p.name, p.sequence, p.purpose, p.stockLocation, p.vendor, p.notes, ...(p.tags || [])].join(' ').toLowerCase().includes(q)
      );
      if (!primers.length) {
        el(list, 'p', this.copy('No primers in this project yet.'));
      } else {
        for (const p of primers) {
          const row = btn(list, '', () => this.render(p, true), 'btn registry-row');
          const title = el(row, 'strong', p.name);
          title.className = 'registry-row-title';
          const meta = [
            p.purpose,
            `${p.length || p.sequence.length} nt`,
            p.tm ? `Tm ${p.tm}°C` : '',
            p.gc ? `GC ${p.gc}%` : '',
            p.orderStatus,
            p.stockLocation,
          ]
            .filter(Boolean)
            .join(' · ');
          el(row, 'small', `${meta} — ${p.sequence}`);
        }
      }

      pairsSection.replaceChildren();
      const pairs = project.primerPairs || [];
      if (pairs.length) {
        el(pairsSection, 'h4', this.copy('Primer Pairs'));
        const byId = new Map((project.primers || []).map(p => [p.id, p]));
        for (const pair of pairs) {
          const fwd = byId.get(pair.forwardPrimerId)?.name || pair.forwardPrimerId;
          const rev = byId.get(pair.reversePrimerId)?.name || pair.reversePrimerId;
          const row = btn(pairsSection, '', () => this.render(pair, true, 'pair'), 'btn registry-row');
          el(row, 'strong', pair.name);
          el(
            row,
            'small',
            [`${fwd} / ${rev}`, pair.targetName, pair.expectedAmpliconBp ? `${pair.expectedAmpliconBp} bp` : '']
              .filter(Boolean)
              .join(' · ')
          );
        }
      }
    };
    search.oninput = renderItems;
    renderItems();

    this.primerTransfers({ project, body, footer, el, btn, run }, () => this.render(null, false));
    if ((project.primers || []).length >= 2) {
      btn(footer, 'Add Pair', () => this.render(null, true, 'pair'));
    }
    btn(footer, 'Add Primer', () => this.render(null, true), 'btn btn-primary');
  }

  _renderPrimerForm({ project, editingRecord, body, footer, btn, field, leave, run }) {
    const name = field('Primer Name', editingRecord?.name || '', { placeholder: 'e.g. pET28a_F' });
    const sequence = field('Sequence (5\' -> 3\')', editingRecord?.sequence || '', {
      placeholder: 'ATCG...',
    });
    const purpose = field('Purpose', editingRecord?.purpose || 'PCR', {
      choices: ProjectRegistries.PRIMER_PURPOSES,
    });
    const fivePrimeTail = field("5' Tail / Overhang (optional)", editingRecord?.fivePrimeTail || '');
    const modification = field('Modification (e.g. 5\'-Phos, 5\'-FAM)', editingRecord?.modification || '');
    const stockLocation = field('Stock Location (Box / Well)', editingRecord?.stockLocation || '');
    const vendor = field('Vendor / Synthesis Batch', editingRecord?.vendor || '');
    const orderStatus = field('Order Status', editingRecord?.orderStatus || 'Designed', {
      choices: ProjectRegistries.ORDER_STATUSES,
    });
    const tags = field('Tags (comma-separated)', (editingRecord?.tags || []).join(', '));
    const notes = field('Notes', editingRecord?.notes || '', { multi: true });

    btn(footer, 'Back', () => {
      if (leave()) this.render(null, false);
    });
    if (editingRecord) {
      btn(
        footer,
        'Delete',
        () =>
          run(async () => {
            await this.handleAction({ action: 'delete_primer', projectId: project.id, primerId: editingRecord.id });
            this.render(null, false);
          }),
        'btn btn-danger'
      );
    }
    btn(
      footer,
      'Save Primer',
      () =>
        run(async () => {
          await this.handleAction({
            action: 'save_primer',
            projectId: project.id,
            primerId: editingRecord?.id,
            name: name.value,
            sequence: sequence.value,
            purpose: purpose.value,
            fivePrimeTail: fivePrimeTail.value,
            modification: modification.value,
            stockLocation: stockLocation.value,
            vendor: vendor.value,
            orderStatus: orderStatus.value,
            tags: tags.value,
            notes: notes.value,
          });
          this.render(null, false);
        }),
      'btn btn-primary'
    );
  }

  _renderPrimerPairForm({ project, editingRecord, body, footer, btn, field, leave, run }) {
    const primerChoices = (project.primers || []).map(p => ({ value: p.id, label: `${p.name} (${p.length} nt)` }));
    const name = field('Pair Name', editingRecord?.name || '', { placeholder: 'e.g. ColonyPCR_geneX' });
    const forward = field('Forward Primer', editingRecord?.forwardPrimerId || primerChoices[0]?.value || '', {
      choices: primerChoices,
    });
    const reverse = field('Reverse Primer', editingRecord?.reversePrimerId || primerChoices[1]?.value || '', {
      choices: primerChoices,
    });
    const targetName = field('Target Gene / Locus', editingRecord?.targetName || '');
    const expectedAmpliconBp = field('Expected Amplicon (bp)', editingRecord?.expectedAmpliconBp ?? '', {
      type: 'number',
    });
    const purpose = field('Purpose', editingRecord?.purpose || 'PCR', {
      choices: ProjectRegistries.PRIMER_PURPOSES,
    });
    const notes = field('Notes', editingRecord?.notes || '', { multi: true });

    btn(footer, 'Back', () => {
      if (leave()) this.render(null, false);
    });
    if (editingRecord) {
      btn(
        footer,
        'Delete',
        () =>
          run(async () => {
            await this.handleAction({
              action: 'delete_primer_pair',
              projectId: project.id,
              primerPairId: editingRecord.id,
            });
            this.render(null, false);
          }),
        'btn btn-danger'
      );
    }
    btn(
      footer,
      'Save Pair',
      () =>
        run(async () => {
          await this.handleAction({
            action: 'save_primer_pair',
            projectId: project.id,
            primerPairId: editingRecord?.id,
            name: name.value,
            forwardPrimerId: forward.value,
            reversePrimerId: reverse.value,
            targetName: targetName.value,
            expectedAmpliconBp: expectedAmpliconBp.value,
            purpose: purpose.value,
            notes: notes.value,
          });
          this.render(null, false);
        }),
      'btn btn-primary'
    );
  }

  _renderStrainsList({ project, body, footer, el, btn }) {
    const search = el(body, 'input');
    search.type = 'search';
    search.placeholder = this.copy('Search strains by name, organism, genotype, resistance, freezer box...');
    const list = el(body, 'section');
    const byId = new Map((project.strains || []).map(s => [s.id, s]));

    const renderItems = () => {
      list.replaceChildren();
      const q = search.value.trim().toLowerCase();
      const items = (project.strains || []).filter(s =>
        !q || [s.name, s.organism, s.genotype, s.stockLocation, s.status, s.notes, ...(s.resistanceMarkers || [])].join(' ').toLowerCase().includes(q)
      );
      if (!items.length) {
        el(list, 'p', this.copy('No strains in this project yet.'));
        return;
      }
      for (const s of items) {
        const row = btn(list, '', () => this.render(s, true), 'btn registry-row');
        el(row, 'strong', s.name);
        const parentName = s.parentStrainId ? byId.get(s.parentStrainId)?.name : '';
        const meta = [
          s.organism,
          s.genotype,
          (s.resistanceMarkers || []).length ? `Res: ${s.resistanceMarkers.join('/')}` : '',
          parentName ? `Parent: ${parentName}` : '',
          s.stockLocation,
          s.status,
        ]
          .filter(Boolean)
          .join(' · ');
        el(row, 'small', meta || '—');
      }
    };
    search.oninput = renderItems;
    renderItems();
    btn(footer, 'Add Strain', () => this.render(null, true), 'btn btn-primary');
  }

  _renderStrainForm({ project, editingRecord, body, footer, btn, field, multiSelect, leave, run }) {
    const parentChoices = (project.strains || [])
      .filter(s => s.id !== editingRecord?.id)
      .map(s => ({ value: s.id, label: s.name }));
    const name = field('Strain / Cell Line Name', editingRecord?.name || '', { placeholder: 'e.g. EC-ΔlacZ-pET28a' });
    const organism = field('Organism / Host', editingRecord?.organism || '', { placeholder: 'e.g. Escherichia coli BL21(DE3)' });
    const genotype = field('Genotype', editingRecord?.genotype || '');
    const resistanceMarkers = field('Resistance Markers (comma-separated)', (editingRecord?.resistanceMarkers || []).join(', '), {
      placeholder: 'e.g. Kan, Cm',
    });
    const parentStrainId = field('Parent Strain (Lineage)', editingRecord?.parentStrainId || '', {
      choices: parentChoices,
      allowEmpty: true,
    });
    const plasmidFiles = (project.files || []).filter(
      f => (Array.isArray(f.folder) && String(f.folder[0]).toLowerCase() === 'plasmids') || /\.(gb|gbk|dna|fa|fasta)$/i.test(f.name || '')
    );
    const getPlasmids = multiSelect('Carried Plasmids (Project Files)', plasmidFiles, editingRecord?.plasmidFileIds);
    const plasmidNotes = field('Plasmid Notes', editingRecord?.plasmidNotes || '');
    const stockLocation = field('Glycerol Stock / Freezer Location', editingRecord?.stockLocation || '', {
      placeholder: 'e.g. -80°C Box 3 / B4',
    });
    const storedDate = field('Stored Date', editingRecord?.storedDate || '', { type: 'date' });
    const status = field('Status', editingRecord?.status || 'Active', {
      choices: ProjectRegistries.STRAIN_STATUSES,
    });
    const notes = field('Notes', editingRecord?.notes || '', { multi: true });

    btn(footer, 'Back', () => {
      if (leave()) this.render(null, false);
    });
    if (editingRecord) {
      btn(
        footer,
        'Delete',
        () =>
          run(async () => {
            await this.handleAction({ action: 'delete_strain', projectId: project.id, strainId: editingRecord.id });
            this.render(null, false);
          }),
        'btn btn-danger'
      );
    }
    btn(
      footer,
      'Save Strain',
      () =>
        run(async () => {
          await this.handleAction({
            action: 'save_strain',
            projectId: project.id,
            strainId: editingRecord?.id,
            name: name.value,
            organism: organism.value,
            genotype: genotype.value,
            resistanceMarkers: resistanceMarkers.value,
            parentStrainId: parentStrainId.value,
            plasmidFileIds: getPlasmids(),
            plasmidNotes: plasmidNotes.value,
            stockLocation: stockLocation.value,
            storedDate: storedDate.value,
            status: status.value,
            notes: notes.value,
          });
          this.render(null, false);
        }),
      'btn btn-primary'
    );
  }

  _renderConstructsList({ project, body, footer, el, btn }) {
    const search = el(body, 'input');
    search.type = 'search';
    search.placeholder = this.copy('Search constructs by name, assembly method, verification status...');
    const list = el(body, 'section');

    const renderItems = () => {
      list.replaceChildren();
      const q = search.value.trim().toLowerCase();
      const items = (project.constructs || []).filter(c =>
        !q || [c.name, c.backboneName, c.assemblyMethod, c.insertDescription, c.verificationStatus, c.notes].join(' ').toLowerCase().includes(q)
      );
      if (!items.length) {
        el(list, 'p', this.copy('No constructs in this project yet.'));
        return;
      }
      for (const c of items) {
        const row = btn(list, '', () => this.render(c, true), 'btn registry-row');
        el(row, 'strong', c.name);
        const meta = [
          c.assemblyMethod,
          c.backboneName,
          c.verificationStatus,
          (c.primerIds || []).length ? `${c.primerIds.length} primers` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        el(row, 'small', meta || '—');
      }
    };
    search.oninput = renderItems;
    renderItems();
    btn(footer, 'Add Construct', () => this.render(null, true), 'btn btn-primary');
  }

  _renderConstructForm({ project, editingRecord, body, footer, btn, field, multiSelect, leave, run }) {
    const fileChoices = (project.files || []).map(f => ({ value: f.id, label: f.name }));
    const strainChoices = (project.strains || []).map(s => ({ value: s.id, label: s.name }));

    const name = field('Construct Name', editingRecord?.name || '', { placeholder: 'e.g. pET28a-GFP-His6' });
    const plasmidFileId = field('Construct Sequence File', editingRecord?.plasmidFileId || '', {
      choices: fileChoices,
      allowEmpty: true,
    });
    const backboneFileId = field('Backbone File', editingRecord?.backboneFileId || '', {
      choices: fileChoices,
      allowEmpty: true,
    });
    const backboneName = field('Backbone Name', editingRecord?.backboneName || '', { placeholder: 'e.g. pET-28a(+)' });
    const assemblyMethod = field('Assembly Method', editingRecord?.assemblyMethod || 'Gibson', {
      choices: ProjectRegistries.ASSEMBLY_METHODS,
    });
    const insertDescription = field('Insert / Fragment Description', editingRecord?.insertDescription || '', {
      multi: true,
    });
    const getPrimers = multiSelect('Primers Used', project.primers || [], editingRecord?.primerIds, p => `${p.name} (${p.purpose})`);
    const strainId = field('Host Strain', editingRecord?.strainId || '', {
      choices: strainChoices,
      allowEmpty: true,
    });
    const verificationStatus = field('Verification Status', editingRecord?.verificationStatus || 'Planned', {
      choices: ProjectRegistries.VERIFICATION_STATUSES,
    });
    const getVerificationFiles = multiSelect(
      'Verification Files (Sanger Traces / Gels)',
      project.files || [],
      editingRecord?.verificationFileIds
    );
    const notes = field('Notes', editingRecord?.notes || '', { multi: true });

    btn(footer, 'Back', () => {
      if (leave()) this.render(null, false);
    });
    if (editingRecord) {
      btn(
        footer,
        'Delete',
        () =>
          run(async () => {
            await this.handleAction({ action: 'delete_construct', projectId: project.id, constructId: editingRecord.id });
            this.render(null, false);
          }),
        'btn btn-danger'
      );
    }
    btn(
      footer,
      'Save Construct',
      () =>
        run(async () => {
          await this.handleAction({
            action: 'save_construct',
            projectId: project.id,
            constructId: editingRecord?.id,
            name: name.value,
            plasmidFileId: plasmidFileId.value,
            backboneFileId: backboneFileId.value,
            backboneName: backboneName.value,
            assemblyMethod: assemblyMethod.value,
            insertDescription: insertDescription.value,
            primerIds: getPrimers(),
            strainId: strainId.value,
            verificationStatus: verificationStatus.value,
            verificationFileIds: getVerificationFiles(),
            notes: notes.value,
          });
          this.render(null, false);
        }),
      'btn btn-primary'
    );
  }

  _renderSamplesList({ project, body, footer, el, btn }) {
    const search = el(body, 'input');
    search.type = 'search';
    search.placeholder = this.copy('Search samples by name, type, condition, replicate...');
    const list = el(body, 'section');

    const renderItems = () => {
      list.replaceChildren();
      const q = search.value.trim().toLowerCase();
      const items = (project.samples || []).filter(s =>
        !q || [s.name, s.sampleType, s.organism, s.condition, s.replicate, s.timepoint, s.notes].join(' ').toLowerCase().includes(q)
      );
      if (!items.length) {
        el(list, 'p', this.copy('No samples in this project yet.'));
        return;
      }
      for (const s of items) {
        const row = btn(list, '', () => this.render(s, true), 'btn registry-row');
        el(row, 'strong', s.name);
        const meta = [s.sampleType, s.condition, s.replicate, s.timepoint, s.collectionDate]
          .filter(Boolean)
          .join(' · ');
        el(row, 'small', meta || '—');
      }
    };
    search.oninput = renderItems;
    renderItems();
    btn(footer, 'Add Sample', () => this.render(null, true), 'btn btn-primary');
  }

  _renderSampleForm({ project, editingRecord, body, footer, btn, field, multiSelect, leave, run }) {
    const strainChoices = (project.strains || []).map(s => ({ value: s.id, label: s.name }));
    const name = field('Sample / Isolate Name', editingRecord?.name || '', { placeholder: 'e.g. WT_IPTG_4h_Rep1' });
    const sampleType = field('Sample Type', editingRecord?.sampleType || 'Isolate', {
      choices: ProjectRegistries.SAMPLE_TYPES,
    });
    const strainId = field('Associated Strain', editingRecord?.strainId || '', {
      choices: strainChoices,
      allowEmpty: true,
    });
    const organism = field('Organism / Source', editingRecord?.organism || '');
    const condition = field('Condition / Treatment', editingRecord?.condition || '', { placeholder: 'e.g. LB + 0.5mM IPTG, 37°C' });
    const replicate = field('Replicate', editingRecord?.replicate || '', { placeholder: 'e.g. Rep 1' });
    const timepoint = field('Timepoint', editingRecord?.timepoint || '', { placeholder: 'e.g. 4h post-induction' });
    const collectionDate = field('Collection Date', editingRecord?.collectionDate || '', { type: 'date' });
    const getFiles = multiSelect('Linked Files (Reads / Assays / Metadata)', project.files || [], editingRecord?.fileIds);
    const notes = field('Notes', editingRecord?.notes || '', { multi: true });

    btn(footer, 'Back', () => {
      if (leave()) this.render(null, false);
    });
    if (editingRecord) {
      btn(
        footer,
        'Delete',
        () =>
          run(async () => {
            await this.handleAction({ action: 'delete_sample', projectId: project.id, sampleId: editingRecord.id });
            this.render(null, false);
          }),
        'btn btn-danger'
      );
    }
    btn(
      footer,
      'Save Sample',
      () =>
        run(async () => {
          await this.handleAction({
            action: 'save_sample',
            projectId: project.id,
            sampleId: editingRecord?.id,
            name: name.value,
            sampleType: sampleType.value,
            strainId: strainId.value,
            organism: organism.value,
            condition: condition.value,
            replicate: replicate.value,
            timepoint: timepoint.value,
            collectionDate: collectionDate.value,
            fileIds: getFiles(),
            notes: notes.value,
          });
          this.render(null, false);
        }),
      'btn btn-primary'
    );
  }
}

if (typeof window !== 'undefined') window.ProjectRegistries = ProjectRegistries;
if (typeof module !== 'undefined' && module.exports) module.exports = ProjectRegistries;
