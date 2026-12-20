(() => {
  if (new URLSearchParams(location.search).has('workspaceDocument')) return;
  const api = window.electronAPI;
  const platform = window.nodeAPI?.platform;
  if (!['win32', 'linux'].includes(platform)) return;

  const bar = document.createElement('div');
  bar.className = 'tool-titlebar';
  const menu = document.createElement('button');
  menu.type = 'button';
  menu.textContent = '☰';
  menu.setAttribute('aria-label', 'Application Menu');
  menu.setAttribute('data-i18n-copy-attrs', 'aria-label');
  menu.setAttribute('aria-haspopup', 'menu');
  menu.addEventListener('click', () => {
    api.popupApplicationMenu({ x: menu.getBoundingClientRect().left, y: bar.getBoundingClientRect().bottom })
      .catch(error => console.error('Unable to open tool menu', error));
  });
  const title = document.createElement('span');
  title.textContent = document.title;
  new MutationObserver(() => {
    title.textContent = document.title;
  })
    .observe(document.querySelector('title'), { childList: true, subtree: true, characterData: true });
  bar.append(menu, title);
  document.body.prepend(bar);
  document.body.classList.add('has-tool-titlebar');

  function syncColors() {
    const style = getComputedStyle(bar);
    // Canvas resolves color-mix() and theme variables to sRGB bytes for Electron.
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return;
    function hex(color) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return '#' + Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3))
        .map(value => value.toString(16).padStart(2, '0')).join('');
    }
    api.setTitleBarOverlay({ color: hex(style.backgroundColor), symbolColor: hex(style.color), height: 38 })
      .catch(error => console.error('Unable to update title bar', error));
  }
  syncColors();
  window.addEventListener('uiStyleChanged', syncColors);
  new MutationObserver(syncColors).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] });
})();
