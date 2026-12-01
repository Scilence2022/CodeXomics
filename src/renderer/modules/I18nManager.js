// @ts-check
/**
 * Renderer localization. The main process owns the persisted interface language.
 */
class I18nManager {
  static DEFAULT_LANGUAGE = 'en';
  static SUPPORTED_LANGUAGES = ['en', 'zh-CN'];

  constructor(configManager) {
    this.configManager = configManager;
    this.currentLanguage = I18nManager.DEFAULT_LANGUAGE;
    this.namespaces = ['common', 'menu', 'dialogs', 'notifications', 'tracks', 'settings'];
    this.catalogs = new Map();
    this.languageRevision = 0;
  }

  init() {
    this.initialization ??= this.initializeLanguage();
    return this.initialization;
  }

  async initializeLanguage() {
    const api = window.electronAPI;
    const revision = this.languageRevision;
    api?.onLanguageChanged?.(language => this.applyLanguage(language));

    let language;
    try {
      if (api?.getCurrentLanguage) {
        language = await api.getCurrentLanguage();
      } else {
        await this.configManager?.waitForInit?.();
        language = this.configManager?.get('app.language');
      }
    } catch (error) {
      console.warn('[I18nManager] Could not read the interface language:', error);
    }

    if (revision === this.languageRevision) {
      await this.applyLanguage(this.isLanguageSupported(language) ? language : I18nManager.DEFAULT_LANGUAGE);
    } else {
      await this.pendingLanguage;
    }
  }

  isLanguageSupported(language) {
    return I18nManager.SUPPORTED_LANGUAGES.includes(language);
  }

  getCurrentLanguage() {
    return this.currentLanguage;
  }

  async changeLanguage(language) {
    if (!this.isLanguageSupported(language)) throw new Error('Unsupported interface language');
    await this.init();

    const api = window.electronAPI;
    if (!api?.changeLanguage) throw new Error('The interface language API is unavailable');
    const revision = this.languageRevision;
    const result = await api.changeLanguage(language);
    if (!result?.success) throw new Error(result?.error || 'Could not save the interface language');

    // Main broadcasts changes, including to this window. An unchanged language
    // needs no broadcast. Don't overwrite a newer broadcast with an old reply.
    if (revision === this.languageRevision) {
      await this.applyLanguage(result.language);
    } else {
      await this.pendingLanguage;
    }
  }

  loadCatalog(language) {
    if (!this.catalogs.has(language)) {
      let incomplete = false;
      const loading = Promise.all(
        this.namespaces.map(async namespace => {
          try {
            const result = await window.electronAPI.getLocaleData(language, namespace);
            if (!result?.success) throw new Error(result?.error || 'Could not load locale data');
            return [namespace, result.data];
          } catch (error) {
            incomplete = true;
            console.warn(`[I18nManager] Could not load ${language}/${namespace}:`, error);
            return [namespace, {}];
          }
        })
      );
      this.catalogs.set(
        language,
        loading.then(entries => {
          if (incomplete) this.catalogs.delete(language);
          return Object.fromEntries(entries);
        })
      );
    }
    return this.catalogs.get(language);
  }

  applyLanguage(language) {
    if (!this.isLanguageSupported(language)) return Promise.resolve();
    const revision = ++this.languageRevision;
    const fallback = I18nManager.DEFAULT_LANGUAGE;
    this.pendingLanguage = (
      window.electronAPI?.getLocaleData
        ? Promise.all([this.loadCatalog(language), this.loadCatalog(fallback)])
        : Promise.resolve([{}, {}])
    ).then(([catalog, fallbackCatalog]) => {
      if (revision !== this.languageRevision) return;
      this.catalog = catalog;
      this.fallbackCatalog = fallbackCatalog;
      this.currentLanguage = language;
      document.documentElement.lang = language;
      this.configManager?.rememberInterfaceLanguage?.(language);
      this.updateDOM();
      window.dispatchEvent(new CustomEvent('app-language-changed', { detail: language }));
    });
    return this.pendingLanguage;
  }

  t(key, options = {}) {
    const separator = key.indexOf(':');
    const namespace = separator === -1 ? 'common' : key.slice(0, separator);
    const path = (separator === -1 ? key : key.slice(separator + 1)).split('.');
    const lookup = catalog => {
      const value = path.reduce((parent, segment) => parent?.[segment], catalog?.[namespace]);
      return typeof value === 'string' && value;
    };
    const translation = lookup(this.catalog) || lookup(this.fallbackCatalog) || options.defaultValue || key;
    return translation.replace(/\{\{(\w+)\}\}/g, (match, name) => String(options[name] ?? match));
  }

  updateDOM(root = document) {
    const translate = (attribute, update) => {
      for (const element of root.querySelectorAll(`[${attribute}]`)) {
        const key = element.getAttribute(attribute);
        const value = this.t(key);
        if (value !== key) update(element, value);
      }
    };

    translate('data-i18n', (element, value) => {
      const text = [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      // Keep icons, form controls, and links with their original event listeners.
      if (text) {
        const source = text.textContent;
        const next = source.replace(/\S[\s\S]*\S|\S/, () => value);
        if (next !== source) text.textContent = next;
      } else if (element.childElementCount === 0 && element.textContent !== value) {
        element.textContent = value;
      }
    });

    for (const [marker, attribute] of [
      ['placeholder', 'placeholder'],
      ['title', 'title'],
      ['aria-label', 'aria-label'],
      ['tooltip', 'data-tooltip'],
    ]) {
      translate(`data-i18n-${marker}`, (element, value) => element.setAttribute(attribute, value));
    }
  }
}

if (typeof window !== 'undefined') window.I18nManager = I18nManager;
if (typeof module !== 'undefined' && module.exports) module.exports = I18nManager;
