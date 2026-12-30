/**
 * PluginSubmissionUI - Theme-aware submission modal for development marketplace packages.
 */
class PluginSubmissionUI {
  constructor(marketplaceConfig, pluginManager) {
    this.marketplaceConfig = marketplaceConfig;
    this.pluginManager = pluginManager;
    this.currentSubmission = null;
  }

  copy(text) {
    return window.i18nManager?.copy?.(text) || text;
  }

  showSubmissionDialog() {
    document.querySelector('.plugin-submission-modal')?.remove();
    const modal = this.createSubmissionModal();
    document.body.appendChild(modal);
    return modal;
  }

  createSubmissionModal() {
    const modal = document.createElement('div');
    modal.className = 'plugin-submission-modal';
    modal.innerHTML = `
      <div class="plugin-submission-overlay">
        <div class="plugin-submission-dialog" role="dialog" aria-modal="true" aria-label="Submit Plugin to Marketplace">
          <div class="plugin-submission-header">
            <h2><i class="fas fa-upload" aria-hidden="true"></i> Submit Plugin to Marketplace</h2>
            <button type="button" class="plugin-submission-close" aria-label="Close">&times;</button>
          </div>
          <div class="plugin-submission-content">
            <form id="plugin-submission-form" class="submission-form">
              <div class="form-row">
                <div class="form-group">
                  <label for="plugin-id">Stable ID from plugin.json</label>
                  <input type="text" id="plugin-id" name="id" placeholder="Optional when derived from name">
                </div>
                <div class="form-group">
                  <label for="plugin-name">Plugin Name *</label>
                  <input type="text" id="plugin-name" name="name" required placeholder="e.g., Lab Contrast Palette">
                </div>
              </div>
              <div class="form-group">
                <label for="plugin-description">Description *</label>
                <textarea id="plugin-description" name="description" required rows="3" placeholder="Describe what your plugin provides..."></textarea>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label for="plugin-version">Version *</label>
                  <input type="text" id="plugin-version" name="version" required placeholder="1.0.0">
                </div>
                <div class="form-group">
                  <label for="plugin-author">Author *</label>
                  <input type="text" id="plugin-author" name="author" required placeholder="Your name or lab">
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label for="plugin-category">Category *</label>
                  <select id="plugin-category" name="category" required>
                    <option value="">Select a category</option>
                    <option value="visualization">Visualization</option>
                    <option value="sequence-analysis">Sequence Analysis</option>
                    <option value="variant-analysis">Variant Analysis</option>
                    <option value="network-analysis">Network Analysis</option>
                    <option value="rna-analysis">RNA Analysis</option>
                    <option value="protein-analysis">Protein Analysis</option>
                    <option value="phylogenetics">Phylogenetics</option>
                    <option value="statistical-analysis">Statistical Analysis</option>
                  </select>
                </div>
                <div class="form-group">
                  <label for="plugin-type">Type *</label>
                  <select id="plugin-type" name="type" required>
                    <option value="">Select a type</option>
                    <option value="visualization">Visualization Plugin</option>
                    <option value="function">Function Plugin</option>
                    <option value="utility">Utility Plugin</option>
                  </select>
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label for="plugin-tags">Tags</label>
                  <input type="text" id="plugin-tags" name="tags" placeholder="genomics, palette, visualization">
                </div>
                <div class="form-group">
                  <label for="submitter-email">Your Email (optional)</label>
                  <input type="email" id="submitter-email" name="submitterEmail" placeholder="name@example.org">
                </div>
              </div>
              <div class="form-group">
                <label>Plugin Archive (ZIP) *</label>
                <div class="file-upload-area" id="file-upload-area">
                  <i class="fas fa-cloud-arrow-up" aria-hidden="true" style="font-size: 24px; margin-bottom: 6px; display: block;"></i>
                  <div style="font-weight: 500;">Click to select a ZIP archive or drag and drop</div>
                  <small>One ZIP archive (max 32 MiB) containing a matching plugin.json manifest</small>
                  <input type="file" id="plugin-files" name="files" accept=".zip" style="display: none;">
                </div>
                <div id="uploaded-files-list" class="uploaded-files-list"></div>
              </div>
              <div class="pm-boundary-note">
                <input type="checkbox" id="terms-agreement" required style="width: auto;">
                <label for="terms-agreement" style="margin: 0; cursor: pointer;">
                  I confirm this package follows CodeXomics guidelines. Signed releases should use scripts/publish-plugin.js.
                </label>
              </div>
            </form>
          </div>
          <div class="plugin-submission-footer">
            <span id="submission-status-msg" class="pm-config-status" role="status"></span>
            <button type="button" id="cancel-submission-btn" class="btn btn-secondary">Cancel</button>
            <button type="button" id="submit-plugin-btn" class="btn btn-primary">Submit Plugin</button>
          </div>
        </div>
      </div>
    `;

    this.attachSubmissionEventHandlers(modal);
    return modal;
  }

  attachSubmissionEventHandlers(modal) {
    const dismiss = () => {
      document.removeEventListener('keydown', onKey);
      modal.remove();
    };
    const onKey = event => {
      if (event.key === 'Escape') dismiss();
    };
    document.addEventListener('keydown', onKey);

    modal.querySelector('.plugin-submission-close').addEventListener('click', dismiss);
    modal.querySelector('#cancel-submission-btn').addEventListener('click', dismiss);
    modal.querySelector('.plugin-submission-overlay').addEventListener('click', event => {
      if (event.target === event.currentTarget) dismiss();
    });

    this.setupFileUpload(modal);
    modal.querySelector('#submit-plugin-btn').addEventListener('click', () => this.submitPlugin(modal, dismiss));
  }

  setupFileUpload(modal) {
    const fileUploadArea = modal.querySelector('#file-upload-area');
    const fileInput = modal.querySelector('#plugin-files');
    const uploadedFilesList = modal.querySelector('#uploaded-files-list');
    const status = modal.querySelector('#submission-status-msg');
    const uploadedFiles = [];

    fileUploadArea.addEventListener('click', () => fileInput.click());
    fileUploadArea.addEventListener('dragover', event => {
      event.preventDefault();
      fileUploadArea.classList.add('drag-over');
    });
    fileUploadArea.addEventListener('dragleave', () => fileUploadArea.classList.remove('drag-over'));
    fileUploadArea.addEventListener('drop', event => {
      event.preventDefault();
      fileUploadArea.classList.remove('drag-over');
      this.addFiles(Array.from(event.dataTransfer.files), uploadedFiles, uploadedFilesList, status);
    });
    fileInput.addEventListener('change', event => {
      this.addFiles(Array.from(event.target.files), uploadedFiles, uploadedFilesList, status);
    });

    modal.uploadedFiles = uploadedFiles;
  }

  addFiles(files, uploadedFiles, uploadedFilesList, status) {
    for (const file of files) {
      if (file.size > 32 * 1024 * 1024) {
        if (status) status.textContent = `File "${file.name}" exceeds the 32 MiB limit.`;
        return;
      }
      if (!/\.zip$/i.test(file.name)) {
        if (status) status.textContent = 'Select a single .zip archive.';
        return;
      }
      uploadedFiles.length = 0;
      uploadedFiles.push(file);
      if (status) status.textContent = '';
      this.renderUploadedFiles(uploadedFiles, uploadedFilesList);
    }
  }

  renderUploadedFiles(uploadedFiles, uploadedFilesList) {
    uploadedFilesList.replaceChildren();
    uploadedFiles.forEach((file, index) => {
      const item = document.createElement('div');
      item.className = 'file-item';
      const label = document.createElement('span');
      label.textContent = `${file.name} (${this.formatFileSize(file.size)})`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'file-remove';
      remove.setAttribute('aria-label', 'Remove file');
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        uploadedFiles.splice(index, 1);
        this.renderUploadedFiles(uploadedFiles, uploadedFilesList);
      });
      item.append(label, remove);
      uploadedFilesList.append(item);
    });
  }

  formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  async submitPlugin(modal, dismiss) {
    const status = modal.querySelector('#submission-status-msg');
    const submitBtn = modal.querySelector('#submit-plugin-btn');
    try {
      const form = modal.querySelector('#plugin-submission-form');
      const formData = new FormData(form);
      const requiredFields = ['name', 'description', 'version', 'author', 'category', 'type'];
      const missing = requiredFields.filter(field => !String(formData.get(field) || '').trim());
      if (missing.length > 0) {
        status.textContent = `Please fill required fields: ${missing.join(', ')}`;
        return;
      }
      const uploadedFiles = modal.uploadedFiles || [];
      if (!uploadedFiles.length) {
        status.textContent = 'Please attach a ZIP plugin archive.';
        return;
      }
      if (!modal.querySelector('#terms-agreement').checked) {
        status.textContent = 'Please confirm the submission guidelines.';
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting…';
      status.textContent = '';

      const tags = String(formData.get('tags') || '')
        .split(',')
        .map(t => t.trim())
        .filter(Boolean);
      const metadata = {
        id: String(formData.get('id') || '').trim() || undefined,
        name: String(formData.get('name')).trim(),
        description: String(formData.get('description')).trim(),
        version: String(formData.get('version')).trim(),
        author: String(formData.get('author')).trim(),
        category: String(formData.get('category')).trim(),
        type: String(formData.get('type')).trim(),
        tags,
        keywords: tags,
      };

      const sources = this.marketplaceConfig?.getEnabledSources?.() || [];
      const marketplaceSource = sources.find(s => {
        try {
          return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(s.url).hostname);
        } catch {
          return false;
        }
      });
      if (!marketplaceSource) {
        throw new Error('No enabled local marketplace source found for submission');
      }

      const submissionData = new FormData();
      submissionData.append('metadata', JSON.stringify(metadata));
      submissionData.append('submitterEmail', String(formData.get('submitterEmail') || ''));
      for (const file of uploadedFiles) submissionData.append('files', file);

      const response = await fetch(`${marketplaceSource.url.replace(/\/+$/, '')}/plugins/submit`, {
        method: 'POST',
        body: submissionData,
        signal: AbortSignal.timeout(60000),
        redirect: 'error',
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || result.error || `HTTP ${response.status}`);
      }
      dismiss();
      this.showSubmissionSuccess(result.data);
    } catch (error) {
      status.textContent = `Submission failed: ${error.message}`;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit Plugin';
    }
  }

  showSubmissionSuccess(submissionData) {
    const modal = document.createElement('div');
    modal.className = 'plugin-submission-modal';
    const overlay = document.createElement('div');
    overlay.className = 'plugin-submission-overlay';
    const dialog = document.createElement('div');
    dialog.className = 'plugin-submission-dialog';
    dialog.style.maxWidth = '480px';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const header = document.createElement('div');
    header.className = 'plugin-submission-header';
    const title = document.createElement('h2');
    title.innerHTML = '<i class="fas fa-circle-check" style="color: var(--success-color);" aria-hidden="true"></i>';
    title.append(document.createTextNode(' Submission Received'));
    header.append(title);

    const body = document.createElement('div');
    body.className = 'plugin-submission-content';
    const grid = document.createElement('dl');
    grid.className = 'pm-details-grid';
    for (const [label, value] of [
      ['Submission ID', submissionData?.submissionId || 'Pending'],
      ['Plugin ID', submissionData?.pluginId || 'Pending'],
      ['Status', 'Pending Review'],
    ]) {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = String(value);
      grid.append(dt, dd);
    }
    body.append(grid);

    const footer = document.createElement('div');
    footer.className = 'plugin-submission-footer';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-primary';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => modal.remove());
    footer.append(closeBtn);

    dialog.append(header, body, footer);
    overlay.append(dialog);
    modal.append(overlay);
    document.body.appendChild(modal);
  }
}

if (typeof window !== 'undefined') {
  window.PluginSubmissionUI = PluginSubmissionUI;
}
