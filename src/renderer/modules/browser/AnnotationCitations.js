class AnnotationCitations {
  /**
   * Helper function to get the first value from a qualifier (supports both single values and arrays)
   */
  static getQualifierValue(qualifiers, key) {
    if (!qualifiers || !qualifiers[key]) return null;

    const value = qualifiers[key];
    if (Array.isArray(value)) {
      return value.length > 0 ? value[0] : null;
    }
    return value;
  }

  /**
   * Helper function to get all values from a qualifier as an array
   */
  static getAllQualifierValues(qualifiers, key) {
    if (!qualifiers || !qualifiers[key]) return [];

    const value = qualifiers[key];
    if (Array.isArray(value)) {
      return value;
    }
    return [value];
  }

  /**
   * Extract the Deep Gene Research provenance date from a GenBank /note value.
   * Curation notes applied by the research workflow end with a verbatim
   * "Annotation by Deep Gene Research on <Month D, YYYY>." clause; original
   * GenBank annotations do not. Returns the date string, or null for values
   * that were not added by Deep Gene Research.
   */
  static getAnnotationNoteResearchDate(value) {
    const match = String(value).match(/Annotation by Deep Gene Research on ([A-Z][a-z]+ \d{1,2}, \d{4})\.\s*$/);
    return match ? match[1] : null;
  }

  /**
   * Split a Deep Gene Research /note value into the parts the sidebar renders
   * differently. A curated note is "<narrative> Supporting sources: L1. L2. …
   * Annotation by Deep Gene Research on <date>." — rendering the bibliography
   * inline turns it into a wall of citation chips glued together by full stops,
   * and the provenance sentence just repeats the source badge. Both clauses are
   * peeled off here so each can be presented on its own terms; the stored
   * qualifier (and therefore the GenBank export) is untouched.
   * @param {string} value - Raw /note qualifier value
   * @returns {{body: string, sources: Array<{type: string, id: string, label: string}>, provenanceDate: string|null}}
   */
  static splitAnnotationNoteSections(value) {
    const result = { body: '', sources: [], provenanceDate: null };
    let text = String(value == null ? '' : value).trim();

    const provenanceMatch = text.match(/\s*Annotation by Deep Gene Research on ([A-Z][a-z]+ \d{1,2}, \d{4})\.$/);
    if (provenanceMatch) {
      result.provenanceDate = provenanceMatch[1];
      text = text.slice(0, provenanceMatch.index).trim();
    }

    const clauseMatch = text.match(/(?:^|\s)Supporting sources:\s*([\s\S]*)$/);
    if (clauseMatch) {
      const clause = clauseMatch[1];
      const labelPattern = /(?:PMID):\s*(\d{1,10})\.(?=\s|$)|(?:DOI):\s*(10\.\d{4,9}\/\S+?)\.(?=\s|$)/gi;
      const sources = [];
      let consumed = 0;
      let match = labelPattern.exec(clause);
      // Only take the clause apart when it is exactly the list of labels the
      // note contract produces. Anything else stays in the body so no curated
      // prose is lost to a parsing guess.
      while (match !== null && !clause.slice(consumed, match.index).trim()) {
        const type = match[1] ? 'PMID' : 'DOI';
        const id = match[1] || match[2];
        sources.push({ type, id, label: `${type}:${id}` });
        consumed = labelPattern.lastIndex;
        match = labelPattern.exec(clause);
      }
      if (match === null && sources.length > 0 && !clause.slice(consumed).trim()) {
        result.sources = sources;
        text = text.slice(0, clauseMatch.index).trim();
      }
    }

    result.body = text;
    return result;
  }

  /**
   * Render the annotation note body plus its bibliography footer.
   * @param {string} value - Raw /note qualifier value
   * @returns {string} HTML
   */
  static renderAnnotationNoteBody(browser, value) {
    const sections = browser.splitAnnotationNoteSections(value);
    const bodyHtml = sections.body
      ? browser.processUnifiedCitations(browser.enhanceGeneAttributeWithLinks(sections.body))
      : '';
    let html = `<div class="gene-annotation-note-text" data-selectable-text tabindex="0">${bodyHtml}</div>`;
    if (sections.sources.length > 0) {
      html += browser.renderAnnotationNoteSources(sections.sources);
    }
    return html;
  }

  /**
   * Render the "Supporting sources" bibliography as one compact row of numbered
   * citation chips that resolve against the unified reference list below.
   * @param {Array<{type: string, id: string, label: string}>} sources
   * @returns {string} HTML
   */
  static renderAnnotationNoteSources(browser, sources) {
    const escapeAttribute = text =>
      String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    // Numbers come from the shared collector, so sources already cited in the
    // narrative keep their number. The chips are then shown in ascending order
    // to read as a reference run rather than a shuffled list.
    const chips = sources
      .map(source => ({
        number: browser.addUnifiedCitation(source.type, source.id, source.label),
        url: browser.getCitationUrl(source.type, source.id),
        label: escapeAttribute(source.label),
      }))
      .sort((a, b) => a.number - b.number)
      .map(chip => {
        if (!chip.url) {
          return `<span class="pmid-link" title="${chip.label}"><sup>${chip.number}</sup></span>`;
        }
        return `<a href="${escapeAttribute(encodeURI(chip.url))}" target="_blank" class="pmid-link" title="${chip.label}"><sup>${chip.number}</sup></a>`;
      })
      .join('');

    // No stray indentation: the note body preserves whitespace, so a leading
    // newline here would render as a blank line above the footer.
    return `<div class="gene-annotation-note-sources"><span class="gene-annotation-note-sources-label">Supporting sources (${sources.length})</span><span class="gene-annotation-note-sources-list">${chips}</span></div>`;
  }

  /**
   * Unified Citation System for Gene Details
   * Collects and numbers all citations across all sections
   */

  /**
   * Add a citation to the unified citation collector
   * @param {string} citationType - Type of citation (PMID, DOI, etc.)
   * @param {string} citationId - The citation identifier
   * @param {string} citationText - Display text for the citation
   * @returns {number} The unified citation number
   */
  static addUnifiedCitation(browser, citationType, citationId, citationText = null) {
    const citationKey = `${citationType}:${citationId}`;

    if (!browser.citationCollector.has(citationKey)) {
      browser.citationCounter++;
      browser.citationCollector.set(citationKey, {
        number: browser.citationCounter,
        type: citationType,
        id: citationId,
        text: citationText || `${citationType}:${citationId}`,
        url: browser.getCitationUrl(citationType, citationId),
      });
    }

    return browser.citationCollector.get(citationKey).number;
  }

  /**
   * Get URL for a citation based on its type
   */
  static getCitationUrl(citationType, citationId) {
    switch (citationType.toLowerCase()) {
      case 'pmid':
        return `https://pubmed.ncbi.nlm.nih.gov/${citationId}/`;
      case 'doi':
        return `https://doi.org/${citationId}`;
      case 'arxiv':
        return `https://arxiv.org/abs/${citationId}`;
      case 'biorxiv':
        return `https://www.biorxiv.org/content/10.1101/${citationId}`;
      case 'isbn':
        return `https://www.worldcat.org/isbn/${citationId}`;
      default:
        return null;
    }
  }

  /**
   * Process text and replace citations with unified numbered references
   * @param {string} text - The text to process
   * @returns {string} Text with unified citation numbers
   */
  static processUnifiedCitations(browser, text) {
    if (!text || typeof text !== 'string') return text;

    let processedText = text;

    // Pattern for CITS format: |CITS: [PMID1 PMID2]| or |CITS: 1 2 3|.
    // This runs before the patterns below so the bracketed PMID form is consumed as a
    // whole marker; otherwise genericPmidPattern eats the [PMID] and leaves the
    // surrounding "|CITS:" and "|" as literal text in the note.
    const citsPattern = /\|CITS:\s*(\[[\d\s,]*\]|[\d\s,]*)\|/gi;
    processedText = processedText.replace(citsPattern, (match, content) => {
      const ids = content
        .replace(/[[\]]/g, '')
        .split(/[\s,]+/)
        .filter(id => id.trim());
      if (ids.length === 0) return '';
      return ids
        .map(id => {
          // 6-10 digit values are PubMed IDs. Shorter values are reference numbers the
          // note already resolved elsewhere, so they must not become PubMed links.
          if (/^\d{6,10}$/.test(id)) {
            const citationNumber = browser.addUnifiedCitation('PMID', id);
            return `<a href="https://pubmed.ncbi.nlm.nih.gov/${id}/" target="_blank" class="pmid-link" title="View PubMed article ${id}"><sup>${citationNumber}</sup></a>`;
          }
          return `<sup class="cits-ref">${id}</sup>`;
        })
        .join('');
    });

    // Pattern for PMID references: PMID:1234567 or PMID 1234567.
    // Older PubMed records have short identifiers (PMID:28751), so the explicit
    // PMID prefix — not a digit-count guess — is what makes the match safe.
    const pmidPattern = /\b(PMID:?\s*(\d{1,10}))\b/gi;
    processedText = processedText.replace(pmidPattern, (match, fullMatch, pmidId) => {
      const citationNumber = browser.addUnifiedCitation('PMID', pmidId);
      return `<a href="https://pubmed.ncbi.nlm.nih.gov/${pmidId}/" target="_blank" class="pmid-link" title="View PubMed article ${pmidId}"><sup>${citationNumber}</sup></a>`;
    });

    // Pattern for DOI references: doi:10.xxxx/xxxx or DOI:10.xxxx/xxxx
    const doiPattern = /\b(DOI|doi):\s*(10\.\d{4,}\/\S+)/gi;
    processedText = processedText.replace(doiPattern, (match, prefix, rawDoi) => {
      // A DOI that ends a sentence swallows the full stop; keep the sentence
      // punctuation as text so the link points at the DOI itself.
      const doiId = rawDoi.replace(/[.,;:]+$/, '');
      const trailing = rawDoi.slice(doiId.length);
      if (!doiId.includes('/')) return match;
      const citationNumber = browser.addUnifiedCitation('DOI', doiId);
      return `<a href="https://doi.org/${doiId}" target="_blank" class="pmid-link" title="DOI:${doiId}"><sup>${citationNumber}</sup></a>${trailing}`;
    });

    // Pattern for ArXiv references: arXiv:1234.5678
    const arxivPattern = /\barXiv:(\d{4}\.\d{4,5}(v\d+)?)\b/gi;
    processedText = processedText.replace(arxivPattern, (match, arxivId) => {
      const citationNumber = browser.addUnifiedCitation('arXiv', arxivId);
      return `<a href="https://arxiv.org/abs/${arxivId}" target="_blank" class="pmid-link" title="View on ArXiv"><sup>${citationNumber}</sup></a>`;
    });

    // Pattern for bioRxiv references: bioRxiv:1234.5678
    const biorxivPattern = /\bbioRxiv[:\s]+(\d{4}\.\d{2}\.\d{2}\.\d+)\b/gi;
    processedText = processedText.replace(biorxivPattern, (match, biorxivId) => {
      const citationNumber = browser.addUnifiedCitation('bioRxiv', biorxivId);
      return `<a href="https://www.biorxiv.org/content/10.1101/${biorxivId}" target="_blank" class="pmid-link" title="View bioRxiv preprint"><sup>${citationNumber}</sup></a>`;
    });

    // Pattern for ISBN references: ISBN-13 or ISBN-10
    const isbnPattern = /\bISBN[:\s-]*(97[89][\d\s-]{10,17}|\d[\d\s-]{8,13}[0-9X])\b/gi;
    processedText = processedText.replace(isbnPattern, match => {
      const cleanIsbn = match.replace(/[^\d]/g, '');
      const citationNumber = browser.addUnifiedCitation('ISBN', cleanIsbn);
      return `<a href="https://www.worldcat.org/isbn/${cleanIsbn}" target="_blank" class="pmid-link" title="Search book in WorldCat"><sup>${citationNumber}</sup></a>`;
    });

    // Pattern for generic numeric references in brackets: [1234567]
    const genericPmidPattern = /\[(\d{6,10})\]/g;
    processedText = processedText.replace(genericPmidPattern, (match, pmidId) => {
      // Skip if it's already part of a link
      if (processedText.includes(`href="https://pubmed.ncbi.nlm.nih.gov/${pmidId}"`)) {
        return match;
      }
      const citationNumber = browser.addUnifiedCitation('PMID', pmidId);
      return `<a href="https://pubmed.ncbi.nlm.nih.gov/${pmidId}" target="_blank" class="pmid-link" title="View PubMed article ${pmidId}"><sup>${citationNumber}</sup></a>`;
    });

    return processedText;
  }

  /**
   * Generate unified citation list HTML
   * @returns {string} HTML for the citation list
   */
  static generateUnifiedCitationList(browser) {
    if (!browser.citationCollector || browser.citationCollector.size === 0) {
      return '';
    }

    console.log('Generating citation list...');
    console.log('Enhanced citation display available:', !!browser.enhancedCitationDisplay);
    console.log('Citation count:', browser.citationCollector.size);

    // Use enhanced citation display if available
    if (browser.enhancedCitationDisplay) {
      console.log('Using enhanced citation display');
      const citations = Array.from(browser.citationCollector.values());
      const result = browser.enhancedCitationDisplay.generateEnhancedCitationList(citations);
      console.log('Enhanced citation display result length:', result.length);
      return result;
    }

    console.log('Using fallback citation display');
    // Fallback to original simple citation list
    const sortedCitations = Array.from(browser.citationCollector.values()).sort((a, b) => a.number - b.number);

    let html = `
            <div class="gene-citations">
                <h4>References</h4>
                <div class="citation-list">
        `;

    sortedCitations.forEach(citation => {
      const linkText = citation.url
        ? `<a href="${citation.url}" target="_blank" class="citation-link">${citation.text}</a>`
        : citation.text;

      html += `
                <div class="citation-item">
                    <span class="citation-number">${citation.number}</span>
                    <span class="citation-content">${linkText}</span>
                </div>
            `;
    });

    html += `
                </div>
            </div>
        `;

    return html;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AnnotationCitations;
} else {
  window.AnnotationCitations = AnnotationCitations;
}
