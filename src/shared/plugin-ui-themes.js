'use strict';

// Declarative UI theme plugin schema & validator.
// Only whitelisted CSS custom properties with strictly validated color/gradient values
// can affect rendering. No arbitrary CSS rules, external URLs, or executable hooks.

const REQUIRED_UI_THEME_VARIABLES = Object.freeze([
  '--primary-color',
  '--button-primary-bg',
  '--bg-primary',
  '--bg-secondary',
  '--text-primary',
  '--border-color',
  '--header-gradient',
]);

const OPTIONAL_CORE_VARIABLES = Object.freeze([
  '--primary-hover',
  '--primary-rgb',
  '--secondary-color',
  '--bg-tertiary',
  '--text-secondary',
  '--text-muted',
  '--border-hover',
  '--border-subtle',
  '--welcome-gradient',
  '--modal-header-gradient',
  '--accent-indigo',
  '--accent-purple',
  '--accent-violet',
  '--chat-user-bg',
  '--chat-user-text',
  '--chat-ai-border',
  '--chat-tab-active',
  '--chat-send-bg',
  '--btn-gradient',
  '--btn-gradient-hover',
  '--focus-ring',
  '--focus-ring-intense',
  '--selection-bg',
  '--control-selected',
]);

// Abstracted component-level appearance variables (Plan A).
// Lets theme plugins style high-impact chrome and surfaces safely without raw CSS.
const COMPONENT_UI_THEME_VARIABLES = Object.freeze([
  '--chrome-text',
  '--chrome-border',
  '--chrome-control',
  '--chrome-control-hover',
  '--titlebar-bg',
  '--titlebar-border',
  '--tab-bg',
  '--tab-hover-bg',
  '--tab-active-bg',
  '--tab-text',
  '--tab-muted',
  '--toolbar-bg',
  '--toolbar-border',
  '--track-header-bg',
  '--track-header-text',
  '--view-bar-bg',
  '--view-active-border',
  '--welcome-dropzone-bg',
  '--welcome-dropzone-border',
  '--welcome-dropzone-text',
  '--welcome-dropzone-muted',
  '--welcome-dropzone-icon',
  '--surface-elevated',
]);

const ALLOWED_UI_THEME_VARIABLES = Object.freeze([
  ...REQUIRED_UI_THEME_VARIABLES,
  ...OPTIONAL_CORE_VARIABLES,
  ...COMPONENT_UI_THEME_VARIABLES,
]);

const ALLOWED_VARIABLE_SET = new Set(ALLOWED_UI_THEME_VARIABLES);

const GRADIENT_CAPABLE_VARIABLES = new Set([
  '--header-gradient',
  '--welcome-gradient',
  '--modal-header-gradient',
  '--chat-user-bg',
  '--btn-gradient',
  '--btn-gradient-hover',
  '--track-header-bg',
  '--toolbar-bg',
  '--titlebar-bg',
]);

const PLUGIN_THEME_ID_PATTERN = /^plugin:([a-z0-9][a-z0-9_-]{0,127}):([a-z0-9][a-z0-9_-]{0,63})$/;
const ICON_CLASS_PATTERN = /^fa-[a-z0-9-]{1,40}$/;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_TRIPLET_PATTERN = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/;
const FORBIDDEN_CSS_TOKEN_PATTERN = /[;{}\\/'"<>@]|url\s*\(|expression\s*\(|image\s*\(|image-set\s*\(|import|behavior/i;

function isValidRgbTriplet(value) {
  const match = RGB_TRIPLET_PATTERN.exec(value);
  if (!match) return false;
  return match.slice(1).every(channel => {
    const n = Number(channel);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

function isValidVarReference(value) {
  const match = /^var\(\s*(--[a-z0-9-]+)\s*\)$/.exec(value);
  return Boolean(match && ALLOWED_VARIABLE_SET.has(match[1]));
}

function isValidColorFunction(value) {
  const fnMatch = /^(rgba?|hsla?)\(([^()]+)\)$/i.exec(value);
  if (!fnMatch) return false;
  const body = fnMatch[2].trim();
  if (!body) return false;
  // Allow numeric channels, percentages, slashes, commas, spaces, and var(--primary-rgb)
  const cleaned = body.replace(/var\(\s*--primary-rgb\s*\)/g, '0, 0, 0');
  if (/var\s*\(/i.test(cleaned)) return false;
  return /^[0-9.,%\s/]+$/.test(cleaned);
}

function isValidSimpleColor(value) {
  if (value === 'transparent' || value === 'inherit' || value === 'currentColor') return true;
  if (HEX_COLOR_PATTERN.test(value)) return true;
  if (isValidVarReference(value)) return true;
  if (isValidColorFunction(value)) return true;
  return false;
}

function splitTopLevelCommas(input) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < 0) return null;
    } else if (ch === ',' && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (depth !== 0) return null;
  parts.push(input.slice(start).trim());
  return parts;
}

function isValidColorMix(value) {
  const match = /^color-mix\(\s*in\s+(?:srgb|srgb-linear|lab|oklab|oklch)\s*,(.+)\)$/i.exec(value);
  if (!match) return false;
  const args = splitTopLevelCommas(match[1]);
  if (!args || args.length !== 2) return false;
  return args.every(arg => {
    const trimmed = arg.replace(/\s+\d+(?:\.\d+)?%$/, '').trim();
    return isValidSimpleColor(trimmed);
  });
}

function isValidGradient(value) {
  const match = /^(linear-gradient|radial-gradient)\((.+)\)$/i.exec(value);
  if (!match) return false;
  const kind = match[1].toLowerCase();
  const parts = splitTopLevelCommas(match[2]);
  if (!parts || parts.length < 2 || parts.length > 8) return false;
  let stopStart = 0;
  if (kind === 'linear-gradient') {
    const first = parts[0];
    if (
      /^-?\d+(?:\.\d+)?(?:deg|rad|grad|turn)$/i.test(first) ||
      /^to\s+(?:top|bottom|left|right)(?:\s+(?:top|bottom|left|right))?$/i.test(first)
    ) {
      stopStart = 1;
    }
  } else if (kind === 'radial-gradient') {
    const first = parts[0];
    if (/^(?:circle|ellipse)(?:\s+at\s+[a-z0-9%\s.-]+)?$/i.test(first) || /^at\s+[a-z0-9%\s.-]+$/i.test(first)) {
      stopStart = 1;
    }
  }
  if (parts.length - stopStart < 2) return false;
  for (let i = stopStart; i < parts.length; i++) {
    const stop = parts[i].replace(/(?:\s+\d+(?:\.\d+)?(?:%|px)){1,2}$/i, '').trim();
    if (!isValidSimpleColor(stop) && !isValidColorMix(stop)) return false;
  }
  return true;
}

function isValidCssThemeValue(varName, rawValue) {
  if (!ALLOWED_VARIABLE_SET.has(varName)) return false;
  if (typeof rawValue !== 'string') return false;
  const value = rawValue.trim();
  if (!value || value.length > 240) return false;
  if (FORBIDDEN_CSS_TOKEN_PATTERN.test(value)) return false;
  if (varName === '--primary-rgb') return isValidRgbTriplet(value);
  if (isValidSimpleColor(value) || isValidColorMix(value)) return true;
  if (GRADIENT_CAPABLE_VARIABLES.has(varName) && isValidGradient(value)) return true;
  return false;
}

function hexToRgbTuple(hex) {
  if (typeof hex !== 'string') return null;
  const normalized = hex.trim();
  if (/^#[0-9a-f]{6}$/i.test(normalized)) {
    return [
      Number.parseInt(normalized.slice(1, 3), 16),
      Number.parseInt(normalized.slice(3, 5), 16),
      Number.parseInt(normalized.slice(5, 7), 16),
    ];
  }
  if (/^#[0-9a-f]{3}$/i.test(normalized)) {
    return [
      Number.parseInt(normalized[1] + normalized[1], 16),
      Number.parseInt(normalized[2] + normalized[2], 16),
      Number.parseInt(normalized[3] + normalized[3], 16),
    ];
  }
  return null;
}

function darkenHex(hex, delta = 22) {
  const rgb = hexToRgbTuple(hex);
  if (!rgb) return null;
  return (
    '#' +
    rgb
      .map(ch =>
        Math.max(0, ch - delta)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  );
}

function validateUiThemeVariables(variables, { requireCore = true } = {}) {
  if (!variables || typeof variables !== 'object' || Array.isArray(variables)) {
    throw new Error('Invalid data plugin field: variables');
  }
  const normalized = {};
  for (const [key, rawValue] of Object.entries(variables)) {
    if (!ALLOWED_VARIABLE_SET.has(key)) {
      throw new Error(`Invalid data plugin field: unsupported CSS variable ${key}`);
    }
    if (!isValidCssThemeValue(key, rawValue)) {
      throw new Error(`Invalid data plugin field: invalid value for ${key}`);
    }
    normalized[key] = rawValue.trim();
  }
  if (requireCore) {
    for (const req of REQUIRED_UI_THEME_VARIABLES) {
      if (!Object.hasOwn(normalized, req)) {
        throw new Error(`Invalid data plugin field: missing required CSS variable ${req}`);
      }
    }
  }
  return normalized;
}

function expandUiThemeVariables(variables) {
  const validated = validateUiThemeVariables(variables, { requireCore: true });
  const primary = validated['--primary-color'];
  const primaryRgbTuple = hexToRgbTuple(primary);
  const primaryHover = validated['--primary-hover'] || darkenHex(primary, 22) || primary;
  const primaryRgb = validated['--primary-rgb'] || (primaryRgbTuple ? primaryRgbTuple.join(', ') : '59, 130, 246');
  const secondary = validated['--secondary-color'] || validated['--text-secondary'] || '#64748b';

  return {
    '--primary-hover': primaryHover,
    '--primary-rgb': primaryRgb,
    '--secondary-color': secondary,
    '--bg-tertiary': validated['--bg-secondary'],
    '--text-secondary': secondary,
    '--text-muted': secondary,
    '--border-hover': validated['--border-color'],
    '--welcome-gradient': validated['--header-gradient'],
    '--modal-header-gradient': validated['--header-gradient'],
    '--accent-indigo': primary,
    '--accent-purple': secondary,
    '--accent-violet': primaryHover,
    '--chat-user-bg': validated['--header-gradient'],
    '--chat-ai-border': primary,
    '--chat-tab-active': primary,
    '--chat-send-bg': primary,
    '--btn-gradient': `linear-gradient(135deg, ${primary} 0%, ${primaryHover} 100%)`,
    '--btn-gradient-hover': primaryHover,
    '--focus-ring': 'rgba(var(--primary-rgb), 0.28)',
    '--focus-ring-intense': 'rgba(var(--primary-rgb), 0.75)',
    '--selection-bg': primary,
    ...validated,
  };
}

function makePluginThemeId(pluginId, themeId) {
  return `plugin:${pluginId}:${themeId}`;
}

function isValidPluginThemeId(id) {
  return typeof id === 'string' && PLUGIN_THEME_ID_PATTERN.test(id);
}

function readUiThemes(manifest) {
  const themes = manifest?.contributes?.uiThemes;
  if (manifest?.execution !== 'data' && themes === undefined) return [];
  if (manifest?.execution === 'data' && themes === undefined && manifest?.contributes?.trackPresets !== undefined) {
    return [];
  }
  const check = (ok, field) => {
    if (!ok) throw new Error('Invalid data plugin field: ' + field);
  };
  const keys = (value, names) =>
    value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => names.includes(key));

  check(typeof manifest.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(manifest.id), 'id');
  check(typeof manifest.name === 'string' && manifest.name.trim() && manifest.name.length <= 128, 'name');
  check(typeof manifest.description === 'string' && manifest.description.trim(), 'description');
  check(typeof manifest.version === 'string' && manifest.version.length < 128, 'version');
  check(
    manifest.schemaVersion === 1 &&
      manifest.execution === 'data' &&
      ['utility', 'visualization'].includes(manifest.type),
    'schemaVersion / execution / type'
  );
  check(
    manifest.main === undefined &&
      manifest.functions === undefined &&
      Array.isArray(manifest.permissions) &&
      !manifest.permissions.length,
    'permissions or executable entry'
  );
  check(
    keys(manifest.contributes, ['trackPresets', 'uiThemes']) &&
      Array.isArray(themes) &&
      themes.length > 0 &&
      themes.length <= 12,
    'contributes.uiThemes'
  );

  const ids = new Set();
  return themes.map((item, index) => {
    const field = `contributes.uiThemes[${index}]`;
    check(keys(item, ['id', 'name', 'description', 'icon', 'variables']), field);
    check(typeof item.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(item.id) && !ids.has(item.id), `${field}.id`);
    ids.add(item.id);
    check(typeof item.name === 'string' && item.name.trim() && item.name.length <= 80, `${field}.name`);
    check(
      item.description === undefined || (typeof item.description === 'string' && item.description.length <= 160),
      `${field}.description`
    );
    check(item.icon === undefined || (typeof item.icon === 'string' && ICON_CLASS_PATTERN.test(item.icon)), `${field}.icon`);
    const variables = expandUiThemeVariables(item.variables);
    return {
      id: item.id,
      styleId: makePluginThemeId(manifest.id, item.id),
      name: item.name.trim(),
      description: typeof item.description === 'string' ? item.description.trim() : '',
      icon: item.icon || 'fa-palette',
      variables,
    };
  });
}

readUiThemes.REQUIRED_VARIABLES = REQUIRED_UI_THEME_VARIABLES;
readUiThemes.OPTIONAL_CORE_VARIABLES = OPTIONAL_CORE_VARIABLES;
readUiThemes.COMPONENT_VARIABLES = COMPONENT_UI_THEME_VARIABLES;
readUiThemes.ALLOWED_VARIABLES = ALLOWED_UI_THEME_VARIABLES;
readUiThemes.isValidCssThemeValue = isValidCssThemeValue;
readUiThemes.validateVariables = validateUiThemeVariables;
readUiThemes.expandVariables = expandUiThemeVariables;
readUiThemes.makePluginThemeId = makePluginThemeId;
readUiThemes.isValidPluginThemeId = isValidPluginThemeId;

if (typeof module !== 'undefined' && module.exports) module.exports = readUiThemes;
if (typeof window !== 'undefined') window.readUiThemes = readUiThemes;
