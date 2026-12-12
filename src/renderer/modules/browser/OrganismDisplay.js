class OrganismDisplay {
  // Standardize organism name by removing strain, serovar, and other subspecific information
  static standardizeOrganismName(organismName) {
    if (!organismName || typeof organismName !== 'string') {
      return 'Unknown organism';
    }

    // Common patterns to remove (strain, serovar, subspecies, etc.)
    const cleaningPatterns = [
      // Strain patterns
      /\s+str\.\s+\S+/gi, // str. K-12
      /\s+strain\s+\S+/gi, // strain K-12
      /\s+K-12\s*\S*/gi, // K-12 MG1655
      /\s+MG1655/gi, // MG1655
      /\s+W3110/gi, // W3110
      /\s+DH5α/gi, // DH5α
      /\s+BL21/gi, // BL21

      // Serovar patterns
      /\s+serovar\s+\S+/gi, // serovar Typhimurium
      /\s+sv\.\s+\S+/gi, // sv. Typhimurium

      // Subspecies patterns
      /\s+subsp\.\s+\S+/gi, // subsp. enterica
      /\s+subspecies\s+\S+/gi, // subspecies enterica

      // Other common patterns
      /\s+ATCC\s+\d+/gi, // ATCC numbers
      /\s+DSM\s+\d+/gi, // DSM numbers
      /\s+NCTC\s+\d+/gi, // NCTC numbers
      /\s+\([^)]*\)/g, // Content in parentheses
      /\s+var\.\s+\S+/gi, // var. variant
      /\s+f\.\s+sp\.\s+\S+/gi, // f. sp. formae speciales

      // Plasmid and specific identifiers
      /\s+plasmid\s+\S+/gi, // plasmid names
      /\s+chromosome\s+\S+/gi, // chromosome identifiers

      // Generic patterns for numbered strains
      /\s+[A-Z]+\d+[A-Z]*\d*/gi, // ABC123, K12, etc.
      /\s+\d+[A-Z]+\d*/gi, // 123ABC, etc.
    ];

    let cleanName = organismName;

    // Apply all cleaning patterns
    for (const pattern of cleaningPatterns) {
      cleanName = cleanName.replace(pattern, '');
    }

    // Remove extra whitespace and clean up
    cleanName = cleanName.replace(/\s+/g, ' ').trim();

    // Handle specific known mappings
    const specificMappings = {
      'Escherichia coli': 'Escherichia coli',
      'E. coli': 'Escherichia coli',
      'Salmonella enterica': 'Salmonella enterica',
      'S. enterica': 'Salmonella enterica',
      'Bacillus subtilis': 'Bacillus subtilis',
      'B. subtilis': 'Bacillus subtilis',
      'Staphylococcus aureus': 'Staphylococcus aureus',
      'S. aureus': 'Staphylococcus aureus',
      'Pseudomonas aeruginosa': 'Pseudomonas aeruginosa',
      'P. aeruginosa': 'Pseudomonas aeruginosa',
      'Saccharomyces cerevisiae': 'Saccharomyces cerevisiae',
      'S. cerevisiae': 'Saccharomyces cerevisiae',
      'Homo sapiens': 'Homo sapiens',
      'H. sapiens': 'Homo sapiens',
      'Mus musculus': 'Mus musculus',
      'M. musculus': 'Mus musculus',
      'Arabidopsis thaliana': 'Arabidopsis thaliana',
      'A. thaliana': 'Arabidopsis thaliana',
    };

    // Check for specific mappings first
    for (const [key, value] of Object.entries(specificMappings)) {
      if (cleanName.toLowerCase().includes(key.toLowerCase())) {
        return value;
      }
    }

    // If we have a valid genus species format, return it
    const genusSpeciesMatch = cleanName.match(/^([A-Z][a-z]+)\s+([a-z]+)/);
    if (genusSpeciesMatch) {
      return `${genusSpeciesMatch[1]} ${genusSpeciesMatch[2]}`;
    }

    // Return cleaned name or fallback
    return cleanName || 'Unknown organism';
  }

  // Get current organism information for structure searches
  static getCurrentOrganismInfo(browser) {
    // First priority: Check sourceFeatures (parsed from GenBank source features)
    if (browser.sourceFeatures && Object.keys(browser.sourceFeatures).length > 0) {
      const currentChr = document.getElementById('chromosomeSelect')?.value;
      if (currentChr && browser.sourceFeatures[currentChr]) {
        const organism = browser.sourceFeatures[currentChr].organism;
        if (organism && organism !== 'Unknown') {
          console.log(`Found organism from sourceFeatures: ${organism}`);
          return browser.standardizeOrganismName(organism);
        }
      }

      // If current chromosome not found, try any available chromosome
      for (const [chr, sourceInfo] of Object.entries(browser.sourceFeatures)) {
        if (sourceInfo.organism && sourceInfo.organism !== 'Unknown') {
          console.log(`Found organism from sourceFeatures (${chr}): ${sourceInfo.organism}`);
          return browser.standardizeOrganismName(sourceInfo.organism);
        }
      }
    }

    // Second priority: Try to get organism from loaded file metadata
    if (browser.fileManager && browser.fileManager.currentFileInfo) {
      const fileInfo = browser.fileManager.currentFileInfo;

      // Check GenBank ORGANISM field
      if (fileInfo.organism) {
        console.log(`Found organism from fileInfo.organism: ${fileInfo.organism}`);
        return browser.standardizeOrganismName(fileInfo.organism);
      }

      // Check other common organism indicators
      if (fileInfo.source) {
        console.log(`Found organism from fileInfo.source: ${fileInfo.source}`);
        return browser.standardizeOrganismName(fileInfo.source);
      }

      // Check for species in features
      if (fileInfo.features) {
        for (const feature of fileInfo.features) {
          if (feature.qualifiers) {
            const organism = browser.getQualifierValue(feature.qualifiers, 'organism');
            if (organism) {
              console.log(`Found organism from fileInfo.features: ${organism}`);
              return browser.standardizeOrganismName(organism);
            }
            const species = browser.getQualifierValue(feature.qualifiers, 'species');
            if (species) {
              console.log(`Found organism from fileInfo.features.species: ${species}`);
              return browser.standardizeOrganismName(species);
            }
          }
        }
      }
    }

    // Third priority: Try to infer from current chromosome name
    const currentChr = document.getElementById('chromosomeSelect')?.value;
    if (currentChr) {
      // Common organism mappings based on chromosome names
      const organismMap = {
        'COLI-K12': 'Escherichia coli K-12',
        NC_000913: 'Escherichia coli K-12 MG1655',
        chr: 'Homo sapiens', // Generic human chromosome
        chrI: 'Saccharomyces cerevisiae',
        chrII: 'Saccharomyces cerevisiae',
        chrIII: 'Saccharomyces cerevisiae',
      };

      // Check for exact matches
      if (organismMap[currentChr]) {
        return browser.standardizeOrganismName(organismMap[currentChr]);
      }

      // Check for partial matches
      if (currentChr.startsWith('chr') && currentChr.length <= 5) {
        return browser.standardizeOrganismName('Homo sapiens');
      }
      if (currentChr.includes('COLI') || currentChr.includes('coli')) {
        return browser.standardizeOrganismName('Escherichia coli');
      }
    }

    // Default fallback
    return 'Unknown organism';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = OrganismDisplay;
} else {
  window.OrganismDisplay = OrganismDisplay;
}
