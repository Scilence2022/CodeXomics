# DMG Assets Setup Instructions

## Generated Files

- `dmg-background-template.html` - Template for DMG background

## Manual Steps Required

### 1. Create Icons

Every application icon (`build/icon.icns`, `build/icon.ico`, `build/icons/*.png`,
`assets/icon.png` and the documentation site icons) is generated from
`build/assets/source/app-icon-artwork.png`:

```bash
npm run icons:build   # requires ImageMagick 7 and Node.js
```

The macOS icon follows the Apple icon grid (824px body with a soft shadow on a
1024px canvas), so the Dock shows it at the same size as other applications.

### 2. Create DMG Background

1. Open `build/dmg-background-template.html` in a browser
2. Set browser window to exactly 660x420 pixels
3. Take a screenshot and save as `build/dmg-background.png`

### 3. Alternative: Use Figma/Design Tool

Create a 660x420 background with:

- Gradient background (brand colors)
- App name and version
- "Drag to Applications" instruction
- Subtle branding elements

## Build Command

After creating the assets:

```bash
npm run build:mac
```

## DMG Configuration

The package.json has been updated with:

- Larger window size (660x420)
- Better icon positioning
- Background image support
- Improved title and naming
