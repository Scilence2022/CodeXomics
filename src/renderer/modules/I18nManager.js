// @ts-check
/**
 * Renderer localization. The main process owns the persisted interface language.
 * data-i18n resolves a semantic key. data-i18n-copy translates the direct text
 * of an explicitly marked application label, preserving its authored copy for
 * switching back to English. Runtime values use bindMessage for interpolation.
 */
class I18nManager {
  static DEFAULT_LANGUAGE = 'en';
  static SUPPORTED_LANGUAGES = ['en', 'zh-CN'];
  static COPY_ATTRIBUTES = ['title', 'placeholder', 'aria-label', 'data-tooltip', 'alt', 'label'];
  static KEY_ATTRIBUTES = [
    ['data-i18n-placeholder', 'placeholder'],
    ['data-i18n-title', 'title'],
    ['data-i18n-aria-label', 'aria-label'],
    ['data-i18n-tooltip', 'data-tooltip'],
  ];
  static MARKERS =
    '[data-i18n], [data-i18n-copy], [data-i18n-copy-attrs], [data-i18n-title], ' +
    '[data-i18n-placeholder], [data-i18n-aria-label], [data-i18n-tooltip], [data-i18n-message]';

  constructor(configManager) {
    this.configManager = configManager;
    this.currentLanguage = I18nManager.DEFAULT_LANGUAGE;
    this.namespaces = ['common', 'menu', 'dialogs', 'notifications', 'tracks', 'settings', 'ui'];
    this.catalogs = new Map();
    this.sourceCopy = new WeakMap();
    this.boundMessages = new WeakMap();
    this.languageRevision = 0;
  }

  init() {
    this.initialization ??= this.initializeLanguage();
    return this.initialization;
  }

  async initializeLanguage() {
    const api = window.electronAPI;
    if (api?.onInterfaceLocale) {
      // Dedicated sandboxed viewers receive a one-way, read-only dictionary.
      await new Promise(resolve =>
        api.onInterfaceLocale(({ language, messages }) => {
          if (!this.isLanguageSupported(language)) return;
          this.commitLanguage(language, { ui: { messages } }, {});
          resolve();
        })
      );
      return;
    }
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
      this.commitLanguage(language, catalog, fallbackCatalog);
    });
    return this.pendingLanguage;
  }

  commitLanguage(language, catalog, fallbackCatalog) {
    this.catalog = catalog;
    this.fallbackCatalog = fallbackCatalog;
    this.currentLanguage = language;
    document.documentElement.lang = language;
    this.configManager?.rememberInterfaceLanguage?.(language);
    this.updateDOM();
    window.dispatchEvent(new CustomEvent('app-language-changed', { detail: language }));
  }

  copy(source, values = {}) {
    const key = source.trim().replace(/\s+/g, ' ');
    const messages = this.catalog?.ui?.messages;
    const text = messages && Object.hasOwn(messages, key) ? messages[key] : source;
    return text.replace(/\{\{(\w+)\}\}/g, (match, name) => String(values[name] ?? match));
  }

  /** Remember the template and its data separately for live language changes. */
  bindMessage(element, source, values = {}, attribute = null) {
    if (attribute !== null && !I18nManager.COPY_ATTRIBUTES.includes(attribute)) return;
    let messages = this.boundMessages.get(element);
    if (!messages) this.boundMessages.set(element, (messages = new Map()));
    messages.set(attribute, { source, values });
    element.setAttribute('data-i18n-message', '');
    this.renderMessages(element);
  }

  renderMessages(element) {
    for (const [attribute, { source, values }] of this.boundMessages.get(element) || []) {
      const text = this.copy(source, values);
      if (attribute) {
        if (element.getAttribute(attribute) !== text) element.setAttribute(attribute, text);
      } else if (element.textContent !== text) {
        element.textContent = text;
      }
    }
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
    const elements = [...root.querySelectorAll(I18nManager.MARKERS)];
    if (root.matches?.(I18nManager.MARKERS)) elements.unshift(root);
    for (const element of elements) {
      const textKey = element.getAttribute('data-i18n');
      if (textKey) this.updateKeyText(element, textKey);
      for (const [marker, attribute] of I18nManager.KEY_ATTRIBUTES) {
        const key = element.getAttribute(marker);
        if (!key) continue;
        const value = this.t(key);
        if (value !== key && element.getAttribute(attribute) !== value) element.setAttribute(attribute, value);
      }
      if (element.hasAttribute('data-i18n-copy') || element.hasAttribute('data-i18n-copy-attrs')) {
        this.updateCopy(element);
      }
      if (this.boundMessages.has(element)) this.renderMessages(element);
    }
  }

  updateKeyText(element, key) {
    const value = this.t(key);
    if (value === key) return;
    const text = [...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    // Keep icons, form controls, and links with their original event listeners.
    if (text) {
      const source = text.textContent;
      const next = source.replace(/\S[\s\S]*\S|\S/, () => value);
      if (next !== source) text.textContent = next;
    } else if (element.childElementCount === 0 && element.textContent !== value) {
      element.textContent = value;
    }
  }

  updateCopy(element) {
    const messages = this.boundMessages.get(element);
    if (element.hasAttribute('data-i18n-copy') && !messages?.has(null)) {
      for (const node of element.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
        this.updateCopyValue(node, 'data', node.data, value => {
          node.data = value;
        });
      }
    }
    const attrs = element.getAttribute('data-i18n-copy-attrs')?.split(' ') || [];
    for (const attr of attrs) {
      const value = element.getAttribute(attr);
      if (value && I18nManager.COPY_ATTRIBUTES.includes(attr) && !messages?.has(attr)) {
        this.updateCopyValue(element, attr, value, translated => element.setAttribute(attr, translated));
      }
    }
  }

  updateCopyValue(node, property, current, write) {
    let entries = this.sourceCopy.get(node);
    if (!entries) this.sourceCopy.set(node, (entries = new Map()));
    const previous = entries.get(property);
    const source = previous?.rendered === current ? previous.source : current;
    const rendered = source.replace(/\S[\s\S]*\S|\S/, text => this.copy(text));
    entries.set(property, { source, rendered });
    if (rendered !== current) write(rendered);
  }

  observeDOM(root) {
    if (!root) return;
    this.observer ??= new MutationObserver(records => {
      const elements = new Set();
      for (const record of records) {
        const parent = record.target.nodeType === Node.TEXT_NODE ? record.target.parentElement : record.target;
        if (parent?.matches?.(I18nManager.MARKERS)) elements.add(parent);
        for (const node of record.addedNodes) {
          if (
            node.nodeType === Node.ELEMENT_NODE &&
            (node.matches(I18nManager.MARKERS) || node.querySelector(I18nManager.MARKERS))
          ) {
            elements.add(node);
          }
        }
      }
      for (const element of elements) if (element.isConnected) this.updateDOM(element);
    });
    this.observer.observe(root, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: I18nManager.COPY_ATTRIBUTES,
    });
    this.updateDOM(root);
  }

  disconnect() {
    this.observer?.disconnect();
  }
}

if (typeof window !== 'undefined') {
  window.I18nManager = I18nManager;
  if (document.currentScript?.hasAttribute('data-i18n-standalone')) {
    window.i18nManager = new I18nManager();
    window.i18nManager.observeDOM(document.documentElement);
    window.i18nManager.init().catch(error => {
      console.warn('[I18nManager] Could not initialize window translations:', error);
    });
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = I18nManager;
