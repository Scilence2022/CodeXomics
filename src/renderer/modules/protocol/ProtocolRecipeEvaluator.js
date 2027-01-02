'use strict';
// @ts-check
/**
 * ProtocolRecipeEvaluator - Deterministic wet-lab calculation engine driven by
 * structured Protocol definitions.
 *
 * Pure computation (zero DOM/Node fs dependency) so it runs identically in
 * Electron renderers, standalone Node tests, MCP server, and CLI.
 */
class ProtocolRecipeEvaluator {
  static _round(val, digits = 1) {
    const n = Number(val);
    if (!Number.isFinite(n)) return null;
    return Number(n.toFixed(digits));
  }

  static calcPmol(massNg, lengthBp) {
    const ng = Number(massNg);
    const bp = Number(lengthBp);
    if (!Number.isFinite(ng) || !Number.isFinite(bp) || ng <= 0 || bp <= 0) return null;
    return Number(((ng * 1000) / (bp * 650)).toFixed(4));
  }

  static calcInsertMassNg(vectorMassNg, vectorLengthBp, insertLengthBp, molarRatio = 2) {
    const vNg = Number(vectorMassNg);
    const vBp = Number(vectorLengthBp);
    const iBp = Number(insertLengthBp);
    const ratio = Number(molarRatio);
    if (!Number.isFinite(vNg) || !Number.isFinite(vBp) || !Number.isFinite(iBp) || vBp <= 0 || iBp <= 0) return null;
    const ng = vNg * (Number.isFinite(ratio) && ratio > 0 ? ratio : 2) * (iBp / vBp);
    return Number(Math.max(1, ng).toFixed(1));
  }

  static calcExtensionSeconds(lengthBp, protocol = null, fallbackSecPerKb = 30, fallbackMinSec = 20) {
    const bt = protocol?.benchTemplate || {};
    const secPerKb = Number.isFinite(Number(bt.extensionSecPerKb)) ? Number(bt.extensionSecPerKb) : fallbackSecPerKb;
    const minSec = Number.isFinite(Number(bt.minExtensionSec)) ? Number(bt.minExtensionSec) : fallbackMinSec;
    const bp = Math.max(1, Number(lengthBp) || 1000);
    return Math.max(minSec, Math.ceil((bp / 1000) * secPerKb));
  }

  /**
   * Extract PrimerDesigner-compatible reaction conditions from a polymerase protocol.
   */
  static getPrimerConditions(protocol = null) {
    const tm = protocol?.designConstraints?.tmConditions;
    if (!tm || typeof tm !== 'object') return null;
    const out = {};
    if (Number.isFinite(Number(tm.naConcentration))) out.naConcentration = Number(tm.naConcentration);
    if (Number.isFinite(Number(tm.mgConcentration))) out.mgConcentration = Number(tm.mgConcentration);
    if (Number.isFinite(Number(tm.dntpConcentration))) out.dntpConcentration = Number(tm.dntpConcentration);
    if (Number.isFinite(Number(tm.primerConcentration))) out.primerConcentration = Number(tm.primerConcentration);
    return Object.keys(out).length > 0 ? out : null;
  }

  /**
   * Compute polymerase-specific recommended annealing temperature (Ta) from
   * forward/reverse primer annealing Tms and protocol annealingRule.
   */
  static calculateRecommendedTa(tmValues = [], protocol = null) {
    const valid = (Array.isArray(tmValues) ? tmValues : [tmValues])
      .map(Number)
      .filter(v => Number.isFinite(v) && v > 20 && v < 100);
    const rule = protocol?.designConstraints?.annealingRule || {};
    if (!valid.length) {
      return Number.isFinite(Number(rule.defaultTaC)) ? Number(rule.defaultTaC) : 60.0;
    }

    const minTm = Math.min(...valid);
    const minTa = Number.isFinite(Number(rule.minTaC)) ? Number(rule.minTaC) : 48;
    const maxTa = Number.isFinite(Number(rule.maxTaC)) ? Number(rule.maxTaC) : 72;
    const offset = Number.isFinite(Number(rule.offsetC)) ? Number(rule.offsetC) : 1;

    let rawTa;
    if (rule.formula === 'fixed_or_min_tm') {
      const def = Number.isFinite(Number(rule.defaultTaC)) ? Number(rule.defaultTaC) : 55;
      rawTa = minTm >= 64 ? Math.min(maxTa, def + 5) : def;
    } else if (rule.formula === 'fixed') {
      rawTa = Number.isFinite(Number(rule.defaultTaC)) ? Number(rule.defaultTaC) : 60;
    } else {
      rawTa = minTm + offset;
    }

    return this._round(Math.max(minTa, Math.min(maxTa, rawTa)), 1);
  }

  /**
   * Resolve molar ratio for a given part count from protocol stoichiometry.
   */
  static resolveMolarRatio(protocol, partCount = 1, fallbackRatio = 2) {
    const map = protocol?.designConstraints?.stoichiometry?.molarRatioByPartCount;
    if (map && typeof map === 'object') {
      const key = String(Math.max(1, Math.round(Number(partCount) || 1)));
      if (Number.isFinite(Number(map[key]))) return Number(map[key]);
      const keys = Object.keys(map)
        .map(Number)
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      if (keys.length) {
        const nearest = keys.filter(k => k <= Number(key)).pop() ?? keys[0];
        if (Number.isFinite(Number(map[String(nearest)]))) return Number(map[String(nearest)]);
      }
    }
    return fallbackRatio;
  }

  static _interpolate(text, vars) {
    if (typeof text !== 'string') return text;
    return text.replace(/\{\{(\w+)\}\}/g, (_m, key) => {
      const val = vars[key];
      return val !== undefined && val !== null && val !== '' ? String(val) : '';
    });
  }

  static _matchesCondition(condition, vars) {
    if (!condition || condition === 'always') return true;
    const expr = String(condition).trim();
    const partCount = Number(vars.partCount) || 1;
    const leMatch = /^partCount\s*<=\s*(\d+)$/.exec(expr);
    if (leMatch) return partCount <= Number(leMatch[1]);
    const geMatch = /^partCount\s*>=\s*(\d+)$/.exec(expr);
    if (geMatch) return partCount >= Number(geMatch[1]);
    const eqMatch = /^partCount\s*===?\s*(\d+)$/.exec(expr);
    if (eqMatch) return partCount === Number(eqMatch[1]);
    return Boolean(vars[expr]);
  }

  /**
   * Calculate a complete reaction recipe + N-reaction Master Mix pipetting table
   * and thermocycler / incubation schedule for any structured protocol.
   */
  static calculateMix(protocol, params = {}) {
    if (!protocol || typeof protocol !== 'object') {
      throw new Error('A valid protocol object is required.');
    }

    const bt = protocol.benchTemplate || {};
    const dc = protocol.designConstraints || {};
    const reactions = Math.max(1, Math.min(384, Math.round(Number(params.reactions) || 1)));
    const overagePercent =
      params.overagePercent !== undefined
        ? Math.max(0, Math.min(50, Number(params.overagePercent) || 0))
        : reactions > 1
          ? 10
          : 0;
    const scaleFactor = Number((reactions * (1 + overagePercent / 100)).toFixed(2));

    const defaultVol = Number(bt.ligationVolumeUl || bt.reactionVolumeUl) || 20;
    const reactionVolumeUl = Number.isFinite(Number(params.reactionVolumeUl)) && Number(params.reactionVolumeUl) > 0
      ? Number(params.reactionVolumeUl)
      : defaultVol;
    const volumeScale = reactionVolumeUl / defaultVol;

    const partCount = Math.max(1, Math.round(Number(params.partCount) || 1));
    const vectorLengthBp = Number(params.vectorLengthBp) || 4000;
    const rawParts = Array.isArray(params.parts)
      ? params.parts
          .map((p, idx) => ({
            name: p?.name || `part_${idx + 1}`,
            lengthBp: Number.isSafeInteger(Number(p?.lengthBp)) && Number(p?.lengthBp) > 0 ? Number(p.lengthBp) : null,
          }))
          .filter(p => p.lengthBp !== null)
      : Array.isArray(params.partLengthsBp)
        ? params.partLengthsBp
            .map((len, idx) => ({
              name: `part_${idx + 1}`,
              lengthBp: Number.isSafeInteger(Number(len)) && Number(len) > 0 ? Number(len) : null,
            }))
            .filter(p => p.lengthBp !== null)
        : [];
    const hasExactParts = partCount > 1 && rawParts.length === partCount;
    const insertLengthBp = Number(params.insertLengthBp) || (hasExactParts ? rawParts[0].lengthBp : 1000);
    const ampliconLengthBp = Number(params.ampliconLengthBp) || insertLengthBp;
    const vectorMassNg =
      Number.isFinite(Number(params.vectorMassNg)) && Number(params.vectorMassNg) > 0
        ? Number(params.vectorMassNg)
        : Number(dc.stoichiometry?.vectorMassNgDefault) || 50;
    const molarRatioNum =
      Number.isFinite(Number(params.molarRatio)) && Number(params.molarRatio) > 0
        ? Number(params.molarRatio)
        : this.resolveMolarRatio(protocol, partCount, protocol.category === 'restriction_digest' ? 3 : 2);

    const vectorPmol = this.calcPmol(vectorMassNg, vectorLengthBp);
    const perPartStoichiometry = hasExactParts
      ? rawParts.map(p => {
          const massNg = this.calcInsertMassNg(vectorMassNg, vectorLengthBp, p.lengthBp, molarRatioNum);
          return {
            name: p.name,
            lengthBp: p.lengthBp,
            massNg,
            pmol: this.calcPmol(massNg, p.lengthBp),
          };
        })
      : null;
    const insertMassNg = perPartStoichiometry
      ? null
      : this.calcInsertMassNg(vectorMassNg, vectorLengthBp, insertLengthBp, molarRatioNum);
    const insertPmol = perPartStoichiometry ? null : this.calcPmol(insertMassNg, insertLengthBp);

    const vectorConc = Number(params.vectorConcNgPerUl);
    const insertConc = Number(params.insertConcNgPerUl);
    const vectorVolUl =
      Number.isFinite(vectorConc) && vectorConc > 0 ? this._round(vectorMassNg / vectorConc, 2) : null;
    const insertVolUl =
      Number.isFinite(insertConc) && insertConc > 0 ? this._round(insertMassNg / insertConc, 2) : null;

    const primerTms = Array.isArray(params.primerTms)
      ? params.primerTms
      : [params.tmForward, params.tmReverse].filter(v => v !== undefined && v !== null);
    const recommendedTa = Number.isFinite(Number(params.annealingTempC))
      ? this._round(params.annealingTempC, 1)
      : this.calculateRecommendedTa(primerTms, protocol);
    const extensionSec = this.calcExtensionSeconds(ampliconLengthBp, protocol);

    const enzymesLabel = Array.isArray(params.enzymes) && params.enzymes.length
      ? params.enzymes.join(' + ')
      : params.enzymes || 'selected restriction enzyme(s)';

    const vars = {
      vectorLengthBp,
      insertLengthBp,
      ampliconLengthBp,
      vectorMassNg,
      vectorPmol: vectorPmol ?? '?',
      insertMassNg: insertMassNg ?? '?',
      insertPmol: insertPmol ?? '?',
      molarRatio: `1:${molarRatioNum}`,
      partCount,
      recommendedTa,
      extensionSec,
      enzymes: enzymesLabel,
      hasSelfLigationRisk: Boolean(params.hasSelfLigationRisk),
      plasmidTemplate: Boolean(params.plasmidTemplate),
    };

    const rawComponents = Array.isArray(bt.components) ? bt.components : [];
    const components = [];
    let fixedKnownVolume = 0;
    let hasUnknownVolume = false;

    for (const comp of rawComponents) {
      const label = this._interpolate(comp.name || 'Reagent', vars);
      let perReactionUl = null;
      let massNote = comp.finalConc || '';

      if (Number.isFinite(Number(comp.volumeUl))) {
        perReactionUl = this._round(Number(comp.volumeUl) * volumeScale, 2);
      } else if (comp.role === 'vector') {
        perReactionUl = vectorVolUl;
        massNote = `${vectorMassNg} ng (${vectorPmol} pmol)`;
      } else if (comp.role === 'insert') {
        if (perPartStoichiometry) {
          perReactionUl = null;
          massNote =
            perPartStoichiometry
              .map(p => `${p.name}: ${p.massNg} ng (${p.lengthBp} bp, ${p.pmol} pmol)`)
              .join('; ') + ` — 1:${molarRatioNum} each`;
        } else {
          perReactionUl = insertVolUl !== null ? this._round(insertVolUl * partCount, 2) : null;
          massNote =
            partCount > 1
              ? `${insertMassNg} ng each × ${partCount} (${insertPmol} pmol each, 1:${molarRatioNum})`
              : `${insertMassNg} ng (${insertPmol} pmol, 1:${molarRatioNum})`;
        }
      }

      if (perReactionUl !== null) {
        fixedKnownVolume += perReactionUl;
      } else {
        hasUnknownVolume = true;
      }

      const inMasterMix = Boolean(comp.inMasterMix);
      components.push({
        name: label,
        role: comp.role || 'reagent',
        perReactionUl,
        masterMixUl: inMasterMix && perReactionUl !== null ? this._round(perReactionUl * scaleFactor, 2) : null,
        totalUl: perReactionUl !== null ? this._round(perReactionUl * scaleFactor, 2) : null,
        finalConc: massNote,
        inMasterMix,
      });
    }

    // Add fill-to-volume water/buffer row when specified
    if (bt.fillToVolumeReagent) {
      const remaining = hasUnknownVolume ? null : this._round(Math.max(0, reactionVolumeUl - fixedKnownVolume), 2);
      const waterOverflow = !hasUnknownVolume && fixedKnownVolume > reactionVolumeUl;
      components.push({
        name: bt.fillToVolumeReagent,
        role: 'diluent',
        perReactionUl: remaining,
        masterMixUl: remaining !== null ? this._round(remaining * scaleFactor, 2) : null,
        totalUl: remaining !== null ? this._round(remaining * scaleFactor, 2) : null,
        finalConc: waterOverflow
          ? `Exceeds ${reactionVolumeUl} µL — concentrate DNA or increase total volume`
          : `to ${reactionVolumeUl} µL`,
        inMasterMix: !hasUnknownVolume,
      });
    }

    // Format thermocycler schedule
    const thermocyclerSteps = [];
    if (bt.thermocycler && typeof bt.thermocycler === 'object') {
      const tc = bt.thermocycler;
      if (tc.initialDenaturation) {
        thermocyclerSteps.push(`Initial denaturation: ${tc.initialDenaturation.tempC}°C for ${tc.initialDenaturation.sec} s`);
      }
      if (tc.cycles && tc.denaturation && tc.annealing && tc.extension) {
        const annT = this._interpolate(String(tc.annealing.tempC), vars);
        const extS = this._interpolate(String(tc.extension.sec), vars);
        thermocyclerSteps.push(
          `${tc.cycles} cycles: ${tc.denaturation.tempC}°C ${tc.denaturation.sec} s → ${annT}°C ${tc.annealing.sec} s → ${tc.extension.tempC}°C ${extS} s` +
            (bt.extensionSecPerKb ? ` (${bt.extensionSecPerKb} s/kb for ${ampliconLengthBp} bp)` : '')
        );
      }
      if (tc.finalExtension) {
        thermocyclerSteps.push(`Final extension: ${tc.finalExtension.tempC}°C for ${tc.finalExtension.sec} s`);
      }
      if (tc.hold) {
        thermocyclerSteps.push(`Hold: ${tc.hold.tempC}°C ∞`);
      }
    }

    // Format incubation schedule (filtered by condition)
    const incubationSteps = [];
    if (Array.isArray(bt.incubation)) {
      for (const inc of bt.incubation) {
        if (!this._matchesCondition(inc.condition, vars)) continue;
        const durationTxt =
          inc.durationMin >= 1
            ? `${inc.durationMin} min`
            : inc.durationMin > 0
              ? `${Math.round(inc.durationMin * 60)} s`
              : '';
        incubationSteps.push(
          `${this._interpolate(inc.step, vars)}${inc.tempC ? ` — ${inc.tempC}°C` : ''}${durationTxt ? ` for ${durationTxt}` : ''}`
        );
      }
    }

    // Format ordered experimental method steps (commonly extracted from PDF manuals)
    const procedureSteps = Array.isArray(bt.procedureSteps)
      ? bt.procedureSteps
          .map(step => (typeof step === 'string' ? this._interpolate(step, vars).trim() : ''))
          .filter(Boolean)
      : [];

    // Format digest step (for restriction_digest protocols)
    const digestComponents = Array.isArray(bt.digestComponents)
      ? bt.digestComponents.map(c => ({
          name: this._interpolate(c.name, vars),
          perReactionUl: Number.isFinite(Number(c.volumeUl)) ? Number(c.volumeUl) : null,
          finalConc: c.finalConc || '',
        }))
      : null;

    // Collect applicable mitigations
    const mitigations = (Array.isArray(bt.mitigations) ? bt.mitigations : [])
      .filter(m => this._matchesCondition(m.when, vars))
      .map(m => this._interpolate(m.note, vars));

    const stoichiometry =
      protocol.category === 'cloning_assembly' || protocol.category === 'restriction_digest'
        ? perPartStoichiometry
          ? {
              vectorMassNg,
              vectorLengthBp,
              vectorPmol,
              parts: perPartStoichiometry,
              totalInsertMassNg: this._round(perPartStoichiometry.reduce((s, p) => s + (p.massNg || 0), 0), 1),
              totalInsertPmol: this._round(perPartStoichiometry.reduce((s, p) => s + (p.pmol || 0), 0), 4),
              molarRatio: `1:${molarRatioNum} (vector:each insert part)`,
              partCount,
            }
          : {
              vectorMassNg,
              vectorLengthBp,
              vectorPmol,
              insertMassNg,
              insertLengthBp,
              insertPmol,
              molarRatio: `1:${molarRatioNum} (vector:insert)`,
              partCount,
            }
        : null;

    const markdown = this._formatMixMarkdown({
      protocol,
      reactionVolumeUl,
      reactions,
      overagePercent,
      scaleFactor,
      components,
      digestComponents,
      thermocyclerSteps,
      incubationSteps,
      procedureSteps,
      mitigations,
      stoichiometry,
    });

    return {
      success: true,
      protocolId: protocol.id,
      protocolName: protocol.name,
      vendor: protocol.vendor,
      catalogNumber: protocol.catalogNumber || '',
      category: protocol.category,
      reactionVolumeUl,
      reactions,
      overagePercent,
      scaleFactor,
      recommendedTa,
      extensionSec,
      stoichiometry,
      digestComponents,
      components,
      thermocyclerSteps,
      incubationSteps,
      procedureSteps,
      mitigations,
      troubleshooting: Array.isArray(bt.troubleshooting) ? bt.troubleshooting : [],
      markdown,
    };
  }

  static _formatMixMarkdown({
    protocol,
    reactionVolumeUl,
    reactions,
    overagePercent,
    scaleFactor,
    components,
    digestComponents,
    thermocyclerSteps,
    incubationSteps,
    procedureSteps,
    mitigations,
  }) {
    const lines = [];
    const catMeta = protocol.catalogNumber ? ` · Cat. \`${protocol.catalogNumber}\`` : '';
    lines.push(`### ${protocol.name}`);
    lines.push(`*Vendor: **${protocol.vendor}**${catMeta} · Reaction Volume: **${reactionVolumeUl} µL** · Reactions: **${reactions}** (Master Mix ×${scaleFactor}, +${overagePercent}% overage)*`);
    lines.push('');

    if (digestComponents?.length) {
      lines.push('**Restriction Digestion Mix:**');
      lines.push('| Component | Per Rxn (µL) | Concentration / Note |');
      lines.push('| --- | ---: | --- |');
      for (const d of digestComponents) {
        lines.push(`| ${d.name} | ${d.perReactionUl ?? 'variable'} | ${d.finalConc} |`);
      }
      lines.push('');
    }

    lines.push('| Component | 1× Rxn (µL) | Master Mix (µL) | Final Conc. / Amount |');
    lines.push('| --- | ---: | ---: | --- |');
    for (const c of components) {
      const oneX = c.perReactionUl !== null ? c.perReactionUl : 'variable';
      const mm = c.masterMixUl !== null ? c.masterMixUl : (c.inMasterMix ? 'variable' : '— (add per tube)');
      lines.push(`| ${c.name} | ${oneX} | ${mm} | ${c.finalConc} |`);
    }

    if (thermocyclerSteps.length) {
      lines.push('');
      lines.push('**Thermocycler Program:**');
      for (const s of thermocyclerSteps) lines.push(`- ${s}`);
    }
    if (incubationSteps.length) {
      lines.push('');
      lines.push('**Incubation / Bench Steps:**');
      for (const s of incubationSteps) lines.push(`- ${s}`);
    }
    if (Array.isArray(procedureSteps) && procedureSteps.length) {
      lines.push('');
      lines.push('**Experimental Method Steps:**');
      procedureSteps.forEach((s, idx) => lines.push(`${idx + 1}. ${s}`));
    }
    if (mitigations.length) {
      lines.push('');
      lines.push('**Critical Mitigations:**');
      for (const m of mitigations) lines.push(`- ${m}`);
    }
    return lines.join('\n');
  }
}

if (typeof window !== 'undefined') {
  window.ProtocolRecipeEvaluator = ProtocolRecipeEvaluator;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProtocolRecipeEvaluator;
}
