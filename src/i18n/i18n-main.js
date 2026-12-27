/**
 * i18n-main.js - Internationalization module for Electron main process
 *
 * Provides translation functionality for native menus, system dialogs,
 * and other main process UI elements.
 *
 * @module i18n-main
 */

const i18next = require('i18next');
const Backend = require('i18next-fs-backend');
const path = require('path');
const { ipcMain } = require('electron');

// Supported languages
const SUPPORTED_LANGUAGES = ['en', 'zh-CN'];
const DEFAULT_LANGUAGE = 'en';

// Current language state
let currentLanguage = DEFAULT_LANGUAGE;
let isInitialized = false;
const readOnlyContents = new Set();

/**
 * Get the path to the locales directory
 * Handles both development and packaged app scenarios
 */
function getLocalesPath() {
  // src/locales/ is the single source of truth for all locale files.
  // Included in the asar via build.files: ["src/**/*"].
  // Path: src/i18n/i18n-main.js → ../locales → src/locales/
  return path.join(__dirname, '..', 'locales');
}

/**
 * Initialize i18next for the main process
 * @param {string} language - Initial language code (e.g., 'en', 'zh-CN')
 * @returns {Promise<void>}
 */
async function init(language = DEFAULT_LANGUAGE) {
  if (isInitialized) {
    console.log('[i18n-main] Already initialized');
    return;
  }

  const localesPath = getLocalesPath();
  if (!SUPPORTED_LANGUAGES.includes(language)) language = DEFAULT_LANGUAGE;

  try {
    await i18next.use(Backend).init({
      lng: language,
      fallbackLng: DEFAULT_LANGUAGE,
      supportedLngs: SUPPORTED_LANGUAGES,
      preload: SUPPORTED_LANGUAGES,
      ns: ['common', 'menu', 'dialogs', 'notifications', 'ui'],
      defaultNS: 'common',
      backend: {
        loadPath: path.join(localesPath, '{{lng}}', '{{ns}}.json'),
      },
      interpolation: {
        escapeValue: false,
      },
      returnEmptyString: false,
      returnNull: false,
      // Return key if translation not found
      saveMissing: false,
      missingKeyHandler: (lng, ns, key) => {
        console.warn(`[i18n-main] Missing translation: ${lng}/${ns}/${key}`);
      },
    });

    currentLanguage = language;
    isInitialized = true;
    console.log(`[i18n-main] Initialized with language: ${language}`);
  } catch (error) {
    console.error('[i18n-main] Initialization failed:', error);
    throw error;
  }
}

/**
 * Translate a key
 * @param {string} key - Translation key (namespace:key format supported)
 * @param {Object} options - Interpolation options
 * @returns {string} Translated string or key if not found
 */
function t(key, options = {}) {
  if (!isInitialized) {
    console.warn('[i18n-main] Not initialized, returning key:', key);
    return key;
  }
  return i18next.t(key, options);
}

/**
 * Change the current language
 * @param {string} lang - Language code
 * @returns {Promise<void>}
 */
async function changeLanguage(lang) {
  if (!SUPPORTED_LANGUAGES.includes(lang)) {
    throw new Error('Unsupported interface language');
  }

  if (!isInitialized) {
    await init(lang);
    return;
  }

  try {
    await i18next.changeLanguage(lang);
    currentLanguage = lang;
    console.log(`[i18n-main] Language changed to: ${lang}`);
  } catch (error) {
    console.error('[i18n-main] Failed to change language:', error);
    throw error;
  }
}

/**
 * Get the current language
 * @returns {string} Current language code
 */
function getCurrentLanguage() {
  return currentLanguage;
}

/**
 * Get list of supported languages with display names
 * @returns {Array<{code: string, name: string, nativeName: string}>}
 */
function getSupportedLanguages() {
  return [
    { code: 'en', name: 'English', nativeName: 'English' },
    { code: 'zh-CN', name: 'Chinese (Simplified)', nativeName: '简体中文' },
  ];
}

/**
 * Check if i18n is initialized
 * @returns {boolean}
 */
function isReady() {
  return isInitialized;
}

function interfaceCopy(source) {
  const copy = i18next.getResource?.(currentLanguage, 'ui', 'messages');
  return copy && Object.hasOwn(copy, source) ? copy[source] : source;
}

function publishReadOnlyLocale(contents) {
  if (contents.isDestroyed()) return;
  try {
    contents.send('interface-locale', {
      language: currentLanguage,
      messages: i18next.getResource?.(currentLanguage, 'ui', 'messages') || {},
    });
  } catch (error) {
    console.warn('[i18n-main] Could not notify a viewer of the language change:', error);
  }
}

/** Narrow viewers receive locale data without gaining invoke access in preload. */
function registerReadOnlyWindow(window) {
  const contents = window.webContents;
  readOnlyContents.add(contents);
  contents.on('did-finish-load', () => publishReadOnlyLocale(contents));
  contents.once('destroyed', () => readOnlyContents.delete(contents));
}

/**
 * Setup IPC handlers for language-related events
 * @param {Object} options - Persistence and notification callbacks
 * @param {function} options.persistLanguage - Validate the sender and persist the preference
 * @param {function} [options.onLanguageChange] - Update the application after a committed change
 */
function setupIPC({ onLanguageChange, persistLanguage }) {
  let pendingChange = Promise.resolve();
  ipcMain.handle('i18n:changeLanguage', async (event, lang) => {
    const change = pendingChange.then(async () => {
      if (!SUPPORTED_LANGUAGES.includes(lang)) throw new Error('Unsupported interface language');
      await persistLanguage(event, lang);
      if (lang !== currentLanguage) {
        await changeLanguage(lang);
        for (const contents of readOnlyContents) publishReadOnlyLocale(contents);
        onLanguageChange?.(currentLanguage);
      }
      return { success: true, language: currentLanguage };
    });
    pendingChange = change.catch(() => {});
    return change;
  });

  // Handle language query from renderer
  ipcMain.handle('i18n:getCurrentLanguage', () => {
    return currentLanguage;
  });

  // Handle supported languages query
  ipcMain.handle('i18n:getSupportedLanguages', () => {
    return getSupportedLanguages();
  });

  // Handle translation requests from renderer (for shared strings)
  ipcMain.handle('i18n:translate', (event, key, options) => {
    return t(key, options);
  });

  console.log('[i18n-main] IPC handlers registered');
}

module.exports = {
  init,
  t,
  changeLanguage,
  getCurrentLanguage,
  getSupportedLanguages,
  isReady,
  setupIPC,
  interfaceCopy,
  registerReadOnlyWindow,
  SUPPORTED_LANGUAGES,
  DEFAULT_LANGUAGE,
};
