/** Serialize browser annotations with one-based, inclusive feature coordinates. */
class AnnotationExporter {
  static GFF3_HEADER = '##gff-version 3\n';

  static BED_COLUMNS = Object.freeze({ bed3: 3, bed6: 6, bed9: 9, bed12: 12 });

  static strand(value, allowUnknown = false) {
    if (value === '-' || value === -1 || value === '-1') return '-';
    if (value === '+' || value === 1 || value === '1' || value === '+1') return '+';
    if (value === '?' && allowUnknown) return '?';
    return '.';
  }

  static number(value) {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  static first(...values) {
    for (const value of values) {
      const first = Array.isArray(value) ? value[0] : value;
      if (first != null && first !== '') return first;
    }
    return undefined;
  }

  static escapeGffText(value, attributes = false) {
    // The GFF3 specification permits spaces and UTF-8 text in these fields.
    // eslint-disable-next-line no-control-regex -- GFF3 requires escaping ASCII control characters
    const reserved = attributes ? /[\x00-\x1F\x7F%;=&,]/g : /[\x00-\x1F\x7F%]/g;
    return String(value).replace(
      reserved,
      char => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
    );
  }

  static escapeGffSeqid(value) {
    // Column 1 has a stricter character set than the free-text and attribute fields.
    return String(value).replace(/[^a-zA-Z0-9.:^*$@!+_?|-]/gu, char => {
      const encoded = encodeURIComponent(char);
      return encoded === char ? `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encoded;
    });
  }

  static gffAttributes(feature) {
    const qualifiers = feature.qualifiers || {};
    const values = { ...feature.attributes, ...qualifiers };
    if (!feature.gff3AttributeValues) {
      // Imported GFF/GTF has its own column-nine values. Its convenience name
      // and ID are derived for display and need not become new attributes.
      values.ID ??= feature.id;
      const name = this.first(feature.name, values.name);
      if (name !== values.ID) values.Name ??= name;
      values.product ??= feature.product;
      values.Note ??= values.note ?? feature.note;
      delete values.note;
    }

    const attributes = [];
    for (const [key, value] of Object.entries(values)) {
      if (!key || value == null) continue;
      const importedList = feature.gff3AttributeValues?.[key];
      const ordered = Array.isArray(importedList) && importedList.join(',') === value ? importedList : value;
      const parts = (Array.isArray(ordered) ? ordered : [ordered]).filter(
        item => item != null && typeof item !== 'object'
      );
      if (parts.length) {
        attributes.push(
          `${this.escapeGffText(key, true)}=${parts.map(item => this.escapeGffText(item, true)).join(',')}`
        );
      }
    }
    return attributes.join(';') || '.';
  }

  static gffPhase(feature) {
    if (feature.type !== 'CDS') return '.';
    const phase = this.number(feature.phase);
    if ([0, 1, 2].includes(phase)) return phase;

    // A GenBank codon_start is the one-based equivalent of a GFF3 phase.
    const codonStart = this.number(this.first(feature.qualifiers?.codon_start, feature.attributes?.codon_start));
    if ([1, 2, 3].includes(codonStart)) return codonStart - 1;
    // Codon-start defaults to 1 for a complete, contiguous GenBank CDS.
    if (/^(?:complement\()?\d+\.\.\d+\)?$/.test(feature.genbankLocation || feature.location || '')) return 0;
    return '.';
  }

  static gff3Line(chromosome, feature) {
    return (
      [
        this.escapeGffSeqid(chromosome),
        this.escapeGffText(this.first(feature.source) ?? '.'),
        this.escapeGffText(this.first(feature.type) ?? 'sequence_feature'),
        feature.start,
        feature.end,
        this.number(feature.score) ?? '.',
        this.strand(feature.strand, true),
        this.gffPhase(feature),
        this.gffAttributes(feature),
      ].join('\t') + '\n'
    );
  }

  static bedColumns(format) {
    if (!Object.hasOwn(this.BED_COLUMNS, format)) throw new Error(`Invalid BED format: ${format}`);
    return this.BED_COLUMNS[format];
  }

  static bedLine(chromosome, feature, format = 'bed6') {
    const columns = this.bedColumns(format);
    const chromStart = feature.start - 1;
    const chromEnd = Number(feature.end);
    const fields = [String(chromosome).replace(/[\t\r\n]/g, ' '), chromStart, chromEnd];
    if (columns === 3) return fields.join('\t') + '\n';

    const qualifiers = feature.qualifiers || {};
    const attributes = feature.attributes || {};
    const name = this.first(
      feature.name,
      qualifiers.Name,
      qualifiers.name,
      attributes.Name,
      attributes.name,
      feature.id,
      qualifiers.ID,
      attributes.ID,
      feature.type,
      'feature'
    );
    const score = this.number(this.first(feature.score, qualifiers.score, attributes.score)) ?? 0;
    fields.push(
      String(name).replace(/[\t\r\n]/g, ' '),
      Math.min(1000, Math.max(0, Math.round(score))),
      this.strand(feature.strand)
    );

    if (columns >= 9) {
      // The importer stores thickStart in the same one-based system as start.
      const inputThickStart = this.number(qualifiers.thickStart);
      const inputThickEnd = this.number(qualifiers.thickEnd);
      const thickStart = inputThickStart == null ? chromStart : inputThickStart - 1;
      const thickEnd = inputThickEnd ?? chromStart;
      const validThick =
        Number.isInteger(thickStart) &&
        Number.isInteger(thickEnd) &&
        chromStart <= thickStart &&
        thickStart <= thickEnd &&
        thickEnd <= chromEnd;
      const rgb = String(qualifiers.itemRgb ?? '0');
      const colors = rgb.split(',');
      const validColor =
        rgb === '0' || (colors.length === 3 && colors.every(value => /^\d{1,3}$/.test(value) && Number(value) <= 255));
      fields.push(validThick ? thickStart : chromStart, validThick ? thickEnd : chromStart, validColor ? rgb : '0');
    }

    if (columns === 12) {
      const sizes = qualifiers.blockSizes;
      const starts = qualifiers.blockStarts;
      const span = chromEnd - chromStart;
      const validBlocks =
        Array.isArray(sizes) &&
        Array.isArray(starts) &&
        sizes.length > 0 &&
        sizes.length === starts.length &&
        starts[0] === 0 &&
        sizes.every(
          (size, i) =>
            Number.isInteger(size) &&
            size > 0 &&
            Number.isInteger(starts[i]) &&
            (i === 0 || starts[i] >= starts[i - 1] + sizes[i - 1])
        ) &&
        starts.at(-1) + sizes.at(-1) === span;
      fields.push(...(validBlocks ? [sizes.length, sizes.join(','), starts.join(',')] : [1, span, 0]));
    }

    return fields.join('\t') + '\n';
  }
}

if (typeof window !== 'undefined') window.AnnotationExporter = AnnotationExporter;
if (typeof module !== 'undefined' && module.exports) module.exports = AnnotationExporter;
