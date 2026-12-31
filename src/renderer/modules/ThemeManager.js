/** Shared appearance presets for the genome renderer and standalone windows. */
class ThemeManager {
  static DEFAULT_STYLE = 'midnight';
  static CANVAS_HINT_KEY = '_dataCanvasHint';
  static CANVAS_PALETTES = {
    light: {
      surface: '#edf0f4',
      text: '#202935',
      muted: '#526075',
      border: '#aab6c5',
      a: '#ac2925',
      t: '#0c599d',
      g: '#006449',
      c: '#894900',
    },
    dark: {
      surface: '#202124',
      text: '#f2f3f5',
      muted: '#a4abb8',
      border: '#3a3c42',
      a: '#ff9b93',
      t: '#8acbff',
      g: '#6ee7b7',
      c: '#ffd285',
    },
  };
  static STYLE_HINT_KEY = '_uiStyleHint';
  static ACCENT_HINT_KEY = '_uiAccentHint';
  static CUSTOM_VARS_HINT_KEY = '_uiCustomVariablesHint';
  static PLUGIN_STYLE_ID_PATTERN = /^plugin:[a-z0-9][a-z0-9_-]{0,127}:[a-z0-9][a-z0-9_-]{0,63}$/;
  static pluginPresets = new Map();
  static MANAGED_CSS_VARIABLES = [
    '--primary-color',
    '--button-primary-bg',
    '--primary-hover',
    '--primary-rgb',
    '--secondary-color',
    '--bg-primary',
    '--bg-secondary',
    '--bg-tertiary',
    '--text-primary',
    '--text-secondary',
    '--text-muted',
    '--border-color',
    '--border-hover',
    '--border-subtle',
    '--header-gradient',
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
  ];
  static REQUIRED_PLUGIN_VARIABLES = [
    '--primary-color',
    '--button-primary-bg',
    '--bg-primary',
    '--bg-secondary',
    '--text-primary',
    '--border-color',
    '--header-gradient',
  ];

  static stylePresets = {
    default: {
      name: 'AI Dynamic',
      description: 'Vibrant blue-purple gradient style',
      icon: 'fa-wand-magic-sparkles',
      variables: {
        // Primary accent colors
        '--primary-color': '#3b82f6',
        '--button-primary-bg': '#2861c7',
        '--primary-hover': '#2563eb',
        '--primary-rgb': '59, 130, 246',

        // Secondary / neutral
        '--secondary-color': '#6b7280',

        // Backgrounds
        '--bg-primary': '#ffffff',
        '--bg-secondary': '#f8fafc',
        '--bg-tertiary': '#f1f5f9',

        // Text
        '--text-primary': '#1f2937',
        '--text-secondary': '#6b7280',
        '--text-muted': '#9ca3af',

        // Borders
        '--border-color': '#e5e7eb',
        '--border-hover': '#d1d5db',

        // Header gradient
        '--header-gradient': 'linear-gradient(110deg, #293e64, #4e56ab)',
        '--welcome-gradient': 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
        '--modal-header-gradient': 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',

        // Accent highlights
        '--accent-indigo': '#667eea',
        '--accent-purple': '#764ba2',
        '--accent-violet': '#8b5cf6',

        // Chat bubble colors
        '--chat-user-bg': 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
        '--chat-ai-border': '#667eea',
        '--chat-tab-active': '#667eea',
        '--chat-send-bg': '#667eea',

        // Button gradient
        '--btn-gradient': 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',

        // Focus ring
        '--focus-ring': 'rgba(59, 130, 246, 0.3)',
        '--focus-ring-intense': 'rgba(59, 130, 246, 0.8)',

        // Selection
        '--selection-bg': '#3b82f6',
      },
    },
    professional: {
      name: 'Professional',
      description: 'Clean, muted tones for scientific work',
      icon: 'fa-flask',
      variables: {
        // Primary accent colors - deep teal
        '--primary-color': '#0d7377',
        '--button-primary-bg': '#0d7377',
        '--primary-hover': '#095456',
        '--primary-rgb': '13, 115, 119',

        // Secondary / neutral
        '--secondary-color': '#5c6b73',

        // Backgrounds - warm neutral tones
        '--bg-primary': '#ffffff',
        '--bg-secondary': '#f7f8fa',
        '--bg-tertiary': '#eceef2',

        // Text - darker, more readable
        '--text-primary': '#1a2332',
        '--text-secondary': '#4a5568',
        '--text-muted': '#8896a6',

        // Borders - subtle warm gray
        '--border-color': '#d4d9e0',
        '--border-hover': '#b8c0cc',

        // Header gradient - deep professional navy-teal
        '--header-gradient': 'linear-gradient(110deg, #1a2332, #145b60)',
        '--welcome-gradient': 'linear-gradient(135deg, #1a2332 0%, #0d7377 100%)',
        '--modal-header-gradient': 'linear-gradient(135deg, #1a2332 0%, #0d7377 100%)',

        // Accent highlights - professional tones
        '--accent-indigo': '#0d7377',
        '--accent-purple': '#5c6b73',
        '--accent-violet': '#0d7377',

        // Chat bubble colors
        '--chat-user-bg': 'linear-gradient(135deg, #1a2332 0%, #0d7377 100%)',
        '--chat-ai-border': '#0d7377',
        '--chat-tab-active': '#0d7377',
        '--chat-send-bg': '#0d7377',

        // Button gradient
        '--btn-gradient': 'linear-gradient(135deg, #0d7377 0%, #5c6b73 100%)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #095456 0%, #4a5568 100%)',

        // Focus ring
        '--focus-ring': 'rgba(13, 115, 119, 0.3)',
        '--focus-ring-intense': 'rgba(13, 115, 119, 0.8)',

        // Selection
        '--selection-bg': '#0d7377',
      },
    },
    minimal: {
      name: 'Minimal',
      description: 'Elegant warm-gray with amber accent',
      icon: 'fa-feather',
      variables: {
        // Primary accent - warm amber
        '--primary-color': '#c87d2f',
        '--button-primary-bg': '#985917',
        '--primary-hover': '#a86520',
        '--primary-rgb': '200, 125, 47',

        // Secondary / neutral
        '--secondary-color': '#8c8c8c',

        // Backgrounds - cool warm-gray
        '--bg-primary': '#fafaf9',
        '--bg-secondary': '#f5f4f1',
        '--bg-tertiary': '#eceae5',

        // Text - charcoal
        '--text-primary': '#2c2c2c',
        '--text-secondary': '#666666',
        '--text-muted': '#999999',

        // Borders - soft warm
        '--border-color': '#e0ddd8',
        '--border-hover': '#ccc8c0',

        // Header gradient - warm charcoal to amber
        '--header-gradient': 'linear-gradient(110deg, #383635, #645344)',
        '--welcome-gradient': 'linear-gradient(135deg, #3c3c3c 0%, #c87d2f 100%)',
        '--modal-header-gradient': 'linear-gradient(135deg, #3c3c3c 0%, #c87d2f 100%)',

        // Accent highlights
        '--accent-indigo': '#c87d2f',
        '--accent-purple': '#8c8c8c',
        '--accent-violet': '#c87d2f',

        // Chat bubble colors
        '--chat-user-bg': 'linear-gradient(135deg, #3c3c3c 0%, #c87d2f 100%)',
        '--chat-ai-border': '#c87d2f',
        '--chat-tab-active': '#c87d2f',
        '--chat-send-bg': '#c87d2f',

        // Button gradient
        '--btn-gradient': 'linear-gradient(135deg, #c87d2f 0%, #a86520 100%)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #a86520 0%, #8c5518 100%)',

        // Focus ring
        '--focus-ring': 'rgba(200, 125, 47, 0.3)',
        '--focus-ring-intense': 'rgba(200, 125, 47, 0.8)',

        // Selection
        '--selection-bg': '#c87d2f',
      },
    },
    elegant: {
      name: 'Elegant Gray',
      description: 'Sophisticated monochrome with silver accents',
      icon: 'fa-gem',
      variables: {
        // Primary accent - cool silver
        '--primary-color': '#6b6b6b',
        '--button-primary-bg': '#595959',
        '--primary-hover': '#4a4a4a',
        '--primary-rgb': '107, 107, 107',

        // Secondary / neutral
        '--secondary-color': '#9e9e9e',

        // Backgrounds - cool grays with blue undertone
        '--bg-primary': '#ffffff',
        '--bg-secondary': '#f7f7f8',
        '--bg-tertiary': '#ededee',

        // Text - near black
        '--text-primary': '#1a1a1a',
        '--text-secondary': '#555555',
        '--text-muted': '#8c8c8c',

        // Borders - subtle cool gray
        '--border-color': '#dcdcdc',
        '--border-hover': '#c0c0c0',

        // Header gradient - deep charcoal to silver
        '--header-gradient': 'linear-gradient(110deg, #25262a, #535458)',
        '--welcome-gradient': 'linear-gradient(135deg, #2a2a2a 0%, #6b6b6b 100%)',
        '--modal-header-gradient': 'linear-gradient(135deg, #2a2a2a 0%, #6b6b6b 100%)',

        // Accent highlights - monochrome
        '--accent-indigo': '#6b6b6b',
        '--accent-purple': '#8c8c8c',
        '--accent-violet': '#555555',

        // Chat bubble colors
        '--chat-user-bg': 'linear-gradient(135deg, #2a2a2a 0%, #6b6b6b 100%)',
        '--chat-ai-border': '#6b6b6b',
        '--chat-tab-active': '#6b6b6b',
        '--chat-send-bg': '#6b6b6b',

        // Button gradient
        '--btn-gradient': 'linear-gradient(135deg, #6b6b6b 0%, #3a3a3a 100%)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #4a4a4a 0%, #2a2a2a 100%)',

        // Focus ring
        '--focus-ring': 'rgba(107, 107, 107, 0.3)',
        '--focus-ring-intense': 'rgba(107, 107, 107, 0.8)',

        // Selection
        '--selection-bg': '#6b6b6b',
      },
    },
    midnight: {
      name: 'Midnight',
      description: 'Deep navy with icy cyan-blue accents',
      icon: 'fa-snowflake',
      variables: {
        // Primary accent - icy cyan-blue
        '--primary-color': '#0891b2',
        '--button-primary-bg': '#0e718a',
        '--primary-hover': '#0e7490',
        '--primary-rgb': '8, 145, 178',

        // Secondary / neutral
        '--secondary-color': '#64748b',

        // Backgrounds - cool icy light
        '--bg-primary': '#f8fafc',
        '--bg-secondary': '#f1f5f9',
        '--bg-tertiary': '#e2e8f0',

        // Text - deep navy
        '--text-primary': '#0f172a',
        '--text-secondary': '#475569',
        '--text-muted': '#94a3b8',

        // Borders - cool slate
        '--border-color': '#cbd5e1',
        '--border-hover': '#94a3b8',

        // Header gradient - navy to cyan
        '--header-gradient': 'linear-gradient(110deg, #0e1729, #16475c)',
        '--welcome-gradient': 'linear-gradient(135deg, #0f172a, #19394b)',
        '--modal-header-gradient': 'linear-gradient(135deg, #0f172a 0%, #22d3ee 100%)',

        // Accent highlights
        '--accent-indigo': '#0891b2',
        '--accent-purple': '#64748b',
        '--accent-violet': '#06b6d4',

        // Chat bubble colors
        '--chat-user-bg': 'linear-gradient(135deg, #1e293b 0%, #22d3ee 100%)',
        '--chat-ai-border': '#0891b2',
        '--chat-tab-active': '#0891b2',
        '--chat-send-bg': '#0891b2',

        // Button gradient
        '--btn-gradient': 'linear-gradient(135deg, #0891b2 0%, #0e7490 100%)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #0e7490 0%, #155e75 100%)',

        // Focus ring
        '--focus-ring': 'rgba(8, 145, 178, 0.3)',
        '--focus-ring-intense': 'rgba(8, 145, 178, 0.8)',

        // Selection
        '--selection-bg': '#0891b2',
      },
    },
    glacier: {
      name: 'Glacier',
      description: 'Navy fading to clear cyan with ice-white panels',
      icon: 'fa-mountain',
      variables: {
        '--primary-color': '#08758a',
        '--button-primary-bg': '#08697e',
        '--primary-hover': '#075669',
        '--primary-rgb': '8, 117, 138',
        '--secondary-color': '#526e7b',
        '--bg-primary': '#fcfeff',
        '--bg-secondary': '#f1f8fa',
        '--bg-tertiary': '#e1f0f4',
        '--text-primary': '#142f41',
        '--text-secondary': '#405e70',
        '--text-muted': '#516c7b',
        '--border-color': '#c6dce3',
        '--border-hover': '#86b9c6',

        // Classic Midnight's navy-to-cyan sweep, with a darker middle for white labels.
        '--header-gradient': 'linear-gradient(120deg, #102039, #1a4059 54%, #17829a 85%, #55d5df)',
        '--welcome-gradient': 'linear-gradient(135deg, #11223b, #185570 40%, #208da6 74%, #65dfe9)',
        '--modal-header-gradient': 'linear-gradient(120deg, #173550, #0b7286)',
        '--chrome-control': 'rgba(9, 40, 61, 0.52)',
        '--chrome-control-hover': 'rgba(9, 40, 61, 0.74)',
        '--accent-indigo': 'var(--primary-color)',
        '--accent-purple': '#466787',
        '--accent-violet': '#117789',
        '--chat-user-bg': 'linear-gradient(120deg, #1a4059, #0b7286)',
        '--chat-ai-border': 'var(--primary-color)',
        '--chat-tab-active': 'var(--primary-color)',
        '--chat-send-bg': 'var(--button-primary-bg)',
        '--btn-gradient': 'linear-gradient(135deg, #08758a, #095c76)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #08697e, #104b64)',
        '--focus-ring': 'rgba(var(--primary-rgb), 0.25)',
        '--focus-ring-intense': 'rgba(var(--primary-rgb), 0.75)',
        '--selection-bg': 'var(--primary-color)',
      },
    },
    pastel: {
      name: 'Pastel',
      description: 'Soft lavender-rose with light airy tones',
      icon: 'fa-cloud',
      variables: {
        // Primary accent - soft rose
        '--primary-color': '#b07fb0',
        '--button-primary-bg': '#815680',
        '--primary-hover': '#966896',
        '--primary-rgb': '176, 127, 176',

        // Secondary / neutral
        '--secondary-color': '#9ca3af',

        // Backgrounds - very light lavender-blush
        '--bg-primary': '#faf8fc',
        '--bg-secondary': '#f5f0f8',
        '--bg-tertiary': '#ede6f2',

        // Text - soft dark
        '--text-primary': '#3d3245',
        '--text-secondary': '#6b5f75',
        '--text-muted': '#9e93a8',

        // Borders - light lavender
        '--border-color': '#e2d9ea',
        '--border-hover': '#cec2d8',

        // Header gradient - soft lavender to rose
        '--header-gradient': 'linear-gradient(110deg, #574866, #805885)',
        '--welcome-gradient': 'linear-gradient(135deg, #6d5880 0%, #b07fb0 100%)',
        '--modal-header-gradient': 'linear-gradient(135deg, #6d5880 0%, #b07fb0 100%)',

        // Accent highlights
        '--accent-indigo': '#b07fb0',
        '--accent-purple': '#8b6f9a',
        '--accent-violet': '#c494c4',

        // Chat bubble colors
        '--chat-user-bg': 'linear-gradient(135deg, #6d5880 0%, #b07fb0 100%)',
        '--chat-ai-border': '#b07fb0',
        '--chat-tab-active': '#b07fb0',
        '--chat-send-bg': '#b07fb0',

        // Button gradient
        '--btn-gradient': 'linear-gradient(135deg, #b07fb0 0%, #8b6f9a 100%)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #966896 0%, #755a84 100%)',

        // Focus ring
        '--focus-ring': 'rgba(176, 127, 176, 0.3)',
        '--focus-ring-intense': 'rgba(176, 127, 176, 0.8)',

        // Selection
        '--selection-bg': '#b07fb0',
      },
    },
    amy: {
      name: 'Amy',
      description: 'Bright pink-blue tones with a soft airy feel',
      icon: 'fa-heart',
      variables: {
        // Primary accent - cheerful pink
        '--primary-color': '#df5fa1',
        '--button-primary-bg': '#af376f',
        '--primary-hover': '#c7478a',
        '--primary-rgb': '223, 95, 161',

        // Secondary / neutral
        '--secondary-color': '#4aa3df',

        // Backgrounds - airy pink-blue whites
        '--bg-primary': '#fffafd',
        '--bg-secondary': '#f5fbff',
        '--bg-tertiary': '#e8f5ff',

        // Text - deep violet-gray for contrast
        '--text-primary': '#2f2938',
        '--text-secondary': '#5f6375',
        '--text-muted': '#8c93a6',

        // Borders - pale blue
        '--border-color': '#dbe8f5',
        '--border-hover': '#b9d4ec',

        // Header gradients - clear blue into pink
        '--header-gradient': 'linear-gradient(110deg, #354f78, #93476e)',
        '--welcome-gradient': 'linear-gradient(135deg, #4aa3df 0%, #df5fa1 100%)',
        '--modal-header-gradient': 'linear-gradient(135deg, #4aa3df 0%, #df5fa1 100%)',

        // Accent highlights
        '--accent-indigo': '#4aa3df',
        '--accent-purple': '#df5fa1',
        '--accent-violet': '#9f7aea',

        // Chat bubble colors
        '--chat-user-bg': 'linear-gradient(135deg, #4aa3df 0%, #df5fa1 100%)',
        '--chat-ai-border': '#df5fa1',
        '--chat-tab-active': '#df5fa1',
        '--chat-send-bg': '#df5fa1',

        // Button gradient
        '--btn-gradient': 'linear-gradient(135deg, #4aa3df 0%, #df5fa1 100%)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #2f8ccc 0%, #c7478a 100%)',

        // Focus ring
        '--focus-ring': 'rgba(223, 95, 161, 0.28)',
        '--focus-ring-intense': 'rgba(223, 95, 161, 0.75)',

        // Selection
        '--selection-bg': '#df5fa1',
      },
    },
    red: {
      name: 'Red',
      description: 'Focused crimson tones with warm light surfaces',
      icon: 'fa-fire',
      variables: {
        // Primary accent - balanced crimson
        '--primary-color': '#dc2626',
        '--button-primary-bg': '#a62c3a',
        '--primary-hover': '#b91c1c',
        '--primary-rgb': '220, 38, 38',

        // Secondary / neutral
        '--secondary-color': '#7f1d1d',

        // Backgrounds - warm light surfaces
        '--bg-primary': '#fffafa',
        '--bg-secondary': '#fff5f5',
        '--bg-tertiary': '#fee2e2',

        // Text - deep warm charcoal
        '--text-primary': '#2f1f1f',
        '--text-secondary': '#624545',
        '--text-muted': '#9f7a7a',

        // Borders - soft rose-red
        '--border-color': '#f1c6c6',
        '--border-hover': '#e79b9b',

        // Header gradients - charcoal into crimson
        '--header-gradient': 'linear-gradient(110deg, #3c2028, #842b3c)',
        '--welcome-gradient': 'linear-gradient(135deg, #7f1d1d 0%, #dc2626 100%)',
        '--modal-header-gradient': 'linear-gradient(135deg, #7f1d1d 0%, #dc2626 100%)',

        // Accent highlights
        '--accent-indigo': '#dc2626',
        '--accent-purple': '#991b1b',
        '--accent-violet': '#ef4444',

        // Chat bubble colors
        '--chat-user-bg': 'linear-gradient(135deg, #7f1d1d 0%, #dc2626 100%)',
        '--chat-ai-border': '#dc2626',
        '--chat-tab-active': '#dc2626',
        '--chat-send-bg': '#dc2626',

        // Button gradient
        '--btn-gradient': 'linear-gradient(135deg, #b91c1c 0%, #ef4444 100%)',
        '--btn-gradient-hover': 'linear-gradient(135deg, #991b1b 0%, #dc2626 100%)',

        // Focus ring
        '--focus-ring': 'rgba(220, 38, 38, 0.26)',
        '--focus-ring-intense': 'rgba(220, 38, 38, 0.72)',

        // Selection
        '--selection-bg': '#dc2626',
      },
    },
    macos: {
      name: 'macOS Light',
      description: 'White surfaces, soft gray borders, and a blue accent',
      icon: 'fa-sun',
      variables: {
        '--primary-color': '#325c84',
        '--button-primary-bg': '#325c84',
        '--primary-hover': '#264869',
        '--primary-rgb': '50, 92, 132',
        '--secondary-color': '#54545a',
        '--bg-primary': '#ffffff',
        '--bg-secondary': '#f5f5f7',
        '--bg-tertiary': '#ebebef',
        '--text-primary': '#1c1c1e',
        '--text-secondary': '#54545a',
        '--text-muted': '#66666c',
        '--border-color': '#d8d8de',
        '--border-hover': '#a4a4ad',
        '--chrome-text': 'var(--text-primary)',
        '--chrome-border': 'var(--border-color)',
        '--chrome-control': 'var(--bg-primary)',
        '--chrome-control-hover': 'color-mix(in srgb, var(--bg-tertiary) 70%, var(--border-color))',
        '--header-gradient': 'linear-gradient(180deg, #f3f5f8 0%, #eaedf3 100%)',
        '--welcome-gradient': 'var(--bg-primary)',
        '--modal-header-gradient': 'var(--bg-secondary)',
        '--accent-indigo': 'var(--primary-color)',
        '--accent-purple': 'var(--text-secondary)',
        '--accent-violet': 'var(--primary-hover)',
        '--chat-user-bg': 'var(--primary-color)',
        '--chat-ai-border': 'var(--primary-color)',
        '--chat-tab-active': 'var(--primary-color)',
        '--chat-send-bg': 'var(--primary-color)',
        '--btn-gradient': 'var(--primary-color)',
        '--btn-gradient-hover': 'var(--primary-hover)',
        '--focus-ring': 'rgba(var(--primary-rgb), 0.25)',
        '--focus-ring-intense': 'rgba(var(--primary-rgb), 0.75)',
        '--selection-bg': 'var(--primary-color)',
      },
    },
    'macos-dark': {
      name: 'macOS Dark',
      description: 'Charcoal surfaces, soft gray text, and a blue accent',
      icon: 'fa-moon',
      colorScheme: 'dark',
      variables: {
        '--primary-color': '#75baff',
        '--button-primary-bg': '#0968ce',
        '--primary-hover': '#a4d2ff',
        '--primary-rgb': '117, 186, 255',
        '--secondary-color': '#c5c5cc',
        '--bg-primary': '#1c1c1e',
        '--bg-secondary': '#252527',
        '--bg-tertiary': '#323235',
        '--text-primary': '#f5f5f7',
        '--text-secondary': '#c5c5cc',
        '--text-muted': '#a4a4ad',
        '--border-color': '#454549',
        '--border-hover': '#68686e',
        '--chrome-text': 'var(--text-primary)',
        '--chrome-border': 'var(--border-color)',
        '--chrome-control': 'var(--bg-tertiary)',
        '--chrome-control-hover': 'var(--border-color)',
        '--header-gradient': 'linear-gradient(180deg, #353538 0%, #2c2c2e 100%)',
        '--welcome-gradient': 'linear-gradient(180deg, #222225 0%, #1c1c1e 100%)',
        '--modal-header-gradient': 'var(--bg-secondary)',
        '--accent-indigo': 'var(--primary-color)',
        '--accent-purple': 'var(--text-secondary)',
        '--accent-violet': 'var(--primary-hover)',
        '--chat-user-bg': 'var(--button-primary-bg)',
        '--chat-ai-border': 'var(--primary-color)',
        '--chat-tab-active': 'var(--primary-color)',
        '--chat-send-bg': 'var(--button-primary-bg)',
        '--btn-gradient': 'var(--button-primary-bg)',
        '--btn-gradient-hover': '#075ab5',
        '--focus-ring': 'rgba(var(--primary-rgb), 0.32)',
        '--focus-ring-intense': 'rgba(var(--primary-rgb), 0.8)',
        '--selection-bg': 'var(--button-primary-bg)',
      },
    },
  };

  constructor(configManager, ipc = ThemeManager.getIpc()) {
    this.configManager = configManager;
    this.ipc = ipc;
    this.appearance = ThemeManager.readHint();
  }

  static getIpc() {
    return window.electronAPI?.ipcRenderer || window.ipcRenderer;
  }

  static getUiThemeValidator() {
    if (typeof window !== 'undefined' && typeof window.readUiThemes === 'function') {
      return window.readUiThemes;
    }
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try {
        return require('../../shared/plugin-ui-themes');
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  static isValidPluginStyleId(uiStyle) {
    return typeof uiStyle === 'string' && this.PLUGIN_STYLE_ID_PATTERN.test(uiStyle);
  }

  static sanitizeCustomVariables(variables) {
    if (!variables || typeof variables !== 'object' || Array.isArray(variables)) return null;
    const validator = this.getUiThemeValidator();
    if (validator?.expandVariables) {
      try {
        return validator.expandVariables(variables);
      } catch (_) {
        return null;
      }
    }
    // Self-contained fallback for standalone windows where plugin-ui-themes.js is not loaded in <head>.
    const allowed = new Set(this.MANAGED_CSS_VARIABLES);
    const forbidden = /[;{}\\/'"<>@]|url\s*\(|expression\s*\(|image\s*\(|image-set\s*\(|import|behavior/i;
    const cleaned = {};
    for (const [key, rawValue] of Object.entries(variables)) {
      if (!allowed.has(key) || typeof rawValue !== 'string') return null;
      const value = rawValue.trim();
      if (!value || value.length > 240 || forbidden.test(value)) return null;
      cleaned[key] = value;
    }
    for (const req of this.REQUIRED_PLUGIN_VARIABLES) {
      if (!Object.hasOwn(cleaned, req)) return null;
    }
    return cleaned;
  }

  static registerPluginTheme(styleId, preset) {
    if (!this.isValidPluginStyleId(styleId)) {
      throw new Error(`Invalid plugin theme id: ${styleId}`);
    }
    const variables = this.sanitizeCustomVariables(preset?.variables);
    if (!variables) {
      throw new Error(`Invalid plugin theme variables for ${styleId}`);
    }
    this.pluginPresets.set(styleId, {
      id: styleId,
      pluginId: preset.pluginId || styleId.split(':')[1],
      themeId: preset.themeId || styleId.split(':')[2],
      pluginName: typeof preset.pluginName === 'string' ? preset.pluginName : '',
      name: typeof preset.name === 'string' && preset.name.trim() ? preset.name.trim() : styleId,
      description: typeof preset.description === 'string' ? preset.description.trim() : '',
      icon: typeof preset.icon === 'string' && /^fa-[a-z0-9-]{1,40}$/.test(preset.icon) ? preset.icon : 'fa-palette',
      variables,
    });
  }

  static unregisterPluginTheme(styleId) {
    return this.pluginPresets.delete(styleId);
  }

  static clearPluginThemes() {
    this.pluginPresets.clear();
  }

  static getPreset(uiStyle) {
    if (typeof uiStyle !== 'string') return null;
    if (Object.hasOwn(this.stylePresets, uiStyle)) return this.stylePresets[uiStyle];
    return this.pluginPresets.get(uiStyle) || null;
  }

  static getColorScheme(uiStyle) {
    return this.getPreset(uiStyle)?.colorScheme || 'light';
  }

  static normalize(appearance) {
    const style = this.normalizeStyle(appearance);
    if (appearance?.dataCanvas !== undefined) {
      style.dataCanvas = ['light', 'dark'].includes(appearance.dataCanvas) ? appearance.dataCanvas : 'auto';
    }
    return style;
  }

  static normalizeStyle(appearance) {
    const uiStyle = appearance?.uiStyle;
    const accentColor = appearance?.accentColor;
    if (typeof uiStyle === 'string' && Object.hasOwn(this.stylePresets, uiStyle)) {
      return {
        uiStyle,
        accentColor:
          uiStyle === 'default' && typeof accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(accentColor)
            ? accentColor.toLowerCase()
            : null,
      };
    }
    if (this.isValidPluginStyleId(uiStyle)) {
      const registered = this.pluginPresets.get(uiStyle);
      if (registered) {
        return {
          uiStyle,
          accentColor: null,
          customVariables: { ...registered.variables },
        };
      }
      const customVariables = this.sanitizeCustomVariables(appearance?.customVariables);
      if (customVariables) {
        return {
          uiStyle,
          accentColor: null,
          customVariables,
        };
      }
    }
    return {
      uiStyle: this.DEFAULT_STYLE,
      accentColor: null,
    };
  }

  static readHint() {
    try {
      const uiStyle = localStorage.getItem(this.STYLE_HINT_KEY);
      const accentColor = localStorage.getItem(this.ACCENT_HINT_KEY);
      let customVariables = null;
      if (this.isValidPluginStyleId(uiStyle)) {
        const rawVars = localStorage.getItem(this.CUSTOM_VARS_HINT_KEY);
        if (rawVars) customVariables = JSON.parse(rawVars);
      }
      const dataCanvas = localStorage.getItem(this.CANVAS_HINT_KEY) ?? undefined;
      return this.normalize({ uiStyle, accentColor, customVariables, dataCanvas });
    } catch (_) {
      return this.normalize();
    }
  }

  static cacheHint({ uiStyle, accentColor, customVariables, dataCanvas }) {
    try {
      localStorage.setItem(this.STYLE_HINT_KEY, uiStyle);
      if (dataCanvas) localStorage.setItem(this.CANVAS_HINT_KEY, dataCanvas);
      else localStorage.removeItem(this.CANVAS_HINT_KEY);
      if (accentColor) localStorage.setItem(this.ACCENT_HINT_KEY, accentColor);
      else localStorage.removeItem(this.ACCENT_HINT_KEY);
      if (customVariables && this.isValidPluginStyleId(uiStyle)) {
        localStorage.setItem(this.CUSTOM_VARS_HINT_KEY, JSON.stringify(customVariables));
      } else {
        localStorage.removeItem(this.CUSTOM_VARS_HINT_KEY);
      }
    } catch (_) {
      // Configuration remains authoritative if localStorage is unavailable.
    }
  }

  static applyToDocument(doc, appearance) {
    const { uiStyle, accentColor, customVariables, dataCanvas = 'auto' } = this.normalize(appearance);
    const root = doc.documentElement;
    const previousStyleClass =
      root.dataset.uiStyleClass ||
      (root.dataset.uiStyle ? `style-${root.dataset.uiStyle.replace(/[^a-z0-9_-]/gi, '-')}` : null);
    if (previousStyleClass) doc.body?.classList.remove(previousStyleClass);
    const nextStyleClass = `style-${uiStyle.replace(/[^a-z0-9_-]/gi, '-')}`;
    const colorScheme = this.getColorScheme(uiStyle);
    doc.body?.classList.remove('theme-light', 'theme-dark');
    doc.body?.classList.add(nextStyleClass, `theme-${colorScheme}`);
    root.dataset.uiStyle = uiStyle;
    root.dataset.uiStyleClass = nextStyleClass;
    root.dataset.theme = colorScheme;
    root.style.colorScheme = colorScheme;

    // Automatic keeps each light preset's original surfaces. Dark chrome uses paper gray.
    const canvas = dataCanvas === 'auto' ? (colorScheme === 'dark' ? 'light' : 'theme') : dataCanvas;
    root.dataset.dataCanvas = canvas;
    const palette = this.CANVAS_PALETTES[canvas];
    for (const key of Object.keys(this.CANVAS_PALETTES.light)) {
      const property = `--canvas-${key}`;
      if (palette) root.style.setProperty(property, palette[key]);
      else root.style.removeProperty(property);
    }
    const isPlugin = this.isValidPluginStyleId(uiStyle);
    root.dataset.uiThemeSource = isPlugin ? 'plugin' : 'builtin';

    const presetVariables = isPlugin ? customVariables || {} : this.stylePresets[uiStyle].variables;
    const variables = {
      '--chrome-text': '#ffffff',
      '--chrome-border': 'rgba(255, 255, 255, 0.24)',
      '--chrome-control': 'rgba(255, 255, 255, 0.14)',
      '--chrome-control-hover': 'rgba(255, 255, 255, 0.22)',
      ...presetVariables,
    };
    if (accentColor && accentColor !== variables['--primary-color']) {
      const rgb = accentColor
        .slice(1)
        .match(/../g)
        .map(value => Number.parseInt(value, 16));
      const hover = rgb
        .map(value =>
          Math.max(0, value - 26)
            .toString(16)
            .padStart(2, '0')
        )
        .join('');
      Object.assign(variables, {
        '--primary-color': accentColor,
        '--button-primary-bg': accentColor,
        '--primary-hover': `#${hover}`,
        '--primary-rgb': rgb.join(', '),
        '--btn-gradient': accentColor,
        '--btn-gradient-hover': `#${hover}`,
        '--focus-ring': 'rgba(var(--primary-rgb), 0.3)',
        '--focus-ring-intense': 'rgba(var(--primary-rgb), 0.8)',
        '--selection-bg': accentColor,
      });
    }
    for (const name of this.MANAGED_CSS_VARIABLES) {
      if (Object.hasOwn(variables, name)) root.style.setProperty(name, variables[name]);
      else root.style.removeProperty(name);
    }
    for (const [name, value] of Object.entries(variables)) {
      root.style.setProperty(name, value);
    }
  }

  // Register before requesting the snapshot so a live change cannot be missed.
  static async connect(ipc, onTheme, initialAppearance) {
    if (!ipc?.invoke || !ipc?.on) return;
    let receivedUpdate = false;
    ipc.on('sync-theme', (_event, appearance) => {
      receivedUpdate = true;
      onTheme(appearance);
    });
    try {
      const appearance = await ipc.invoke('request-current-theme', initialAppearance);
      if (appearance && !receivedUpdate) onTheme(appearance);
    } catch (error) {
      console.warn('[ThemeManager] Could not fetch shared appearance:', error.message);
    }
  }

  static applyCardPreview(card, palette) {
    if (!card || !palette) return;
    card.classList.add('has-style-preview');
    card.style.setProperty('--preview-header', palette['--header-gradient']);
    card.style.setProperty('--preview-surface', palette['--bg-primary']);
    card.style.setProperty('--preview-sidebar', palette['--bg-tertiary'] || palette['--bg-secondary']);
    card.style.setProperty('--preview-accent', palette['--primary-color']);
  }

  async init() {
    // The settings document may host a different preset than the one being previewed.
    for (const card of document.querySelectorAll('.style-preset-card[data-style]')) {
      const palette = ThemeManager.getPreset(card.dataset.style)?.variables;
      ThemeManager.applyCardPreview(card, palette);
    }
    await this.configManager?.waitForInit?.();
    this.apply(this.configManager?.get('generalSettings') || this.appearance);
    await ThemeManager.connect(this.ipc, appearance => this.apply(appearance, true), this.appearance);
  }

  apply(appearance, persisted = false) {
    this.appearance = ThemeManager.normalize(appearance);
    ThemeManager.applyToDocument(document, this.appearance);
    this.configManager?.rememberAppearance?.(this.appearance, persisted);
    ThemeManager.cacheHint(this.appearance);
    window.dispatchEvent(new CustomEvent('uiStyleChanged', { detail: this.appearance }));
  }

  async setAppearance(appearance) {
    const next = ThemeManager.normalize({ dataCanvas: this.appearance.dataCanvas, ...appearance });
    if (this.ipc?.invoke) {
      // The main process persists and broadcasts the new state, including to this renderer.
      await this.ipc.invoke('publish-ui-theme', next);
      return;
    }
    this.apply(next);
    const saved = await this.configManager?.saveConfig?.();
    if (saved?.success === false) throw new Error('Could not save the appearance settings');
  }

  getCurrentStyle() {
    return this.appearance.uiStyle;
  }

  getAvailableStyles() {
    const builtin = Object.entries(ThemeManager.stylePresets).map(([id, { name, description, icon }]) => ({
      id,
      name,
      description,
      icon,
      source: 'builtin',
    }));
    const plugins = [...ThemeManager.pluginPresets.values()].map(
      ({ id, pluginId, themeId, pluginName, name, description, icon, variables }) => ({
        id,
        pluginId,
        themeId,
        pluginName,
        name,
        description,
        icon,
        variables,
        source: 'plugin',
      })
    );
    return [...builtin, ...plugins];
  }

  async switchStyle(uiStyle) {
    if (
      typeof uiStyle !== 'string' ||
      (!Object.hasOwn(ThemeManager.stylePresets, uiStyle) && !ThemeManager.pluginPresets.has(uiStyle))
    ) {
      throw new Error(`Unknown style: ${uiStyle}`);
    }
    if (uiStyle === this.getCurrentStyle()) {
      await this.setAppearance(this.appearance);
      return;
    }
    const crossesScheme = ThemeManager.getColorScheme(uiStyle) !== ThemeManager.getColorScheme(this.getCurrentStyle());
    const resetCanvas = crossesScheme && this.appearance.dataCanvas && this.appearance.dataCanvas !== 'auto';
    await this.setAppearance(resetCanvas ? { uiStyle, dataCanvas: 'auto' } : { uiStyle });
  }
}

if (typeof window !== 'undefined') window.ThemeManager = ThemeManager;
if (typeof module !== 'undefined' && module.exports) module.exports = ThemeManager;

// A synchronous head script applies the cached appearance before the first paint.
if (typeof document !== 'undefined' && document.currentScript) {
  const applyTheme = appearance => ThemeManager.applyToDocument(document, appearance);
  applyTheme(ThemeManager.readHint());
  if (document.currentScript.hasAttribute('data-theme-window')) {
    ThemeManager.connect(ThemeManager.getIpc(), appearance => {
      applyTheme(appearance);
      ThemeManager.cacheHint(appearance);
    });
  }
}
