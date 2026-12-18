/* global OperonLookupIndex */
class OperonDetails {
  // Operon detection and color assignment methods
  static detectOperons(browser, annotations, chromosome) {
    // If user-loaded operons exist, use cached mapped version if available
    if (browser.loadedOperons && browser.loadedOperons.length > 0) {
      // Check if we have cached mapped operons for this chromosome
      if (browser.mappedOperons && browser.operonMappingChromosome === chromosome) {
        console.log(`🚀 Using cached ${browser.mappedOperons.length} mapped operons (no re-mapping needed)`);
        return browser.mappedOperons;
      }

      // Need to map operons for the first time or for a new chromosome
      console.log(
        `📋 Mapping ${browser.loadedOperons.length} loaded operons to annotations for chromosome ${chromosome}...`
      );
      const startTime = performance.now();

      browser.mappedOperons = browser.loadedOperons.map(operon => ({
        ...operon,
        genes: browser.mapOperonGenesToAnnotations(operon, annotations),
      }));

      browser.operonMappingChromosome = chromosome;

      const endTime = performance.now();
      console.log(`✅ Operon mapping completed in ${(endTime - startTime).toFixed(2)}ms, cached for future use`);

      return browser.mappedOperons;
    }

    if (globalThis.generalSettingsManager?.settings?.enableOperonPrediction === false) return [];

    // Fall back to simple operon detection based on gene proximity and strand
    const operons = [];
    const genes = annotations
      .filter(feature => ['CDS', 'mRNA', 'tRNA', 'rRNA'].includes(feature.type))
      .sort((a, b) => a.start - b.start);

    if (genes.length === 0) return operons;

    let currentOperon = [genes[0]];
    const maxGap = 500; // Maximum gap between genes in an operon (bp)

    for (let i = 1; i < genes.length; i++) {
      const prevGene = genes[i - 1];
      const currentGene = genes[i];

      // Check if genes are close enough and on the same strand to be in the same operon
      const gap = currentGene.start - prevGene.end;
      const sameStrand = prevGene.strand === currentGene.strand;

      if (gap <= maxGap && sameStrand && gap >= 0) {
        currentOperon.push(currentGene);
      } else {
        // Finalize current operon if it has multiple genes
        if (currentOperon.length > 1) {
          operons.push({
            genes: [...currentOperon],
            start: currentOperon[0].start,
            end: currentOperon[currentOperon.length - 1].end,
            strand: currentOperon[0].strand,
            name: browser.generateOperonName(currentOperon),
          });
        }
        currentOperon = [currentGene];
      }
    }

    // Don't forget the last operon
    if (currentOperon.length > 1) {
      operons.push({
        genes: [...currentOperon],
        start: currentOperon[0].start,
        end: currentOperon[currentOperon.length - 1].end,
        strand: currentOperon[0].strand,
        name: browser.generateOperonName(currentOperon),
      });
    }

    return operons;
  }
  static mapOperonGenesToAnnotations(operon, annotations) {
    // Map operon gene names to actual annotation features
    const mappedGenes = [];

    for (const geneName of operon.genes) {
      // Try to find matching annotation by gene name or locus tag
      const matchingFeature = annotations.find(feature => {
        const featureGeneName = feature.qualifiers?.gene || '';
        const featureLocus = feature.qualifiers?.locus_tag || '';

        // Try exact match first
        if (featureGeneName === geneName || featureLocus === geneName) {
          return true;
        }

        // Try case-insensitive match
        if (
          featureGeneName.toLowerCase() === geneName.toLowerCase() ||
          featureLocus.toLowerCase() === geneName.toLowerCase()
        ) {
          return true;
        }

        // Try partial match
        if (featureGeneName && geneName && (featureGeneName.includes(geneName) || geneName.includes(featureGeneName))) {
          return true;
        }

        if (featureLocus && geneName && (featureLocus.includes(geneName) || geneName.includes(featureLocus))) {
          return true;
        }

        return false;
      });

      if (matchingFeature) {
        mappedGenes.push(matchingFeature);
      }
      // Skip unmapped genes silently - allows operons to work even if some genes can't be mapped
    }

    return mappedGenes;
  }
  static generateOperonName(browser, genes) {
    // Generate operon name based on first gene or common prefix
    const firstGene = genes[0];
    const geneName =
      browser.getQualifierValue(firstGene.qualifiers, 'gene') ||
      browser.getQualifierValue(firstGene.qualifiers, 'locus_tag') ||
      'unknown';

    // Try to find common prefix among gene names
    const geneNames = genes
      .map(
        g =>
          browser.getQualifierValue(g.qualifiers, 'gene') || browser.getQualifierValue(g.qualifiers, 'locus_tag') || ''
      )
      .filter(n => n);
    if (geneNames.length > 1) {
      const commonPrefix = browser.findCommonPrefix(geneNames);
      if (commonPrefix.length > 2) {
        return `${commonPrefix}_operon`;
      }
    }

    return `${geneName}_operon`;
  }
  static findCommonPrefix(strings) {
    if (strings.length === 0) return '';

    let prefix = strings[0];
    for (let i = 1; i < strings.length; i++) {
      while (strings[i].indexOf(prefix) !== 0) {
        prefix = prefix.substring(0, prefix.length - 1);
        if (prefix === '') return '';
      }
    }
    return prefix;
  }
  static assignOperonColor(browser, operonName) {
    if (!browser.operonColorMap.has(operonName)) {
      const color = browser.operonColors[browser.operonColorIndex];
      browser.operonColorMap.set(operonName, color);
      browser.operonColorIndex = (browser.operonColorIndex + 1) % browser.operonColors.length;
    }
    return browser.operonColorMap.get(operonName);
  }

  /**
   * Operon lookup index for `operons`, shared by every getGeneOperonInfo() call
   * in the current synchronous pass (row layout, canvas render, operon panel,
   * sequence colouring). It is dropped in a microtask, so the next pass, after
   * any annotation edit, builds a fresh one from current coordinates and names.
   */
  static getOperonLookupIndex(browser, operons) {
    const list = Array.isArray(operons) ? operons : [];
    const cached = browser._operonLookupCache;
    if (cached && cached.operons === list) return cached.index;

    const index = new OperonLookupIndex(
      list,
      g => browser.getQualifierValue(g.qualifiers, 'gene') || browser.getQualifierValue(g.qualifiers, 'locus_tag') || ''
    );
    const entry = { operons: list, index };
    browser._operonLookupCache = entry;
    queueMicrotask(() => {
      if (browser._operonLookupCache === entry) browser._operonLookupCache = null;
    });
    return index;
  }

  // Override getGeneOperonInfo to handle user-defined features
  static getGeneOperonInfo(browser, gene, operons) {
    // If it's a user-defined feature, return a special color
    if (gene.userDefined) {
      return {
        isInOperon: false,
        operonName: null,
        color: '#10b981', // Success green for user-defined features
        name: null,
      };
    }

    // Find which operon this gene belongs to. The index applies the three
    // checks (exact feature, start/end match, name inside the operon span on
    // the same strand) with the same first-operon-wins precedence as a linear
    // scan, without scanning every operon for every gene.
    const operon = browser.getOperonLookupIndex(operons).find(gene);
    if (operon) {
      return {
        operonName: operon.name,
        color: browser.assignOperonColor(operon.name),
        isInOperon: true,
      };
    }

    // Gene is not in an operon, assign individual color
    const geneName =
      browser.getQualifierValue(gene.qualifiers, 'gene') ||
      browser.getQualifierValue(gene.qualifiers, 'locus_tag') ||
      `${gene.type}_${gene.start}`;
    return {
      operonName: geneName,
      color: browser.assignOperonColor(geneName),
      isInOperon: false,
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = OperonDetails;
} else {
  window.OperonDetails = OperonDetails;
}
