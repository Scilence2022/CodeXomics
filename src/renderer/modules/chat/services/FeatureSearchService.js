class FeatureSearchService {
  static async searchFeatures(chat, params) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return { success: false, code: 'QUERY_REQUIRED', error: 'Provide a search query.', results: [], count: 0 };
    }
    const { query, caseSensitive = params.case_sensitive ?? false } = params;
    if (chat.app && chat.app.navigationManager) {
      if (typeof query !== 'string' || !query.trim()) {
        return { success: false, code: 'QUERY_REQUIRED', error: 'Provide a search query.', results: [], count: 0 };
      }
      const options = {
        toolSearch: true,
        caseSensitive,
        exactMatch: params.exact_match,
        featureType: params.featureType ?? params.feature_type,
      };
      if (params.max_results !== undefined) options.maxResults = params.max_results;
      const outcome = chat.app.navigationManager.performSearch(query, options);
      if (outcome?.success === false) return outcome;
      if (!Array.isArray(outcome?.results)) {
        return { success: false, error: 'Search did not complete', results: [], count: 0 };
      }
      const searchResults = outcome.results;

      // Auto-scroll sidebar to search results panel (similar to Gene Details)
      if (searchResults.length > 0 && chat.app.scrollSidebarToSection) {
        const searchResultsSection = document.getElementById('searchResultsSection');
        if (searchResultsSection) {
          chat.app.scrollSidebarToSection(searchResultsSection, { automatic: true });
        }
      }

      console.log('Search completed, results:', searchResults);

      // CRITICAL FIX: Filter results to remove verbose data and prevent token overflow
      const optimizedResults = searchResults.map(result => {
        if (result.annotation) {
          // Return only essential annotation data, excluding verbose note field
          return {
            ...result,
            annotation: {
              start: result.annotation.start,
              end: result.annotation.end,
              type: result.annotation.type,
              strand: result.annotation.strand,
              qualifiers: {
                gene: result.annotation.qualifiers?.gene,
                label: result.annotation.qualifiers?.label,
                locus_tag: result.annotation.qualifiers?.locus_tag,
                product: result.annotation.qualifiers?.product,
                // NOTE: Intentionally excluding 'note' field to prevent token overflow
              },
            },
          };
        }
        return result;
      });

      console.log(
        '🔍 [Tool Detection] search_features completed, returning',
        optimizedResults.length,
        'optimized results (note fields excluded)'
      );

      return {
        success: true,
        query: query,
        caseSensitive: caseSensitive || false,
        results: optimizedResults, // Return optimized results instead of raw results
        count: optimizedResults.length,
        optimization_note: 'Results optimized to exclude verbose note fields for token efficiency',
      };
    }

    throw new Error('Navigation manager not available');
  }
  static async findGeneByName(chat, params) {
    const result = window.UnifiedSequenceProcessing.searchGeneByName(params.name, {
      partialMatch: !params.exact_match,
      caseSensitive: params.case_sensitive ?? false,
      searchFields: ['gene', 'locus_tag', 'label'],
      maxResults: 1,
    });
    if (!result.success) return result;
    const hit = result.results[0];
    if (!hit) return { success: true, found: false, name: params.name, genes_found: 0, genes: [] };
    const { feature, chromosome } = hit;
    if (params.navigate_to_gene === true) {
      const navigation = await chat.navigateToPosition({ chromosome, start: feature.start, end: feature.end });
      if (navigation?.success === false) return navigation;
    }
    const { qualifiers, ...coordinates } = feature;
    const gene = {
      chromosome,
      start: feature.start,
      end: feature.end,
      strand: feature.strand === -1 || feature.strand === '-' ? '-' : '+',
      name: [qualifiers?.gene].flat()[0] || (hit.matchedField === 'label' ? hit.matchedValue : undefined),
      locus_tag: [qualifiers?.locus_tag].flat()[0],
    };
    return {
      success: true,
      found: true,
      ...hit,
      feature: params.include_annotations === false ? coordinates : feature,
      genes_found: 1,
      genes: [gene],
    };
  }
  static async searchGeneByName(chat, params) {
    const { name } = params;

    console.log('searchGeneByName called with params:', params);

    if (!chat.app || !chat.app.navigationManager) {
      throw new Error('Navigation manager not available');
    }

    // Use improved gene search logic with relevance scoring
    const searchResults = chat.performIntelligentGeneSearch(name);

    // Display results in sidebar using NavigationManager's populateSearchResults
    chat.app.navigationManager.searchResults = searchResults;
    chat.app.navigationManager.populateSearchResults(searchResults, name);

    // Auto-scroll sidebar to search results panel (similar to Gene Details)
    if (searchResults.length > 0 && chat.app.scrollSidebarToSection) {
      const searchResultsSection = document.getElementById('searchResultsSection');
      if (searchResultsSection) {
        chat.app.scrollSidebarToSection(searchResultsSection, { automatic: true });
      }
    }

    console.log('Intelligent gene search completed, results:', searchResults);

    return {
      name: name,
      results: searchResults,
      count: searchResults.length,
      success: true,
    };
  }

  /**
   * Perform intelligent gene search with relevance scoring and filtering
   */
  static performIntelligentGeneSearch(chat, geneName) {
    if (!chat.app || !chat.app.currentAnnotations) {
      return [];
    }

    const currentChr = document.getElementById('chromosomeSelect')?.value;
    if (!currentChr || !chat.app.currentAnnotations[currentChr]) {
      return [];
    }

    const annotations = chat.app.currentAnnotations[currentChr];
    const searchTerm = geneName.toLowerCase();
    const results = [];

    console.log(`🔍 Intelligent search for gene: "${geneName}"`);
    console.log(`📊 Searching in ${annotations.length} annotations`);

    annotations.forEach(annotation => {
      if (!annotation.qualifiers) return;

      const geneNameValue = chat.app.getQualifierValue(annotation.qualifiers, 'gene') || '';
      const locusTag = chat.app.getQualifierValue(annotation.qualifiers, 'locus_tag') || '';
      const product = chat.app.getQualifierValue(annotation.qualifiers, 'product') || '';
      const note = chat.app.getQualifierValue(annotation.qualifiers, 'note') || '';

      // Debug logging for problematic values
      if (
        typeof geneNameValue !== 'string' ||
        typeof locusTag !== 'string' ||
        typeof product !== 'string' ||
        typeof note !== 'string'
      ) {
        console.warn('Non-string qualifier values found:', {
          gene: { value: geneNameValue, type: typeof geneNameValue },
          locus_tag: { value: locusTag, type: typeof locusTag },
          product: { value: product, type: typeof product },
          note: { value: note, type: typeof note },
        });
      }

      // Calculate relevance score with error handling
      let relevanceScore;
      try {
        relevanceScore = chat.calculateGeneRelevanceScore(
          searchTerm,
          geneNameValue,
          locusTag,
          product
          // Note: removed note parameter to reduce token usage
        );
      } catch (error) {
        console.error('Error calculating relevance score for annotation:', {
          geneName: geneNameValue,
          locusTag: locusTag,
          product: product,
          note: note,
          error: error.message,
        });
        // Skip this annotation if there's an error
        return;
      }

      // Only include results with meaningful relevance (score > 0)
      if (relevanceScore && relevanceScore.score > 0) {
        const result = {
          type: 'gene',
          position: annotation.start,
          end: annotation.end,
          name: geneNameValue || locusTag || annotation.type,
          details: `${annotation.type}: ${product || 'No description'}`,
          // Remove full annotation object to reduce token usage
          // Only include essential annotation data without note information
          annotation: {
            start: annotation.start,
            end: annotation.end,
            type: annotation.type,
            strand: annotation.strand,
            qualifiers: {
              gene: geneNameValue,
              locus_tag: locusTag,
              product: product,
              // Note: intentionally excluding 'note' field to reduce token usage
            },
          },
          relevanceScore: relevanceScore.score,
          matchType: relevanceScore.matchType,
          matchedField: relevanceScore.matchedField,
        };

        results.push(result);
        console.log(
          `✅ Found match: ${result.name} (score: ${relevanceScore.score}, type: ${relevanceScore.matchType})`
        );
      }
    });

    // Sort by relevance score (highest first), then by position
    results.sort((a, b) => {
      if (b.relevanceScore !== a.relevanceScore) {
        return b.relevanceScore - a.relevanceScore;
      }
      return a.position - b.position;
    });

    // Limit results to most relevant ones (max 20 for gene search)
    const limitedResults = results.slice(0, 20);

    console.log(`📈 Search completed: ${limitedResults.length} relevant results found`);
    console.log(
      `🎯 Top results:`,
      limitedResults.slice(0, 5).map(r => `${r.name} (${r.relevanceScore})`)
    );

    return limitedResults;
  }

  /**
   * Calculate relevance score for gene search
   */
  static calculateGeneRelevanceScore(chat, searchTerm, geneName, locusTag, product) {
    let maxScore = 0;
    let matchType = 'none';
    let matchedField = '';

    const fields = [
      { name: 'gene', value: geneName, weight: 100 },
      { name: 'locus_tag', value: locusTag, weight: 80 },
      { name: 'product', value: product, weight: 20 },
      // Note: removed 'note' field to reduce token usage and improve search relevance
    ];

    fields.forEach(field => {
      if (!field.value) return;

      // Ensure field.value is a string and convert to lowercase
      let fieldValue;
      if (typeof field.value === 'string') {
        fieldValue = field.value.toLowerCase();
      } else if (Array.isArray(field.value)) {
        // Handle array values (join them)
        fieldValue = field.value.join(' ').toLowerCase();
      } else if (typeof field.value === 'object' && field.value !== null) {
        // Handle object values (convert to string)
        fieldValue = String(field.value).toLowerCase();
      } else {
        // Handle other types (numbers, booleans, etc.)
        fieldValue = String(field.value).toLowerCase();
      }

      let score = 0;
      let type = 'none';

      // Exact match (highest priority)
      if (fieldValue === searchTerm) {
        score = field.weight * 10;
        type = 'exact';
      }
      // Starts with search term
      else if (fieldValue.startsWith(searchTerm)) {
        score = field.weight * 8;
        type = 'starts_with';
      }
      // Ends with search term
      else if (fieldValue.endsWith(searchTerm)) {
        score = field.weight * 6;
        type = 'ends_with';
      }
      // Contains search term as whole word
      else if (new RegExp(`\\b${searchTerm}\\b`).test(fieldValue)) {
        score = field.weight * 5;
        type = 'whole_word';
      }
      // Contains search term (partial match)
      else if (fieldValue.includes(searchTerm)) {
        score = field.weight * 2;
        type = 'partial';
      }
      // Fuzzy match for gene names (allow some character differences)
      else if (field.name === 'gene' || field.name === 'locus_tag') {
        const fuzzyScore = chat.calculateFuzzyMatch(searchTerm, fieldValue);
        if (fuzzyScore > 0.7) {
          // 70% similarity threshold
          score = field.weight * fuzzyScore;
          type = 'fuzzy';
        }
      }

      if (score > maxScore) {
        maxScore = score;
        matchType = type;
        matchedField = field.name;
      }
    });

    return {
      score: maxScore,
      matchType: matchType,
      matchedField: matchedField,
    };
  }

  /**
   * Calculate fuzzy match score between two strings
   */
  static calculateFuzzyMatch(str1, str2) {
    if (str1.length === 0) return str2.length === 0 ? 1 : 0;
    if (str2.length === 0) return 0;

    const matrix = [];

    // Initialize matrix
    for (let i = 0; i <= str2.length; i++) {
      matrix[i] = [i];
    }
    for (let j = 0; j <= str1.length; j++) {
      matrix[0][j] = j;
    }

    // Fill matrix
    for (let i = 1; i <= str2.length; i++) {
      for (let j = 1; j <= str1.length; j++) {
        if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
          matrix[i][j] = matrix[i - 1][j - 1];
        } else {
          matrix[i][j] = Math.min(
            matrix[i - 1][j - 1] + 1, // substitution
            matrix[i][j - 1] + 1, // insertion
            matrix[i - 1][j] + 1 // deletion
          );
        }
      }
    }

    const maxLength = Math.max(str1.length, str2.length);
    return maxLength === 0 ? 1 : (maxLength - matrix[str2.length][str1.length]) / maxLength;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FeatureSearchService;
} else {
  window.FeatureSearchService = FeatureSearchService;
}
