// Move the actual sections so keyboard order follows the layout and menus keep their listeners.
class GenomeToolbar {
  static controls = {
    sidebar: 'Sidebar toggle',
    chromosome: 'Chromosome selector',
    navigation: 'Page navigation',
    zoom: 'Zoom and reset',
    labels: 'Icon and label toggle',
    editing: 'Sequence Editing',
    tracks: 'Tracks',
    filters: 'Filter Features',
    add: 'Add Features',
    primers: 'Primers',
    bookmarks: 'Bookmarks',
    highlights: 'Highlights',
    plasmid: 'Plasmid View',
    cli: 'Command line',
    chat: 'ChatBox',
    search: 'Advanced Search',
    trackSettings: 'Track Settings',
  };

  static presets = {
    browse: [
      'sidebar',
      'chromosome',
      'navigation',
      'zoom',
      'tracks',
      'filters',
      'search',
      'bookmarks',
      'highlights',
      'plasmid',
    ],
    edit: [
      'sidebar',
      'chromosome',
      'navigation',
      'zoom',
      'editing',
      'add',
      'primers',
      'tracks',
      'trackSettings',
      'chat',
    ],
  };

  static ICON_STROKES = [
    { value: 1.25, key: 'strokeUltraFine', label: '1.25px Ultra-fine' },
    { value: 1.45, key: 'strokePrecision', label: '1.45px Precision' },
    { value: 1.6, key: 'strokeCrisp', label: '1.6px Crisp' },
    { value: 1.75, key: 'strokeBold', label: '1.75px Bold' },
  ];

  static ICON_DUOTONES = [
    { value: 0, key: 'fillNone', label: 'Pure line' },
    { value: 0.12, key: 'fillSoft', label: 'Soft duotone (12%)' },
    { value: 0.19, key: 'fillRich', label: 'Rich duotone (19%)' },
  ];

  // Each option depicts both views with the sequence pane below or on the right.
  static layoutGlyphs(bottom, right) {
    const frame = '<rect x="2" y="2" width="16" height="16" rx="2.5" />';
    const below = frame + '<rect class="icon-duo" x="2" y="13" width="16" height="5" rx="1" />' + bottom;
    const beside = frame + '<rect class="icon-duo" x="13" y="2" width="5" height="16" rx="1" />' + right;
    return {
      genesBottom: below + '<path d="M5 6h6m-2 3h6" />',
      genesRight: beside + '<path d="M4.75 8h3.5m-1.5 4h3.5" />',
      plasmidBottom: below + '<circle cx="10" cy="7.5" r="3" />',
      plasmidRight: beside + '<circle cx="7.5" cy="10" r="3" />',
    };
  }

  static ICON_VARIANTS = {
    layouts: {
      key: 'iconGroupLayouts',
      label: 'View layouts',
      wide: true,
      targets: {
        genesBottom: ['layoutGenesBottom'],
        genesRight: ['layoutGenesRight'],
        plasmidBottom: ['layoutPlasmidBottom'],
        plasmidRight: ['layoutPlasmidRight'],
      },
      options: {
        V1: {
          key: 'layoutsV1',
          label: 'Split pane',
          ...GenomeToolbar.layoutGlyphs('<path d="M2 13h16" />', '<path d="M13 2v16" />'),
        },
        V2: {
          key: 'layoutsV2',
          label: 'Inset line',
          ...GenomeToolbar.layoutGlyphs('<path d="M5 14h10" />', '<path d="M14 5v10" />'),
        },
        V3: {
          key: 'layoutsV3',
          label: 'Sequence ticks',
          ...GenomeToolbar.layoutGlyphs(
            '<path d="M2 13h16M6 13v2m4-2v2m4-2v2" />',
            '<path d="M13 2v16M13 6h2m-2 4h2m-2 4h2" />'
          ),
        },
      },
    },
    navEnds: {
      key: 'iconGroupNavEnds',
      label: 'Jump to Start / End',
      targets: { start: ['goToStartBtn'], end: ['goToEndBtn'] },
      options: {
        V1: {
          key: 'navV1',
          label: 'Double chevron',
          start: '<path d="M4.75 5.25v9.5M11 5.75 7 10l4 4.25M15.25 5.75 11.25 10l4 4.25" />',
          end: '<path d="M15.25 5.25v9.5M9 5.75 13 10l-4 4.25M4.75 5.75 8.75 10l-4 4.25" />',
        },
        V2: {
          key: 'navV2',
          label: 'Minimal single',
          start: '<path d="M5.75 5.25v9.5M14.25 5.25 9.5 10l4.75 4.75" />',
          end: '<path d="M14.25 5.25v9.5M5.75 5.25 10.5 10l-4.75 4.75" />',
        },
        V3: {
          key: 'navV3',
          label: 'Rounded triangle',
          start:
            '<path d="M5.25 5.25v9.5" />' +
            '<path class="icon-duo" d="M14.5 6a.75.75 0 0 0-1.22-.58L8.4 9.42a.75.75 0 0 0 0 1.16l4.88 4a.75.75 0 0 0 1.22-.58V6Z" />' +
            '<path d="M14.5 6a.75.75 0 0 0-1.22-.58L8.4 9.42a.75.75 0 0 0 0 1.16l4.88 4a.75.75 0 0 0 1.22-.58V6Z" />',
          end:
            '<path d="M14.75 5.25v9.5" />' +
            '<path class="icon-duo" d="M5.5 6a.75.75 0 0 1 1.22-.58l4.88 4a.75.75 0 0 1 0 1.16l-4.88 4A.75.75 0 0 1 5.5 14V6Z" />' +
            '<path d="M5.5 6a.75.75 0 0 1 1.22-.58l4.88 4a.75.75 0 0 1 0 1.16l-4.88 4A.75.75 0 0 1 5.5 14V6Z" />',
        },
      },
    },
    resetZoom: {
      key: 'iconGroupResetZoom',
      label: 'Reset View (10 kb)',
      targets: ['resetZoomBtn', 'plasmidMapReset'],
      options: {
        V1: {
          key: 'resetV1',
          label: 'Reticle',
          svg:
            '<circle class="icon-duo" cx="10" cy="10" r="5.25" />' +
            '<circle cx="10" cy="10" r="5.25" />' +
            '<path d="M10 2.5v2.25M10 15.25v2.25M2.5 10h2.25M15.25 10h2.25" />' +
            '<circle class="icon-dot" cx="10" cy="10" r="1.15" />',
        },
        V2: {
          key: 'resetV2',
          label: 'Viewfinder fit',
          svg:
            '<rect class="icon-duo" x="6" y="6" width="8" height="8" rx="1.6" />' +
            '<path d="M3.5 7.25V5.25a1.75 1.75 0 0 1 1.75-1.75h2M16.5 7.25V5.25a1.75 1.75 0 0 0-1.75-1.75h-2M3.5 12.75v2a1.75 1.75 0 0 0 1.75 1.75h2M16.5 12.75v2a1.75 1.75 0 0 1-1.75 1.75h-2" />' +
            '<circle cx="10" cy="10" r="2.2" />',
        },
        V3: {
          key: 'resetV3',
          label: 'Reset loop',
          svg:
            '<path d="M4.25 10a5.75 5.75 0 1 0 1.6-4L4 7.75" />' +
            '<path d="M4 4.25v3.5h3.5" />' +
            '<circle class="icon-dot" cx="10" cy="10" r="1.35" />',
        },
      },
    },
    compact: {
      key: 'iconGroupCompact',
      label: 'Icon-Only Toggle',
      targets: ['toggleGenomeToolbarDisplay'],
      options: {
        V1: {
          key: 'compactV1',
          label: '2×2 grid',
          svg:
            '<rect class="icon-duo" x="3.5" y="3.5" width="5.5" height="5.5" rx="1.15" />' +
            '<rect class="icon-duo" x="11" y="11" width="5.5" height="5.5" rx="1.15" />' +
            '<rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1.15" />' +
            '<rect x="11" y="3.5" width="5.5" height="5.5" rx="1.15" />' +
            '<rect x="3.5" y="11" width="5.5" height="5.5" rx="1.15" />' +
            '<rect x="11" y="11" width="5.5" height="5.5" rx="1.15" />',
        },
        V2: {
          key: 'compactV2',
          label: 'Label collapse',
          svg:
            '<rect class="icon-duo" x="3.25" y="4.25" width="5" height="5" rx="1.15" />' +
            '<rect x="3.25" y="4.25" width="5" height="5" rx="1.15" />' +
            '<rect x="3.25" y="11" width="5" height="5" rx="1.15" />' +
            '<path d="M10.75 6.75h6M10.75 13.5h4.25" />',
        },
        V3: {
          key: 'compactV3',
          label: 'Compact bar',
          svg:
            '<rect class="icon-duo" x="2.75" y="5.75" width="14.5" height="8.5" rx="2.4" />' +
            '<rect x="2.75" y="5.75" width="14.5" height="8.5" rx="2.4" />' +
            '<circle class="icon-dot" cx="6.5" cy="10" r="1.1" />' +
            '<circle class="icon-dot" cx="10" cy="10" r="1.1" />' +
            '<circle class="icon-dot" cx="13.5" cy="10" r="1.1" />',
        },
      },
    },
    editing: {
      key: 'iconGroupEditing',
      label: 'Sequence Editing',
      targets: ['actionsMenuBtn'],
      options: {
        V1: {
          key: 'editingV1',
          label: 'Frame + stylus',
          svg:
            '<path class="icon-duo" d="M14.35 3.35a1.56 1.56 0 0 1 2.2 2.2l-6.3 6.3-2.85.65.65-2.85 6.3-6.3Z" />' +
            '<path d="M10.25 4.25H5.5a2 2 0 0 0-2 2v8.25a2 2 0 0 0 2 2h8.25a2 2 0 0 0 2-2V9.75" />' +
            '<path d="M14.35 3.35a1.56 1.56 0 0 1 2.2 2.2l-6.3 6.3-2.85.65.65-2.85 6.3-6.3Z" />',
        },
        V2: {
          key: 'editingV2',
          label: 'Minimal stylus',
          svg:
            '<path class="icon-duo" d="M13.5 3.6a1.7 1.7 0 0 1 2.4 2.4L7.7 14.2 4 15.1l.9-3.7 8.6-7.8Z" />' +
            '<path d="M13.5 3.6a1.7 1.7 0 0 1 2.4 2.4L7.7 14.2 4 15.1l.9-3.7 8.6-7.8Z" />' +
            '<path d="M11.6 5.5 14 7.9M11.5 16.25h4.75" />',
        },
        V3: {
          key: 'editingV3',
          label: 'Sequence lines',
          svg:
            '<path class="icon-duo" d="M14.1 3.5a1.5 1.5 0 0 1 2.12 2.12l-5.6 5.6-2.55.58.58-2.55 5.45-5.75Z" />' +
            '<path d="M3.5 6h5.5M3.5 10h3.25M3.5 14h11.5" />' +
            '<path d="M14.1 3.5a1.5 1.5 0 0 1 2.12 2.12l-5.6 5.6-2.55.58.58-2.55 5.45-5.75Z" />',
        },
      },
    },
    tracks: {
      key: 'iconGroupTracks',
      label: 'Tracks',
      targets: ['toggleTracks'],
      options: {
        V1: {
          key: 'tracksV1',
          label: '3-layer stack',
          svg:
            '<path class="icon-duo" d="M10 3.5 3.25 6.85 10 10.2 16.75 6.85 10 3.5Z" />' +
            '<path d="M10 3.5 3.25 6.85 10 10.2 16.75 6.85 10 3.5Z" />' +
            '<path d="M3.25 10.15 10 13.5l6.75-3.35" />' +
            '<path d="M3.25 13.4 10 16.75l6.75-3.35" />',
        },
        V2: {
          key: 'tracksV2',
          label: 'Genome lanes',
          svg:
            '<rect class="icon-duo" x="3.25" y="3.75" width="7.25" height="3.25" rx="1.1" />' +
            '<rect x="3.25" y="3.75" width="7.25" height="3.25" rx="1.1" />' +
            '<path d="M13 5.4h3.75M3.25 10h2.75" />' +
            '<rect class="icon-duo" x="8.25" y="8.35" width="8.5" height="3.25" rx="1.1" />' +
            '<rect x="8.25" y="8.35" width="8.5" height="3.25" rx="1.1" />' +
            '<rect x="3.25" y="13" width="5.25" height="3.25" rx="1.1" />' +
            '<path d="M10.75 14.6h6" />',
        },
        V3: {
          key: 'tracksV3',
          label: 'Airy 2-layer',
          svg:
            '<path class="icon-duo" d="M10 4.25 3.25 8.15 10 12.05l6.75-3.9L10 4.25Z" />' +
            '<path d="M10 4.25 3.25 8.15 10 12.05l6.75-3.9L10 4.25Z" />' +
            '<path d="M3.25 11.85 10 15.75l6.75-3.9" />',
        },
      },
    },
    filters: {
      key: 'iconGroupFilters',
      label: 'Filter Features',
      targets: ['toggleFeatureFilters'],
      options: {
        V1: {
          key: 'filtersV1',
          label: 'Refined funnel',
          svg:
            '<path class="icon-duo" d="M3.6 4.25h12.8c.52 0 .8.6.46 1L11.5 10.5v4.35c0 .25-.14.48-.37.59l-1.95.98c-.34.17-.68-.08-.68-.45V10.5L3.14 5.25c-.34-.4-.06-1 .46-1Z" />' +
            '<path d="M3.6 4.25h12.8c.52 0 .8.6.46 1L11.5 10.5v4.35c0 .25-.14.48-.37.59l-1.95.98c-.34.17-.68-.08-.68-.45V10.5L3.14 5.25c-.34-.4-.06-1 .46-1Z" />',
        },
        V2: {
          key: 'filtersV2',
          label: '3-line filter',
          svg: '<path d="M3.5 5.5h13M6 10h8M8.5 14.5h3" />',
        },
        V3: {
          key: 'filtersV3',
          label: 'Compact funnel',
          svg:
            '<path class="icon-duo" d="M3.75 4.75h12.5l-4.6 5.5v4.65l-3.3 1.45v-6.1l-4.6-5.5Z" />' +
            '<path d="M3.75 4.75h12.5l-4.6 5.5v4.65l-3.3 1.45v-6.1l-4.6-5.5Z" />',
        },
      },
    },
    addFeature: {
      key: 'iconGroupAddFeature',
      label: 'Add Features',
      targets: ['addFeaturesBtn'],
      options: {
        V1: {
          key: 'addV1',
          label: 'Ring plus',
          svg:
            '<circle class="icon-duo" cx="10" cy="10" r="6.5" />' +
            '<circle cx="10" cy="10" r="6.5" />' +
            '<path d="M10 7v6M7 10h6" />',
        },
        V2: {
          key: 'addV2',
          label: 'Rounded square',
          svg:
            '<rect class="icon-duo" x="3.75" y="3.75" width="12.5" height="12.5" rx="3" />' +
            '<rect x="3.75" y="3.75" width="12.5" height="12.5" rx="3" />' +
            '<path d="M10 7v6M7 10h6" />',
        },
        V3: {
          key: 'addV3',
          label: 'Feature tag +',
          svg:
            '<path class="icon-duo" d="M3.5 6.4a1.9 1.9 0 0 1 1.9-1.9h6a1.9 1.9 0 0 1 1.48.7l3.2 3.9a1.4 1.4 0 0 1 0 1.8l-3.2 3.9a1.9 1.9 0 0 1-1.48.7h-6a1.9 1.9 0 0 1-1.9-1.9V6.4Z" />' +
            '<path d="M3.5 6.4a1.9 1.9 0 0 1 1.9-1.9h6a1.9 1.9 0 0 1 1.48.7l3.2 3.9a1.4 1.4 0 0 1 0 1.8l-3.2 3.9a1.9 1.9 0 0 1-1.48.7h-6a1.9 1.9 0 0 1-1.9-1.9V6.4Z" />' +
            '<path d="M8.6 7.75v4.5M6.35 10h4.5" />',
        },
      },
    },
    primers: {
      key: 'iconGroupPrimers',
      label: 'Primers',
      targets: ['primerTrackBtn', 'togglePrimerSequenceBtn', 'plasmidLegendPrimers'],
      options: {
        V1: {
          key: 'primersV1',
          label: 'Full arrow',
          svg:
            '<rect class="icon-duo" x="4.25" y="10.75" width="11.25" height="4" rx="1" />' +
            '<path d="M3.25 6.5h12.25M12.75 3.75 15.5 6.5l-2.75 2.75" />' +
            '<path d="M3.25 14.75h13.5" />' +
            '<path d="M5.25 11.25v3.5M8.25 11.25v3.5M11.25 11.25v3.5M14.25 11.25v3.5" />',
        },
        V2: {
          key: 'primersV2',
          label: "5'→3' half-arrow",
          svg:
            '<rect class="icon-duo" x="4" y="10.25" width="11.5" height="4.5" rx="1" />' +
            '<path d="M3.25 7.5h13.25l-3.25-3.25" />' +
            '<path d="M3.25 14.75h13.5" />' +
            '<path d="M5.25 10.75v4M8.25 10.75v4M11.25 10.75v4M14.25 10.75v4" />',
        },
        V3: {
          key: 'primersV3',
          label: 'PCR primer pair',
          svg:
            '<path d="M3.25 6.25h9.5l-2.5-2.5" />' +
            '<path d="M3.25 10h13.5" />' +
            '<path d="M16.75 13.75h-9.5l2.5 2.5" />',
        },
      },
    },
    highlights: {
      key: 'iconGroupHighlights',
      label: 'Highlights',
      targets: ['highlightsBtn'],
      options: {
        V1: {
          key: 'highlightsV1',
          label: 'Angled tip',
          svg:
            '<path class="icon-duo" d="M12.7 3.6 16.2 7.1 10 13.3 6.5 9.8 12.7 3.6Z" />' +
            '<path d="M12.7 3.6 16.2 7.1 10 13.3 6.5 9.8 12.7 3.6Z" />' +
            '<path d="M10.8 5.5 14.3 9" />' +
            '<path d="M6.5 9.8 4.65 13.1a.6.6 0 0 0 .52.9h2.25L10 13.3" />' +
            '<path d="M4.25 16.5h11.5" />',
        },
        V2: {
          key: 'highlightsV2',
          label: 'Glow band',
          svg:
            '<path class="icon-duo" d="M12.5 3.5 16 7 9.75 13.25 6.25 9.75 12.5 3.5Z" />' +
            '<rect class="icon-duo-accent" x="3.5" y="15" width="13" height="2.4" rx="1.2" />' +
            '<path d="M12.5 3.5 16 7 9.75 13.25 6.25 9.75 12.5 3.5Z" />' +
            '<path d="M6.25 9.75 4.6 12.85a.55.55 0 0 0 .48.82h2.15l2.52-.42" />',
        },
        V3: {
          key: 'highlightsV3',
          label: 'Chisel marker',
          svg:
            '<path class="icon-duo" d="M6.25 9.25h7.5v3.75a1.75 1.75 0 0 1-1.75 1.75H8a1.75 1.75 0 0 1-1.75-1.75V9.25Z" />' +
            '<path d="M7.75 9.25V5.75L12.25 4v5.25" />' +
            '<path d="M6.25 9.25h7.5v3.75a1.75 1.75 0 0 1-1.75 1.75H8a1.75 1.75 0 0 1-1.75-1.75V9.25Z" />' +
            '<path d="M4.25 16.75h11.5" />',
        },
      },
    },
    plasmid: {
      key: 'iconGroupPlasmid',
      label: 'Plasmid View',
      targets: ['plasmidModeBtn'],
      wide: true,
      options: {
        V1: {
          key: 'plasmidV1',
          label: 'Ring + outer arcs',
          svg:
            '<circle class="icon-duo" cx="10" cy="10" r="4.25" />' +
            '<circle cx="10" cy="10" r="4.25" />' +
            '<path d="M11.42 3.3a6.85 6.85 0 0 1 5.28 8.12" />' +
            '<path d="M7.88 16.52a6.85 6.85 0 0 1-4.58-7.94" />',
        },
        V2: {
          key: 'plasmidV2',
          label: 'Cut-site ticks',
          svg:
            '<circle class="icon-duo" cx="10" cy="10" r="5.2" />' +
            '<circle cx="10" cy="10" r="5.2" />' +
            '<path d="M10 2.8v3.2M13.5 12l2.7 1.6M6.5 12l-2.7 1.6" />',
        },
        V3: {
          key: 'plasmidV3',
          label: 'Weighted gene arcs',
          svg:
            '<circle class="icon-duo" cx="10" cy="10" r="5.75" />' +
            '<circle class="icon-ring-subtle" cx="10" cy="10" r="5.75" />' +
            '<path class="icon-arc-emphasis" d="M11.5 4.45a5.75 5.75 0 0 1 4.05 7.04" />' +
            '<path class="icon-arc-emphasis" d="M7.57 15.21a5.75 5.75 0 0 1-3.12-6.7" />',
        },
        V4: {
          key: 'plasmidV4',
          label: 'Double ring',
          svg:
            '<circle class="icon-duo" cx="10" cy="10" r="6.4" />' +
            '<circle cx="10" cy="10" r="6.4" />' +
            '<circle cx="10" cy="10" r="3.6" />' +
            '<path d="M10 2.3v2.5M10 15.2v2.5" />',
        },
      },
    },
    cli: {
      key: 'iconGroupCli',
      label: 'Command line',
      targets: ['cliConsoleBtn'],
      options: {
        V1: {
          key: 'cliV1',
          label: 'Terminal frame',
          svg:
            '<rect class="icon-duo" x="3" y="4.25" width="14" height="11.5" rx="2.2" />' +
            '<rect x="3" y="4.25" width="14" height="11.5" rx="2.2" />' +
            '<path d="M6.25 8.25 8.75 10.25 6.25 12.25M10.5 12.25h3.25" />',
        },
        V2: {
          key: 'cliV2',
          label: 'Frameless >_',
          svg: '<path d="M4.25 6.25 8.75 10 4.25 13.75M10.25 14h5.5" />',
        },
        V3: {
          key: 'cliV3',
          label: 'Titlebar window',
          svg:
            '<rect class="icon-duo" x="3" y="3.75" width="14" height="12.5" rx="2.2" />' +
            '<rect x="3" y="3.75" width="14" height="12.5" rx="2.2" />' +
            '<path d="M3 7.25h14M6.25 10.25 8.5 12 6.25 13.75M10.5 13.75h3" />',
        },
      },
    },
  };

  static ICON_PRESETS = {
    sf: {
      id: 'sf',
      key: 'iconPresetSf',
      descKey: 'iconPresetSfDesc',
      label: 'Apple SF Soft Duotone',
      description: '1.6px crisp stroke, 12% soft fill, half-arrow primers, weighted plasmid arcs',
      stroke: 1.6,
      duotone: 0.12,
      variants: {
        layouts: 'V1',
        navEnds: 'V2',
        resetZoom: 'V2',
        compact: 'V1',
        editing: 'V1',
        tracks: 'V3',
        filters: 'V1',
        addFeature: 'V1',
        primers: 'V2',
        highlights: 'V2',
        plasmid: 'V3',
        cli: 'V1',
      },
    },
    precision: {
      id: 'precision',
      key: 'iconPresetPrecision',
      descKey: 'iconPresetPrecisionDesc',
      label: 'Precision Line',
      description: '1.45px pure monochrome stroke with balanced rounded geometry',
      stroke: 1.45,
      duotone: 0,
      variants: {
        layouts: 'V1',
        navEnds: 'V1',
        resetZoom: 'V1',
        compact: 'V1',
        editing: 'V1',
        tracks: 'V1',
        filters: 'V1',
        addFeature: 'V1',
        primers: 'V1',
        highlights: 'V1',
        plasmid: 'V1',
        cli: 'V1',
      },
    },
    linear: {
      id: 'linear',
      key: 'iconPresetLinear',
      descKey: 'iconPresetLinearDesc',
      label: 'Linear Minimal',
      description: '1.45px airy linework, 3-line filter, frameless CLI, single-arrow navigation',
      stroke: 1.45,
      duotone: 0,
      variants: {
        layouts: 'V2',
        navEnds: 'V2',
        resetZoom: 'V2',
        compact: 'V2',
        editing: 'V2',
        tracks: 'V3',
        filters: 'V2',
        addFeature: 'V2',
        primers: 'V2',
        highlights: 'V1',
        plasmid: 'V4',
        cli: 'V2',
      },
    },
    bio: {
      id: 'bio',
      key: 'iconPresetBio',
      descKey: 'iconPresetBioDesc',
      label: 'Molecular Bio',
      description: '1.6px soft duotone, genome track lanes, feature tag +, enzyme-cut plasmid',
      stroke: 1.6,
      duotone: 0.12,
      variants: {
        layouts: 'V3',
        navEnds: 'V3',
        resetZoom: 'V3',
        compact: 'V2',
        editing: 'V3',
        tracks: 'V2',
        filters: 'V3',
        addFeature: 'V3',
        primers: 'V2',
        highlights: 'V3',
        plasmid: 'V2',
        cli: 'V3',
      },
    },
  };

  static DEFAULT_ICON_PRESET = 'sf';

  static normalizeIconStyle(raw) {
    const fallback = GenomeToolbar.ICON_PRESETS[GenomeToolbar.DEFAULT_ICON_PRESET];
    const input = raw && typeof raw === 'object' ? raw : {};
    const presetBase =
      typeof input.preset === 'string' && Object.hasOwn(GenomeToolbar.ICON_PRESETS, input.preset)
        ? GenomeToolbar.ICON_PRESETS[input.preset]
        : fallback;

    const validStrokes = GenomeToolbar.ICON_STROKES.map(item => item.value);
    const validDuotones = GenomeToolbar.ICON_DUOTONES.map(item => item.value);
    const rawStroke = Number(input.stroke);
    const rawDuotone = Number(input.duotone);
    const stroke = validStrokes.includes(rawStroke) ? rawStroke : presetBase.stroke;
    const duotone = validDuotones.includes(rawDuotone) ? rawDuotone : presetBase.duotone;

    const rawVariants = input.variants && typeof input.variants === 'object' ? input.variants : {};
    const variants = {};
    for (const [group, def] of Object.entries(GenomeToolbar.ICON_VARIANTS)) {
      const candidate = rawVariants[group];
      variants[group] =
        typeof candidate === 'string' && Object.hasOwn(def.options, candidate) ? candidate : presetBase.variants[group];
    }

    const matchedPreset =
      Object.values(GenomeToolbar.ICON_PRESETS).find(
        preset =>
          preset.stroke === stroke &&
          preset.duotone === duotone &&
          Object.keys(preset.variants).every(group => preset.variants[group] === variants[group])
      )?.id || null;

    const bannerLogo = input.bannerLogo === 'match' ? 'match' : 'original';
    const style = { preset: matchedPreset, stroke, duotone, variants, bannerLogo };
    if (!matchedPreset && Object.hasOwn(GenomeToolbar.ICON_PRESETS, input.family)) style.family = input.family;
    return style;
  }

  constructor(manager) {
    this.manager = manager;
    this.bar = document.getElementById('genomeToolbar');
    this.list = document.getElementById('toolbarControls');
    this.spacing = document.getElementById('toolbarSpacing');
    this.iconPanel = document.getElementById('appIconStylePanel');
    this.logoButtons = document.querySelectorAll('#icons-tab [data-banner-logo]');
    this.logoButtons.forEach(button => {
      button.onclick = () => this.updateIconStyle({ bannerLogo: button.dataset.bannerLogo });
    });
    document.getElementById('customizeGenomeToolbar').onclick = () => window.settingsCenter.open('general.toolbar');
    document.getElementById('toolbarTracks').onclick = () => window.settingsCenter.open('view.tracks');
    document.getElementById('toolbarSearch').onclick = () => document.getElementById('advancedSearchBtn').click();
    this.spacing.onchange = () => this.save({ spacing: this.spacing.value });
    document.querySelectorAll('#toolbar-tab [data-layout]').forEach(button => {
      button.onclick = () => this.applyPreset(button.dataset.layout);
    });
  }

  applyPreset(preset) {
    if (preset === 'reset') {
      this.manager.setGenomeToolbarIconsOnly(false);
      this.save({}, true);
      return true;
    }
    if (preset === 'all') {
      this.save({ hidden: [] });
      return true;
    }
    const visible = GenomeToolbar.presets[preset];
    if (!visible) return false;
    this.save({ hidden: this.layout.order.filter(key => !visible.includes(key)) });
    return true;
  }

  applyIconPreset(presetId) {
    const preset = GenomeToolbar.ICON_PRESETS[presetId];
    if (!preset) return false;
    const { bannerLogo } = this.iconStyle;
    this.manager.updateSetting('iconStyle', GenomeToolbar.normalizeIconStyle({ preset: preset.id, bannerLogo }));
    this.apply();
    return true;
  }

  updateIconStyle(patch) {
    const current = this.iconStyle;
    const next = GenomeToolbar.normalizeIconStyle({
      family: current.preset || current.family,
      bannerLogo: patch.bannerLogo ?? current.bannerLogo,
      stroke: patch.stroke ?? current.stroke,
      duotone: patch.duotone ?? current.duotone,
      variants: { ...current.variants, ...(patch.variants || {}) },
    });
    this.manager.updateSetting('iconStyle', next);
    this.apply();
    return next;
  }

  // Imported settings may predate a control or include obsolete or duplicated names.
  get layout() {
    const raw = this.manager.settings.genomeToolbarLayout || {};
    const keys = Object.keys(GenomeToolbar.controls);
    const known = items => items.filter(key => keys.includes(key));
    const order = [...new Set([...known(Array.isArray(raw.order) ? raw.order : []), ...keys])];
    const hidden = known(Array.isArray(raw.hidden) ? raw.hidden : ['search', 'trackSettings']);
    const spacing = ['compact', 'roomy'].includes(raw.spacing) ? raw.spacing : 'normal';
    return { order, hidden, spacing };
  }

  get iconStyle() {
    const { iconStyle, genomeToolbarLayout } = this.manager.settings;
    return GenomeToolbar.normalizeIconStyle(iconStyle ?? genomeToolbarLayout?.iconStyle);
  }

  save(changes, reset = false) {
    // Preserve pre-Icons preferences before replacing the old combined layout.
    if (!this.manager.settings.iconStyle && this.manager.settings.genomeToolbarLayout?.iconStyle) {
      this.manager.updateSetting('iconStyle', this.iconStyle);
    }
    this.manager.updateSetting('genomeToolbarLayout', reset ? {} : { ...this.layout, ...changes });
    this.apply();
  }

  applyIconStyle(publish) {
    const resolved = this.iconStyle;
    if (publish) window.AppIcons?.publish(resolved);
    document.getElementById('bannerLogo')?.classList.toggle('app-logo-original', resolved.bannerLogo === 'original');
    this.logoButtons.forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.bannerLogo === resolved.bannerLogo));
    });
    const setSvgMarkup = (buttonId, inner) => {
      const svg = document.querySelector(`#${buttonId} > svg.genome-toolbar-icon`);
      if (svg && inner) {
        svg.innerHTML = inner;
      }
    };

    for (const [group, def] of Object.entries(GenomeToolbar.ICON_VARIANTS)) {
      const variant = def.options[resolved.variants[group]];
      if (!variant) continue;
      if (Array.isArray(def.targets)) {
        for (const id of def.targets) setSvgMarkup(id, variant.svg);
      } else {
        for (const [part, ids] of Object.entries(def.targets)) {
          for (const id of ids) setSvgMarkup(id, variant[part]);
        }
      }
    }
  }

  apply(publish = true) {
    const { order, hidden, spacing } = this.layout;
    this.bar.dataset.spacing = spacing;
    const sections = new Map([...this.bar.children].map(section => [section.dataset.control, section]));
    let anchor = this.bar.querySelector('.toolbar-customize');
    for (const key of order.reverse()) {
      const section = sections.get(key);
      if (!section) continue;
      section.hidden = hidden.includes(key);
      if (section.nextElementSibling !== anchor) this.bar.insertBefore(section, anchor);
      anchor = section;
    }
    this.applyIconStyle(publish);
    this.render();
  }

  renderIconStylePanel(t, iconStyle) {
    if (!this.iconPanel) return;
    const existingDetails = this.iconPanel.querySelector('details.toolbar-icon-variants-disclosure');
    const wasDetailsOpen = existingDetails?.open === true;
    const activeEl = document.activeElement;
    const focusSelector =
      activeEl && this.iconPanel.contains(activeEl)
        ? activeEl.dataset.iconPreset
          ? `[data-icon-preset="${activeEl.dataset.iconPreset}"]`
          : activeEl.dataset.iconStroke
            ? `[data-icon-stroke="${activeEl.dataset.iconStroke}"]`
            : activeEl.dataset.iconDuotone
              ? `[data-icon-duotone="${activeEl.dataset.iconDuotone}"]`
              : activeEl.dataset.iconGroup && activeEl.dataset.iconVariant
                ? `[data-icon-group="${activeEl.dataset.iconGroup}"][data-icon-variant="${activeEl.dataset.iconVariant}"]`
                : null
        : null;

    const svg = (inner, extraClass = '') =>
      `<svg class="genome-toolbar-icon ${extraClass}" viewBox="0 0 20 20" aria-hidden="true">${inner}</svg>`;

    const presetGrid = document.createElement('div');
    presetGrid.className = 'toolbar-icon-preset-grid';
    presetGrid.setAttribute('role', 'group');
    presetGrid.setAttribute('aria-label', t('iconPresetsLabel', 'Icon style presets'));

    for (const preset of Object.values(GenomeToolbar.ICON_PRESETS)) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'toolbar-icon-preset-card';
      card.dataset.iconPreset = preset.id;
      card.setAttribute('aria-pressed', String(iconStyle.preset === preset.id));

      const previewStrip = [
        GenomeToolbar.ICON_VARIANTS.layouts.options[preset.variants.layouts].genesRight,
        GenomeToolbar.ICON_VARIANTS.navEnds.options[preset.variants.navEnds].start,
        GenomeToolbar.ICON_VARIANTS.resetZoom.options[preset.variants.resetZoom].svg,
        GenomeToolbar.ICON_VARIANTS.tracks.options[preset.variants.tracks].svg,
        GenomeToolbar.ICON_VARIANTS.primers.options[preset.variants.primers].svg,
        GenomeToolbar.ICON_VARIANTS.highlights.options[preset.variants.highlights].svg,
        GenomeToolbar.ICON_VARIANTS.plasmid.options[preset.variants.plasmid].svg,
        GenomeToolbar.ICON_VARIANTS.cli.options[preset.variants.cli].svg,
      ]
        .map(markup => svg(markup))
        .join('');

      const title = document.createElement('span');
      title.className = 'toolbar-icon-preset-title';
      title.textContent = t(preset.key, preset.label);

      const desc = document.createElement('span');
      desc.className = 'toolbar-icon-preset-desc';
      desc.textContent = t(preset.descKey, preset.description);

      const preview = document.createElement('span');
      preview.className = 'toolbar-icon-preset-preview';
      preview.style.setProperty('--app-icon-stroke', String(preset.stroke));
      preview.style.setProperty('--app-icon-duotone', String(preset.duotone));
      preview.innerHTML = (window.AppIcons?.preview(preset) || '') + previewStrip;

      card.append(title, preview, desc);
      card.onclick = () => this.applyIconPreset(preset.id);
      presetGrid.append(card);
    }

    const controlsRow = document.createElement('div');
    controlsRow.className = 'toolbar-icon-tuning-row';

    const buildSegmented = (labelText, items, activeValue, dataAttr, onSelect) => {
      const groupWrap = document.createElement('div');
      groupWrap.className = 'toolbar-icon-tuning-group';
      const label = document.createElement('span');
      label.className = 'toolbar-icon-tuning-label';
      label.textContent = labelText;

      const segmented = document.createElement('div');
      segmented.className = 'toolbar-icon-segmented';
      segmented.setAttribute('role', 'group');
      segmented.setAttribute('aria-label', labelText);

      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toolbar-icon-seg-btn';
        btn.dataset[dataAttr] = String(item.value);
        btn.setAttribute('aria-pressed', String(activeValue === item.value));
        btn.textContent = t(item.key, item.label);
        btn.onclick = () => onSelect(item.value);
        segmented.append(btn);
      }

      groupWrap.append(label, segmented);
      return groupWrap;
    };

    controlsRow.append(
      buildSegmented(
        t('iconStrokeLabel', 'Stroke weight'),
        GenomeToolbar.ICON_STROKES,
        iconStyle.stroke,
        'iconStroke',
        stroke => this.updateIconStyle({ stroke })
      ),
      buildSegmented(
        t('iconFillLabel', 'Surface depth'),
        GenomeToolbar.ICON_DUOTONES,
        iconStyle.duotone,
        'iconDuotone',
        duotone => this.updateIconStyle({ duotone })
      )
    );

    const disclosure = document.createElement('details');
    disclosure.className = 'toolbar-icon-variants-disclosure';
    if (wasDetailsOpen) disclosure.open = true;

    const summary = document.createElement('summary');
    summary.className = 'toolbar-icon-variants-summary';
    summary.textContent = t('iconVariantsToggle', 'Customize toolbar icons (12)');
    disclosure.append(summary);

    const variantGrid = document.createElement('div');
    variantGrid.className = 'toolbar-icon-variant-grid';

    for (const [groupKey, def] of Object.entries(GenomeToolbar.ICON_VARIANTS)) {
      const card = document.createElement('div');
      card.className = 'toolbar-icon-variant-card' + (def.wide ? ' is-wide' : '');

      const head = document.createElement('div');
      head.className = 'toolbar-icon-variant-title';
      head.textContent = t(def.key, def.label);

      const optionsRow = document.createElement('div');
      optionsRow.className = 'toolbar-icon-variant-options';
      optionsRow.style.setProperty('--variant-cols', String(Object.keys(def.options).length));

      for (const [code, opt] of Object.entries(def.options)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toolbar-icon-variant-btn';
        btn.dataset.iconGroup = groupKey;
        btn.dataset.iconVariant = code;
        btn.setAttribute('aria-pressed', String(iconStyle.variants[groupKey] === code));

        const glyphs = document.createElement('span');
        glyphs.className = 'toolbar-icon-variant-glyphs';
        glyphs.innerHTML = opt.svg
          ? svg(opt.svg)
          : Object.keys(def.targets)
              .map(part => svg(opt[part]))
              .join('');

        const caption = document.createElement('span');
        caption.className = 'toolbar-icon-variant-label';
        caption.textContent = t(opt.key, opt.label);

        btn.append(glyphs, caption);
        btn.onclick = () => this.updateIconStyle({ variants: { [groupKey]: code } });
        optionsRow.append(btn);
      }

      card.append(head, optionsRow);
      variantGrid.append(card);
    }

    disclosure.append(variantGrid);
    this.iconPanel.replaceChildren(presetGrid, controlsRow, disclosure);

    if (focusSelector) {
      this.iconPanel.querySelector(focusSelector)?.focus();
    }
  }

  render() {
    const { order, hidden, spacing } = this.layout;
    this.spacing.value = spacing;
    const t = (key, defaultValue, name) =>
      window.i18nManager?.t('settings:toolbar.' + key, { defaultValue, name }) || defaultValue;
    for (const button of document.querySelectorAll('#toolbar-tab [data-layout]:not([data-layout="reset"])')) {
      const preset = GenomeToolbar.presets[button.dataset.layout] || order;
      const active = order.every(key => preset.includes(key) === !hidden.includes(key));
      button.setAttribute('aria-pressed', String(active));
    }
    this.renderIconStylePanel(t, this.iconStyle);
    this.list.replaceChildren();
    order.forEach((key, index) => {
      const name = t(key, GenomeToolbar.controls[key]);
      const row = document.createElement('div');
      row.className = 'toolbar-control-row';
      row.dataset.key = key;
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !hidden.includes(key);
      checkbox.onchange = () => {
        this.save({ hidden: checkbox.checked ? hidden.filter(item => item !== key) : [...hidden, key] });
        this.list.querySelector('[data-key="' + key + '"] input').focus();
      };
      // Mirror the actual control, including inline SVGs, even for hidden sections.
      const source = this.bar.querySelector(`[data-control="${key}"] > button > :is(i, svg)`);
      const icon = source?.cloneNode(true) || document.createElement('i');
      if (!source) {
        const fallback = { sidebar: 'columns', chromosome: 'dna', chat: 'robot' };
        icon.className = 'fas fa-' + (fallback[key] || 'circle');
      }
      icon.setAttribute('aria-hidden', 'true');
      label.append(checkbox, icon, name);
      row.append(label);
      for (const direction of ['up', 'down']) {
        const target = index + (direction === 'up' ? -1 : 1);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm';
        button.dataset.move = direction;
        button.disabled = !order[target];
        button.title = t(direction, 'Move ' + name + ' ' + direction, name);
        button.setAttribute('aria-label', button.title);
        button.innerHTML = '<i aria-hidden="true" class="fas fa-arrow-' + direction + '"></i>';
        button.onclick = () => {
          [order[index], order[target]] = [order[target], order[index]];
          this.save({ order });
          const moved = this.list.querySelector('[data-key="' + key + '"]');
          (
            moved.querySelector('[data-move="' + direction + '"]:enabled') || moved.querySelector('button:enabled')
          ).focus();
        };
        row.append(button);
      }
      this.list.append(row);
    });
  }
}

window.GenomeToolbar = GenomeToolbar;
