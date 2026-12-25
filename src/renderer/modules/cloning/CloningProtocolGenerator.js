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
    const seen = new Set();

    const pushOligo = ({ name, sequence, role, purpose, fivePrimeMod = '', tm = null }) => {
      const seq = String(sequence || '')
        .toUpperCase()
        .replace(/[^ACGTN]/g, '');
      if (!seq) return;
      const dedupeKey = `${seq}|${fivePrimeMod}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      const len = seq.length;
      rows.push({
        name: name || `${constructName}_${role || 'oligo'}_${rows.length + 1}`,
        sequence: seq,
        lengthNt: len,
        fivePrimeMod,
        scale: this._synthesisScale(len),
        purification: this._purificationGrade(len),
        annealingTmC: tm !== null && tm !== undefined ? this._round1(tm) : null,
        purpose: purpose || role || method,
      });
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
        });
      }
    }

    return rows;
  }

  /**
   * Generate a complete, simulation-grounded wet-lab protocol for a construct.
   */
  static generate({
    construct = null,
    method = null,
    vectorLengthBp = null,
    insertLengthBp = null,
    ampliconLengthBp = null,
    primers = [],
    verificationPrimers = null,
    verificationReport = null,
    enzymes = [],
    mutation = null,
    vectorMassNg = 50,
    partCount = 1,
  } = {}) {
    const op = String(method || construct?.operation || 'nebuilder').toLowerCase();
    const constructName = construct?.name || 'recombinant_construct';
    const constructId = construct?.constructId || null;
    const constructLength = construct?.length || construct?.sequence?.length || 0;
    const topology = construct?.topology || 'circular';

    const effInsertBp =
      insertLengthBp ||
      construct?.metadata?.insertInterval?.length ||
      ampliconLengthBp ||
      Math.max(100, Math.round(constructLength * 0.25));
    const effVectorBp = vectorLengthBp || Math.max(500, constructLength - effInsertBp);
    const effAmpliconBp = ampliconLengthBp || (op === 'mutagenesis' ? constructLength : effInsertBp);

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

    // Compute recommended annealing temperature from cloning primers
    const cloningTms = (Array.isArray(primers) ? primers : [])
      .map(p => Number(p?.tm))
      .filter(v => Number.isFinite(v) && v > 30);
    const recommendedTa = cloningTms.length
      ? this._round1(Math.min(72, Math.min(...cloningTms) + 1))
      : 60.0;

    const steps = [];

    // Step 1: Fragment / Oligo preparation
    if (op === 'oligo_annealing') {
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
    } else {
      const extSec = this._extensionSeconds(effAmpliconBp, 30, 20);
      steps.push({
        stepNumber: 1,
        title: partCount > 1 ? `High-Fidelity PCR Amplification (${partCount} Insert Parts)` : 'High-Fidelity PCR Amplification of Insert',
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
          'Final extension: 72°C for 2 min; hold at 4°C',
          'Verify single band on 1% agarose gel and column-purify (add DpnI 1 µL for 15 min at 37°C if amplified from a plasmid carrying the same antibiotic marker)',
        ],
      });
    }

    // Step 2: Assembly / Ligation / KLD reaction with stoichiometry calculations
    let stoichiometry = null;
    if (op === 'restriction_insertion' || op === 'linear_ligation') {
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
    } else if (op === 'golden_gate') {
      const molarRatio = 2;
      const insertNg = this._calcInsertMassNg(75, effVectorBp, effInsertBp, molarRatio);
      const ggEnz = enzymes[0] || 'BsaI-HFv2';
      stoichiometry = {
        vectorMassNg: 75,
        vectorLengthBp: effVectorBp,
        vectorPmol: this._calcPmol(75, effVectorBp),
        insertMassNgPerPart: insertNg,
        insertLengthBp: effInsertBp,
        molarRatio: `1:${molarRatio} (vector:each insert part)`,
      };
      steps.push({
        stepNumber: 2,
        title: `One-Pot Golden Gate Assembly (${ggEnz})`,
        reagents: [
          `Destination vector: 75 ng (${stoichiometry.vectorPmol} pmol)`,
          `Each insert part (${partCount} part${partCount > 1 ? 's' : ''}): ${molarRatio}:1 molar ratio (~${insertNg} ng for ${effInsertBp} bp)`,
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
    } else {
      // NEBuilder HiFi / Gibson / In-Fusion seamless assembly
      const molarRatio = partCount >= 4 ? 1 : 2;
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
      const incMin = partCount >= 3 ? 60 : 15;
      steps.push({
        stepNumber: 2,
        title: `Seamless Overlap Assembly (${op.toUpperCase()})`,
        reagents: [
          `Linearized vector backbone: ${vectorMassNg} ng (${stoichiometry.vectorPmol} pmol)`,
          `Purified PCR insert (${partCount} fragment${partCount > 1 ? 's' : ''}): ${insertNg} ng each (${stoichiometry.insertPmol} pmol, ${stoichiometry.molarRatio}; keep total DNA 0.03–0.2 pmol)`,
          'NEBuilder HiFi DNA Assembly 2X Master Mix (or Gibson Assembly 2X Master Mix): 10.0 µL',
          'Nuclease-free water to 20.0 µL',
        ],
        thermocycler: [
          `Incubate at 50°C for ${incMin} min (${partCount >= 3 ? '4+ fragments benefit from 60 min' : '15 min for 2–3 fragments'})`,
          'Chill on ice immediately; transform 2 µL into 50 µL chemically competent E. coli (DH5α / NEB 5-alpha)',
        ],
      });
    }

    // Step 3: Transformation & Colony Screening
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
    const diagDigest = verificationReport?.recommendedDiagnosticDigest;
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

    steps.push({
      stepNumber: 3,
      title: 'Transformation, Colony Screening & Sequence Verification',
      reagents: [
        'Transform 2–5 µL reaction into 50 µL chemically competent E. coli (heat shock 42°C 30 s, recover 1 h at 37°C in SOC)',
        'Plate on LB-agar with the plasmid selection antibiotic; incubate 37°C 14–16 h',
        'Pick 4–8 isolated colonies for Colony PCR and/or miniprep diagnostic digest + Sanger confirmation',
      ],
      verificationCriteria: screeningNotes.length
        ? screeningNotes
        : ['Confirm construct size by diagnostic restriction digest and verify junctions + insert by Sanger sequencing.'],
    });

    const markdown = this.formatMarkdown({
      constructName,
      constructId,
      constructLength,
      topology,
      method: op,
      verificationStatus: verificationReport?.status || 'unverified',
      stoichiometry,
      steps,
      oligoOrderSheet,
      warnings,
    });

    const csvOligoSheet = this.formatOligoCsv(oligoOrderSheet);

    return {
      success: true,
      constructId,
      constructName,
      constructLength,
      topology,
      method: op,
      verificationStatus: verificationReport?.status || 'unverified',
      recommendedTaC: recommendedTa,
      stoichiometry,
      oligoCount: oligoOrderSheet.length,
      oligoOrderSheet,
      steps,
      warnings,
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
    constructName,
    constructId,
    constructLength,
    topology,
    method,
    verificationStatus,
    stoichiometry,
    steps,
    oligoOrderSheet,
    warnings,
  }) {
    const lines = [];
    lines.push(`# Wet-Lab Cloning Protocol: ${constructName}`);
    lines.push('');
    lines.push(
      `- **Construct ID:** \`${constructId || 'unsaved'}\` | **Length:** ${constructLength} bp (${topology}) | **Method:** \`${method}\` | **Verification:** \`${verificationStatus}\``
    );
    if (stoichiometry) {
      lines.push(
        `- **Stoichiometry:** Vector ${stoichiometry.vectorMassNg} ng (${stoichiometry.vectorLengthBp} bp, ${stoichiometry.vectorPmol} pmol) + Insert ${stoichiometry.insertMassNg ?? stoichiometry.insertMassNgPerPart} ng (${stoichiometry.insertLengthBp} bp) — **${stoichiometry.molarRatio}**`
      );
    }
    if (warnings?.length) {
      lines.push('');
      lines.push('> **Wet-Lab Warnings:**');
      for (const w of warnings) lines.push(`> - ${w}`);
    }
    lines.push('');
    lines.push('## Oligo Order Sheet (5′ → 3′)');
    lines.push('');
    if (oligoOrderSheet.length) {
      lines.push('| Name | Sequence (5′ → 3′) | nt | Scale | Purification | Tm (°C) | Purpose |');
      lines.push('| --- | --- | ---: | --- | --- | ---: | --- |');
      for (const o of oligoOrderSheet) {
        lines.push(
          `| ${o.name} | \`${o.sequence}\` | ${o.lengthNt} | ${o.scale} | ${o.purification} | ${o.annealingTmC ?? '—'} | ${o.purpose} |`
        );
      }
    } else {
      lines.push('_No primers recorded for this construct._');
    }
    lines.push('');
    lines.push('## Bench Steps');
    lines.push('');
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
