'use strict';
/* global GenBankExporter, GeneticCodes */

/**
 * Pure, DOM-free sequence editing engine shared by direct editing and Edit Queue tools.
 * Supports linear and circular (origin-wrapping) edits, origin rotation, whole-record
 * reverse-complement, feature remapping, clipboard feature pasting, unsaved diff span
 * tracking, CDS codon mutation analysis, and inter-restriction-site range computation.
 */
class SequenceEditEngine {
  static COMPLEMENT_MAP = Object.freeze({
    A: 'T',
    T: 'A',
    U: 'A',
    G: 'C',
    C: 'G',
    R: 'Y',
    Y: 'R',
    S: 'S',
    W: 'W',
    K: 'M',
    M: 'K',
    B: 'V',
    V: 'B',
    D: 'H',
    H: 'D',
    N: 'N',
  });

  static PRIMER_TYPES = new Set(['primer', 'primer_bind']);

  static getGenBankExporterClass() {
    if (typeof GenBankExporter !== 'undefined') return GenBankExporter;
    if (typeof window !== 'undefined' && window.GenBankExporter) return window.GenBankExporter;
    if (typeof require === 'function') {
      try {
        return require('../export/GenBankExporter');
      } catch {
        return null;
      }
    }
    return null;
  }

  static getGeneticCodesClass() {
    if (typeof GeneticCodes !== 'undefined') return GeneticCodes;
    if (typeof window !== 'undefined' && window.GeneticCodes) return window.GeneticCodes;
    if (typeof require === 'function') {
      try {
        return require('../GeneticCodes');
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Strip FASTA header lines and whitespace, uppercase, and validate DNA characters.
   */
  static normalizeSequence(raw, { allowIupac = false, allowEmpty = false } = {}) {
    if (raw === null || raw === undefined) {
      if (allowEmpty) return '';
      throw new Error('DNA sequence is required.');
    }
    const text = String(raw);
    const cleaned = text
      .split(/\r?\n/)
      .filter(line => !line.trimStart().startsWith('>'))
      .join('')
      .replace(/\s+/g, '')
      .toUpperCase();

    if (!cleaned) {
      if (allowEmpty) return '';
      throw new Error('DNA sequence is empty.');
    }

    const pattern = allowIupac ? /^[ATGCNRYSWKMBDHV]+$/ : /^[ATGCN]+$/;
    if (!pattern.test(cleaned)) {
      const invalid = [...new Set(cleaned.match(allowIupac ? /[^ATGCNRYSWKMBDHV]/g : /[^ATGCN]/g) || [])];
      const allowedLabel = allowIupac ? 'IUPAC DNA characters (A, T, G, C, N, R, Y, S, W, K, M, B, D, H, V)' : 'A, T, G, C, N';
      throw new Error(`Invalid DNA characters (${invalid.join(', ')}). Only ${allowedLabel} are allowed.`);
    }
    return cleaned;
  }

  static reverseComplement(sequence) {
    if (!sequence) return '';
    const upper = String(sequence).toUpperCase();
    let out = '';
    for (let i = upper.length - 1; i >= 0; i--) {
      const ch = upper[i];
      out += SequenceEditEngine.COMPLEMENT_MAP[ch] || ch;
    }
    return out;
  }

  static cloneFeatures(features) {
    if (!Array.isArray(features)) return [];
    return JSON.parse(JSON.stringify(features));
  }

  static cloneSourceFeatures(sourceFeatures) {
    if (!sourceFeatures || typeof sourceFeatures !== 'object') return {};
    return JSON.parse(JSON.stringify(sourceFeatures));
  }

  static isReverseStrand(strand) {
    return strand === '-' || strand === -1 || strand === '-1';
  }

  static flipStrand(strand) {
    if (strand === '+') return '-';
    if (strand === '-') return '+';
    if (strand === 1) return -1;
    if (strand === -1) return 1;
    return strand;
  }

  static _extractSegments(feature, seqLength) {
    const raw =
      (Array.isArray(feature?.genbankLocalSegments) && feature.genbankLocalSegments.length
        ? feature.genbankLocalSegments
        : null) ||
      (Array.isArray(feature?.segments) && feature.segments.length ? feature.segments : null);

    if (raw) {
      return raw
        .map(seg => ({
          start: Number(seg.start),
          end: Number(seg.end),
          strand: seg.strand !== undefined ? seg.strand : feature.strand,
        }))
        .filter(seg => Number.isInteger(seg.start) && Number.isInteger(seg.end) && seg.start >= 1 && seg.end >= seg.start && seg.end <= seqLength);
    }

    const start = Number(feature?.start);
    const end = Number(feature?.end);
    if (!Number.isInteger(start) || !Number.isInteger(end)) return [];
    if (start > end && seqLength > 0) {
      return [
        { start: Math.max(1, start), end: seqLength, strand: feature.strand },
        { start: 1, end: Math.min(seqLength, end), strand: feature.strand },
      ].filter(seg => seg.end >= seg.start);
    }
    if (start >= 1 && end >= start && end <= seqLength) {
      return [{ start, end, strand: feature.strand }];
    }
    return [];
  }

  static _formatCleanLocation(segments, strand) {
    if (!segments.length) return '';
    const inner =
      segments.length === 1
        ? `${segments[0].start}..${segments[0].end}`
        : `join(${segments.map(s => `${s.start}..${s.end}`).join(',')})`;
    return SequenceEditEngine.isReverseStrand(strand) ? `complement(${inner})` : inner;
  }

  static _updateFeatureSegments(feature, segments, seqLength) {
    const sorted = segments.map(s => ({
      start: s.start,
      end: s.end,
      ...(s.strand !== undefined ? { strand: s.strand } : {}),
    }));
    const minStart = Math.min(...sorted.map(s => s.start));
    const maxEnd = Math.max(...sorted.map(s => s.end));
    const wrapsOrigin =
      sorted.length > 1 && sorted.some((s, i) => s.end === seqLength && sorted[(i + 1) % sorted.length].start === 1);
    const location = SequenceEditEngine._formatCleanLocation(sorted, feature.strand);
    return {
      ...feature,
      start: minStart,
      end: maxEnd,
      segments: sorted,
      genbankLocalSegments: sorted.map(s => ({ start: s.start, end: s.end, ...(s.strand !== undefined ? { strand: s.strand } : {}) })),
      location,
      genbankLocation: location,
      genbankLocationBounds: [minStart, maxEnd, feature.strand],
      genbankLocationSpan: [minStart, maxEnd],
      wrapsOrigin,
    };
  }

  // Derive copy labels from the record, independent of queue ids and replay order.
  static prepareClipboardFeatures(clipboard, existing) {
    if (!clipboard?.length) return [];
    const keys = ['name', 'locus_tag'];
    const occupied = new Set(existing.flatMap(feature => keys.map(key => feature[key]).filter(Boolean)));
    const labels = new Map();
    return clipboard.map(feature => {
      const copy = { ...feature };
      for (const key of keys) {
        const label = copy[key];
        if (!label) continue;
        if (!labels.has(label)) {
          let i = 1;
          while (occupied.has(label + '_copy_' + i)) i++;
          const next = label + '_copy_' + i;
          occupied.add(next);
          labels.set(label, next);
        }
        copy[key] = labels.get(label);
      }
      return copy;
    });
  }

  static replay(record, operations, exporter) {
    if (!Array.isArray(operations) || !operations.length) throw new Error('Empty edit group');
    let current = record;
    for (const op of operations) {
      const next = this.applyEdit(current, op, { exporter });
      current = { ...record, sequence: next.sequence, features: next.features, sourceFeatures: next.sourceFeatures };
    }
    return current;
  }

  static applyEdit(record, operation, { exporter = null } = {}) {
    const chromosome = record?.chromosome || '';
    const sequence = typeof record?.sequence === 'string' ? record.sequence : '';
    const features = SequenceEditEngine.cloneFeatures(record?.features);
    const sourceFeatures = SequenceEditEngine.cloneSourceFeatures(record?.sourceFeatures);
    const circular = Boolean(record?.circular);
    const length = sequence.length;

    if (!operation || typeof operation.type !== 'string') {
      throw new Error('Edit operation must specify a valid type.');
    }

    switch (operation.type) {
      case 'insert': {
        const position = Number(operation.position);
        if (!Number.isInteger(position) || position < 1 || position > length + 1) {
          throw new Error(`Insert position (${position}) must be between 1 and ${length + 1}.`);
        }
        const rawInsert = SequenceEditEngine.normalizeSequence(operation.sequence, {
          allowIupac: Boolean(operation.allowIupac),
          allowEmpty: false,
        });
        const insertSeq = operation.reverseComplement ? SequenceEditEngine.reverseComplement(rawInsert) : rawInsert;
        const newSequence = sequence.slice(0, position - 1) + insertSeq + sequence.slice(position - 1);
        const mod = {
          type: 'insert',
          position,
          sequence: insertSeq,
          length: insertSeq.length,
        };
        const { features: remapped, removedCount } = SequenceEditEngine._remapFeaturesForLinearModification(
          features,
          mod,
          exporter,
          newSequence.length
        );
        const added = SequenceEditEngine._pasteClipboardFeatures(
          remapped,
          operation.clipboardFeatures,
          operation.clipboardRegion,
          chromosome,
          position,
          Boolean(operation.reverseComplement)
        );
        return {
          sequence: newSequence,
          features: added.features,
          sourceFeatures,
          summary: {
            type: 'insert',
            delta: insertSeq.length,
            start1: position,
            end1: position + insertSeq.length - 1,
            wrapsOrigin: false,
            removedFeaturesCount: removedCount,
            addedFeaturesCount: added.addedCount,
            description: `Insert ${insertSeq.length} bp${operation.reverseComplement ? ' (RC)' : ''} at ${position}`,
          },
          diffOp: {
            type: 'insert',
            start1: position,
            insertLength: insertSeq.length,
            delta: insertSeq.length,
            wrapsOrigin: false,
            oldLength: length,
            newLength: newSequence.length,
          },
        };
      }

      case 'delete': {
        const start = Number(operation.start);
        const end = Number(operation.end);
        const wrapsOrigin = Boolean(operation.wrapsOrigin) || start > end;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1 || start > length || end > length) {
          throw new Error(`Delete range (${start}-${end}) is out of bounds for length ${length}.`);
        }

        if (wrapsOrigin) {
          if (!circular) {
            throw new Error('Origin-wrapping deletion is only supported on circular sequences.');
          }
          const deletedLength = length - start + 1 + end;
          const remaining = sequence.slice(end, start - 1);
          if (remaining.length < 1) {
            throw new Error('Cannot delete the entire circular sequence.');
          }
          // Step A: delete tail [start..L], then Step B: delete head [1..end].
          const tailMod = { type: 'delete', position: start, start, end: length, length: length - start + 1 };
          const afterTail = SequenceEditEngine._remapFeaturesForLinearModification(features, tailMod, exporter, start - 1);
          const headMod = { type: 'delete', position: 1, start: 1, end, length: end };
          const afterHead = SequenceEditEngine._remapFeaturesForLinearModification(
            afterTail.features,
            headMod,
            exporter,
            remaining.length
          );
          return {
            sequence: remaining,
            features: afterHead.features,
            sourceFeatures,
            summary: {
              type: 'delete',
              delta: -deletedLength,
              start1: start,
              end1: end,
              wrapsOrigin: true,
              removedFeaturesCount: afterTail.removedCount + afterHead.removedCount,
              addedFeaturesCount: 0,
              description: `Delete ${deletedLength} bp (${start}..${end} ↻)`,
            },
            diffOp: {
              type: 'delete',
              start1: start,
              end1: end,
              wrapsOrigin: true,
              delta: -deletedLength,
              oldLength: length,
              newLength: remaining.length,
            },
          };
        }

        const deletedLength = end - start + 1;
        const newSequence = sequence.slice(0, start - 1) + sequence.slice(end);
        const mod = { type: 'delete', position: start, start, end, length: deletedLength };
        const { features: remapped, removedCount } = SequenceEditEngine._remapFeaturesForLinearModification(
          features,
          mod,
          exporter,
          newSequence.length
        );
        return {
          sequence: newSequence,
          features: remapped,
          sourceFeatures,
          summary: {
            type: 'delete',
            delta: -deletedLength,
            start1: start,
            end1: end,
            wrapsOrigin: false,
            removedFeaturesCount: removedCount,
            addedFeaturesCount: 0,
            description: `Delete ${deletedLength} bp (${start}–${end})`,
          },
          diffOp: {
            type: 'delete',
            start1: start,
            end1: end,
            wrapsOrigin: false,
            delta: -deletedLength,
            oldLength: length,
            newLength: newSequence.length,
          },
        };
      }

      case 'replace': {
        const start = Number(operation.start);
        const end = Number(operation.end);
        const wrapsOrigin = Boolean(operation.wrapsOrigin) || start > end;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1 || start > length || end > length) {
          throw new Error(`Replace range (${start}-${end}) is out of bounds for length ${length}.`);
        }
        const rawSeq = SequenceEditEngine.normalizeSequence(operation.sequence, {
          allowIupac: Boolean(operation.allowIupac),
          allowEmpty: true,
        });
        if (!rawSeq) {
          return SequenceEditEngine.applyEdit(record, { type: 'delete', start, end, wrapsOrigin }, { exporter });
        }
        const shouldFlip = Boolean(operation.reverseComplement) !== (operation.strand === '-');
        const replacement = shouldFlip ? SequenceEditEngine.reverseComplement(rawSeq) : rawSeq;

        if (wrapsOrigin) {
          if (!circular) {
            throw new Error('Origin-wrapping replacement is only supported on circular sequences.');
          }
          const removedLen = length - start + 1 + end;
          const remaining = sequence.slice(end, start - 1);
          const newSequence = replacement + remaining;
          const tailMod = { type: 'delete', position: start, start, end: length, length: length - start + 1 };
          const afterTail = SequenceEditEngine._remapFeaturesForLinearModification(features, tailMod, exporter, start - 1);
          const headMod = { type: 'delete', position: 1, start: 1, end, length: end };
          const afterHead = SequenceEditEngine._remapFeaturesForLinearModification(
            afterTail.features,
            headMod,
            exporter,
            remaining.length
          );
          const insertMod = { type: 'insert', position: 1, sequence: replacement, length: replacement.length };
          const afterInsert = SequenceEditEngine._remapFeaturesForLinearModification(
            afterHead.features,
            insertMod,
            exporter,
            newSequence.length
          );
          const added = SequenceEditEngine._pasteClipboardFeatures(
            afterInsert.features,
            operation.clipboardFeatures,
            operation.clipboardRegion,
            chromosome,
            1,
            Boolean(operation.reverseComplement)
          );
          return {
            sequence: newSequence,
            features: added.features,
            sourceFeatures,
            summary: {
              type: 'replace',
              delta: replacement.length - removedLen,
              start1: 1,
              end1: replacement.length,
              wrapsOrigin: true,
              removedFeaturesCount: afterTail.removedCount + afterHead.removedCount,
              addedFeaturesCount: added.addedCount,
              description: `Replace ${removedLen} bp (${start}..${end} ↻) with ${replacement.length} bp`,
            },
            diffOp: {
              type: 'replace',
              start1: start,
              end1: end,
              newStart1: 1,
              newEnd1: replacement.length,
              wrapsOrigin: true,
              delta: replacement.length - removedLen,
              oldLength: length,
              newLength: newSequence.length,
            },
          };
        }

        const originalLength = end - start + 1;
        const newSequence = sequence.slice(0, start - 1) + replacement + sequence.slice(end);
        const mod = {
          type: 'replace',
          start,
          end,
          originalLength,
          newSequence: replacement,
          newLength: replacement.length,
        };
        const { features: remapped, removedCount } = SequenceEditEngine._remapFeaturesForLinearModification(
          features,
          mod,
          exporter,
          newSequence.length
        );
        const added = SequenceEditEngine._pasteClipboardFeatures(
          remapped,
          operation.clipboardFeatures,
          operation.clipboardRegion,
          chromosome,
          start,
          Boolean(operation.reverseComplement)
        );
        return {
          sequence: newSequence,
          features: added.features,
          sourceFeatures,
          summary: {
            type: 'replace',
            delta: replacement.length - originalLength,
            start1: start,
            end1: start + replacement.length - 1,
            wrapsOrigin: false,
            removedFeaturesCount: removedCount,
            addedFeaturesCount: added.addedCount,
            description: `Replace ${originalLength} bp (${start}–${end}) with ${replacement.length} bp`,
          },
          diffOp: {
            type: 'replace',
            start1: start,
            end1: end,
            newStart1: start,
            newEnd1: start + replacement.length - 1,
            wrapsOrigin: false,
            delta: replacement.length - originalLength,
            oldLength: length,
            newLength: newSequence.length,
          },
        };
      }

      case 'set_origin': {
        if (!circular) {
          throw new Error('Set Origin is only supported on circular sequences.');
        }
        const position = Number(operation.position);
        if (!Number.isInteger(position) || position < 1 || position > length) {
          throw new Error(`New origin (${position}) must be between 1 and ${length}.`);
        }
        if (position === 1) {
          return {
            sequence,
            features,
            sourceFeatures,
            summary: {
              type: 'set_origin',
              delta: 0,
              start1: 1,
              end1: 1,
              wrapsOrigin: false,
              removedFeaturesCount: 0,
              addedFeaturesCount: 0,
              description: 'Origin unchanged (position 1)',
            },
            diffOp: { type: 'set_origin', position: 1, oldLength: length, newLength: length },
          };
        }

        const shift = position - 1;
        const newSequence = sequence.slice(shift) + sequence.slice(0, shift);
        const rotatePos = p => (((p - 1 - shift) % length) + length) % length + 1;

        const rotatedFeatures = features.map(feature => {
          if (String(feature?.type || '').toLowerCase() === 'source') {
            return { ...feature, start: 1, end: length };
          }
          const origSegs = SequenceEditEngine._extractSegments(feature, length);
          if (!origSegs.length) return feature;

          const mappedSegs = [];
          for (const seg of origSegs) {
            const ns = rotatePos(seg.start);
            const ne = rotatePos(seg.end);
            if (ns <= ne) {
              mappedSegs.push({ start: ns, end: ne, strand: seg.strand });
            } else {
              mappedSegs.push({ start: ns, end: length, strand: seg.strand });
              mappedSegs.push({ start: 1, end: ne, strand: seg.strand });
            }
          }

          // Merge adjacent contiguous segments with matching strand (e.g. old origin joins collapse).
          const merged = [];
          for (const seg of mappedSegs) {
            const prev = merged[merged.length - 1];
            if (prev && prev.end + 1 === seg.start && prev.strand === seg.strand) {
              prev.end = seg.end;
            } else {
              merged.push(seg);
            }
          }

          // Preserve origin-wrapping order: if a feature spans L -> 1 (last is L and first is 1).
          return SequenceEditEngine._updateFeatureSegments(feature, merged, length);
        });
        rotatedFeatures.sort((a, b) => a.start - b.start);

        return {
          sequence: newSequence,
          features: rotatedFeatures,
          sourceFeatures,
          summary: {
            type: 'set_origin',
            delta: 0,
            start1: 1,
            end1: 1,
            wrapsOrigin: false,
            removedFeaturesCount: 0,
            addedFeaturesCount: 0,
            description: `Set origin to previous position ${position}`,
          },
          diffOp: { type: 'set_origin', position, oldLength: length, newLength: length },
        };
      }

      case 'reverse_complement_record': {
        const newSequence = SequenceEditEngine.reverseComplement(sequence);
        const mirroredFeatures = features.map(feature => {
          if (String(feature?.type || '').toLowerCase() === 'source') {
            return { ...feature, start: 1, end: length };
          }
          const origSegs = SequenceEditEngine._extractSegments(feature, length);
          if (!origSegs.length) return feature;

          const nextStrand = SequenceEditEngine.flipStrand(feature.strand);
          const nextSegs = origSegs
            .map(seg => ({
              start: length - seg.end + 1,
              end: length - seg.start + 1,
              strand: SequenceEditEngine.flipStrand(seg.strand !== undefined ? seg.strand : feature.strand),
            }))
            .reverse();
          return SequenceEditEngine._updateFeatureSegments({ ...feature, strand: nextStrand }, nextSegs, length);
        });
        mirroredFeatures.sort((a, b) => a.start - b.start);

        return {
          sequence: newSequence,
          features: mirroredFeatures,
          sourceFeatures,
          summary: {
            type: 'reverse_complement_record',
            delta: 0,
            start1: 1,
            end1: length,
            wrapsOrigin: false,
            removedFeaturesCount: 0,
            addedFeaturesCount: 0,
            description: 'Reverse-complemented entire sequence',
          },
          diffOp: { type: 'reverse_complement_record', oldLength: length, newLength: length },
        };
      }

      default:
        throw new Error(`Unsupported sequence edit operation: ${operation.type}`);
    }
  }

  static _remapFeaturesForLinearModification(features, modification, exporter, newSeqLength) {
    if (!Array.isArray(features) || !features.length) {
      return { features: [], removedCount: 0 };
    }
    const ExporterClass = SequenceEditEngine.getGenBankExporterClass();
    const removeContainedForReplace = modification.type === 'replace';
    const adjusted = [];
    let removedCount = 0;

    for (const feature of features) {
      const featureType = String(feature?.type || '').toLowerCase();
      if (featureType === 'source') {
        adjusted.push({
          ...feature,
          start: 1,
          end: Math.max(1, newSeqLength),
        });
        continue;
      }

      const [spanStart, spanEnd] = feature.genbankLocationSpan || [feature.start, feature.end];
      const offset = feature.genbankLocationSpan && feature.genbankLocationBounds ? feature.start - feature.genbankLocationBounds[0] : 0;
      const specialLocation = Boolean(feature.genbankLocationBounds && /[<>:]/.test(feature.genbankLocation || feature.location || ''));

      if (
        removeContainedForReplace &&
        !specialLocation &&
        spanStart + offset >= modification.start &&
        spanEnd + offset <= modification.end
      ) {
        removedCount++;
        continue;
      }

      const remapped = SequenceEditEngine._adjustSingleFeature(feature, modification, exporter, ExporterClass);
      if (remapped) {
        adjusted.push(remapped);
      } else {
        removedCount++;
      }
    }

    adjusted.sort((a, b) => a.start - b.start);
    return { features: adjusted, removedCount };
  }

  static _adjustSingleFeature(feature, mod, exporter, ExporterClass) {
    const location = feature.genbankLocation || feature.location;
    if (
      exporter &&
      typeof exporter.remapLocationForEdit === 'function' &&
      feature.genbankLocationBounds &&
      !feature.genbankLocationEdited &&
      location &&
      (/\b(?:join|order)\(|[<>:]/i.test(location) ||
        feature.type?.toLowerCase() === 'cds' ||
        (ExporterClass && typeof ExporterClass.hasPositionQualifiers === 'function' && ExporterClass.hasPositionQualifiers(feature)))
    ) {
      const remapped = exporter.remapLocationForEdit(feature, mod);
      if (remapped) return remapped;
    }

    let adjustedStart = Number(feature.start);
    let adjustedEnd = Number(feature.end);
    let sequenceChanged = false;
    const modPosition = Number(mod.position || mod.start || 0);
    const modEnd = Number(mod.end || modPosition);
    const offset = adjustedStart - (feature.genbankLocationBounds?.[0] ?? adjustedStart);
    const editStart = feature.genbankLocationSpan ? feature.genbankLocationSpan[0] + offset : adjustedStart;
    const editEnd = feature.genbankLocationSpan ? feature.genbankLocationSpan[1] + offset : adjustedEnd;

    if (
      ['insert', 'delete', 'replace'].includes(mod.type) &&
      modPosition <= editEnd &&
      (mod.type === 'insert' ? modPosition > editStart : modEnd >= editStart)
    ) {
      sequenceChanged = true;
    }

    if (mod.type === 'delete') {
      const deleteLength = Number(mod.length || modEnd - modPosition + 1);
      if (adjustedStart >= modPosition && adjustedEnd <= modEnd) {
        return null;
      }
      if (adjustedStart > modEnd) {
        adjustedStart -= deleteLength;
      } else if (adjustedStart >= modPosition) {
        adjustedStart = modPosition;
      }
      if (adjustedEnd > modEnd) {
        adjustedEnd -= deleteLength;
      } else if (adjustedEnd >= modPosition) {
        adjustedEnd = modPosition - 1;
      }
    } else if (mod.type === 'insert') {
      const insertLength = Number(mod.length || (mod.sequence ? mod.sequence.length : 0));
      if (adjustedStart >= modPosition) {
        adjustedStart += insertLength;
        adjustedEnd += insertLength;
      } else if (adjustedEnd >= modPosition) {
        adjustedEnd += insertLength;
      }
    } else if (mod.type === 'replace') {
      const originalLength = Number(mod.originalLength || modEnd - modPosition + 1);
      const newLength = Number(mod.newLength ?? (mod.newSequence ? mod.newSequence.length : originalLength));
      const lengthDiff = newLength - originalLength;

      if (adjustedStart <= modEnd && adjustedEnd >= modPosition) {
        if (adjustedStart < modPosition && adjustedEnd <= modEnd) {
          adjustedEnd = modPosition + newLength - 1;
        } else if (adjustedStart >= modPosition && adjustedEnd > modEnd) {
          adjustedStart = modPosition + newLength;
        }
      }
      if (adjustedStart > modEnd) {
        adjustedStart += lengthDiff;
        adjustedEnd += lengthDiff;
      } else if (adjustedEnd > modEnd) {
        adjustedEnd += lengthDiff;
      }
    }

    if (adjustedStart <= 0 || adjustedEnd <= 0 || adjustedStart > adjustedEnd) {
      return null;
    }

    const updated = {
      ...feature,
      start: adjustedStart,
      end: adjustedEnd,
    };
    if (updated.segments || updated.genbankLocalSegments) {
      delete updated.segments;
      delete updated.genbankLocalSegments;
      delete updated.genbankLocation;
      delete updated.location;
      delete updated.genbankLocationBounds;
      delete updated.genbankLocationSpan;
    }
    if (sequenceChanged) {
      updated.genbankLocationEdited = true;
      if (Object.hasOwn(updated.qualifiers || {}, 'translation')) {
        updated.qualifiers = { ...updated.qualifiers };
        delete updated.qualifiers.translation;
        delete updated.genbankLegacyTranslation;
      }
    }
    return updated;
  }

  static _pasteClipboardFeatures(features, clipboardFeatures, clipboardRegion, targetChr, targetStart1, reverseComplementPaste) {
    if (!Array.isArray(clipboardFeatures) || !clipboardFeatures.length || !clipboardRegion) {
      return { features, addedCount: 0 };
    }
    const sourceStart = Number(clipboardRegion.start);
    const sourceEnd = Number(clipboardRegion.end);
    if (!Number.isInteger(sourceStart) || !Number.isInteger(sourceEnd) || sourceStart < 1 || sourceEnd < sourceStart) {
      return { features, addedCount: 0 };
    }
    const effectiveReverse = Boolean(reverseComplementPaste) !== (clipboardRegion.strand === '-');
    const added = [];

    for (const rawFeature of clipboardFeatures) {
      const fType = String(rawFeature?.type || '').toLowerCase();
      if (fType === 'source' || SequenceEditEngine.PRIMER_TYPES.has(fType)) continue;
      const fStart = Number(rawFeature.start);
      const fEnd = Number(rawFeature.end);
      if (!Number.isInteger(fStart) || !Number.isInteger(fEnd)) continue;

      const clippedStart = Math.max(fStart, sourceStart);
      const clippedEnd = Math.min(fEnd, sourceEnd);
      if (clippedStart > clippedEnd) continue;

      const next = JSON.parse(JSON.stringify(rawFeature));
      let relStart;
      let relEnd;
      if (effectiveReverse) {
        relStart = sourceEnd - clippedEnd;
        relEnd = sourceEnd - clippedStart;
        next.strand = SequenceEditEngine.flipStrand(next.strand);
      } else {
        relStart = clippedStart - sourceStart;
        relEnd = clippedEnd - sourceStart;
      }

      next.start = targetStart1 + relStart;
      next.end = targetStart1 + relEnd;
      next.chromosome = targetChr;
      delete next.location;
      delete next.genbankLocation;
      delete next.genbankLocationBounds;
      delete next.genbankLocationSpan;
      delete next.segments;
      delete next.genbankLocalSegments;
      delete next.genbankLocationEdited;
      delete next.genbankLocationCoordinateError;
      delete next.genbankQualifierCoordinateError;
      delete next.genbankCdsTranslationBeforeEdit;

      if (clippedStart !== fStart || clippedEnd !== fEnd) {
        const note = `Feature clipped from ${fStart}-${fEnd} to pasted region ${clippedStart}-${clippedEnd}.`;
        next.note = next.note ? `${next.note} ${note}` : note;
        if (fType === 'cds') {
          next.type = 'misc_feature';
          const reviewNote = `Fragment of CDS ${next.name || next.qualifiers?.gene || 'unnamed'} clipped during paste. Annotation review required.`;
          next.note = `${next.note} ${reviewNote}`;
          if (next.qualifiers) {
            next.qualifiers = { ...next.qualifiers };
            delete next.qualifiers.translation;
            delete next.qualifiers.protein_id;
            const existing = next.qualifiers.note;
            next.qualifiers.note = Array.isArray(existing)
              ? [...existing, reviewNote]
              : existing
                ? [existing, reviewNote]
                : reviewNote;
          }
        }
      }
      added.push(next);
    }

    if (!added.length) return { features, addedCount: 0 };
    const merged = [...features, ...added].sort((a, b) => a.start - b.start);
    return { features: merged, addedCount: added.length };
  }

  /**
   * Transform compact unsaved diff markers into current 1-based coordinates.
   */
  static transformDiffSpans(prevSpans, diffOp, newLength = diffOp?.newLength || 0) {
    const spans = Array.isArray(prevSpans) ? prevSpans.map(s => ({ ...s })) : [];
    if (!diffOp) return spans;
    const len = Number(newLength) || 0;
    const next = [];

    if (diffOp.type === 'insert') {
      const pos = diffOp.start1;
      const insLen = diffOp.insertLength;
      for (const s of spans) {
        if (s.end1 < pos) {
          next.push(s);
        } else if (s.start1 >= pos) {
          next.push({ ...s, start1: s.start1 + insLen, end1: s.end1 + insLen });
        } else {
          next.push({ ...s, end1: s.end1 + insLen });
        }
      }
      next.push({ kind: 'insert', start1: pos, end1: pos + insLen - 1, delta: insLen, label: `+${insLen} bp` });
    } else if (diffOp.type === 'delete') {
      if (diffOp.wrapsOrigin) {
        const { start1, end1 } = diffOp;
        for (const s of spans) {
          if (s.end1 <= end1 || s.start1 >= start1) continue;
          const ns = Math.max(1, s.start1 - end1);
          const ne = Math.min(len, s.end1 - end1);
          if (ns <= ne) next.push({ ...s, start1: ns, end1: ne });
        }
        next.push({
          kind: 'delete_anchor',
          start1: 1,
          end1: 1,
          delta: diffOp.delta,
          label: `${diffOp.delta} bp (origin)`,
        });
      } else {
        const { start1, end1 } = diffOp;
        const delLen = end1 - start1 + 1;
        for (const s of spans) {
          if (s.end1 < start1) {
            next.push(s);
          } else if (s.start1 > end1) {
            next.push({ ...s, start1: s.start1 - delLen, end1: s.end1 - delLen });
          } else if (s.start1 < start1 && s.end1 > end1) {
            next.push({ ...s, end1: s.end1 - delLen });
          }
        }
        const anchor = Math.max(1, Math.min(len, start1));
        next.push({
          kind: 'delete_anchor',
          start1: anchor,
          end1: anchor,
          delta: -delLen,
          label: `-${delLen} bp`,
        });
      }
    } else if (diffOp.type === 'replace') {
      if (diffOp.wrapsOrigin) {
        const { start1, end1, newEnd1 } = diffOp;
        const shift = newEnd1 - end1;
        for (const s of spans) {
          if (s.end1 <= end1 || s.start1 >= start1) continue;
          const ns = Math.max(1, s.start1 + shift);
          const ne = Math.min(len, s.end1 + shift);
          if (ns <= ne) next.push({ ...s, start1: ns, end1: ne });
        }
        next.push({
          kind: 'replace',
          start1: 1,
          end1: Math.max(1, newEnd1),
          delta: diffOp.delta,
          label: `Replaced (${newEnd1} bp)`,
        });
      } else {
        const { start1, end1, newEnd1, delta } = diffOp;
        for (const s of spans) {
          if (s.end1 < start1) {
            next.push(s);
          } else if (s.start1 > end1) {
            next.push({ ...s, start1: s.start1 + delta, end1: s.end1 + delta });
          }
        }
        next.push({
          kind: 'replace',
          start1,
          end1: Math.max(start1, newEnd1),
          delta,
          label: delta === 0 ? `Edited ${newEnd1 - start1 + 1} bp` : `Replaced (${delta > 0 ? '+' : ''}${delta} bp)`,
        });
      }
    } else if (diffOp.type === 'set_origin') {
      const shift = diffOp.position - 1;
      const rotate = p => (((p - 1 - shift) % len) + len) % len + 1;
      for (const s of spans) {
        const ns = rotate(s.start1);
        const ne = rotate(s.end1);
        if (ns <= ne) {
          next.push({ ...s, start1: ns, end1: ne });
        } else {
          next.push({ ...s, start1: ns, end1: len });
          next.push({ ...s, start1: 1, end1: ne });
        }
      }
    } else if (diffOp.type === 'reverse_complement_record') {
      for (const s of spans) {
        next.push({
          ...s,
          start1: len - s.end1 + 1,
          end1: len - s.start1 + 1,
        });
      }
    }

    return SequenceEditEngine._mergeDiffSpans(next);
  }

  static _mergeDiffSpans(spans) {
    if (spans.length <= 1) return spans;
    const sorted = spans
      .filter(s => Number.isInteger(s.start1) && Number.isInteger(s.end1) && s.start1 >= 1 && s.end1 >= s.start1)
      .sort((a, b) => a.start1 - b.start1 || a.end1 - b.end1);
    const merged = [];
    for (const s of sorted) {
      const prev = merged[merged.length - 1];
      if (prev && prev.kind === s.kind && s.start1 <= prev.end1 + 1) {
        prev.end1 = Math.max(prev.end1, s.end1);
        prev.delta = (prev.delta || 0) + (s.delta || 0);
        if (prev.kind === 'insert') prev.label = `+${prev.end1 - prev.start1 + 1} bp`;
        else if (prev.kind === 'delete_anchor') prev.label = `${prev.delta} bp`;
        else prev.label = `Edited ${prev.end1 - prev.start1 + 1} bp`;
      } else {
        merged.push(s);
      }
    }
    return merged;
  }

  /**
   * Locate every CDS covering a 0-based genomic position and return its codon context.
   */
  static findCodonContexts(sequence, features, position0, { circular = false, geneticCodes = null } = {}) {
    const seq = typeof sequence === 'string' ? sequence.toUpperCase() : '';
    const length = seq.length;
    if (!length || !Number.isInteger(position0) || position0 < 0 || position0 >= length) return [];
    const GC = geneticCodes || SequenceEditEngine.getGeneticCodesClass();
    if (!GC) return [];

    const contexts = [];
    for (const feature of Array.isArray(features) ? features : []) {
      if (String(feature?.type || '').toLowerCase() !== 'cds') continue;
      const segs = SequenceEditEngine._extractSegments(feature, length);
      if (!segs.length) continue;

      const isRev = SequenceEditEngine.isReverseStrand(feature.strand);
      // Order segments in 5' -> 3' coding direction.
      const orderedSegs = isRev ? [...segs].reverse() : segs;
      const coords0 = [];
      for (const seg of orderedSegs) {
        if (isRev) {
          for (let p = seg.end; p >= seg.start; p--) coords0.push(p - 1);
        } else {
          for (let p = seg.start; p <= seg.end; p++) coords0.push(p - 1);
        }
      }

      const rawCodonStart = Array.isArray(feature.qualifiers?.codon_start)
        ? feature.qualifiers.codon_start[0]
        : feature.qualifiers?.codon_start;
      const codonStartOffset = Math.max(0, Math.min(2, (Number(rawCodonStart) || 1) - 1));
      const frameCoords0 = codonStartOffset > 0 ? coords0.slice(codonStartOffset) : coords0;
      const codingIdx = frameCoords0.indexOf(position0);
      if (codingIdx < 0) continue;

      const codonIdx = Math.floor(codingIdx / 3);
      const codonBaseStart = codonIdx * 3;
      if (codonBaseStart + 2 >= frameCoords0.length) continue;

      const codonPositions0 = [
        frameCoords0[codonBaseStart],
        frameCoords0[codonBaseStart + 1],
        frameCoords0[codonBaseStart + 2],
      ];
      const codingCodon = codonPositions0
        .map(pos0 => (isRev ? SequenceEditEngine.COMPLEMENT_MAP[seq[pos0]] || seq[pos0] : seq[pos0]))
        .join('');
      const table = GC.forContext(feature, features);
      const currentAminoAcid = GC.translateCodon(codingCodon, table);
      const synonymousGroups = GC.synonymousCodons(table);
      const name =
        feature.name ||
        (Array.isArray(feature.qualifiers?.gene) ? feature.qualifiers.gene[0] : feature.qualifiers?.gene) ||
        (Array.isArray(feature.qualifiers?.locus_tag)
          ? feature.qualifiers.locus_tag[0]
          : feature.qualifiers?.locus_tag) ||
        'CDS';

      contexts.push({
        feature,
        featureName: String(name),
        strand: isRev ? '-' : '+',
        circular,
        codonIndex1: codonIdx + 1,
        totalCodons: Math.floor(frameCoords0.length / 3),
        codonPositions0,
        genomicPositions1: codonPositions0.map(p => p + 1),
        codingCodon,
        currentAminoAcid,
        isStartPosition: codonIdx === 0,
        tableId: table.id,
        tableName: table.name,
        table,
        synonymousGroups,
      });
    }

    return contexts;
  }

  /**
   * Preview the biological and restriction-site impact of substituting a codon.
   */
  static previewCodonMutation(sequence, codonContext, targetCodingCodon, { circular = false, mapEngine = null, enzymeDb = null } = {}) {
    const seq = typeof sequence === 'string' ? sequence.toUpperCase() : '';
    const target = String(targetCodingCodon || '').toUpperCase().replace(/U/g, 'T');
    if (!/^[ACGT]{3}$/.test(target)) {
      throw new Error(`Invalid target codon: ${targetCodingCodon}`);
    }
    const isRev = codonContext.strand === '-';
    const table = codonContext.table;
    const GC = SequenceEditEngine.getGeneticCodesClass();
    const targetAminoAcid = GC ? GC.translateCodon(target, table) : table?.codons?.[target] || 'X';

    let mutationClass = 'missense';
    if (target === codonContext.codingCodon) {
      mutationClass = 'unchanged';
    } else if (codonContext.isStartPosition && GC?.isStartCodon(target, table) && !GC?.isStartCodon(codonContext.codingCodon, table)) {
      mutationClass = 'start_changed';
    } else if (codonContext.isStartPosition && GC?.isStartCodon(codonContext.codingCodon, table) && !GC?.isStartCodon(target, table)) {
      mutationClass = 'start_lost';
    } else if (targetAminoAcid === codonContext.currentAminoAcid) {
      mutationClass = 'synonymous';
    } else if (targetAminoAcid === '*' && codonContext.currentAminoAcid !== '*') {
      mutationClass = 'nonsense';
    } else if (codonContext.currentAminoAcid === '*' && targetAminoAcid !== '*') {
      mutationClass = 'readthrough';
    }

    // Build replacement bases ordered in ascending genomic coordinate order.
    const posPairs = codonContext.codonPositions0.map((pos0, i) => ({
      pos0,
      base: isRev ? SequenceEditEngine.COMPLEMENT_MAP[target[i]] || target[i] : target[i],
    }));
    const sortedPairs = [...posPairs].sort((a, b) => a.pos0 - b.pos0);
    const genomicReplacement = sortedPairs.map(p => p.base).join('');
    const isContiguous =
      sortedPairs.length === 3 &&
      sortedPairs[1].pos0 === sortedPairs[0].pos0 + 1 &&
      sortedPairs[2].pos0 === sortedPairs[1].pos0 + 1;

    const chars = seq.split('');
    for (const pair of posPairs) {
      chars[pair.pos0] = pair.base;
    }
    const mutatedSequence = chars.join('');

    const gainedEnzymes = [];
    const lostEnzymes = [];
    if (mapEngine && typeof mapEngine.findCircularRestrictionSites === 'function' && enzymeDb && seq.length <= 100_000) {
      const scanOpts = {
        enzymeDb,
        preset: 'nonredundant-commercial',
        maxCuts: 0,
        minRecognitionLength: 4,
        hideDegenerate: true,
      };
      const countSites = dna => {
        if (circular) {
          return mapEngine.findCircularRestrictionSites(dna, scanOpts);
        }
        // Linear local-window scan around mutated codon to avoid false wrap-around hits.
        const pad = 24;
        const minPos = Math.max(0, sortedPairs[0].pos0 - pad);
        const maxPos = Math.min(dna.length, sortedPairs[2].pos0 + 1 + pad);
        const windowSeq = dna.slice(minPos, maxPos);
        return mapEngine.findCircularRestrictionSites(windowSeq, scanOpts);
      };
      const before = new Map(countSites(seq).map(e => [e.name, e.cuts]));
      const after = new Map(countSites(mutatedSequence).map(e => [e.name, e.cuts]));
      const allNames = new Set([...before.keys(), ...after.keys()]);
      for (const name of allNames) {
        const b = before.get(name) || 0;
        const a = after.get(name) || 0;
        if (a > b) gainedEnzymes.push(name);
        else if (a < b) lostEnzymes.push(name);
      }
      gainedEnzymes.sort();
      lostEnzymes.sort();
    }

    return {
      targetCodingCodon: target,
      targetAminoAcid,
      mutationClass,
      isContiguous,
      genomicStart1: sortedPairs[0].pos0 + 1,
      genomicEnd1: sortedPairs[2].pos0 + 1,
      genomicReplacement,
      replacements: sortedPairs.map(p => ({ position1: p.pos0 + 1, base: p.base })),
      mutatedSequence,
      gainedEnzymes,
      lostEnzymes,
    };
  }

  /**
   * Compute 1-based inclusive range between two cut-site boundaries (0-based topCut0 or 1-based cutPos).
   */
  static computeInterSiteRange(sequenceLength, cutPos1A, cutPos1B, { circular = false, arc = 'forward' } = {}) {
    const length = Number(sequenceLength);
    if (!Number.isInteger(length) || length < 1) {
      throw new Error('Sequence length must be a positive integer.');
    }
    const normBoundary = pos => {
      const n = Number(pos);
      if (!Number.isFinite(n)) throw new Error('Cut position must be a finite number.');
      return ((Math.round(n) % length) + length) % length;
    };
    let a0 = normBoundary(cutPos1A);
    let b0 = normBoundary(cutPos1B);
    if (a0 === b0) {
      throw new Error('Choose two distinct restriction cut positions.');
    }
    if (arc === 'reverse') {
      if (!circular) {
        throw new Error('Complementary circular arc requires a circular sequence.');
      }
      [a0, b0] = [b0, a0];
    }

    if (a0 < b0) {
      return {
        start: a0 + 1,
        end: b0,
        wrapsOrigin: false,
        length: b0 - a0,
      };
    }
    if (!circular) {
      // On linear DNA, normalize ascending order.
      return {
        start: b0 + 1,
        end: a0,
        wrapsOrigin: false,
        length: a0 - b0,
      };
    }
    return {
      start: a0 + 1,
      end: b0,
      wrapsOrigin: true,
      length: length - a0 + b0,
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SequenceEditEngine;
}
if (typeof window !== 'undefined') {
  window.SequenceEditEngine = SequenceEditEngine;
}
