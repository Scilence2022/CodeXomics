# Forest Sage Theme (Data-Only UI Theme Plugin)

This example demonstrates a **declarative, data-only UI theme plugin** (`"execution": "data"`) for CodeXomics. It requires no JavaScript execution and zero runtime permissions—only validated CSS custom properties declared in `plugin.json`.

## Included Themes

1. **Forest Sage** (`plugin:forest-sage-theme:forest-sage`) — Deep botanical pine header with warm parchment surfaces and high-contrast sage controls.
2. **Bamboo Mist** (`plugin:forest-sage-theme:bamboo-mist`) — Light pale-sage header with dark pine chrome typography, showing how `--chrome-text`, `--chrome-control`, `--titlebar-bg`, and `--welcome-dropzone-*` variables customize component surfaces safely.

## Validate, Preview, and Pack

```bash
node scripts/plugin-preset.js validate examples/plugins/forest-sage-theme
node scripts/plugin-preset.js preview examples/plugins/forest-sage-theme
node scripts/plugin-preset.js pack examples/plugins/forest-sage-theme /tmp/forest-sage-theme-1.0.0.zip
```

## Install in CodeXomics

1. Open **Plugin Center** and install the packed `.zip` archive (or import the plugin).
2. Open **Settings → Appearance**.
3. Select **Forest Sage** or **Bamboo Mist** (marked with the **Plugin** badge).
4. The theme automatically synchronizes across all CodeXomics windows (Workspace Host, Workspace Chat, viewers, and dialogs).
