'use strict';

/** Local-only presentation of existing notebook report metadata.
 * No file body, sequence, file name, path, or simulation result is read.
 * Imported notebook reports have no recorded source/run/review relationship.
 */
class ActionEvidenceIndex {
  static rows(reports) {
    return [...reports].map(([key, item]) => {
      const format = ['txt', 'md', 'json', 'csv', 'tsv'].includes(item?.format) ? item.format : null;
      const size = item?.file?.size;
      const bytes = Number.isSafeInteger(size) && size > 0 && size <= 2097152 ? size : null;
      return {
        key,
        topic: item?.id,
        format,
        bytes,
        metadataStatus: format && bytes !== null ? 'recorded' : 'unavailable',
        referenceStatus: 'not_recorded',
        reviewStatus: 'not_recorded',
      };
    });
  }

  static saveState({ name, revision, failed, dirty, saving, lastStatus }) {
    if (failed) return 'save_failed';
    if (!name) return 'session_only';
    if (dirty || (saving && lastStatus === 'Saving…') || lastStatus === 'Saving…') return 'pending';
    if (
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      lastStatus === 'Local storage unavailable' ||
      lastStatus === 'Project unavailable or name already taken'
    ) {
      return 'unknown';
    }
    return 'saved_revision';
  }

  constructor(workspace) {
    this.workspace = workspace;
    const host = workspace.q('[data-panel=library]');
    host.insertAdjacentHTML(
      'beforeend',
      `<section class="aw-evidence" aria-labelledby="aw-evidence-heading">
        <h4 id="aw-evidence-heading" data-i18n-copy>Simulation Evidence</h4>
        <p data-i18n-copy>Existing local reports only. Opening a report does not verify its origin, scientific validity or suitability for another record.</p>
        <small class="aw-evidence-source" role="status"></small>
        <small class="aw-evidence-storage" role="status"></small>
        <div class="aw-evidence-list"></div>
      </section>`
    );
    this.host = workspace.q('.aw-evidence');
    this.sourceStatus = 'unknown';
    this.renderStatus();
  }

  setSource(source) {
    this.sourceStatus = ['verified', 'unverified', 'unavailable', 'loading'].includes(source?.status)
      ? source.status
      : 'unknown';
    this.renderStatus();
  }

  renderStatus() {
    const { workspace } = this;
    const current = this.host.querySelector('.aw-evidence-source');
    const storage = this.host.querySelector('.aw-evidence-storage');
    const t = workspace.t;
    const sourceLabels = {
      verified: 'Verified file source',
      unverified: 'Unverified source (preview only)',
      unavailable: 'Source unavailable',
      loading: 'Source loading',
      unknown: 'Unknown',
    };
    const sourceLabel =
      typeof window !== 'undefined' && window.StatusPresentation
        ? window.StatusPresentation.label('source', this.sourceStatus, t)
        : t(sourceLabels[this.sourceStatus] || sourceLabels.unknown);
    current.dataset.sourceStatus = this.sourceStatus;
    current.textContent =
      t('Current displayed source') + ': ' + sourceLabel + '. ' + t('Not a recorded source for these reports.');

    const state = ActionEvidenceIndex.saveState(workspace);
    const saveLabels = {
      save_failed: 'Not saved. Save as a new project.',
      session_only: 'Session only',
      pending: 'Saving…',
      unknown: 'Storage status unknown',
      saved_revision: 'Saved notebook revision',
    };
    storage.dataset.storageStatus = state;
    storage.textContent =
      t('Local notebook storage') +
      ': ' +
      t(saveLabels[state]) +
      (state === 'saved_revision' ? ' ' + workspace.revision : '');
  }

  renderReports() {
    const { workspace } = this;
    const { t } = workspace;
    const list = this.host.querySelector('.aw-evidence-list');
    list.replaceChildren();
    const rows = ActionEvidenceIndex.rows(workspace.reports);
    if (!rows.length) {
      list.textContent = t('No existing reports to review');
      return;
    }
    for (const row of rows) {
      const card = list.ownerDocument.createElement('div');
      card.className = 'aw-evidence-row';
      card.dataset.metadataStatus = row.metadataStatus;
      card.dataset.referenceStatus = row.referenceStatus;
      card.dataset.reviewStatus = row.reviewStatus;

      const heading = list.ownerDocument.createElement('strong');
      heading.textContent = [row.key, workspace.title(row.topic)].filter(Boolean).join(' · ');
      card.append(heading);

      const metadata = list.ownerDocument.createElement('small');
      metadata.textContent =
        row.metadataStatus === 'recorded'
          ? t('Recorded report metadata') + ': ' + row.format.toUpperCase() + ' · ' + row.bytes.toLocaleString() + ' B'
          : t('Report format or size unavailable');
      const status = list.ownerDocument.createElement('small');
      status.textContent = t('Source, run and version not recorded. Review not recorded.');
      card.append(metadata, status);

      const report = workspace.reports.get(row.key);
      workspace.button(card, t('Open report for review'), () => {
        // Use the existing, explicit report viewer. No content is obtained by the index.
        if (!report || workspace.reports.get(row.key) !== report) return;
        workspace.jump(row.topic, 'reports', row.key);
      });
      list.append(card);
    }
  }
}

if (typeof window !== 'undefined') window.ActionEvidenceIndex = ActionEvidenceIndex;
if (typeof module !== 'undefined') module.exports = ActionEvidenceIndex;
