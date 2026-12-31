// Keep the original icon elements, including their titles, click handlers and FA animation classes.
// CSS masks follow currentColor and handle newly inserted or renamed icons without a DOM observer.
(() => {
  const hintKey = '_appIconStyleHint';
  const sheet = document.createElement('style');
  sheet.id = 'app-icon-styles';
  document.head.append(sheet);
  const icons = Object.entries(window.appIconPaths);
  // CSS-only controls (form backgrounds and settings indicators) use the same SVGs.
  const cssIcons = new Set([
    'search',
    'chevron-down',
    'check',
    'robot',
    'rocket',
    'server',
    'brain',
    'microchip',
    'route',
    'wand-magic-sparkles',
    'atom',
    'sliders',
  ]);
  const alternatives = {
    linear: { cog: 'settings-2', 'layer-group': 'layers-2' },
    bio: { robot: 'bot-message-square', flask: 'flask-round', 'book-open': 'book-open-text' },
    precision: { 'folder-open': 'folder-open-dot', 'book-open': 'book-open-text' },
  };
  let lastStyle;

  function paths(names, body, family) {
    const alternate = alternatives[family]?.[names.split(' ')[0]];
    return window.appIconAlternates[alternate] || body;
  }

  function svg(body, stroke, duotone) {
    // The toolbar uses a 20-unit grid, Lucide uses 24.
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="#6b7280" stroke-width="${stroke * 1.2}" stroke-linecap="round" stroke-linejoin="round" fill="#6b7280" fill-opacity="${duotone}">${body}</svg>`;
  }

  function apply(style = {}) {
    const stroke = [1.25, 1.45, 1.6, 1.75].includes(style.stroke) ? style.stroke : 1.6;
    const duotone = [0, 0.12, 0.19].includes(style.duotone) ? style.duotone : 0.12;
    const family = style.preset || style.family;
    const key = JSON.stringify([stroke, duotone, family]);
    if (key === lastStyle) return;
    lastStyle = key;
    document.documentElement.style.setProperty('--app-icon-stroke', String(stroke));
    document.documentElement.style.setProperty('--app-icon-duotone', String(duotone));
    const variables = [];
    const rules = icons
      .map(([names, body]) => {
        const aliases = names.split(' ');
        const selectors = aliases.map(
          name => `:is(.fas,.far,.fa,.fa-solid,.fa-regular):not(.app-logo-original).fa-${name}::before`
        );
        const mask = encodeURIComponent(svg(paths(names, body, family), stroke, duotone));
        const url = `url("data:image/svg+xml,${mask}")`;
        for (const name of aliases) {
          if (cssIcons.has(name)) variables.push(`--app-icon-${name}:${url}`);
        }
        return `${selectors.join(',')} {content:"";display:inline-block;width:1em;height:1em;vertical-align:-.125em;
        background-color:currentColor;mask:${url} center/contain no-repeat}`;
      })
      .join('\n');
    sheet.textContent = `:root{${variables.join(';')}}\n${rules}`;
  }

  function publish(style) {
    apply(style);
    try {
      localStorage.setItem(hintKey, JSON.stringify(style));
    } catch {
      // The active document still works when persistent storage is unavailable.
    }
  }

  function readHint(value) {
    try {
      const style = JSON.parse(value);
      return style && typeof style === 'object' ? style : {};
    } catch {
      return {};
    }
  }

  window.addEventListener('storage', event => {
    if (event.key !== hintKey || !event.newValue) return;
    const style = readHint(event.newValue);
    apply(style);
    window.dispatchEvent(new CustomEvent('app-icons-changed', { detail: style }));
  });
  window.AppIcons = {
    publish,
    preview(preset) {
      return ['cog', 'folder-open', 'robot', 'flask', 'book-open']
        .map(name => {
          const [names, body] = icons.find(([aliases]) => aliases.split(' ').includes(name));
          return `<svg class="genome-toolbar-icon" viewBox="0 0 24 24" aria-hidden="true"
          style="stroke-width:${preset.stroke * 1.2};fill:currentColor;fill-opacity:${preset.duotone}">${paths(names, body, preset.id)}</svg>`;
        })
        .join('');
    },
  };
  try {
    apply(readHint(localStorage.getItem(hintKey)));
  } catch {
    apply();
  }
})();
