(() => {
  const bar = document.getElementById('citationToolbar');
  const library = document.getElementById('referenceLibrary');
  const address = document.createElement('input');
  const domain = document.createElement('span');
  const buttons = {};
  let active;
  const copy = text => window.i18nManager?.copy?.(text) || text;
  function label(button, text) {
    button.title = copy(text);
    button.setAttribute('aria-label', button.title);
  }
  async function run(action, payload = {}) {
    const id = active?.id;
    try {
      const ok = await window.electronAPI.documentTabAction('reader', id, { action, ...payload });
      if (ok === false && action === 'navigate' && active?.id === id) {
        address.value = payload.value;
        address.focus();
        address.setCustomValidity(copy('Enter a web address or scientific identifier'));
        address.reportValidity();
      }
    } catch (error) {
      window.alert(error.message);
    }
  }
  function button(action, icon, title) {
    const item = document.createElement('button');
    item.type = 'button';
    item.dataset.action = action;
    item.dataset.title = title;
    item.appendChild(document.createElement('i')).className = 'fas fa-' + icon;
    item.onclick = () => {
      const rect = item.getBoundingClientRect();
      run(action === 'reload' && active.reader.loading ? 'stop' : action, {
        x: Math.round(rect.left),
        y: Math.round(rect.bottom),
      });
    };
    bar.append(item);
    buttons[action] = item;
  }
  button('back', 'arrow-left', 'Go back');
  button('forward', 'arrow-right', 'Go forward');
  button('reload', 'rotate-right', 'Reload');
  const field = document.createElement('div');
  field.className = 'citation-address';
  address.spellcheck = false;
  address.autocomplete = 'off';
  address.placeholder = 'https://…  ·  PMID  ·  DOI  ·  PDB  ·  UniProt';
  address.onfocus = () => address.select();
  address.oninput = () => address.setCustomValidity('');
  address.onblur = () => {
    address.setCustomValidity('');
    address.value = active?.reader?.url || '';
    address.scrollLeft = 0;
  };
  address.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') address.blur();
    if (event.key === 'Enter') {
      event.preventDefault();
      const value = address.value;
      address.blur();
      run('navigate', { value });
    }
  };
  field.append(domain, address);
  bar.append(field);
  button('copy', 'quote-right', 'Copy reference');
  const identifier = buttons.copy.appendChild(document.createElement('span'));
  button('structure', 'cube', 'Open in 3D viewer');
  button('library', 'star', 'Save or open references');
  button('databases', 'database', 'Databases');
  button('ask', 'file-circle-question', 'Ask AI about this page');
  button('external', 'arrow-up-right-from-square', 'Open in external browser');
  button('source', 'dna', 'Return to source genome');
  library.onclick = async () => {
    try {
      const rect = library.getBoundingClientRect();
      await window.electronAPI.documentTabAction('reference-library', null, {
        x: Math.round(rect.left),
        y: Math.round(rect.bottom),
      });
    } catch (error) {
      window.alert(error.message);
    }
  };

  function render(tab) {
    library.hidden = !!tab;
    bar.hidden = !tab?.reader;
    if (bar.hidden) {
      active = null;
      return;
    }
    const state = tab.reader;
    if (tab.id !== active?.id || document.activeElement !== address) {
      address.value = state.url;
      address.setCustomValidity('');
    }
    active = tab;
    for (const item of Object.values(buttons)) label(item, item.dataset.title);
    address.setAttribute('aria-label', copy('Reference address'));
    domain.textContent = state.url ? new URL(state.url).hostname : '';
    buttons.back.disabled = !state.back;
    buttons.forward.disabled = !state.forward;
    buttons.reload.firstChild.className = state.loading ? 'fas fa-xmark' : 'fas fa-rotate-right';
    if (state.loading) label(buttons.reload, 'Stop loading');
    bar.classList.toggle('loading', state.loading);
    buttons.structure.hidden = !state.entity?.canOpen3D;
    buttons.structure.disabled = buttons.source.disabled = !tab.sourceAvailable;
    buttons.copy.disabled = buttons.external.disabled = buttons.ask.disabled = !state.url;
    identifier.textContent = state.entity?.label || '';
    if (state.entity) {
      buttons.copy.title += ' · ' + state.entity.label;
    }
  }
  window.renderCitationToolbar = render;
  window.addEventListener('app-language-changed', () => {
    if (active) render(active);
  });
})();
