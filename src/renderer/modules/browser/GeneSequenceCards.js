class GeneSequenceCards {
  static renderGeneSequences(browser, container, gene, geneName, chromosome) {
    const fullSequence = browser.currentSequence?.[chromosome];
    const qualifiers = gene.qualifiers || {};
    const isCoding = gene.type === 'CDS';
    const reverse = gene.strand === -1 || gene.strand === '-';
    let dna = '';
    let dnaStatus = 'Sequence data is unavailable for this chromosome.';
    if (fullSequence) {
      try {
        dna = browser.exportManager.extractFeatureSequence(fullSequence, gene);
      } catch {
        dnaStatus = 'The feature location could not be resolved from the loaded sequence.';
      }
    }
    browser.appendGeneSequenceCard(container, {
      type: isCoding ? 'cds' : 'dna',
      title: isCoding ? 'Coding DNA' : 'Nucleotide Sequence',
      unit: 'bp',
      sequence: dna,
      detail: reverse ? '5′ → 3′ · Reverse strand' : '5′ → 3′ · Forward strand',
      emptyMessage: dnaStatus,
      copy: () => browser.copySpecificSequence(isCoding ? 'cds' : 'dna', geneName, chromosome, gene, dna),
    });

    const annotation = String(browser.getQualifierValue(qualifiers, 'translation') || '').replace(/\s+/g, '');
    const codonStart = browser.getQualifierValue(qualifiers, 'codon_start');
    if (!isCoding && !annotation && !codonStart) return;

    const edited = Object.hasOwn(gene, 'genbankCdsTranslationBeforeEdit');
    const annotated = !edited && /^[a-z*]+$/i.test(annotation);
    let protein = annotated ? annotation : '';
    if (!annotated && dna && isCoding && !qualifiers.pseudo && !qualifiers.pseudogene) {
      try {
        const table =
          !edited && !qualifiers.transl_table ? browser.getTranslationOptions(gene, chromosome).geneticCode : undefined;
        protein = browser.exportManager.extractFeatureProtein(fullSequence, gene, table);
      } catch {
        // A local translation may be unavailable for unsupported qualifiers or edited locations.
      }
    }
    const details = [];
    if (protein) details.push(annotated ? 'From annotation' : 'Translated from coding DNA');
    if (codonStart && Number(codonStart) !== 1) details.push(`Codon start: ${codonStart}`);
    browser.appendGeneSequenceCard(container, {
      type: 'translation',
      title: 'Protein Translation',
      unit: 'aa',
      sequence: protein,
      detail: details.join(' · '),
      emptyMessage: 'Protein translation is unavailable for this feature.',
      copy: () => browser.copySpecificSequence('translation', geneName, chromosome, gene, protein),
    });
  }
  static appendGeneSequenceCard(browser, container, { type, title, unit, sequence, detail, emptyMessage, copy }) {
    const previewLength = 90;
    const canExpand = sequence.length > previewLength;
    const length = type === 'translation' ? sequence.replace(/\*/g, '').length : sequence.length;
    const viewerId = `gene-sequence-${type}`;
    const card = document.createElement('section');
    card.className = 'gene-sequence-card';
    card.innerHTML = `
      <header class="gene-sequence-header">
        <div>
          <h4>${title}${sequence ? ` <span class="gene-sequence-length">${length.toLocaleString()} ${unit}</span>` : ''}</h4>
          ${detail ? `<div class="gene-sequence-detail">${browser.escapeHtml(detail)}</div>` : ''}
        </div>
        ${
          sequence
            ? `
          <div class="gene-sequence-actions">
            ${canExpand ? `<button class="gene-sequence-action" type="button" aria-expanded="false" aria-controls="${viewerId}">Show full</button>` : ''}
            <button class="gene-sequence-action copy-sequence-btn" type="button" aria-label="Copy ${title} as FASTA">
              <i class="fas fa-copy" aria-hidden="true"></i> Copy FASTA
            </button>
          </div>`
            : ''
        }
      </header>
      ${
        sequence
          ? `<div class="gene-sequence-viewer" id="${viewerId}" role="region" aria-label="${title}" tabindex="0" data-selectable-text></div>`
          : `<p class="gene-sequence-empty">${emptyMessage}</p>`
      }
    `;

    if (sequence) {
      const viewer = card.querySelector('.gene-sequence-viewer');
      const showSequence = expanded => {
        const visible = expanded ? sequence : sequence.slice(0, previewLength);
        const rows = [];
        for (let offset = 0; offset < visible.length; offset += 30) {
          const line = visible.slice(offset, offset + 30);
          const groups = line.match(/.{1,10}/g).join(' ');
          rows.push(
            `<div class="gene-sequence-row" data-offset="${(offset + 1).toLocaleString()}">${browser.escapeHtml(groups)}</div>`
          );
        }
        viewer.innerHTML = rows.join('');
        viewer.scrollTop = 0;
      };
      showSequence(false);
      const expandButton = card.querySelector('[aria-expanded]');
      expandButton?.addEventListener('click', () => {
        const expanded = expandButton.getAttribute('aria-expanded') === 'false';
        showSequence(expanded);
        expandButton.setAttribute('aria-expanded', String(expanded));
        expandButton.textContent = expanded ? 'Show preview' : 'Show full';
      });
      card.querySelector('.copy-sequence-btn').addEventListener('click', copy);
    }

    container.appendChild(card);
  }
  static async copySpecificSequence(browser, type, geneName, chromosome, gene, sequence) {
    const strand = gene.strand === -1 || gene.strand === '-' ? '-' : '+';
    const identifier = geneName.replace(/[\r\n]+/g, ' ');
    const reference = String(chromosome ?? '').replace(/[\r\n]+/g, ' ');
    const header = `>${identifier}_${type.toUpperCase()} ${reference}:${gene.start}-${gene.end} (${strand} strand)`;
    try {
      await navigator.clipboard.writeText(`${header}\n${sequence}`);
      browser.showNotification('FASTA copied to clipboard', 'success');
    } catch (error) {
      console.error('Failed to copy FASTA:', error);
      browser.showNotification('Failed to copy FASTA to clipboard', 'error');
    }
  }

  /**
   * Format sequence preview (first N characters with ellipsis)
   */
  static formatSequencePreview(browser, sequence, maxLength = 60) {
    const previewSequence = sequence.length <= maxLength ? sequence : sequence.substring(0, maxLength);
    const colorizedSequence = browser.colorizeSequenceBases(previewSequence);

    if (sequence.length <= maxLength) {
      return colorizedSequence;
    }
    return colorizedSequence + '<span class="sequence-ellipsis">...</span>';
  }

  /**
   * Format sequence for full display without line numbers (for read details)
   */
  static formatSequenceFull(browser, sequence) {
    // Display entire sequence as one continuous line without breaking
    const colorizedSequence = browser.colorizeSequenceBases(sequence);
    return `<div class="sequence-full-line">${colorizedSequence}</div>`;
  }

  /**
   * Colorize DNA sequence bases
   */
  static colorizeSequenceBases(browser, sequence) {
    let colorized = '';
    for (let i = 0; i < sequence.length; i++) {
      const character = sequence[i];
      const base = character.toLowerCase();
      colorized += /^[a-z]$/.test(base)
        ? `<span class="base-${base}">${character}</span>`
        : `<span>${browser.escapeHtml(character)}</span>`;
    }
    return colorized;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneSequenceCards;
} else {
  window.GeneSequenceCards = GeneSequenceCards;
}
