// Keep the original DOM, listeners and service-owned state. The same-origin
// child is hosted by the workspace and can move between native windows.
(() => {
  const panels = new WeakMap();
  window.openWorkspacePanel = (panel, kind) => {
    if (!window.electronAPI?.documentTabAction) return false;
    const existing = panels.get(panel);
    if (existing && !existing.closed) {
      window.electronAPI.documentTabAction('focus-panel', existing.name);
      return true;
    }
    const child = window.open('', kind + '-' + crypto.randomUUID(), 'width=1050,height=760');
    if (!child) return false;
    const doc = child.document;
    // Put the about:blank child document into standards mode so CSS sizing matches index.html.
    if (doc.compatMode === 'BackCompat') {
      doc.open();
      doc.write('<!DOCTYPE html><html><head></head><body></body></html>');
      doc.close();
    }
    const base = doc.createElement('base');
    base.href = document.baseURI;
    doc.head.append(base);
    for (const sheet of document.querySelectorAll('link[rel="stylesheet"], style')) {
      doc.head.append(sheet.cloneNode(true));
    }
    const style = doc.createElement('style');
    style.textContent = `
      body.workspace-panel { display: block; margin: 0; overflow: hidden; }
      body.workspace-panel .floating-tool-window.show,
      body.workspace-panel .floating-tool-window.show > .modal-content {
        position: fixed !important; inset: 0 !important; margin: 0 !important;
        width: 100% !important; height: 100% !important; max-width: none !important;
        max-height: none !important; border-radius: 0 !important; transform: none !important;
        pointer-events: auto !important;
      }
      body.workspace-panel .modal-header, body.workspace-panel .resize-handle { display: none !important; }
    `;
    doc.head.append(style);
    const sync = () => {
      for (const attr of ['class', 'style', 'lang', 'data-theme', 'data-style']) {
        doc.documentElement.setAttribute(attr, document.documentElement.getAttribute(attr) || '');
      }
      doc.body.className = document.body.className + ' workspace-panel';
      doc.title = panel.querySelector('h3')?.textContent.trim().replace(/\s+/g, ' ') || kind;
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const dialog = panel.tagName === 'DIALOG';
    const finish = () => {
      if (panels.get(panel) !== child) return;
      panels.delete(panel);
      observer.disconnect();
      panel.removeEventListener('close', close);
      if (dialog && panel.open) panel.close();
      panel.classList.remove('show', 'is-front');
      document.body.append(panel);
    };
    const close = () => {
      if (dialog && panel.open) return;
      finish();
      if (!child.closed) child.close();
    };
    panels.set(panel, child);
    panel.addEventListener('close', close);
    child.addEventListener('pagehide', finish, { once: true });
    doc.body.append(panel);
    if (dialog && !panel.open) panel.show();
    panel.querySelector('[autofocus]')?.focus();
    return true;
  };
  window.closeWorkspacePanel = panel => panels.get(panel)?.close();
})();
