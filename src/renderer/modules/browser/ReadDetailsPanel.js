class ReadDetailsPanel {
  static populateReadDetails(browser, read, fileInfo = null) {
    const readDetailsContent = document.getElementById('readDetailsContent');
    if (!readDetailsContent) return;

    // Ensure selectedRead is set for copy button functionality
    browser.selectedRead = { read: read, fileInfo: fileInfo };
    console.log(
      'populateReadDetails called with read:',
      read.id || read.qname,
      'selectedRead set:',
      !!browser.selectedRead
    );

    // Get basic read information
    const readName = read.id || read.qname || 'Unknown Read';
    const position = browser.escapeHtml(`${read.start.toLocaleString()}-${read.end.toLocaleString()}`);
    const length = (read.end - read.start + 1).toLocaleString();
    const strand = read.strand === '+' || read.strand === 1 ? 'Forward (+)' : 'Reverse (-)';

    // Create the read details HTML
    let html = `
            <div class="read-details-info">
                <div class="read-basic-info">
                    <div class="read-name">${browser.escapeHtml(String(readName))}</div>
                    <div class="read-type-badge">Aligned Read</div>
                    <div class="read-position">Position: ${position}</div>
                    <div class="read-strand">Strand: ${strand} | Length: ${length} bp</div>
        `;

    // Add file information if available
    if (fileInfo) {
      html += `
                    <div class="read-file-info" style="margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border-color);">
                        <div style="font-size: 12px; color: var(--text-secondary);">
                            <strong>File:</strong> ${browser.escapeHtml(String(fileInfo.name || 'Unknown File'))}
                        </div>
                    </div>
            `;
    }

    html += `</div>`;

    // Add sequences section if we have sequence data
    if (read.sequence || read.quality) {
      html += browser.createReadSequencesSection(read);
    }

    // Add read attributes if available
    const attributes = browser.getReadAttributes(read);
    if (Object.keys(attributes).length > 0) {
      html += `
                <div class="read-attributes">
                    <h4>Read Properties</h4>
            `;

      Object.entries(attributes).forEach(([key, value]) => {
        if (value != null && String(value).trim() !== '') {
          html += `
                        <div class="read-attribute">
                            <div class="read-attribute-label">${browser.escapeHtml(key.replace(/_/g, ' '))}</div>
                            <div class="read-attribute-value">${browser.formatReadAttributeValue(key, value)}</div>
                        </div>
                    `;
        }
      });

      html += `</div>`;
    }

    // Add action buttons
    html += `
            <div class="read-actions">
                <button class="btn read-zoom-btn read-action-btn">
                    <i class="fas fa-search-plus"></i> Zoom to Read
                </button>
                <button class="btn read-copy-btn read-action-btn">
                    <i class="fas fa-copy"></i> Copy Sequence
                </button>
        `;

    // Add copy quality button if quality data is available
    if (read.quality && read.quality.length > 0) {
      html += `
                <button class="btn read-copy-quality-btn read-action-btn">
                    <i class="fas fa-copy"></i> Copy Quality
                </button>
            `;
    }

    html += `</div></div>`;

    readDetailsContent.innerHTML = html;

    readDetailsContent.querySelector('.read-zoom-btn').addEventListener('click', () => browser.zoomToRead());
    readDetailsContent.querySelector('.read-copy-btn').addEventListener('click', () => browser.copyReadSequence());
    readDetailsContent
      .querySelector('.read-copy-quality-btn')
      ?.addEventListener('click', () => browser.copyReadQuality());
    browser.setupExpandableReadSequences(readDetailsContent, readName);
  }
  static createReadSequencesSection(browser, read) {
    let html = `
            <div class="read-sequences">
                <h4>Sequences</h4>
        `;

    // Add DNA sequence if available
    if (read.sequence && read.sequence.length > 0) {
      const sequencePreview = browser.formatSequencePreview(read.sequence, 100);
      const sequenceFormatted = browser.formatSequenceFull(read.sequence);

      html += `
                <div class="read-sequence-section">
                    <div class="read-sequence-header">
                        <span>DNA Sequence</span>
                        <div class="read-sequence-actions">
                            <button class="toggle-read-sequence-btn">
                                <i class="fas fa-expand-alt"></i> Show Full
                            </button>
                            <button class="copy-read-sequence-btn" data-read-copy="dna">
                                <i class="fas fa-copy"></i> Copy
                            </button>
                        </div>
                    </div>
                    <div class="read-sequence-content">
                        <div class="read-sequence-preview">
                            ${sequencePreview}
                        </div>
                        <div class="read-sequence-full">
                            <div class="read-sequence-formatted">
                                ${sequenceFormatted}
                            </div>
                        </div>
                    </div>
                </div>
            `;
    }

    // Add quality scores if available
    if (read.quality && read.quality.length > 0) {
      const qualityPreview = browser.escapeHtml(browser.formatQualityPreview(read.quality, 100));
      const qualityFormatted = browser.formatQualityFull(read.quality);

      html += `
                <div class="read-sequence-section">
                    <div class="read-sequence-header">
                        <span>Quality Scores</span>
                        <div class="read-sequence-actions">
                            <button class="toggle-read-sequence-btn">
                                <i class="fas fa-expand-alt"></i> Show Full
                            </button>
                            <button class="copy-read-sequence-btn" data-read-copy="quality">
                                <i class="fas fa-copy"></i> Copy
                            </button>
                        </div>
                    </div>
                    <div class="read-sequence-content">
                        <div class="read-sequence-preview">
                            ${qualityPreview}
                        </div>
                        <div class="read-sequence-full">
                            <div class="read-sequence-formatted">
                                ${qualityFormatted}
                            </div>
                        </div>
                    </div>
                </div>
            `;
    }

    // Add CIGAR string if available
    if (read.cigar && read.cigar.length > 0) {
      html += `
                <div class="read-sequence-section">
                    <div class="read-sequence-header">
                        <span>CIGAR String</span>
                        <div class="read-sequence-actions">
                            <button class="copy-read-sequence-btn" data-read-copy="cigar">
                                <i class="fas fa-copy"></i> Copy
                            </button>
                        </div>
                    </div>
                    <div class="read-sequence-content">
                        <div class="read-sequence-preview">
                            <code style="font-family: 'Courier New', monospace; font-size: 12px; word-break: break-all;">${browser.escapeHtml(read.cigar)}</code>
                        </div>
                    </div>
                </div>
            `;
    }

    html += `</div>`;
    return html;
  }
  static getReadAttributes(browser, read) {
    const attributes = {};

    // Basic read properties
    if (read.mappingQuality != null) {
      attributes['Mapping Quality'] = read.mappingQuality;
    }

    if (read.flags != null) {
      attributes['SAM Flags'] = `${read.flags} (${browser.interpretSamFlags(read.flags)})`;
    }

    if (read.templateLength != null && read.templateLength !== 0) {
      attributes['Template Length'] = read.templateLength;
    }

    if (read.chromosome) {
      attributes['Reference'] = read.chromosome;
    }

    // Add mutations if available
    if (read.mutations && read.mutations.length > 0) {
      attributes['Mutations'] = `${read.mutations.length} variants detected`;
    }

    // Add tags if available
    if (read.tags && Object.keys(read.tags).length > 0) {
      Object.entries(read.tags).forEach(([tag, value]) => {
        attributes[`Tag ${tag}`] = value;
      });
    }

    return attributes;
  }
  static formatReadAttributeValue(browser, key, value) {
    const displayValue = browser.escapeHtml(String(value));
    // Special formatting for certain attributes
    if (key.toLowerCase().includes('quality')) {
      const numValue = parseFloat(value);
      if (!isNaN(numValue)) {
        let qualityClass = 'quality-low';
        if (numValue >= 30) qualityClass = 'quality-high';
        else if (numValue >= 20) qualityClass = 'quality-medium';

        return `<span class="${qualityClass}" style="font-weight: 600;">${displayValue}</span>`;
      }
    }

    if (key.toLowerCase().includes('flags')) {
      return `<code style="font-family: 'Courier New', monospace; font-size: 11px;">${displayValue}</code>`;
    }

    return displayValue;
  }

  /**
   * Populate sidebar with details for a specific read mutation
   */
  static populateReadMutationDetails(browser, read, mutation) {
    const variantContent = document.getElementById('variantDetailsContent');
    if (!variantContent) return;

    const readId = read.id || read.qname;
    const readName = browser.escapeHtml(String(readId || 'Unknown Read'));
    const position = browser.escapeHtml(mutation.position.toLocaleString());
    const type = browser.escapeHtml(mutation.type.charAt(0).toUpperCase() + mutation.type.slice(1));
    const reference = browser.escapeHtml(mutation.refSequence || (mutation.type === 'insertion' ? '-' : 'N'));
    const alternate = browser.escapeHtml(mutation.sequence || (mutation.type === 'deletion' ? '-' : 'N'));
    const quality = browser.escapeHtml(String(read.mappingQuality || 0));

    const detailsHTML = `
            <div class="read-mutation-details">
                <div class="mutation-header" style="background: rgba(255, 152, 0, 0.1); border-left: 4px solid #FF9800; padding: 12px; margin-bottom: 15px; border-radius: 0 4px 4px 0;">
                    <div style="font-size: 14px; font-weight: 600; color: #E65100;">READ-LEVEL MUTATION</div>
                    <div style="font-size: 18px; font-weight: 700; margin: 5px 0;">${type} at ${position}</div>
                    <div style="font-size: 12px; color: #555;">Detected in aligned sequence of read ${readName}</div>
                </div>

                <div class="mutation-info-grid" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 15px;">
                    <div class="info-item" style="background: #f8f9fa; padding: 10px; border-radius: 4px; border: 1px solid #eee;">
                        <div style="font-size: 11px; color: #777; text-transform: uppercase;">Mutation Type</div>
                        <div style="font-weight: 600;">${type}</div>
                    </div>
                    <div class="info-item" style="background: #f8f9fa; padding: 10px; border-radius: 4px; border: 1px solid #eee;">
                        <div style="font-size: 11px; color: #777; text-transform: uppercase;">Genomic Position</div>
                        <div style="font-weight: 600;">${position}</div>
                    </div>
                    <div class="info-item" style="background: #f8f9fa; padding: 10px; border-radius: 4px; border: 1px solid #eee;">
                        <div style="font-size: 11px; color: #777; text-transform: uppercase;">Reference</div>
                        <div style="font-weight: 700; color: #d32f2f;">${reference}</div>
                    </div>
                    <div class="info-item" style="background: #f8f9fa; padding: 10px; border-radius: 4px; border: 1px solid #eee;">
                        <div style="font-size: 11px; color: #777; text-transform: uppercase;">Alternate</div>
                        <div style="font-weight: 700; color: #2e7d32;">${alternate}</div>
                    </div>
                </div>

                <div class="read-context" style="margin-top: 20px; padding-top: 15px; border-top: 1px solid #eee;">
                    <h4 style="margin: 0 0 10px 0; font-size: 14px;">Source Read Context</h4>
                    <div style="font-size: 12px; margin-bottom: 5px;"><strong>Read ID:</strong> ${readName}</div>
                    <div style="font-size: 12px; margin-bottom: 5px;"><strong>Mapping Quality:</strong> ${quality}</div>
                    <div style="font-size: 12px; margin-bottom: 10px;"><strong>Strand:</strong> ${read.strand === '+' || read.strand === 1 ? 'Forward (+)' : 'Reverse (-)'}</div>

                    <button class="btn btn-sm read-mutation-view-btn" style="width: 100%; margin-top: 10px; background: #fff; border: 1px solid #ccc;">
                        <i class="fas fa-align-left"></i> View Full Read Details
                    </button>
                </div>
            </div>
        `;

    variantContent.innerHTML = detailsHTML;
    variantContent
      .querySelector('.read-mutation-view-btn')
      .addEventListener('click', () => browser.selectReadById(readId));
  }
  static interpretSamFlags(flags) {
    const flagMeanings = [];
    if (flags & 0x1) flagMeanings.push('paired');
    if (flags & 0x2) flagMeanings.push('proper_pair');
    if (flags & 0x4) flagMeanings.push('unmapped');
    if (flags & 0x8) flagMeanings.push('mate_unmapped');
    if (flags & 0x10) flagMeanings.push('reverse');
    if (flags & 0x20) flagMeanings.push('mate_reverse');
    if (flags & 0x40) flagMeanings.push('read1');
    if (flags & 0x80) flagMeanings.push('read2');
    if (flags & 0x100) flagMeanings.push('secondary');
    if (flags & 0x200) flagMeanings.push('qcfail');
    if (flags & 0x400) flagMeanings.push('duplicate');
    if (flags & 0x800) flagMeanings.push('supplementary');

    return flagMeanings.length > 0 ? flagMeanings.join(', ') : 'none';
  }
  static formatQualityPreview(quality, maxLength = 60) {
    if (!quality || quality.length === 0) return 'No quality data';

    const qualityStr =
      typeof quality === 'string' ? quality : Array.isArray(quality) ? quality.join(' ') : String(quality);

    if (qualityStr.length <= maxLength) {
      return qualityStr;
    }

    return qualityStr.substring(0, maxLength) + '...';
  }
  static formatQualityWithLineNumbers(browser, quality, startPosition = 1) {
    if (!quality || quality.length === 0) return 'No quality data';

    const qualityStr =
      typeof quality === 'string' ? quality : Array.isArray(quality) ? quality.join(' ') : String(quality);

    const lines = [];
    const charsPerLine = 60;

    for (let i = 0; i < qualityStr.length; i += charsPerLine) {
      const lineNumber = Math.floor(i / charsPerLine) * charsPerLine + startPosition;
      const line = qualityStr.substring(i, i + charsPerLine);
      lines.push(
        `<span class="sequence-position">${lineNumber.toString().padStart(8, ' ')}</span>${browser.escapeHtml(line)}`
      );
    }

    return lines.join('<br>');
  }

  /**
   * Format quality scores for full display without line numbers (for read details)
   */
  static formatQualityFull(browser, quality) {
    if (!quality || quality.length === 0) return 'No quality data';

    const qualityStr =
      typeof quality === 'string' ? quality : Array.isArray(quality) ? quality.join(' ') : String(quality);

    // Display entire quality string as one continuous line without breaking
    return `<div class="quality-full-line">${browser.escapeHtml(qualityStr)}</div>`;
  }
  static setupExpandableReadSequences(browser, container, readName) {
    for (const button of container.querySelectorAll('.toggle-read-sequence-btn')) {
      button.addEventListener('click', () => browser.toggleReadSequence(button));
    }
    for (const button of container.querySelectorAll('[data-read-copy]')) {
      button.addEventListener('click', () => browser.copySpecificReadSequence(button.dataset.readCopy, readName));
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ReadDetailsPanel;
} else {
  window.ReadDetailsPanel = ReadDetailsPanel;
}
