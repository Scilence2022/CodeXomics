/* global notify, EnhancedCitationDisplay */
class GeneDetailsPanel {
  static populateGeneDetails(browser, gene, operonInfo = null) {
    const geneDetailsContent = document.getElementById('geneDetailsContent');
    if (!geneDetailsContent) return;

    // Get basic gene information
    const geneNameQualifier = ['gene', 'label', 'locus_tag', 'product'].find(key => gene.qualifiers?.[key]);
    const geneName = String(gene.qualifiers?.[geneNameQualifier] || 'Unknown Gene');
    const geneType = gene.type;
    const plasmidEntry = browser.plasmidView?.getFeatureEntry(gene);
    const featureLocation = gene.genbankLocation || gene.location;
    const position = browser.escapeHtml(
      typeof featureLocation === 'string' && featureLocation
        ? featureLocation
        : `${gene.start.toLocaleString()}-${gene.end.toLocaleString()}`
    );
    const length = (plasmidEntry?.totalLength ?? gene.end - gene.start + 1).toLocaleString();
    const strand = gene.strand === -1 || gene.strand === '-' ? 'Reverse (-)' : 'Forward (+)';

    const currentChr = browser.currentChromosome || document.getElementById('chromosomeSelect')?.value;

    // Initialize unified citation system
    browser.citationCollector = new Map(); // Will store all citations with their unified numbers
    browser.citationCounter = 0;

    // Ensure enhanced citation display is available
    if (!browser.enhancedCitationDisplay && window.EnhancedCitationDisplay && window.LiteratureAPIService) {
      console.log('Initializing enhanced citation display on demand...');
      try {
        browser.enhancedCitationDisplay = new EnhancedCitationDisplay(browser);
        browser.enhancedCitationDisplay.init();
        window.enhancedCitationDisplay = browser.enhancedCitationDisplay;
        console.log('Enhanced citation display initialized on demand');
      } catch (error) {
        console.error('Error initializing enhanced citation display on demand:', error);
      }
    }

    // Parse qualifiers to separate General, GO, EC, Pathways and Resources attributes
    let generalAttributesHtml = '';
    let functionAttributesHtml = '';
    let ecAttributesHtml = '';
    let pathwayAttributesHtml = '';
    let resourceAttributesHtml = '';

    if (gene.qualifiers && Object.keys(gene.qualifiers).length > 0) {
      Object.entries(gene.qualifiers).forEach(([key, value]) => {
        let valuesToDisplay = [];
        if (Array.isArray(value)) {
          valuesToDisplay = value.filter(v => {
            const stringValue = v != null ? String(v) : '';
            return stringValue && stringValue !== 'Unknown' && stringValue.trim() !== '';
          });
        } else {
          const stringValue = value != null ? String(value) : '';
          if (stringValue && stringValue !== 'Unknown' && stringValue.trim() !== '') {
            valuesToDisplay = [stringValue];
          }
        }

        valuesToDisplay.forEach((val, index) => {
          const lowerKey = key.toLowerCase();
          const normalizedKey = lowerKey.replace(/[\s-]+/g, '_');

          // GenBank notes and sequence qualifiers have dedicated sections.
          if (normalizedKey === 'note') return;
          if (key === geneNameQualifier || normalizedKey === 'translation' || normalizedKey === 'codon_start') return;

          const displayLabel = index === 0 ? browser.escapeHtml(key.replace(/_/g, ' ')) : '';
          const attrHtml = `
                        <div class="gene-attribute">
                            <div class="gene-attribute-label">${displayLabel}</div>
                            <div class="gene-attribute-value" data-selectable-text tabindex="0" aria-label="${browser.escapeHtml(key.replace(/_/g, ' '))}">${browser.processUnifiedCitations(browser.enhanceGeneAttributeWithLinks(String(val)))}</div>
                        </div>
                    `;
          const looksLikeEcValue = /\b(?:EC[:\s]*)?\d{1,2}\.\d{1,3}\.\d{1,3}\.(?:\d{1,3}|-)\b/i.test(String(val));
          const isEcQualifier =
            normalizedKey === 'ec' ||
            normalizedKey === 'ec_number' ||
            normalizedKey === 'ec_numbers' ||
            normalizedKey.includes('enzyme_commission') ||
            (normalizedKey.includes('ec') && looksLikeEcValue);
          if (
            lowerKey.startsWith('go_') ||
            lowerKey.startsWith('go ') ||
            lowerKey === 'ontology_term' ||
            lowerKey.includes('go process') ||
            key === 'GO Process'
          ) {
            functionAttributesHtml += attrHtml;
          } else if (isEcQualifier) {
            ecAttributesHtml += attrHtml;
          } else if (lowerKey === 'ko' || lowerKey === 'kegg' || lowerKey === 'pathway') {
            pathwayAttributesHtml += attrHtml;
          } else if (lowerKey === 'db_xref') {
            resourceAttributesHtml += attrHtml;
          } else {
            generalAttributesHtml += attrHtml;
          }
        });
      });
    }

    if (generalAttributesHtml) {
      generalAttributesHtml = `<div class="gene-attributes gene-general-attributes">${generalAttributesHtml}</div>`;
    }
    if (functionAttributesHtml) {
      functionAttributesHtml = `<div class="gene-attributes"><h4>GO Annotations</h4>${functionAttributesHtml}</div>`;
    }
    if (ecAttributesHtml) {
      ecAttributesHtml = `<div class="gene-attributes"><h4>Enzyme Commission</h4>${ecAttributesHtml}</div>`;
    }
    if (pathwayAttributesHtml) {
      pathwayAttributesHtml = `<div class="gene-attributes"><h4>Recorded Pathway Annotations</h4>${pathwayAttributesHtml}</div>`;
    }
    if (resourceAttributesHtml) {
      resourceAttributesHtml = `<div class="gene-attributes"><h4>Database Cross-References</h4>${resourceAttributesHtml}</div>`;
    }

    // Create the gene details HTML container
    let html = `
            <div class="gene-details-info">
                <div class="gene-basic-info">
                    <div class="gene-name" data-selectable-text tabindex="0">${browser.escapeHtml(geneName)}</div>
                    <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 10px;">
                        <span class="gene-type-badge" style="margin-bottom: 0;">${browser.escapeHtml(geneType)}</span>
                        ${
                          operonInfo
                            ? `
                            <div class="gene-operon-tag" style="display: flex; align-items: center; gap: 6px; padding: 1px 8px; background: var(--bg-hover); border-radius: 4px; border: 1px solid var(--border-color); font-size: 11px; font-weight: 600; color: var(--text-color);">
                                <div class="gene-operon-color" style="width: 8px; height: 8px; border-radius: 2px; border: 1px solid rgba(0,0,0,0.2);"></div>
                                <span>Operon: ${browser.escapeHtml(String(operonInfo.operonName || operonInfo.name))}</span>
                            </div>
                        `
                            : ''
                        }
                    </div>
                    <div class="gene-position">Position: ${position}</div>
                    <div class="gene-strand">Strand: ${strand} | Length: ${length} bp</div>
                </div>
    `;

    html += `</div>`; // Close gene-details-info

    // Add Edit Annotation button above tabs
    html += `
            <div class="gene-actions" style="margin-bottom: 12px; margin-top: 4px; display: flex; flex-wrap: wrap; gap: 8px;">
                <button class="btn gene-edit-btn gene-action-btn">
                    <i class="fas fa-edit"></i> Edit Annotation
                </button>
                <button class="btn gene-zoom-btn gene-action-btn">
                    <i class="fas fa-search-plus"></i> Zoom to
                </button>
                ${
                  plasmidEntry?.segments.length > 1
                    ? plasmidEntry.segments
                        .map(
                          (segment, index) => `
                <button class="btn gene-segment-btn gene-action-btn" data-segment-index="${index}" title="Go to GenBank segment ${index + 1}">
                    <i class="fas fa-location-arrow"></i> ${segment.start.toLocaleString()}–${segment.end.toLocaleString()}
                </button>`
                        )
                        .join('')
                    : ''
                }
                ${
                  plasmidEntry
                    ? `<button class="btn gene-delete-btn gene-action-btn" title="Delete this annotation from the current record">
                    <i class="fas fa-trash"></i> Delete Annotation
                </button>`
                    : ''
                }
                <div id="deep-research-report-container" style="display: contents;"></div>
                <button class="btn gene-deep-research-btn gene-action-btn" title="Open Deep Research for this gene">
                    <i class="fas fa-search-plus"></i> Deep Research
                </button>
    `;

    if (geneType === 'CDS' || geneType === 'gene') {
      html += `
                <button class="btn gene-search-pdb-btn gene-action-btn" title="Search experimental structures in PDB">
                    <i class="fas fa-microscope"></i> Search PDB
                </button>
                <button class="btn gene-search-alphafold-btn gene-action-btn" title="Search AI-predicted structures in AlphaFold">
                    <i class="fas fa-brain"></i> Search AlphaFold
                </button>
            `;
    }

    html += `</div>`; // Close gene-actions

    // Calculate geneId for notes and attachments
    const geneId = browser.geneAttachmentsManager
      ? browser.geneAttachmentsManager.getGeneIdentifier(gene)
      : gene.qualifiers?.locus_tag || gene.qualifiers?.gene || `${gene.type}_${gene.start}_${gene.end}`;

    const renderTabEmptyState = message => `<div class="gene-tab-empty">${message}</div>`;

    const annotationNoteValues = browser
      .getAllQualifierValues(gene.qualifiers, 'note')
      .filter(value => value != null && String(value).trim());
    // Deep Gene Research appends its curated note as an additional /note value.
    // Tag those values so the AI-curated addition is visually distinct from the
    // original GenBank annotation instead of blending into a single text block.
    const hasResearchNote = annotationNoteValues.some(value => browser.getAnnotationNoteResearchDate(value));
    const annotationNoteHtml = `
      <div class="gene-annotation-note-section">
        <div class="gene-annotation-note-header">
          <h4><i class="fas fa-file-signature"></i> Annotation Note</h4>
          <span class="gene-annotation-note-badge">GenBank /note</span>
        </div>
        <p class="gene-annotation-note-help">Part of the genome annotation and included in GenBank exports. Use <strong>Edit Annotation</strong> to change it.</p>
        <div class="gene-annotation-note-content">
          ${
            annotationNoteValues.length > 0
              ? annotationNoteValues
                  .map(value => {
                    const researchDate = browser.getAnnotationNoteResearchDate(value);
                    const sourceBadge = researchDate
                      ? `<span class="gene-annotation-note-source-badge research" title="Added by Deep Gene Research"><i class="fas fa-robot"></i> Deep Gene Research &middot; ${researchDate}</span>`
                      : hasResearchNote
                        ? '<span class="gene-annotation-note-source-badge original">Original annotation</span>'
                        : '';
                    const valueClass = researchDate
                      ? 'gene-annotation-note-value research-note'
                      : 'gene-annotation-note-value';
                    return `<div class="${valueClass}">${sourceBadge}${browser.renderAnnotationNoteBody(String(value))}</div>`;
                  })
                  .join('')
              : '<div class="gene-tab-empty">No annotation note has been applied.</div>'
          }
        </div>
      </div>`;

    // ---------------- General Tab ----------------
    const citationList = browser.generateUnifiedCitationList();
    let generalTabHtml = generalAttributesHtml + annotationNoteHtml;
    if (citationList) {
      generalTabHtml += citationList;
    }
    if (!generalTabHtml) {
      generalTabHtml = renderTabEmptyState('No general annotation qualifiers available.');
    }

    // ---------------- GO Tab ----------------
    const goTabHtml = functionAttributesHtml || renderTabEmptyState('No GO annotations available for this gene.');

    // ---------------- EC Tab ----------------
    const ecTabHtml =
      ecAttributesHtml || renderTabEmptyState('No Enzyme Commission annotations available for this gene.');

    // ---------------- Pathways Tab ----------------
    const pathwaysTabHtml = '<div class="gene-pathway-lookup"></div>' + pathwayAttributesHtml;

    // ---------------- User Notes Tab ----------------
    let userNotesTabHtml = '';
    if (browser.geneNotesManager) {
      userNotesTabHtml = browser.geneNotesManager.renderNotesSection(geneId);
    } else {
      userNotesTabHtml = `
                <div class="gene-notes-section gene-user-notes-section">
                    <div class="gene-notes-header">
                        <h4><i class="fas fa-sticky-note"></i> User Notes</h4>
                    </div>
                    <div class="gene-notes-content">
                        <p style="color: var(--text-muted);">User notes are initializing...</p>
                    </div>
                </div>
            `;
    }

    // ---------------- Resources Tab ----------------
    let resourcesTabHtml = '';
    if (browser.geneAttachmentsManager) {
      resourcesTabHtml += browser.geneAttachmentsManager.renderAttachmentsSection(geneId);
    } else {
      resourcesTabHtml += `
                <div class="gene-attachments">
                    <div class="gene-attachments-header">
                        <h4><i class="fas fa-paperclip"></i> Attachments</h4>
                        <button class="btn btn-sm gene-add-attachment-btn" disabled title="Attachments system not available">
                            <i class="fas fa-plus"></i> Add
                        </button>
                    </div>
                    <div class="gene-attachments-empty">
                        <p>Attachments system initializing...</p>
                    </div>
                </div>
            `;
    }
    resourcesTabHtml += resourceAttributesHtml;

    // ---------------- Review Tab ----------------
    const reviewTabHtml = `
      <div id="geneAnnotationReviewContent">
        <div class="annotation-review-loading"><i class="fas fa-spinner fa-spin"></i> Loading review status…</div>
      </div>`;

    const geneTabs = [
      { id: 'general', label: 'General', content: generalTabHtml },
      { id: 'go', label: 'GO', content: goTabHtml },
      { id: 'ec', label: 'EC', content: ecTabHtml },
      { id: 'pathways', label: 'Pathways', content: pathwaysTabHtml },
      { id: 'sequence', label: 'Sequence', content: '' },
      { id: 'user-notes', label: 'User Notes', content: userNotesTabHtml },
      { id: 'resources', label: 'Resources', content: resourcesTabHtml },
      { id: 'review', label: 'Review', content: reviewTabHtml },
    ];

    // Begin Tabs implementation
    html += `
        <div class="gene-tabs-container">
            <div class="gene-tabs-header">
                ${geneTabs
                  .map(
                    (tab, index) =>
                      `<button class="gene-tab-btn${index === 0 ? ' active' : ''}" data-tab="${tab.id}">${tab.label}</button>`
                  )
                  .join('')}
            </div>
            ${geneTabs
              .map(
                (tab, index) =>
                  `<div class="gene-tab-content${index === 0 ? ' active' : ''}" id="tab-${tab.id}">${tab.content}</div>`
              )
              .join('')}
        `;

    html += `</div>`; // Close gene-tabs-container

    geneDetailsContent.innerHTML = html;
    const operonColor = geneDetailsContent.querySelector('.gene-operon-color');
    if (operonColor) operonColor.style.backgroundColor = operonInfo.color;
    const actions = [
      ['.gene-edit-btn', () => browser.editGeneAnnotation()],
      ['.gene-zoom-btn', () => browser.zoomToGene()],
      ['.gene-deep-research-btn', () => browser.openDeepGeneResearch(geneName)],
      ['.gene-search-pdb-btn', () => browser.searchPDBStructures(geneName)],
      ['.gene-search-alphafold-btn', () => browser.searchAlphaFoldStructures(geneName)],
      ['.gene-add-attachment-btn', () => browser.addGeneAttachment()],
    ];
    for (const [selector, handler] of actions) {
      geneDetailsContent.querySelector(selector)?.addEventListener('click', handler);
    }
    geneDetailsContent.querySelectorAll('.gene-segment-btn').forEach(button => {
      button.addEventListener('click', () => {
        const segment = plasmidEntry?.segments[Number(button.dataset.segmentIndex)];
        if (segment) browser.plasmidView.navigateToSegment(segment);
      });
    });
    geneDetailsContent.querySelector('.gene-delete-btn')?.addEventListener('click', () => {
      browser.plasmidView.deleteSelectedAnnotation(gene);
    });
    geneDetailsContent.querySelector('#geneNoteTextarea')?.addEventListener('blur', () => browser.saveGeneNote(geneId));
    geneDetailsContent.querySelector('#geneAttachmentsList')?.addEventListener('click', event => {
      const button = event.target.closest('.gene-attachment-btn');
      const item = button?.closest('[data-attachment-id]');
      if (!item) return;
      const { attachmentId } = item.dataset;
      if (button.classList.contains('open-btn')) browser.openGeneAttachment(attachmentId, geneId);
      if (button.classList.contains('delete-btn')) browser.removeGeneAttachment(attachmentId, geneId);
    });
    const reportContainer = geneDetailsContent.querySelector('#deep-research-report-container');
    browser.annotationReviewManager?.addGeneResearchReportButtons(reportContainer, gene.qualifiers);
    void browser.addGeneResearchReportButton(geneName, reportContainer);

    browser.setupGeneDetailsTabs();
    geneDetailsContent
      .querySelector('[data-tab="sequence"]')
      .addEventListener(
        'click',
        () =>
          browser.renderGeneSequences(geneDetailsContent.querySelector('#tab-sequence'), gene, geneName, currentChr),
        { once: true }
      );
    geneDetailsContent
      .querySelector('[data-tab="pathways"]')
      .addEventListener(
        'click',
        () =>
          browser.setupGenePathwayLookup(geneDetailsContent.querySelector('.gene-pathway-lookup'), gene, currentChr),
        { once: true }
      );
    if (browser.annotationReviewManager) {
      void browser.annotationReviewManager.renderGeneReview(geneId);
    }

    // Load literature data if enhanced citation display is available
    if (browser.enhancedCitationDisplay && browser.citationCollector.size > 0) {
      console.log('Loading literature data for citations...');
      browser.enhancedCitationDisplay.loadLiteratureDataIfNeeded();
    } else {
      console.log('Enhanced citation display not available or no citations');
      console.log('Enhanced citation display available:', !!browser.enhancedCitationDisplay);
      console.log('Citation count:', browser.citationCollector.size);
    }

    // Update view manager about gene details content change
    if (browser.viewManager) {
      const geneDetailsSection = document.getElementById('geneDetailsSection');
      if (geneDetailsSection && geneDetailsSection.style.display !== 'none') {
        browser.viewManager.updateCurrentViewSidebarPanel('geneDetailsSection', true, null);
      }
    }
  }
  static showAnnotationReviewCenter(browser, changeSetId = null) {
    if (!browser.annotationReviewManager) {
      browser.showNotification('Annotation Review is not available.', 'error');
      return;
    }
    browser.annotationReviewManager.showReviewCenter({ changeSetId });
  }
  static async addGeneResearchReportButton(browser, geneName, container) {
    if (!container) return;
    try {
      const api = window.electronAPI;
      if (
        !api ||
        typeof api.checkGeneResearchReport !== 'function' ||
        typeof api.openGeneResearchReport !== 'function' ||
        typeof api.readGeneResearchReport !== 'function'
      ) {
        return;
      }

      const report = await api.checkGeneResearchReport(geneName || 'Unknown', {
        genomePath: browser.loadedGenomePath || undefined,
      });
      if (!report || !report.success || !report.exists) {
        return;
      }

      if (!container.isConnected || container.querySelector('.gene-research-report-btn')) {
        return;
      }

      const btn = document.createElement('button');
      btn.className = 'btn gene-action-btn gene-research-report-btn';
      btn.style.backgroundColor = '#e3f2fd'; // Light blue background
      btn.style.color = '#1565C0'; // Darker blue text
      btn.style.borderColor = '#90CAF9';
      btn.style.marginBottom = '8px';
      btn.style.width = '100%';
      btn.style.fontWeight = '600';
      const label = container.childElementCount ? 'View Local Research Report' : 'View Research Report';
      btn.innerHTML = `<i class="fas fa-file-alt"></i> ${label}`;
      btn.title = `Open report: ${report.fileName || 'Gene research report'}`;

      btn.onclick = async () => {
        try {
          const result = await api.openGeneResearchReport(geneName || 'Unknown', {
            genomePath: browser.loadedGenomePath || undefined,
          });
          if (!result || !result.success) {
            notify(result?.error || 'Failed to open report file.', 'error');
          }
        } catch (error) {
          console.error('Failed to open report:', error);
          notify('Failed to open report file.', 'error');
        }
      };

      container.appendChild(btn);

      const mergeBtn = document.createElement('button');
      mergeBtn.className = 'btn gene-action-btn gene-research-report-merge-btn';
      mergeBtn.style.backgroundColor = '#e8f5e9';
      mergeBtn.style.color = '#1b5e20';
      mergeBtn.style.borderColor = '#a5d6a7';
      mergeBtn.style.marginBottom = '8px';
      mergeBtn.style.width = '100%';
      mergeBtn.style.fontWeight = '600';
      mergeBtn.innerHTML = '<i class="fas fa-code-merge"></i> Merge Research Report';
      mergeBtn.title = `Merge report evidence into ${geneName || 'selected gene'} annotation`;

      mergeBtn.onclick = async () => {
        await browser.mergeDeepGeneResearchReport(geneName || 'Unknown');
      };

      container.appendChild(mergeBtn);
    } catch (error) {
      console.warn('Unable to check gene research report:', error.message || error);
    }
  }
  static async mergeDeepGeneResearchReport(browser, geneName) {
    try {
      const api = window.electronAPI;
      if (!api || typeof api.readGeneResearchReport !== 'function') {
        notify('Gene research report reader is not available.', 'error');
        return;
      }
      if (!browser.chatManager || typeof browser.chatManager.executeToolByName !== 'function') {
        notify('ChatManager tool execution is not available.', 'error');
        return;
      }

      const readResult = await api.readGeneResearchReport(geneName || 'Unknown', {
        genomePath: browser.loadedGenomePath || undefined,
      });
      if (!readResult || !readResult.success) {
        notify(readResult?.error || 'Failed to read gene research report.', 'error');
        return;
      }

      const normalizeIdentifier = value => (Array.isArray(value) ? value[0] : value);
      const selectedQualifiers = browser.selectedGene?.gene?.qualifiers || {};
      const identifier =
        normalizeIdentifier(selectedQualifiers.locus_tag) || normalizeIdentifier(selectedQualifiers.gene) || geneName;
      let parsedReport = null;
      if (typeof readResult.report === 'string') {
        const trimmedReport = readResult.report.trim();
        if (trimmedReport.startsWith('{') || trimmedReport.startsWith('[')) {
          try {
            parsedReport = JSON.parse(trimmedReport);
          } catch {
            parsedReport = null;
          }
        }
      }

      const reportPayload = parsedReport?.result || parsedReport;
      const result = await browser.chatManager.executeToolByName(
        'merge_gene_research_report',
        {
          identifier,
          geneName,
          chromosome: browser.currentChromosome,
          annotationProposal: reportPayload?.annotationProposal,
          report: reportPayload || readResult.report,
          sources: reportPayload?.sources,
          reportUrl: readResult.fileName ? `reports/${readResult.fileName}` : undefined,
          agent: 'deep-gene-research',
        },
        { bypassAgent: true }
      );

      if (!result || result.success === false) {
        notify(result?.error || 'Failed to merge gene research report.', 'error');
        return;
      }

      const updatedCount = result.updatedFields?.length || Object.keys(result.proposedUpdates || {}).length;
      notify(`Merged Deep Gene Research report into ${identifier} (${updatedCount} field updates).`, 'success');
    } catch (error) {
      console.error('Failed to merge Deep Gene Research report:', error);
      notify(`Failed to merge gene research report: ${error.message}`, 'error');
    }
  }

  /**
   * Set up tab switching logic for the Gene Details sidebar
   */
  static setupGeneDetailsTabs() {
    const tabBtns = document.querySelectorAll('#geneDetailsContent .gene-tab-btn');
    const tabContents = document.querySelectorAll('#geneDetailsContent .gene-tab-content');
    const notesBtn = document.getElementById('geneNotesBtn');
    const syncNotesShortcut = activeTab => {
      if (notesBtn) {
        notesBtn.classList.toggle('active', activeTab?.dataset.tab === 'user-notes');
      }
    };

    syncNotesShortcut(document.querySelector('#geneDetailsContent .gene-tab-btn.active'));

    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        // Remove active class from all buttons and contents
        tabBtns.forEach(b => b.classList.remove('active'));
        tabContents.forEach(c => c.classList.remove('active'));

        // Add active class to clicked button
        btn.classList.add('active');

        // Show corresponding content
        const tabId = `tab-${btn.dataset.tab}`;
        const targetContent = document.getElementById(tabId);
        if (targetContent) {
          targetContent.classList.add('active');
        }

        syncNotesShortcut(btn);
      });
    });
  }

  /**
   * Add an attachment to the currently selected gene
   */
  static async addGeneAttachment(browser) {
    if (!browser.selectedGene || !browser.selectedGene.gene) {
      browser.showNotification('No gene selected', 'error');
      return;
    }

    if (!browser.geneAttachmentsManager) {
      browser.showNotification('Attachments system not available', 'error');
      return;
    }

    const gene = browser.selectedGene.gene;
    const geneId = browser.geneAttachmentsManager.getGeneIdentifier(gene);

    const result = await browser.geneAttachmentsManager.addAttachment(geneId);

    if (result) {
      // Refresh the gene details to show new attachments
      browser.refreshGeneAttachments(geneId);
    }
  }

  /**
   * Remove an attachment from a gene
   */
  static async removeGeneAttachment(browser, attachmentId, geneId) {
    if (!browser.geneAttachmentsManager) {
      browser.showNotification('Attachments system not available', 'error');
      return;
    }

    // Confirm deletion
    const confirmed = confirm('Are you sure you want to remove this attachment?');
    if (!confirmed) return;

    const success = await browser.geneAttachmentsManager.removeAttachment(geneId, attachmentId);

    if (success) {
      // Refresh the attachments list
      browser.refreshGeneAttachments(geneId);
    }
  }

  /**
   * Open an attachment file
   */
  static async openGeneAttachment(browser, attachmentId, geneId) {
    if (!browser.geneAttachmentsManager) {
      browser.showNotification('Attachments system not available', 'error');
      return;
    }

    await browser.geneAttachmentsManager.openAttachment(attachmentId, geneId);
  }

  /**
   * Refresh the attachments section in the gene details panel
   */
  static refreshGeneAttachments(browser, geneId) {
    if (!browser.geneAttachmentsManager) return;

    const attachmentsList = document.getElementById('geneAttachmentsList');
    if (!attachmentsList) return;
    attachmentsList.innerHTML = browser.geneAttachmentsManager.renderAttachmentsList(geneId);
  }

  /**
   * Open User Notes from the shortcut button in the Gene Details header.
   */
  static toggleGeneNotes(browser) {
    const userNotesTab = document.querySelector('#geneDetailsContent .gene-tab-btn[data-tab="user-notes"]');
    const notesSection = document.querySelector('#tab-user-notes .gene-notes-section');
    if (!userNotesTab || !notesSection) {
      browser.showNotification('User Notes are not available. Please select a gene first.', 'warning');
      return;
    }

    userNotesTab.click();
    const textarea = notesSection.querySelector('.gene-notes-textarea');
    if (textarea) {
      textarea.focus();
    }
  }

  /**
   * Save the current gene note
   */
  static async saveGeneNote(browser, geneId) {
    if (!browser.geneNotesManager || !geneId) return;

    const textarea = document.getElementById('geneNoteTextarea');
    if (!textarea) return;

    const content = textarea.value;
    if (!(await browser.geneNotesManager.saveNote(geneId, content))) return;

    // Update the "updated" timestamp display
    const updatedSpan = document.querySelector('.gene-notes-updated');
    if (updatedSpan) {
      updatedSpan.textContent = 'Updated just now';
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneDetailsPanel;
} else {
  window.GeneDetailsPanel = GeneDetailsPanel;
}
