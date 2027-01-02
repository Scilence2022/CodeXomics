// @ts-check
/**
 * CloningProtocolGenerator - Deterministic wet-lab bench protocol and oligo
 * order-sheet generator grounded in verified in-silico cloning artifacts.
 *
 * Computes exact reaction stoichiometries (ng from bp lengths and molar ratios),
 * thermocycling parameters (annealing temperature from primer Tm, extension time
 * from simulated amplicon/plasmid length), purification grades, phosphatase
 * mitigations for non-directional/self-ligation warnings, and Colony PCR /
 * diagnostic digest / Sanger verification checklists.
 */
class CloningProtocolGenerator {
  static _round1(val) {
    return Number((Number(val) || 0).toFixed(1));
  }

  static _calcInsertMassNg(vectorNg, vectorBp, insertBp, molarRatio = 2) {
    if (!vectorBp || !insertBp) return null;
    const ng = vectorNg * molarRatio * (insertBp / vectorBp);
    return Number(Math.max(1, ng).toFixed(1));
  }

  static _calcPmol(massNg, lengthBp) {
    if (!massNg || !lengthBp) return null;
    // pmol = (mass_ng * 1000) / (length_bp * 650)
    return Number(((massNg * 1000) / (lengthBp * 650)).toFixed(4));
  }

  static _extensionSeconds(lengthBp, secPerKb = 30, minSec = 20) {
    return Math.max(minSec, Math.ceil((Math.max(1, lengthBp) / 1000) * secPerKb));
  }

  static _purificationGrade(lengthNt) {
    if (lengthNt >= 60) return 'PAGE or HPLC';
    if (lengthNt >= 45) return 'Standard Desalt (PAGE optional)';
    return 'Standard Desalt';
  }

  static _synthesisScale(lengthNt) {
    return lengthNt >= 60 ? '100 nmol' : '25 nmol';
  }

  /**
   * Build an order-ready oligo table from cloning primers, part primers,
   * annealed oligos, and verification (Colony PCR / Sanger) primers.
   */
  static buildOligoOrderSheet({
    primers = [],
    verificationPrimers = null,
    method = 'cloning',
    constructName = 'construct',
  } = {}) {
    const rows = [];
    const seen = new Map();

    const pushOligo = ({ name, sequence, role, purpose, fivePrimeMod = '', tm = null, aliasLabel = null }) => {
      const seq = String(sequence || '')
        .toUpperCase()
        .replace(/[^ACGTN]/g, '');
      if (!seq) return;
      const dedupeKey = `${seq}|${fivePrimeMod}`;
      const resolvedPurpose = purpose || role || method;
      if (seen.has(dedupeKey)) {
        const existing = seen.get(dedupeKey);
        const extraLabel = aliasLabel
          ? `${aliasLabel}: ${resolvedPurpose}`
          : resolvedPurpose;
        if (extraLabel && !existing.purpose.includes(extraLabel)) {
          existing.purpose = existing.purpose ? `${existing.purpose}; ${extraLabel}` : extraLabel;
        }
        return;
      }
      const len = seq.length;
      const row = {
        name: name || `${constructName}_${role || 'oligo'}_${rows.length + 1}`,
        sequence: seq,
        lengthNt: len,
        fivePrimeMod,
        scale: this._synthesisScale(len),
        purification: this._purificationGrade(len),
        annealingTmC: tm !== null && tm !== undefined ? this._round1(tm) : null,
        purpose: resolvedPurpose,
      };
      seen.set(dedupeKey, row);
      rows.push(row);
    };

    for (const p of Array.isArray(primers) ? primers : []) {
      if (!p?.sequence) continue;
      const needsPhos = method === 'mutagenesis' && p.role === 'forward' ? 'Optional (KLD kit phosphorylates)' : '';
      pushOligo({
        name: p.name,
        sequence: p.sequence,
        role: p.role,
        purpose: p.purpose || `${method} (${p.role || 'primer'})`,
        fivePrimeMod: p.fivePrimeMod || needsPhos,
        tm: p.tm,
      });
    }

    if (verificationPrimers) {
      for (const pair of verificationPrimers.colonyPcrPairs || []) {
        pushOligo({
          name: `${constructName}_ColPCR_F_${rows.length + 1}`,
          sequence: pair.forward?.sequence,
          role: 'colony_pcr_F',
          purpose: pair.label || 'Colony PCR Forward',
          tm: pair.forward?.tm,
        });
        pushOligo({
          name: `${constructName}_ColPCR_R_${rows.length + 1}`,
          sequence: pair.reverse?.sequence,
          role: 'colony_pcr_R',
          purpose: pair.label || 'Colony PCR Reverse',
          tm: pair.reverse?.tm,
        });
      }
      for (const sp of verificationPrimers.sangerPrimers || []) {
        pushOligo({
          name: sp.name || `${constructName}_Seq_${rows.length + 1}`,
          sequence: sp.sequence,
          role: 'sanger_seq',
          purpose: `Sanger sequencing (${sp.coversFrom ?? '?'}..${sp.coversTo ?? '?'} bp)`,
          tm: sp.tm,
          aliasLabel: sp.name || null,
        });
      }
    }

    return rows;
  }

  static _escapeXml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  static _escapeMdCell(text) {
    return String(text ?? '')
      .replace(/\|/g, '\\|')
      .replace(/\r?\n/g, ' ');
  }

  static svgToDataUri(svg) {
    const str = String(svg || '');
    if (!str) return '';
    if (typeof Buffer !== 'undefined') {
      return `data:image/svg+xml;base64,${Buffer.from(str, 'utf8').toString('base64')}`;
    }
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return `data:image/svg+xml;base64,${btoa(binary)}`;
  }

  static _getGelPhysicsConfig(percentage) {
    const pct = Number.isFinite(Number(percentage)) ? Math.min(3.0, Math.max(0.5, Number(percentage))) : 1.0;
    const configs = {
      0.5: { a: 32.33, b: 7.11 },
      0.7: { a: 32.8, b: 7.51 },
      0.8: { a: 31.86, b: 7.51 },
      1.0: { a: 30.54, b: 7.51 },
      1.2: { a: 30.03, b: 7.68 },
      1.5: { a: 28.28, b: 7.51 },
      2.0: { a: 25.22, b: 7.11 },
      2.5: { a: 22.12, b: 6.55 },
      3.0: { a: 21.17, b: 6.89 },
    };
    if (configs[pct]) return { percentage: pct, ...configs[pct] };
    const keys = Object.keys(configs)
      .map(Number)
      .sort((x, y) => x - y);
    const upperIdx = keys.findIndex(k => k > pct);
    const lo = keys[Math.max(0, upperIdx - 1)];
    const hi = keys[upperIdx === -1 ? keys.length - 1 : upperIdx];
    const t = hi === lo ? 0 : (pct - lo) / (hi - lo);
    return {
      percentage: pct,
      a: configs[lo].a + t * (configs[hi].a - configs[lo].a),
      b: configs[lo].b + t * (configs[hi].b - configs[lo].b),
    };
  }

  static _getStandardLadder(type = '1kb') {
    const ladders = {
      '1kb': {
        id: '1kb',
        name: '1 kb DNA Ladder',
        sizes: [10000, 8000, 6000, 5000, 4000, 3000, 2000, 1500, 1000, 700, 500, 300, 100],
        bright: new Set([3000, 1000, 500]),
      },
      '100bp': {
        id: '100bp',
        name: '100 bp DNA Ladder',
        sizes: [1500, 1200, 1000, 900, 800, 700, 600, 500, 400, 300, 200, 100],
        bright: new Set([1000, 500]),
      },
    };
    return ladders[type] || ladders['1kb'];
  }

  static _formatBpCompact(bp) {
    const n = Math.round(Number(bp) || 0);
    if (n >= 1000 && n % 1000 === 0) return `${n / 1000} kb`;
    if (n >= 1000 && n % 100 === 0) return `${(n / 1000).toFixed(1)} kb`;
    return `${n} bp`;
  }

  static buildDiagnosticGelLanes({
    constructName = 'Construct',
    constructLength = 0,
    vectorLengthBp = 0,
    method = null,
    verificationReport = null,
    verificationPrimers = null,
    customLanes = null,
  } = {}) {
    if (Array.isArray(customLanes) && customLanes.length > 0) {
      return customLanes
        .map((lane, idx) => ({
          label: String(lane?.label || `Lane ${idx + 1}`),
          assay: String(lane?.assay || 'Diagnostic'),
          fragments: (Array.isArray(lane?.fragments) ? lane.fragments : [])
            .map(v => Math.round(Number(typeof v === 'object' ? v?.length : v)))
            .filter(n => Number.isFinite(n) && n > 0)
            .sort((a, b) => b - a),
          allowEmpty: Boolean(lane?.allowEmpty),
          note: lane?.note || '',
        }))
        .filter(lane => lane.fragments.length > 0 || lane.allowEmpty);
    }

    const lanes = [];
    if (String(method || '').toLowerCase() === 'pcr' && constructLength > 0) {
      lanes.push({
        label: `${constructName} (PCR)`,
        assay: 'PCR Amplification Product',
        fragments: [Math.round(constructLength)],
        note: `Expected single PCR amplicon (${Math.round(constructLength)} bp)`,
      });
      lanes.push({
        label: 'NTC (No Template)',
        assay: 'Negative Control (NTC)',
        fragments: [],
        allowEmpty: true,
        note: 'No-template negative control — expect zero bands',
      });
      return lanes;
    }

    const diag = verificationReport?.recommendedDiagnosticDigest;
    const enzymesLabel = Array.isArray(diag?.enzymes) && diag.enzymes.length ? diag.enzymes.join('+') : 'Linear';

    if (Array.isArray(diag?.constructBandsBp) && diag.constructBandsBp.length > 0) {
      lanes.push({
        label: `${constructName} (${enzymesLabel})`,
        assay: `Diagnostic Digest (${enzymesLabel})`,
        fragments: diag.constructBandsBp.map(Number).filter(n => n > 0).sort((a, b) => b - a),
        note: 'Positive recombinant construct digest',
      });
    } else if (constructLength > 0) {
      lanes.push({
        label: `${constructName} (Linear)`,
        assay: 'Linearized Construct',
        fragments: [Math.round(constructLength)],
        note: 'Full-length recombinant construct',
      });
    }

    if (Array.isArray(diag?.emptyVectorBandsBp) && diag.emptyVectorBandsBp.length > 0) {
      lanes.push({
        label: `Empty Vector (${enzymesLabel})`,
        assay: `Empty Vector Digest (${enzymesLabel})`,
        fragments: diag.emptyVectorBandsBp.map(Number).filter(n => n > 0).sort((a, b) => b - a),
        note: 'Negative control backbone digest',
      });
    } else if (vectorLengthBp > 0) {
      lanes.push({
        label: 'Empty Vector (Linear)',
        assay: 'Empty Vector Backbone',
        fragments: [Math.round(vectorLengthBp)],
        note: 'Negative control backbone',
      });
    }

    for (const pair of verificationPrimers?.colonyPcrPairs || []) {
      const posBp = Math.round(Number(pair?.expectedConstructBandBp) || 0);
      const negBp = Math.round(Number(pair?.expectedEmptyVectorBandBp) || 0);
      const shortLabel = String(pair?.label || 'Colony PCR').replace(/\s*\([^)]*\)/g, '').trim();
      if (posBp > 0) {
        lanes.push({
          label: `${shortLabel} (+)`,
          assay: pair?.label || 'Colony PCR (+)',
          fragments: [posBp],
          note:
            negBp === 0
              ? `Positive clone (${posBp} bp); empty vector yields no amplicon`
              : `Positive clone (${posBp} bp vs ${negBp} bp empty vector)`,
        });
      }
      if (negBp > 0 && lanes.length < 6) {
        lanes.push({
          label: `${shortLabel} (Empty)`,
          assay: `${pair?.label || 'Colony PCR'} — Empty Vector`,
          fragments: [negBp],
          note: `Empty vector negative control (${negBp} bp)`,
        });
      }
    }

    return lanes;
  }

  /**
   * Render a standalone, deterministic, publication-grade SVG agarose gel
   * electrophoresis figure using logarithmic migration physics (d = a - b*log10(bp)).
   */
  static renderDiagnosticGelSvg({
    constructName = 'Construct',
    reportReference = '',
    gelPercentage = 1.0,
    ladderType = null,
    lanes = [],
    digestEnzymes = [],
  } = {}) {
    const validLanes = (Array.isArray(lanes) ? lanes : []).filter(
      lane => (Array.isArray(lane?.fragments) && lane.fragments.length > 0) || lane?.allowEmpty
    );
    const allSizes = validLanes.flatMap(l => (Array.isArray(l.fragments) ? l.fragments : []));
    if (!validLanes.length || !allSizes.length) return '';

    const maxFrag = Math.max(...allSizes);
    const chosenLadderType = ladderType || (maxFrag <= 1500 ? '100bp' : '1kb');
    const ladder = this._getStandardLadder(chosenLadderType);
    const physics = this._getGelPhysicsConfig(gelPercentage);

    const migDistance = bp => {
      const safeBp = Math.max(50, Number(bp) || 100);
      return physics.a - physics.b * Math.log10(safeBp);
    };

    const allRefSizes = [...ladder.sizes, ...allSizes];
    const minDist = Math.min(...allRefSizes.map(migDistance));
    const maxDist = Math.max(...allRefSizes.map(migDistance));
    const span = Math.max(1, maxDist - minDist);

    const laneCount = validLanes.length + 1; // Ladder + sample lanes
    const leftAxisWidth = 76;
    const lanePitch = Math.max(118, Math.min(152, Math.floor(680 / laneCount)));
    const padRight = 32;
    const width = Math.max(560, leftAxisWidth + laneCount * lanePitch + padRight);
    const headerHeight = 86;
    const gelTop = headerHeight + 10;
    const wellHeight = 10;
    const trackTop = gelTop + 28;
    const trackHeight = 290;
    const gelBottom = trackTop + trackHeight + 18;
    const footerHeight = 62;
    const height = gelBottom + footerHeight;

    const yForBp = bp => {
      const norm = (migDistance(bp) - minDist) / span;
      return trackTop + Math.max(0.03, Math.min(0.97, norm)) * trackHeight;
    };

    const wrapLabel = (text, maxChars = 16) => {
      const words = String(text || '').split(/\s+/).filter(Boolean);
      const out = [];
      let line = '';
      for (const word of words) {
        if (!line) {
          line = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
        } else if ((line + ' ' + word).length <= maxChars) {
          line += ' ' + word;
        } else {
          out.push(line);
          line = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
          if (out.length === 2) break;
        }
      }
      if (line && out.length < 2) out.push(line);
      return out.length ? out : ['Lane'];
    };

    const parts = [];
    parts.push(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${this._escapeXml(`Simulation · ${reportReference} · Diagnostic Agarose Gel Electrophoresis for ${constructName}`)}">`
    );
    parts.push('<defs>');
    parts.push(
      '<linearGradient id="gelBg" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="#0f172a"/>' +
        '<stop offset="100%" stop-color="#020617"/>' +
      '</linearGradient>'
    );
    parts.push(
      '<linearGradient id="bandGlow" x1="0" y1="0" x2="1" y2="0">' +
        '<stop offset="0%" stop-color="#fb923c" stop-opacity="0.72"/>' +
        '<stop offset="18%" stop-color="#fde047" stop-opacity="0.98"/>' +
        '<stop offset="82%" stop-color="#fde047" stop-opacity="0.98"/>' +
        '<stop offset="100%" stop-color="#fb923c" stop-opacity="0.72"/>' +
      '</linearGradient>'
    );
    parts.push(
      '<linearGradient id="ladderGlow" x1="0" y1="0" x2="1" y2="0">' +
        '<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.65"/>' +
        '<stop offset="20%" stop-color="#bae6fd" stop-opacity="0.95"/>' +
        '<stop offset="80%" stop-color="#bae6fd" stop-opacity="0.95"/>' +
        '<stop offset="100%" stop-color="#38bdf8" stop-opacity="0.65"/>' +
      '</linearGradient>'
    );
    parts.push('</defs>');

    // Outer frame & dark UV gel slab
    parts.push(`<rect x="0" y="0" width="${width}" height="${height}" rx="10" fill="#0b1120"/>`);
    parts.push(
      `<rect x="${leftAxisWidth - 8}" y="${gelTop}" width="${width - leftAxisWidth - padRight + 16}" height="${gelBottom - gelTop}" rx="8" fill="url(#gelBg)" stroke="#334155" stroke-width="1.2"/>`
    );

    // Title
    const subtitleEnzymes =
      Array.isArray(digestEnzymes) && digestEnzymes.length ? ` · Digest: ${digestEnzymes.join(' + ')}` : '';
    parts.push(
      `<text x="20" y="26" fill="#f8fafc" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="14" font-weight="600">${this._escapeXml(`In-Silico Diagnostic Gel — ${constructName}`)}</text>`
    );
    parts.push(
      `<text x="20" y="44" fill="#94a3b8" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="11.5">${this._escapeXml(`${physics.percentage}% Agarose · ${ladder.name}${subtitleEnzymes}`)}</text>`
    );

    // Subtle migration direction cue on left margin
    parts.push(
      `<text x="14" y="${trackTop + 10}" fill="#64748b" font-family="monospace" font-size="10">(-)</text>` +
      `<text x="14" y="${trackTop + trackHeight}" fill="#64748b" font-family="monospace" font-size="10">(+)</text>`
    );

    const allDisplayLanes = [{ label: 'Ladder (M)', isLadder: true, fragments: ladder.sizes }, ...validLanes];
    const bandWidth = Math.min(62, lanePitch - 44);

    allDisplayLanes.forEach((lane, colIdx) => {
      const cx = leftAxisWidth + colIdx * lanePitch + lanePitch / 2;
      const bx = cx - bandWidth / 2;

      // Lane header text
      const lines = wrapLabel(lane.label, Math.max(12, Math.floor(lanePitch / 7.5)));
      lines.forEach((line, li) => {
        const y = 66 + li * 13;
        parts.push(
          `<text x="${cx}" y="${y}" text-anchor="middle" fill="${lane.isLadder ? '#7dd3fc' : '#e2e8f0'}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="${lane.isLadder ? '600' : '500'}">${this._escapeXml(line)}</text>`
        );
      });

      // Lane separator
      if (colIdx > 0) {
        const sepX = leftAxisWidth + colIdx * lanePitch;
        parts.push(
          `<line x1="${sepX}" y1="${gelTop + 6}" x2="${sepX}" y2="${gelBottom - 6}" stroke="#1e293b" stroke-width="1" stroke-dasharray="3,4"/>`
        );
      }

      // Sample well
      parts.push(
        `<rect x="${bx - 2}" y="${gelTop + 8}" width="${bandWidth + 4}" height="${wellHeight}" rx="2" fill="#020617" stroke="#475569" stroke-width="1"/>`
      );

      // Bands
      const sorted = [...(lane.fragments || [])].sort((a, b) => b - a);
      if (sorted.length === 0 && lane.allowEmpty) {
        parts.push(
          `<text x="${cx}" y="${(trackTop + trackHeight * 0.45).toFixed(1)}" text-anchor="middle" fill="#64748b" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="10" font-style="italic">No band</text>`
        );
      }
      let prevLabelY = -999;
      for (const bp of sorted) {
        const y = yForBp(bp);
        const isAnchor = lane.isLadder && ladder.bright.has(bp);
        const bandH = isAnchor ? 4.4 : lane.isLadder ? 2.6 : Math.max(3.2, Math.min(5.2, 2.2 + Math.log10(bp) * 0.7));
        const opacity = isAnchor ? 0.98 : lane.isLadder ? 0.72 : 0.94;
        parts.push(
          `<rect x="${bx}" y="${(y - bandH / 2).toFixed(1)}" width="${bandWidth}" height="${bandH.toFixed(1)}" rx="1.6" fill="${lane.isLadder ? 'url(#ladderGlow)' : 'url(#bandGlow)'}" opacity="${opacity}"/>`
        );

        if (lane.isLadder) {
          // Draw crisp ladder tick labels on the left axis (skip crowded neighbors < 12px apart)
          if (y - prevLabelY >= 13 || isAnchor) {
            const labelY = Math.max(prevLabelY + 12, y);
            prevLabelY = labelY;
            parts.push(
              `<text x="${leftAxisWidth - 13}" y="${(labelY + 3.5).toFixed(1)}" text-anchor="end" fill="${isAnchor ? '#e0f2fe' : '#94a3b8'}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="10" font-weight="${isAnchor ? '600' : '400'}">${this._escapeXml(this._formatBpCompact(bp))}</text>`
            );
          }
        } else {
          // Label each diagnostic band beside/above band with anti-overlap spacing
          const labelY = y - prevLabelY < 13 ? prevLabelY + 13 : y;
          prevLabelY = labelY;
          parts.push(
            `<text x="${(bx + bandWidth + 5).toFixed(1)}" y="${(labelY + 3.5).toFixed(1)}" fill="#fef08a" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="10">${this._escapeXml(`${bp} bp`)}</text>`
          );
        }
      }
    });

    // Legend footer
    parts.push(
      `<text x="20" y="${height - 34}" fill="#f8fafc" font-size="12">${this._escapeXml('SIMULATION · ' + (reportReference || 'No report reference') + ' · No observed result')}</text>`
    );
    parts.push(
      `<text x="20" y="${height - 16}" fill="#94a3b8" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="10.5">${this._escapeXml(`Deterministic log-migration simulation (d = ${physics.a.toFixed(2)} - ${physics.b.toFixed(2)}·log₁₀(bp)) · Generated by CodeXomics`)}</text>`
    );
    parts.push('</svg>');
    return parts.join('\n');
  }

  /**
   * Generate a complete, simulation-grounded experimental design report &
   * wet-lab protocol (including deterministic diagnostic gel SVG) for a construct.
   */
  static generate({
    construct = null,
    method = null,
    vectorLengthBp = null,
    insertLengthBp = null,
    ampliconLengthBp = null,
    parts = null,
    partLengthsBp = null,
    vectorPreparation = null,
    vectorAmpliconLengthBp = null,
    primers = [],
    verificationPrimers = null,
    verificationReport = null,
    enzymes = [],
    mutation = null,
    vectorMassNg = 50,
    partCount = 1,
    includeGelFigure = true,
    gelImageRef = null,
    gelLanes = null,
    reportTitle = null,
    protocols = null,
  } = {}) {
    const Evaluator =
      typeof window !== 'undefined' && window.ProtocolRecipeEvaluator
        ? window.ProtocolRecipeEvaluator
        : typeof require === 'function'
          ? require('../protocol/ProtocolRecipeEvaluator')
          : null;
    const pcrProto = protocols?.pcr || null;
    const asmProto = protocols?.assembly || null;
    const digestProto = protocols?.digest || null;
    const mutProto = protocols?.mutagenesis || null;
    const crisprProto = protocols?.crispr || null;
    const transProto = protocols?.transformation || null;
    const hasCustomProtocols = Boolean(Evaluator && (pcrProto || asmProto || digestProto || mutProto || crisprProto || transProto));
    const op = String(method || construct?.operation || 'nebuilder').toLowerCase();
    const meta = construct?.metadata || {};
    const Cloning =
      typeof window !== 'undefined' && window.CloningOperations
        ? window.CloningOperations
        : typeof require === 'function'
          ? require('../CloningOperations')
          : null;
    const constructName = construct?.name || 'recombinant_construct';
    const constructId = construct?.constructId || null;
    const constructLength = construct?.length || construct?.sequence?.length || 0;
    const topology = construct?.topology || 'circular';

    const evidence = typeof module !== 'undefined' && module.exports
      ? require('../../../shared/report-evidence') : window.ReportEvidence;
    verificationReport = evidence.reviewedChecks(verificationReport);
    const length = value => Number.isSafeInteger(value) && value > 0 ? value : null;
    const effPartCount = Math.max(1, Number(partCount) || Number(construct?.metadata?.partCount) || 1);
    partCount = effPartCount;
    const rawPartsInput = Array.isArray(parts)
      ? parts
      : Array.isArray(construct?.metadata?.parts)
        ? construct.metadata.parts
        : Array.isArray(partLengthsBp)
          ? partLengthsBp.map((len, idx) => ({ name: `part_${idx + 1}`, lengthBp: len }))
          : Array.isArray(construct?.metadata?.partLengthsBp)
            ? construct.metadata.partLengthsBp.map((len, idx) => ({ name: `part_${idx + 1}`, lengthBp: len }))
            : [];
    const resolvedParts = rawPartsInput
      .map((p, idx) => ({
        name: p?.name || `part_${idx + 1}`,
        lengthBp: length(p?.lengthBp),
        ampliconLengthBp: length(p?.ampliconLengthBp ?? p?.lengthBp),
      }))
      .filter(p => p.lengthBp !== null);
    const hasExactMultiPartLengths = effPartCount > 1 && resolvedParts.length === effPartCount;
    const effVectorPrep = String(vectorPreparation || construct?.metadata?.vectorPreparation || '').toLowerCase() || null;
    const effInsertBp = length(
      insertLengthBp ??
        construct?.metadata?.insertInterval?.length ??
        (effPartCount === 1 && resolvedParts.length === 1 ? resolvedParts[0].lengthBp : null)
    );
    const effVectorBp = length(vectorLengthBp ?? construct?.metadata?.vectorLengthBp);
    const effVectorAmpliconBp = length(vectorAmpliconLengthBp ?? construct?.metadata?.vectorAmpliconLengthBp ?? (effVectorPrep === 'pcr' ? effVectorBp : null));
    const effAmpliconBp = length(
      ampliconLengthBp ??
        (op === 'mutagenesis'
          ? constructLength
          : hasExactMultiPartLengths
            ? Math.max(...resolvedParts.map(p => p.ampliconLengthBp || p.lengthBp))
            : effInsertBp)
    );
    // A single aggregate length cannot establish individual component quantities.
    const missingLengths = op === 'pcr' ? !effAmpliconBp
      : op === 'mutagenesis' ? !length(constructLength)
      : op === 'gateway_lr' ? false
      : !effVectorBp ||
        (op !== 'oligo_annealing' &&
          (effPartCount > 1 ? !hasExactMultiPartLengths : !effInsertBp));

    const diagnostics = verificationReport?.diagnostics || [];
    const diagCodes = new Set(diagnostics.map(d => d.code));
    const warnings = [...(construct?.warnings || [])];
    const hasSelfLigationRisk =
      diagCodes.has('VECTOR_SELF_LIGATION_RISK') ||
      diagCodes.has('NON_DIRECTIONAL_RISK') ||
      Boolean(construct?.metadata?.vectorSelfLigationRisk) ||
      Boolean(construct?.metadata?.nonDirectional);

    const oligoOrderSheet = this.buildOligoOrderSheet({
      primers,
      verificationPrimers,
      method: op,
      constructName,
    });

    // Compute recommended annealing temperature from cloning primers (using PCR protocol rule if supplied)
    const cloningTms = (Array.isArray(primers) ? primers : [])
      .map(p => Number(p?.tm))
      .filter(v => Number.isFinite(v) && v > 30);
    const recommendedTa = missingLengths ? null :
      pcrProto && Evaluator
        ? Evaluator.calculateRecommendedTa(cloningTms, pcrProto)
        : cloningTms.length
          ? this._round1(Math.min(72, Math.min(...cloningTms) + 1))
          : 60.0;

    const protocolsUsed = {};
    const recordProto = (slot, p) => {
      if (!p?.id) return;
      protocolsUsed[slot] = {
        id: p.id,
        name: p.name,
        vendor: p.vendor,
        catalogNumber: p.catalogNumber || '',
        source: ['builtin', 'user'].includes(p.source) ? p.source : null,
        version: typeof p.version === 'string' ? p.version : null,
      };
    };

    const formatEvaluatorReagents = mix =>
      (mix?.components || []).map(c => {
        const vol = c.perReactionUl !== null ? `${c.perReactionUl} µL` : 'variable µL';
        return `${c.name}: ${vol}${c.finalConc ? ` (${c.finalConc})` : ''}`;
      });

    const asmCompatibleWithOp = Boolean(
      asmProto &&
        (!Array.isArray(asmProto.compatibility?.cloningMethods) ||
          asmProto.compatibility.cloningMethods.length === 0 ||
          asmProto.compatibility.cloningMethods.map(m => String(m).toLowerCase()).includes(op))
    );
    const steps = [];

    if (missingLengths) {
      warnings.push('Incomplete report. Source lengths are missing or not recorded per component. Quantities and dependent instructions withheld.');
      recordProto('transformation', transProto);
    }
    const range = asmProto?.compatibility?.partCountRange;
    if (asmCompatibleWithOp && Array.isArray(range) && partCount > range[1]) {
      warnings.push(`Selected assembly kit "${asmProto.name}" is rated for ${range[0]}–${range[1]} insert part(s), but this design has ${partCount} parts.`);
    }

    // Step 1: Fragment / Oligo preparation
    if (missingLengths) {
      recordProto('pcr', pcrProto);
    } else if (op === 'oligo_annealing' && hasCustomProtocols && crisprProto) {
      recordProto('crispr', crisprProto);
      const mix = Evaluator.calculateMix(crisprProto, { enzymes });
      steps.push({
        stepNumber: 1,
        title: `Oligo Phosphorylation & Duplex Annealing (${crisprProto.shortName || crisprProto.name})`,
        protocolId: crisprProto.id,
        reagents: formatEvaluatorReagents(mix),
        thermocycler: mix.incubationSteps,
      });
    } else if (op === 'oligo_annealing') {
      steps.push({
        stepNumber: 1,
        title: 'Oligo Phosphorylation & Duplex Annealing',
        reagents: [
          'Top oligo (100 µM): 1.0 µL',
          'Bottom oligo (100 µM): 1.0 µL',
          '10X T4 DNA Ligase Buffer (contains ATP): 1.0 µL',
          'T4 Polynucleotide Kinase (PNK, 10 U/µL): 0.5 µL',
          'Nuclease-free water: 6.5 µL (Total: 10 µL)',
        ],
        thermocycler: [
          '37°C for 30 min (5′-phosphorylation)',
          '95°C for 5 min (denaturation)',
          'Ramp down from 95°C to 25°C at 0.1°C/sec (~12 min)',
          'Dilute annealed duplex 1:200 in nuclease-free water before ligation',
        ],
      });
    } else if (op === 'mutagenesis' && hasCustomProtocols && mutProto) {
      recordProto('mutagenesis', mutProto);
      const mix = Evaluator.calculateMix(mutProto, { ampliconLengthBp: constructLength });
      steps.push({
        stepNumber: 2,
        title: `Mutagenesis Circularization & Template Removal (${mutProto.shortName || mutProto.name})`,
        protocolId: mutProto.id,
        reagents: formatEvaluatorReagents(mix),
        thermocycler: [...mix.thermocyclerSteps, ...mix.incubationSteps],
      });
    } else if (op === 'mutagenesis') {
      const extSec = this._extensionSeconds(constructLength, 30, 30);
      steps.push({
        stepNumber: 1,
        title: `Exponential Whole-Plasmid Mutagenesis PCR (${mutation?.aaMutation || 'SDM'})`,
        reagents: [
          'Q5 Hot Start High-Fidelity 2X Master Mix: 12.5 µL',
          'Forward mutagenic primer (10 µM): 1.25 µL (final 0.5 µM)',
          'Reverse primer (10 µM): 1.25 µL (final 0.5 µM)',
          `Parental template plasmid (1–25 ng): 1.0 µL (${constructLength} bp)`,
          'Nuclease-free water to 25.0 µL',
        ],
        thermocycler: [
          'Initial denaturation: 98°C for 30 s',
          `25 cycles: 98°C 10 s → ${recommendedTa}°C 20 s → 72°C ${extSec} s (30 s/kb)`,
          'Final extension: 72°C for 2 min; hold at 4°C',
        ],
      });
    } else if (op === 'gateway_lr') {
      steps.push({
        stepNumber: 1,
        title: 'Entry Clone & Destination Vector Preparation (No PCR Required)',
        reagents: [
          'Verify Entry Clone (attL1–cargo–attL2) concentration (50–150 ng/µL) and Destination Vector (pDEST, 150 ng/µL)',
          'Use ccdB-sensitive E. coli (e.g., DH5α / OmniMAX 2) for post-LR selection against unreacted pDEST',
        ],
      });
    } else if (op !== 'gateway_lr' && hasCustomProtocols && pcrProto) {
      recordProto('pcr', pcrProto);
      const maxPcrBp =
        effVectorPrep === 'pcr' && effVectorAmpliconBp
          ? Math.max(effAmpliconBp, effVectorAmpliconBp)
          : effAmpliconBp;
      const pcrMix = Evaluator.calculateMix(pcrProto, {
        ampliconLengthBp: maxPcrBp,
        annealingTempC: recommendedTa,
        plasmidTemplate: true,
      });
      const perFragmentSchedule = [];
      if (hasExactMultiPartLengths) {
        for (const p of resolvedParts) {
          const pBp = p.ampliconLengthBp || p.lengthBp;
          const pExt = Evaluator.calcExtensionSeconds(pBp, pcrProto);
          perFragmentSchedule.push(`Insert "${p.name}" (${pBp} bp amplicon): extension ${pExt} s`);
        }
      }
      if (effVectorPrep === 'pcr' && effVectorAmpliconBp) {
        const vecExt = Evaluator.calcExtensionSeconds(effVectorAmpliconBp, pcrProto);
        perFragmentSchedule.push(
          `Vector backbone inverse PCR (${effVectorAmpliconBp} bp amplicon): extension ${vecExt} s; treat with DpnI (1 µL, 37°C 15–30 min) to digest circular plasmid template before purification.`
        );
      } else if (meta.linearizationEnzyme && ['nebuilder', 'gibson', 'in_fusion'].includes(op)) {
        const linProf = typeof Cloning?.enzymeDatabase === 'function' ? Cloning.enzymeDatabase().getReactionProfile?.(meta.linearizationEnzyme) : null;
        perFragmentSchedule.push(
          `Vector linearization by single restriction digest: digest parental vector with ${meta.linearizationEnzyme} (${linProf?.buffer || 'rCutSmart'} buffer, ${linProf?.tempC || 37}°C for 1 h), heat-inactivate or column-purify linear backbone before assembly.`
        );
      }
      if (Number.isFinite(meta.unifiedTaC) && partCount > 1) {
        const displayUnifiedTa = Number.isFinite(recommendedTa) ? recommendedTa : meta.unifiedTaC;
        perFragmentSchedule.push(
          `Unified multi-part annealing temperature: ${displayUnifiedTa}°C${Number.isFinite(meta.taSpreadC) ? ` (cross-reaction spread ΔTa = ${meta.taSpreadC}°C)` : ''} — all part PCRs can run simultaneously on one thermocycler block.`
        );
      }
      const pcrCountLabel =
        partCount > 1
          ? effVectorPrep === 'pcr'
            ? `${partCount} Insert Parts + Vector Linearization PCR`
            : `${partCount} Parts`
          : effVectorPrep === 'pcr'
            ? 'Insert + Vector Linearization PCR'
            : null;
      steps.push({
        stepNumber: 1,
        title: pcrCountLabel
          ? `High-Fidelity PCR Amplification (${pcrCountLabel} — ${pcrProto.shortName || pcrProto.name})`
          : `High-Fidelity PCR Amplification (${pcrProto.shortName || pcrProto.name})`,
        protocolId: pcrProto.id,
        reagents: formatEvaluatorReagents(pcrMix),
        thermocycler: [
          ...pcrMix.thermocyclerSteps,
          ...perFragmentSchedule,
          ...pcrMix.mitigations,
          'Verify single expected band on 1% agarose gel and column-purify before downstream assembly.',
        ],
      });
    } else {
      const extSec = this._extensionSeconds(effAmpliconBp, 30, 20);
      const perFragmentSchedule = [];
      if (hasExactMultiPartLengths) {
        for (const p of resolvedParts) {
          const pBp = p.ampliconLengthBp || p.lengthBp;
          perFragmentSchedule.push(
            `Insert "${p.name}" (${pBp} bp amplicon): 72°C extension ${this._extensionSeconds(pBp, 30, 20)} s (30 s/kb)`
          );
        }
      }
      if (effVectorPrep === 'pcr' && effVectorAmpliconBp) {
        perFragmentSchedule.push(
          `Vector backbone inverse PCR (${effVectorAmpliconBp} bp amplicon): 72°C extension ${this._extensionSeconds(effVectorAmpliconBp, 30, 20)} s (30 s/kb) + DpnI digest (1 µL, 37°C 15–30 min) to remove circular parental plasmid.`
        );
      } else if (meta.linearizationEnzyme && ['nebuilder', 'gibson', 'in_fusion'].includes(op)) {
        const linProf = typeof Cloning?.enzymeDatabase === 'function' ? Cloning.enzymeDatabase().getReactionProfile?.(meta.linearizationEnzyme) : null;
        perFragmentSchedule.push(
          `Vector linearization by single restriction digest: digest parental vector with ${meta.linearizationEnzyme} (${linProf?.buffer || 'rCutSmart'} buffer, ${linProf?.tempC || 37}°C for 1 h) and column-purify linear backbone before assembly.`
        );
      }
      if (Number.isFinite(meta.unifiedTaC) && partCount > 1) {
        const displayUnifiedTa = Number.isFinite(recommendedTa) ? recommendedTa : meta.unifiedTaC;
        perFragmentSchedule.push(
          `Unified multi-part annealing temperature: ${displayUnifiedTa}°C${Number.isFinite(meta.taSpreadC) ? ` (cross-reaction spread ΔTa = ${meta.taSpreadC}°C)` : ''} — all part PCRs can run simultaneously on one thermocycler block.`
        );
      }
      const titleSuffix =
        partCount > 1
          ? effVectorPrep === 'pcr'
            ? `(${partCount} Insert Parts + Vector Linearization PCR)`
            : `(${partCount} Insert Parts)`
          : effVectorPrep === 'pcr'
            ? '(Insert + Vector Linearization PCR)'
            : 'of Insert';
      steps.push({
        stepNumber: 1,
        title: `High-Fidelity PCR Amplification ${titleSuffix}`,
        reagents: [
          'Q5 High-Fidelity 2X Master Mix: 25.0 µL (per 50 µL reaction)',
          'Forward primer (10 µM): 2.5 µL (final 0.5 µM)',
          'Reverse primer (10 µM): 2.5 µL (final 0.5 µM)',
          'Template DNA (1–10 ng plasmid or 50–250 ng gDNA): 1.0 µL',
          'Nuclease-free water to 50.0 µL',
        ],
        thermocycler: [
          'Initial denaturation: 98°C for 30 s',
          `30 cycles: 98°C 10 s → ${recommendedTa}°C 20 s → 72°C ${extSec} s (30 s/kb for ${effAmpliconBp} bp)`,
          ...perFragmentSchedule,
          'Final extension: 72°C for 2 min; hold at 4°C',
          'Verify single band on 1% agarose gel and column-purify (add DpnI 1 µL for 15 min at 37°C if amplified from a plasmid carrying the same antibiotic marker)',
        ],
      });
    }

    // Step 2: Assembly / Ligation / KLD / PCR Verification
    let stoichiometry = null;
    if (missingLengths) {
      // Keep the report header and the audit data even when no steps can be emitted.
      recordProto('assembly', asmProto);
    } else if (op === 'pcr') {
      const pcrGelPct =
        Number(verificationReport?.recommendedGelPercentage) ||
        (constructLength > 0 && constructLength < 300
          ? 2.0
          : constructLength < 800
            ? 1.5
            : constructLength <= 4000
              ? 1.0
              : 0.8);
      const pcrLadder =
        verificationReport?.recommendedLadder === '100bp' || (constructLength > 0 && constructLength <= 1200)
          ? '100 bp DNA Ladder'
          : '1 kb DNA Ladder';
      const pcrCheckReagents = [
        `Load 5 µL PCR product + 1 µL 6X Loading Dye (omit dye if master mix contains tracking dye) alongside 5 µL ${pcrLadder} on a ${pcrGelPct}% agarose gel.`,
        'Always include a No-Template Control (NTC) lane to verify absence of reagent contamination or primer-dimer artifacts.',
        `Confirm a single sharp band at ${constructLength} bp, then purify the remaining reaction by spin-column cleanup (or gel extraction if minor non-specific bands appear).`,
      ];
      const pcrCheckSteps = [
        `Run ${pcrGelPct}% agarose gel (1X TAE/TBE) at 100–120 V for 30–45 min and visualize under UV / blue light.`,
        'Quantify purified amplicon by NanoDrop / Qubit (target A260/A280 ≈ 1.8–2.0).',
      ];
      if (hasCustomProtocols && transProto && /sanger|colony_pcr/i.test(transProto.id || '')) {
        recordProto('screening', transProto);
        const sMix = Evaluator.calculateMix(transProto, {});
        pcrCheckReagents.push(...formatEvaluatorReagents(sMix), ...sMix.mitigations);
        pcrCheckSteps.push(...sMix.incubationSteps);
      }
      const offTargetCount = Array.isArray(construct?.metadata?.offTargetAmplicons)
        ? construct.metadata.offTargetAmplicons.length
        : Number(construct?.metadata?.offTargetAmplicons) || 0;
      steps.push({
        stepNumber: 2,
        title: `Agarose Gel Verification & Product Purification (${constructLength} bp)`,
        reagents: pcrCheckReagents,
        thermocycler: pcrCheckSteps,
        verificationCriteria: [
          `Expected amplicon size: ${constructLength} bp on ${pcrGelPct}% agarose gel (${pcrLadder})`,
          'NTC lane must show no amplification bands',
          ...(offTargetCount > 0
            ? [`Caution: ${offTargetCount} predicted off-target amplicon(s) — verify band size carefully or optimize Ta`]
            : ['In-silico specificity check: unique amplicon, 0 predicted off-target products']),
        ],
      });
    } else if ((op === 'restriction_insertion' || op === 'linear_ligation') && hasCustomProtocols && digestProto) {
      recordProto('digest', digestProto);
      const mix = Evaluator.calculateMix(digestProto, {
        vectorLengthBp: effVectorBp,
        insertLengthBp: effInsertBp,
        vectorMassNg,
        partCount,
        enzymes,
        hasSelfLigationRisk,
      });
      stoichiometry = mix.stoichiometry;
      const digestLines = (mix.digestComponents || []).map(
        d => `Digest — ${d.name}: ${d.perReactionUl ?? 'variable'} µL${d.finalConc ? ` (${d.finalConc})` : ''}`
      );
      steps.push({
        stepNumber: 2,
        title: `Restriction Digestion & Ligation (${digestProto.shortName || digestProto.name})`,
        protocolId: digestProto.id,
        reagents: [...digestLines, ...mix.mitigations, ...formatEvaluatorReagents(mix)],
        thermocycler: mix.incubationSteps,
      });
    } else if (op === 'restriction_insertion' || op === 'linear_ligation') {
      const molarRatio = 3;
      const insertNg = this._calcInsertMassNg(vectorMassNg, effVectorBp, effInsertBp, molarRatio);
      stoichiometry = {
        vectorMassNg,
        vectorLengthBp: effVectorBp,
        vectorPmol: this._calcPmol(vectorMassNg, effVectorBp),
        insertMassNg: insertNg,
        insertLengthBp: effInsertBp,
        insertPmol: this._calcPmol(insertNg, effInsertBp),
        molarRatio: `1:${molarRatio} (vector:insert)`,
      };
      const digestReagents = [
        `Vector backbone (${effVectorBp} bp, 1 µg) & purified PCR insert (${effInsertBp} bp)`,
        `Restriction enzyme(s): ${enzymes.length ? enzymes.join(' + ') : 'selected MCS enzyme pair'} (1 µL each, 10–20 U)`,
        '10X rCutSmart Buffer: 5.0 µL; water to 50.0 µL → 37°C for 60 min',
      ];
      if (hasSelfLigationRisk) {
        digestReagents.push(
          'CRITICAL MITIGATION (Non-directional / self-ligation risk): Add 1 µL rSAP (Shrimp Alkaline Phosphatase) to the vector digest for 30 min at 37°C, then heat-inactivate at 65°C for 5 min.'
        );
      }
      steps.push({
        stepNumber: 2,
        title: 'Restriction Digestion & T4 DNA Ligation',
        reagents: [
          ...digestReagents,
          `Ligation (20 µL): ${vectorMassNg} ng digested vector (${stoichiometry.vectorPmol} pmol) + ${insertNg} ng digested insert (${stoichiometry.insertPmol} pmol, 1:3 molar ratio)`,
          '10X T4 DNA Ligase Buffer: 2.0 µL + T4 DNA Ligase (400 U/µL): 1.0 µL + water to 20 µL',
        ],
        thermocycler: [
          'Cohesive ends: incubate at 16°C overnight or room temperature (22°C) for 15–30 min',
          'Heat-inactivate T4 DNA Ligase at 65°C for 10 min before electroporation (optional for chemical transformation)',
        ],
      });
    } else if (op === 'golden_gate' && hasCustomProtocols && asmProto && asmCompatibleWithOp) {
      recordProto('assembly', asmProto);
      const effVecNg =
        vectorMassNg === 50 ? Number(asmProto.designConstraints?.stoichiometry?.vectorMassNgDefault) || 75 : vectorMassNg;
      const mix = Evaluator.calculateMix(asmProto, {
        vectorLengthBp: effVectorBp,
        insertLengthBp: effInsertBp,
        parts: hasExactMultiPartLengths ? resolvedParts : null,
        vectorMassNg: effVecNg,
        partCount,
        enzymes,
      });
      stoichiometry = mix.stoichiometry;
      steps.push({
        stepNumber: 2,
        title: `One-Pot Golden Gate Assembly (${asmProto.shortName || asmProto.name})`,
        protocolId: asmProto.id,
        reagents: [...formatEvaluatorReagents(mix), ...mix.mitigations],
        thermocycler: mix.incubationSteps,
      });
    } else if (op === 'golden_gate') {
      const molarRatio = 2;
      const ggEnz = enzymes[0] || 'BsaI-HFv2';
      let insertLines;
      if (hasExactMultiPartLengths) {
        const partsStoich = resolvedParts.map(p => {
          const massNg = this._calcInsertMassNg(75, effVectorBp, p.lengthBp, molarRatio);
          return { name: p.name, lengthBp: p.lengthBp, massNg, pmol: this._calcPmol(massNg, p.lengthBp) };
        });
        stoichiometry = {
          vectorMassNg: 75,
          vectorLengthBp: effVectorBp,
          vectorPmol: this._calcPmol(75, effVectorBp),
          parts: partsStoich,
          molarRatio: `1:${molarRatio} (vector:each insert part)`,
          partCount,
        };
        insertLines = partsStoich.map(
          p => `Insert part "${p.name}" (${p.lengthBp} bp): ${p.massNg} ng (${p.pmol} pmol, 1:${molarRatio} molar ratio)`
        );
      } else {
        const insertNg = this._calcInsertMassNg(75, effVectorBp, effInsertBp, molarRatio);
        stoichiometry = {
          vectorMassNg: 75,
          vectorLengthBp: effVectorBp,
          vectorPmol: this._calcPmol(75, effVectorBp),
          insertMassNgPerPart: insertNg,
          insertLengthBp: effInsertBp,
          molarRatio: `1:${molarRatio} (vector:each insert part)`,
        };
        insertLines = [
          `Each insert part (${partCount} part${partCount > 1 ? 's' : ''}): ${molarRatio}:1 molar ratio (~${insertNg} ng for ${effInsertBp} bp)`,
        ];
      }
      steps.push({
        stepNumber: 2,
        title: `One-Pot Golden Gate Assembly (${ggEnz})`,
        reagents: [
          `Destination vector: 75 ng (${stoichiometry.vectorPmol} pmol${effVectorPrep === 'pcr' ? ', PCR-linearized & DpnI-treated' : ''})`,
          ...insertLines,
          '10X T4 DNA Ligase Buffer: 2.0 µL',
          `${ggEnz} + T4 DNA Ligase Golden Gate Assembly Mix: 1.0–2.0 µL`,
          'Nuclease-free water to 20.0 µL',
        ],
        thermocycler: [
          partCount <= 2
            ? '37°C for 60 min (or 30 cycles of 37°C 1 min → 16°C 1 min for higher efficiency)'
            : '30–45 cycles: 37°C for 1 min (digestion) → 16°C for 1 min (ligation)',
          'Final enzyme inactivation: 60°C for 5 min; hold at 4°C',
        ],
      });
    } else if (op === 'mutagenesis' && hasCustomProtocols && mutProto) {
      recordProto('mutagenesis', mutProto);
      const mix = Evaluator.calculateMix(mutProto, { ampliconLengthBp: constructLength });
      steps.push({
        stepNumber: 2,
        title: `Mutagenesis Circularization & Template Removal (${mutProto.shortName || mutProto.name})`,
        protocolId: mutProto.id,
        reagents: formatEvaluatorReagents(mix),
        thermocycler: [...mix.thermocyclerSteps, ...mix.incubationSteps],
      });
    } else if (op === 'mutagenesis') {
      steps.push({
        stepNumber: 2,
        title: 'KLD Treatment (Kinase, Ligase & DpnI Template Removal)',
        reagents: [
          'Unpurified SDM PCR product: 1.0 µL',
          '2X KLD Reaction Buffer: 5.0 µL',
          '10X KLD Enzyme Mix (T4 PNK + T4 DNA Ligase + DpnI): 1.0 µL',
          'Nuclease-free water: 3.0 µL (Total: 10.0 µL)',
        ],
        thermocycler: ['Incubate at room temperature (22°C) for 5–15 min (phosphorylates ends, circularizes mutant, degrades methylated parental plasmid)'],
      });
    } else if (op === 'gateway_bp' || op === 'gateway') {
      steps.push({
        stepNumber: 2,
        title: 'PEG Purification & Gateway BP Clonase II Recombination',
        reagents: [
          'CRITICAL: Remove attB primer-dimers from PCR product via PEG 8000 / MgCl2 precipitation or gel extraction (primer-dimers recombine efficiently with pDONR)',
          'attB-flanked PCR product: 15–150 ng (20–50 fmol)',
          'pDONR Donor Vector (150 ng/µL): 1.0 µL (150 ng)',
          'TE Buffer (pH 8.0) to 8.0 µL + BP Clonase II Enzyme Mix: 2.0 µL (Total: 10.0 µL)',
        ],
        thermocycler: [
          'Incubate at 25°C for 1 hour (up to overnight for >4 kb inserts)',
          'Add 1.0 µL Proteinase K solution; incubate at 37°C for 10 min to terminate recombination',
          'Transform into ccdB-sensitive E. coli and select Entry Clones on Kanamycin (pDONR221)',
        ],
      });
    } else if (op === 'gateway_lr') {
      steps.push({
        stepNumber: 2,
        title: 'Gateway LR Clonase II Recombination (Entry → Expression Clone)',
        reagents: [
          'Entry Clone (attL1–cargo–attL2): 50–150 ng',
          'Destination Vector (pDEST, 150 ng/µL): 1.0 µL (150 ng)',
          'TE Buffer (pH 8.0) to 8.0 µL + LR Clonase II Enzyme Mix: 2.0 µL (Total: 10.0 µL)',
        ],
        thermocycler: [
          'Incubate at 25°C for 1 hour',
          'Add 1.0 µL Proteinase K solution; incubate at 37°C for 10 min to terminate recombination',
          'Transform into ccdB-sensitive E. coli and select Expression Clones on the pDEST antibiotic marker',
        ],
      });
    } else if (op === 'oligo_annealing') {
      const enzLabel = enzymes.length ? enzymes.join(' / ') : 'BbsI / BsmBI';
      steps.push({
        stepNumber: 2,
        title: `Vector Digestion (${enzLabel}) & Duplex Ligation`,
        reagents: [
          `Linearized vector backbone: ${vectorMassNg} ng (${effVectorBp} bp, digested with ${enzLabel} and gel-purified)`,
          '1:200 diluted phosphorylated oligo duplex: 1.0 µL',
          '10X T4 DNA Ligase Buffer: 1.0 µL + T4 DNA Ligase: 0.5 µL + water to 10.0 µL',
        ],
        thermocycler: ['Incubate at room temperature (22°C) for 30 min (or 16°C overnight)'],
      });
    } else if (
      hasCustomProtocols &&
      asmProto &&
      asmCompatibleWithOp &&
      op !== 'oligo_annealing' &&
      op !== 'gateway_bp' &&
      op !== 'gateway' &&
      op !== 'gateway_lr'
    ) {
      recordProto('assembly', asmProto);
      const effVecNg =
        op === 'golden_gate' && vectorMassNg === 50
          ? Number(asmProto.designConstraints?.stoichiometry?.vectorMassNgDefault) || 75
          : vectorMassNg;
      const mix = Evaluator.calculateMix(asmProto, {
        vectorLengthBp: effVectorBp,
        insertLengthBp: effInsertBp,
        parts: hasExactMultiPartLengths ? resolvedParts : null,
        vectorMassNg: effVecNg,
        partCount,
        enzymes,
        hasSelfLigationRisk,
      });
      stoichiometry = mix.stoichiometry;
      steps.push({
        stepNumber: 2,
        title: `Assembly Reaction (${asmProto.shortName || asmProto.name})`,
        protocolId: asmProto.id,
        reagents: [...formatEvaluatorReagents(mix), ...mix.mitigations],
        thermocycler: mix.incubationSteps,
      });
    } else {
      // NEBuilder HiFi / Gibson / In-Fusion seamless assembly
      const molarRatio = partCount >= 4 ? 1 : 2;
      let insertReagentLines;
      if (hasExactMultiPartLengths) {
        const partsStoich = resolvedParts.map(p => {
          const massNg = this._calcInsertMassNg(vectorMassNg, effVectorBp, p.lengthBp, molarRatio);
          return { name: p.name, lengthBp: p.lengthBp, massNg, pmol: this._calcPmol(massNg, p.lengthBp) };
        });
        stoichiometry = {
          vectorMassNg,
          vectorLengthBp: effVectorBp,
          vectorPmol: this._calcPmol(vectorMassNg, effVectorBp),
          parts: partsStoich,
          molarRatio: `1:${molarRatio} (vector:each insert part)`,
          partCount,
        };
        insertReagentLines = partsStoich.map(
          p => `Purified PCR insert "${p.name}" (${p.lengthBp} bp): ${p.massNg} ng (${p.pmol} pmol, 1:${molarRatio} molar ratio)`
        );
      } else {
        const insertNg = this._calcInsertMassNg(vectorMassNg, effVectorBp, effInsertBp, molarRatio);
        stoichiometry = {
          vectorMassNg,
          vectorLengthBp: effVectorBp,
          vectorPmol: this._calcPmol(vectorMassNg, effVectorBp),
          insertMassNg: insertNg,
          insertLengthBp: effInsertBp,
          insertPmol: this._calcPmol(insertNg, effInsertBp),
          molarRatio: `1:${molarRatio} (vector:insert)`,
        };
        insertReagentLines = [
          `Purified PCR insert (${partCount} fragment${partCount > 1 ? 's' : ''}): ${insertNg} ng each (${stoichiometry.insertPmol} pmol, ${stoichiometry.molarRatio}; keep total DNA 0.03–0.2 pmol)`,
        ];
      }
      const incMin = partCount >= 3 ? 60 : 15;
      steps.push({
        stepNumber: 2,
        title: `Seamless Overlap Assembly (${op.toUpperCase()})`,
        reagents: [
          `Linearized vector backbone${effVectorPrep === 'pcr' ? ' (PCR-linearized & DpnI-treated)' : ''}: ${vectorMassNg} ng (${effVectorBp} bp, ${stoichiometry.vectorPmol} pmol)`,
          ...insertReagentLines,
          'NEBuilder HiFi DNA Assembly 2X Master Mix (or Gibson Assembly 2X Master Mix): 10.0 µL',
          'Nuclease-free water to 20.0 µL',
        ],
        thermocycler: [
          `Incubate at 50°C for ${incMin} min (${partCount >= 3 ? '4+ fragments benefit from 60 min' : '15 min for 2–3 fragments'})`,
          'Chill on ice immediately; transform 2 µL into 50 µL chemically competent E. coli (DH5α / NEB 5-alpha)',
        ],
      });
    }

    // Step 3: Transformation & Colony Screening (cloning / mutagenesis / oligo workflows only; skipped for standalone PCR)
    const diagDigest = verificationReport?.recommendedDiagnosticDigest;
    if (!missingLengths && op !== 'pcr') {
      const screeningNotes = [];
      if (verificationPrimers?.colonyPcrPairs?.length) {
        for (const pair of verificationPrimers.colonyPcrPairs) {
          const emptyTxt =
            pair.expectedEmptyVectorBandBp === 0
              ? 'no band (0 bp) on empty vector'
              : pair.expectedEmptyVectorBandBp
                ? `${pair.expectedEmptyVectorBandBp} bp on empty vector`
                : 'compare against negative control';
          screeningNotes.push(
            `${pair.label}: Ta = ${pair.recommendedTa}°C → positive clone = ${pair.expectedConstructBandBp} bp (${emptyTxt})`
          );
        }
      }
      if (diagDigest) {
        screeningNotes.push(
          `Diagnostic digest (${diagDigest.enzymes.join(' + ')}, ${diagDigest.gelPercentage}% agarose gel): ` +
            `construct = [${diagDigest.constructBandsBp.join(', ')}] bp vs empty vector = [${diagDigest.emptyVectorBandsBp.join(', ')}] bp`
        );
      }
      if (verificationPrimers?.sangerPrimers?.length) {
        screeningNotes.push(
          `Sanger sequencing (${verificationPrimers.sangerPrimers.length} primer${verificationPrimers.sangerPrimers.length > 1 ? 's' : ''}): ` +
            verificationPrimers.sangerPrimers.map(p => p.name).join(', ')
        );
      }

      const transReagents =
        hasCustomProtocols && transProto
          ? (() => {
              recordProto('transformation', transProto);
              const tMix = Evaluator.calculateMix(transProto, {});
              return [...formatEvaluatorReagents(tMix), ...tMix.incubationSteps, ...tMix.mitigations];
            })()
          : [
              'Transform 2–5 µL reaction into 50 µL chemically competent E. coli (heat shock 42°C 30 s, recover 1 h at 37°C in SOC)',
              'Plate on LB-agar with the plasmid selection antibiotic; incubate 37°C 14–16 h',
              'Pick 4–8 isolated colonies for Colony PCR and/or miniprep diagnostic digest + Sanger confirmation',
            ];

      steps.push({
        stepNumber: 3,
        title: transProto
          ? `Transformation, Screening & Verification (${transProto.shortName || transProto.name})`
          : 'Transformation, Colony Screening & Sequence Verification',
        ...(transProto ? { protocolId: transProto.id } : {}),
        reagents: transReagents,
        verificationCriteria: screeningNotes.length
          ? screeningNotes
          : ['Confirm construct size by diagnostic restriction digest and verify junctions + insert by Sanger sequencing.'],
      });
    }

    const gelPercentage =
      Number(diagDigest?.gelPercentage) ||
      Number(verificationReport?.recommendedGelPercentage) ||
      (op === 'pcr'
        ? constructLength > 0 && constructLength < 300
          ? 2.0
          : constructLength < 800
            ? 1.5
            : constructLength <= 4000
              ? 1.0
              : 0.8
        : 1.0);
    const computedGelLanes = this.buildDiagnosticGelLanes({
      constructName,
      constructLength,
      vectorLengthBp: op === 'pcr' ? 0 : effVectorBp,
      method: op,
      verificationReport,
      verificationPrimers,
      customLanes: gelLanes,
    });
    const reportEvidence = evidence.software(verificationReport, warnings);
    if (missingLengths) {
      reportEvidence.missingSourceLengths = true;
      if (reportEvidence.status === 'pass') reportEvidence.status = 'incomplete';
    }
    const gelSvg =
      includeGelFigure && computedGelLanes.length > 0
        ? this.renderDiagnosticGelSvg({
            constructName,
            reportReference: constructId || '',
            gelPercentage,
            ladderType: op === 'pcr' ? verificationReport?.recommendedLadder || (constructLength <= 1200 ? '100bp' : '1kb') : null,
            lanes: computedGelLanes,
            digestEnzymes: diagDigest?.enzymes || [],
          })
        : '';
    const gelImageSrc = gelSvg ? gelImageRef || this.svgToDataUri(gelSvg) : null;
    const resolvedTitle =
      reportTitle ||
      (op === 'pcr'
        ? `${constructName} — PCR Primer & Experimental Design Report`
        : `${constructName} — Experimental Design Report`);

    let processFigure = null;
    if (construct && !['pcr', 'mutagenesis'].includes(op) && ['linear', 'circular'].includes(topology)) {
      const Figure = typeof module !== 'undefined' && module.exports
        ? require('./CloningProcessFigure') : window.CloningProcessFigure;
      if (Figure && typeof Figure.render === 'function') {
        processFigure = Figure.render({
          title: resolvedTitle,
          method: op,
          vector: { name: meta.vectorName, lengthBp: effVectorBp },
          inserts: rawPartsInput.length || effPartCount > 1 ? rawPartsInput : [{ name: meta.insertName, lengthBp: effInsertBp }],
          partCount: effPartCount,
          vectorPreparation: effVectorPrep,
          length: constructLength,
          topology,
          evidence: reportEvidence,
          checks: Array.isArray(verificationReport?.checks) ? verificationReport.checks : [],
        });
      }
    }
    const markdown = this.formatMarkdown({
      reportTitle: resolvedTitle,
      construct,
      constructName,
      constructId,
      constructLength,
      topology,
      method: op,
      verificationStatus: reportEvidence.status,
      reportEvidence,
      verificationReport,
      verificationPrimers,
      recommendedTa,
      stoichiometry,
      steps,
      primers,
      oligoOrderSheet,
      warnings,
      processFigure,
      gelImageSrc,
      gelLanes: computedGelLanes,
      gelPercentage,
      diagDigest,
      protocolsUsed,
    });

    const csvOligoSheet = this.formatOligoCsv(oligoOrderSheet);

    return {
      success: true,
      constructId,
      constructName,
      reportTitle: resolvedTitle,
      constructLength,
      topology,
      method: op,
      verificationStatus: reportEvidence.status,
      reportEvidence,
      recommendedTaC: recommendedTa,
      stoichiometry,
      protocolsUsed,
      oligoCount: oligoOrderSheet.length,
      oligoOrderSheet,
      steps,
      warnings,
      gelPercentage,
      gelLanes: computedGelLanes,
      processSvg: processFigure?.svg || null,
      gelSvg,
      markdown,
      csvOligoSheet,
    };
  }

  static formatOligoCsv(rows = []) {
    const escapeCsv = v => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = 'Name,Sequence_5_to_3,Length_nt,5Prime_Mod,Scale,Purification,Annealing_Tm_C,Purpose';
    const lines = rows.map(r =>
      [r.name, r.sequence, r.lengthNt, r.fivePrimeMod, r.scale, r.purification, r.annealingTmC ?? '', r.purpose]
        .map(escapeCsv)
        .join(',')
    );
    return [header, ...lines].join('\n');
  }

  static formatMarkdown({
    reportTitle,
    construct,
    constructName,
    constructId,
    constructLength,
    topology,
    method,
    verificationStatus,
    reportEvidence,
    verificationReport,
    verificationPrimers,
    recommendedTa,
    stoichiometry,
    steps,
    primers,
    oligoOrderSheet,
    warnings,
    processFigure,
    gelImageSrc,
    gelLanes,
    gelPercentage,
    diagDigest,
    protocolsUsed,
  }) {
    const lines = [];
    const meta = construct?.metadata || {};
    const iterations = Array.isArray(construct?.iterations) ? construct.iterations : [];
    const checks = Array.isArray(verificationReport?.checks) ? verificationReport.checks : [];
    const diagnostics = Array.isArray(verificationReport?.diagnostics) ? verificationReport.diagnostics : [];
    const structureCheck = checks.find(
      c => c.gate === 'G1_structure_and_frame' || c.gate === 'G1_structure_frame' || c.metrics?.frameCheck
    );
    const frameCheck = structureCheck?.metrics?.frameCheck || null;
    const domestication = Array.isArray(meta.domestication) ? meta.domestication : [];

    lines.push(`# ${reportTitle || `Experimental Design Report: ${constructName}`}`);
    lines.push('');

    lines.push('> **Software simulation only** · ' + verificationStatus +
      (reportEvidence?.hasWarnings ? ' · Warnings recorded' : '') +
      '. No independent review or observed outcome is established by this report.');
    lines.push('');
    if (processFigure) {
      lines.push(`![${processFigure.caption}](${this.svgToDataUri(processFigure.svg)})`);
      lines.push('');
    }
    // 1. Executive Summary
    const isPcr = String(method || '').toLowerCase() === 'pcr';
    lines.push('## 1. Executive Summary & Provenance');
    lines.push('');
    lines.push('| Parameter | Value |');
    lines.push('| --- | --- |');
    lines.push(`| **${isPcr ? 'Amplicon Name' : 'Construct Name'}** | \`${this._escapeMdCell(constructName)}\` |`);
    lines.push(`| **${isPcr ? 'Amplicon ID' : 'Construct ID'}** | \`${this._escapeMdCell(constructId || 'unsaved')}\` |`);
    lines.push(`| **Length & Topology** | ${constructLength} bp (${topology}) |`);
    lines.push(
      `| **${isPcr ? 'Experiment Workflow' : 'Cloning Strategy'}** | \`${method}\`${meta.initialMethod && meta.initialMethod !== method ? ` (escalated from \`${meta.initialMethod}\`)` : ''} |`
    );
    if (meta.pinnedProtocol?.id || meta.strategySelectionSource) {
      const sourceLabels = {
        user_protocol_reference: 'User `@` protocol reference',
        protocol_pinned: 'Explicit protocol parameter',
        explicit_method: 'Explicitly selected method',
        auto_ranked: isPcr ? 'Auto-selected / active lab preset' : 'Auto-ranked by strategy planner',
      };
      const baseLabel = sourceLabels[meta.strategySelectionSource] || meta.strategySelectionSource || 'Auto-ranked';
      const pinDetail = meta.pinnedProtocol?.id
        ? ` — ${this._escapeMdCell(meta.pinnedProtocol.name || meta.pinnedProtocol.id)} (\`${this._escapeMdCell(meta.pinnedProtocol.id)}\`)`
        : '';
      lines.push(`| **${isPcr ? 'Protocol Selection' : 'Strategy Selection'}** | ${baseLabel}${pinDetail} |`);
    }
    if (meta.strategyEscalated && meta.escalationReason) {
      lines.push(`| **Strategy Escalation** | ${this._escapeMdCell(meta.escalationReason)} |`);
    }
    lines.push(
      `| **${isPcr ? 'PCR Verification' : '6-Gate Verification'}** | \`${verificationStatus}\`${verificationReport ? ` (${verificationReport.passCount ?? 'unknown'} pass, ${verificationReport.warnCount ?? 'unknown'} warn, ${verificationReport.failCount ?? 'unknown'} fail, ${verificationReport.notEvaluatedCount ?? 'unknown'} not evaluated, ${verificationReport.notApplicableCount ?? 'unknown'} not applicable)` : ''} |`
    );
    if (isPcr && meta.location) {
      lines.push(`| **Source Coordinates** | \`${this._escapeMdCell(meta.location)}\` |`);
    }
    if (iterations.length) {
      lines.push(`| **Closed-Loop Iterations** | ${iterations.length} |`);
    }
    if (meta.insertInterval?.start != null && meta.insertInterval?.end != null) {
      lines.push(
        `| **Insert Coordinates** | ${meta.insertInterval.start}–${meta.insertInterval.end} bp (${meta.insertInterval.length ?? meta.insertInterval.end - meta.insertInterval.start + 1} bp) |`
      );
    }
    if (frameCheck) {
      if (frameCheck.mode === 'multi_cds' && Array.isArray(frameCheck.cdsChecks)) {
        const detail = frameCheck.cdsChecks
          .map(c => `${c.name} (${c.translatedLength ?? '?'} aa)`)
          .join(', ');
        lines.push(
          `| **ORF / Translation Check** | ${frameCheck.valid ? `Verified in-frame (${frameCheck.cdsCount} CDS)` : 'Needs attention'}: ${this._escapeMdCell(detail)} |`
        );
      } else {
        lines.push(
          `| **ORF / Translation Check** | ${frameCheck.valid ? 'Verified in-frame' : 'Needs attention'} (${frameCheck.translatedLength ?? '?'} aa; Met start: ${frameCheck.startsWithMet ? 'Yes' : 'No'}; Stop end: ${frameCheck.endsWithStop ? 'Yes' : 'No'}) |`
        );
      }
    }
    if (recommendedTa) {
      lines.push(`| **Recommended PCR Ta** | ${recommendedTa} °C |`);
    }
    if (meta.vectorPreparation === 'pcr') {
      const vecAmpLen = meta.vectorAmpliconLengthBp || meta.vectorLengthBp;
      lines.push(
        `| **Vector Preparation** | \`Inverse PCR linearization\` (${vecAmpLen ? `${vecAmpLen} bp amplicon` : 'PCR amplicon'} + DpnI template removal) |`
      );
    }
    if (stoichiometry) {
      if (Array.isArray(stoichiometry.parts) && stoichiometry.parts.length > 0) {
        const partsSummary = stoichiometry.parts
          .map(p => `${this._escapeMdCell(p.name)} ${p.massNg} ng (${p.lengthBp} bp, ${p.pmol} pmol)`)
          .join(' + ');
        lines.push(
          `| **Molar Stoichiometry** | Vector ${stoichiometry.vectorMassNg} ng (${stoichiometry.vectorLengthBp} bp, ${stoichiometry.vectorPmol} pmol) + ${partsSummary} — **${stoichiometry.molarRatio}** |`
        );
      } else {
        lines.push(
          `| **Molar Stoichiometry** | Vector ${stoichiometry.vectorMassNg} ng (${stoichiometry.vectorLengthBp} bp, ${stoichiometry.vectorPmol} pmol) + Insert ${stoichiometry.insertMassNg ?? stoichiometry.insertMassNgPerPart} ng (${stoichiometry.insertLengthBp} bp) — **${stoichiometry.molarRatio}** |`
        );
      }
    }
    if (protocolsUsed && Object.keys(protocolsUsed).length > 0) {
      const kitList = Object.entries(protocolsUsed)
        .map(([slot, p]) => `${slot.toUpperCase()}: **${p.name}** (${p.vendor}${p.catalogNumber ? `, ${p.catalogNumber}` : ''})`)
        .join('; ');
      lines.push(`| **Selected Kit Protocols** | ${this._escapeMdCell(kitList)} |`);
      const references = Object.values(protocolsUsed).map(p => [p.id, p.version || 'unknown version', p.source || 'unknown source'].join(' · '));
      lines.push(`| **References at export** | ${this._escapeMdCell(references.join(' / '))} |`);
      lines.push('| **History** | Original reference versions have not been independently confirmed. |');
    }
    if (construct?.sha256) {
      lines.push(`| **Sequence SHA-256** | \`${String(construct.sha256).slice(0, 16)}…\` |`);
    }
    if (meta.sourceFiles?.vectorFilePath || meta.sourceFiles?.insertFilePath) {
      if (meta.sourceFiles.vectorFilePath) {
        lines.push(`| **Vector Source File** | \`${this._escapeMdCell(String(meta.sourceFiles.vectorFilePath).split(/[\\/]/).pop())}\` |`);
      }
      if (meta.sourceFiles.insertFilePath) {
        lines.push(`| **Insert Source File** | \`${this._escapeMdCell(String(meta.sourceFiles.insertFilePath).split(/[\\/]/).pop())}\` |`);
      }
    }

    if (warnings?.length) {
      lines.push('');
      lines.push('> **Wet-Lab Warnings & Mitigations:**');
      for (const w of warnings) lines.push(`> - ${w}`);
    }

    // 2. Verification & Diagnostics
    if (checks.length || diagnostics.length) {
      lines.push('');
      lines.push(isPcr ? '## 2. Independent PCR Verification Results' : '## 2. Independent 6-Gate Verification Results');
      lines.push('');
      lines.push('Automated software checks only. No independent human review is recorded here.');
      lines.push('');
      if (checks.length) {
        lines.push('| Gate | Check | Status | Summary |');
        lines.push('| --- | --- | --- | --- |');
        for (const c of checks) {
          const badge = ['pass', 'warn', 'fail', 'not_run', 'unverified', 'not_applicable', 'not_evaluated'].includes(c.status)
            ? c.status.toUpperCase().replace('_', ' ') : 'UNKNOWN';
          lines.push(
            `| \`${this._escapeMdCell(c.gate)}\` | ${this._escapeMdCell(c.name)} | **${badge}** | ${this._escapeMdCell(c.summary)} |`
          );
        }
      }
      if (diagnostics.length) {
        lines.push('');
        lines.push('### Verification Diagnostics');
        lines.push('');
        for (const d of diagnostics) {
          const sev = String(d.severity || 'info').toUpperCase();
          lines.push(
            `- **[${sev}] \`${d.code}\`** (${d.gate || 'general'}): ${d.message}${d.hint ? ` — *Mitigation:* ${d.hint}` : ''}`
          );
        }
      }
    }

    // 3. Closed-Loop Refinement & Domestication History
    const candidateComparison = Array.isArray(meta.candidateComparison) ? meta.candidateComparison : [];
    const screeningSite = meta.mutation?.screeningSite || meta.screeningSite || null;
    const deltaFromBase = meta.deltaFromBase || null;
    if (iterations.length || domestication.length || candidateComparison.length || screeningSite || deltaFromBase) {
      lines.push('');
      lines.push('## 3. Closed-Loop Design & Refinement History');
      lines.push('');
      if (deltaFromBase) {
        lines.push('### Incremental Refinement Comparison vs Base Construct');
        lines.push('');
        lines.push('| Metric | Base (`' + this._escapeMdCell(deltaFromBase.baseConstructId || '—') + '`) | Revised (`' + this._escapeMdCell(construct.constructId || '—') + '`) |');
        lines.push('| --- | --- | --- |');
        lines.push(`| Method | \`${this._escapeMdCell(deltaFromBase.baseMethod || '—')}\` | \`${this._escapeMdCell(deltaFromBase.newMethod || '—')}\` |`);
        lines.push(`| Length (bp) | ${deltaFromBase.baseLengthBp ?? '—'} | ${deltaFromBase.newLengthBp ?? '—'} |`);
        lines.push(`| Verification Status | \`${this._escapeMdCell(deltaFromBase.baseStatus || '—')}\` | \`${this._escapeMdCell(deltaFromBase.newStatus || '—')}\` |`);
        lines.push(`| Oligo Count | ${deltaFromBase.basePrimerCount ?? '—'} | ${deltaFromBase.newPrimerCount ?? '—'} |`);
        lines.push('');
      }
      if (candidateComparison.length) {
        lines.push('### Multi-Strategy Pareto Comparison');
        lines.push('');
        lines.push('| Strategy | Selected | Status | Warnings | Domestication | Vector Prep | Oligos (Max nt) | Utility Score |');
        lines.push('| --- | :---: | --- | ---: | ---: | --- | --- | ---: |');
        for (const c of candidateComparison) {
          lines.push(
            `| \`${this._escapeMdCell(c.method || '—')}\` | ${c.selected ? '✅' : '—'} | \`${this._escapeMdCell(c.status || '—')}\` | ${c.warnCount ?? 0} | ${c.domesticationCount ?? 0} | \`${this._escapeMdCell(c.vectorPreparation || 'linearized')}\` | ${c.oligoCount ?? 0} (${c.maxOligoLengthNt ?? 0} nt) | ${c.utilityScore ?? '—'} |`
          );
        }
        lines.push('');
      }
      if (screeningSite) {
        lines.push(
          `> **Silent Diagnostic Screening Site:** Selected replacement codon **${this._escapeMdCell(screeningSite.change)}** a \`${this._escapeMdCell(screeningSite.enzyme)}\` restriction site (${screeningSite.beforeCount} → ${screeningSite.afterCount} cut(s)) for rapid bench screening.`
        );
        lines.push('');
      }
      if (iterations.length) {
        lines.push('| Iteration | Method | Status | Diagnostics / Repair Action |');
        lines.push('| ---: | --- | --- | --- |');
        for (const it of iterations) {
          const diags = Array.isArray(it.diagnostics) && it.diagnostics.length ? it.diagnostics.join(', ') : 'None';
          const action =
            Array.isArray(it.actionsTaken) && it.actionsTaken.length
              ? it.actionsTaken.join('; ')
              : it.repairAction || it.action || it.summary || '';
          const detail = action ? `${diags} → ${action}` : diags;
          lines.push(
            `| ${it.iteration ?? '—'} | \`${this._escapeMdCell(it.method || method)}\` | \`${this._escapeMdCell(it.status || '—')}\` | ${this._escapeMdCell(detail)} |`
          );
        }
      }
      if (domestication.length) {
        lines.push('');
        lines.push('### Synonymous Domestication Edits');
        lines.push('');
        lines.push('| Enzyme Removed | Position | Codon Change | Amino Acid |');
        lines.push('| --- | ---: | --- | --- |');
        for (const dom of domestication) {
          const origCodon = dom.oldCodon || dom.originalCodon || '?';
          const mutCodon = dom.newCodon || dom.mutatedCodon || '?';
          lines.push(
            `| \`${this._escapeMdCell(dom.enzyme || '—')}\` | ${dom.position ?? '—'} | \`${this._escapeMdCell(origCodon)}\` → \`${this._escapeMdCell(mutCodon)}\` | ${this._escapeMdCell(dom.aminoAcid || 'silent')} |`
          );
        }
      }
    }

    // 4. Diagnostic Gel Electrophoresis Figure & Band Table
    if (gelImageSrc || (Array.isArray(gelLanes) && gelLanes.length)) {
      lines.push('');
      lines.push('## 4. In-Silico Diagnostic Gel Electrophoresis');
      lines.push('');
      if (gelImageSrc) {
        const enzymesNote =
          Array.isArray(diagDigest?.enzymes) && diagDigest.enzymes.length
            ? ` (${diagDigest.enzymes.join(' + ')}, ${gelPercentage}% agarose)`
            : ` (${gelPercentage}% agarose)`;
        lines.push(`![Diagnostic Gel Electrophoresis — ${constructName}${enzymesNote}](${gelImageSrc})`);
        lines.push('');
      }
      if (Array.isArray(gelLanes) && gelLanes.length) {
        lines.push('| Lane | Assay | Expected Bands (bp) | Interpretation |');
        lines.push('| ---: | --- | --- | --- |');
        gelLanes.forEach((lane, idx) => {
          lines.push(
            `| ${idx + 1} | ${this._escapeMdCell(lane.assay || lane.label)} | \`${lane.fragments.join(', ')}\` | ${this._escapeMdCell(lane.note || '—')} |`
          );
        });
      }
    }

    // 5. Oligo Order Sheet & Primer Details
    lines.push('');
    lines.push('## 5. Oligo Order Sheet (5′ → 3′)');
    lines.push('');
    if (oligoOrderSheet.length) {
      lines.push('| Name | Sequence (5′ → 3′) | nt | Scale | Purification | Tm (°C) | Purpose |');
      lines.push('| --- | --- | ---: | --- | --- | ---: | --- |');
      for (const o of oligoOrderSheet) {
        lines.push(
          `| ${this._escapeMdCell(o.name)} | \`${o.sequence}\` | ${o.lengthNt} | ${this._escapeMdCell(o.scale)} | ${this._escapeMdCell(o.purification)} | ${o.annealingTmC ?? '—'} | ${this._escapeMdCell(o.purpose)} |`
        );
      }
    } else {
      lines.push('_No primers recorded for this construct._');
    }

    if (Array.isArray(primers) && primers.some(p => p?.fivePrimeTail || p?.gcContent != null)) {
      lines.push('');
      lines.push('### Cloning Primer Architecture');
      lines.push('');
      lines.push('| Role | Name | 5′ Tail / Homology Arm | Annealing Core | Tm (°C) | GC (%) |');
      lines.push('| --- | --- | --- | --- | ---: | ---: |');
      for (const p of primers) {
        if (!p?.sequence) continue;
        const tail = typeof p.fivePrimeTail === 'string' ? p.fivePrimeTail : '';
        const derivedCore =
          p.annealingCore ||
          p.annealingSequence ||
          (tail && p.sequence.toUpperCase().startsWith(tail.toUpperCase())
            ? p.sequence.slice(tail.length)
            : p.sequence);
        lines.push(
          `| ${this._escapeMdCell(p.role || 'primer')} | ${this._escapeMdCell(p.name || '—')} | \`${tail || '—'}\` | \`${derivedCore}\` | ${p.tm != null ? this._round1(p.tm) : '—'} | ${p.gcContent != null ? this._round1(p.gcContent) : '—'} |`
        );
      }
    }

    if (verificationPrimers?.sangerPrimers?.length) {
      lines.push('');
      lines.push('### Sanger Sequencing Walk Coverage');
      lines.push('');
      lines.push('| Primer | Sequence (5′ → 3′) | Tm (°C) | Coverage (bp) |');
      lines.push('| --- | --- | ---: | --- |');
      for (const sp of verificationPrimers.sangerPrimers) {
        lines.push(
          `| ${this._escapeMdCell(sp.name || 'Seq')} | \`${sp.sequence}\` | ${sp.tm != null ? this._round1(sp.tm) : '—'} | ${sp.coversFrom ?? '?'}–${sp.coversTo ?? '?'} |`
        );
      }
    }

    // 6. Wet-Lab Bench Steps
    lines.push('');
    lines.push('## 6. Wet-Lab Bench Protocol');
    lines.push('');
    if (reportEvidence?.missingSourceLengths) lines.push('Withheld because source lengths are incomplete.');
    for (const s of steps) {
      lines.push(`### Step ${s.stepNumber}: ${s.title}`);
      if (s.reagents?.length) {
        lines.push('**Reagents:**');
        for (const r of s.reagents) lines.push(`- ${r}`);
      }
      if (s.thermocycler?.length) {
        lines.push('**Conditions / Thermocycler:**');
        for (const t of s.thermocycler) lines.push(`- ${t}`);
      }
      if (s.verificationCriteria?.length) {
        lines.push('**Verification Criteria:**');
        for (const c of s.verificationCriteria) lines.push(`- ${c}`);
      }
      lines.push('');
    }
    return lines.join('\n');
  }
}

if (typeof window !== 'undefined') window.CloningProtocolGenerator = CloningProtocolGenerator;
if (typeof module !== 'undefined' && module.exports) module.exports = CloningProtocolGenerator;
