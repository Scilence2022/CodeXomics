#!/usr/bin/env bash
#
# Regenerate every CodeXomics application icon from one source artwork.
#
#   npm run icons:build
#
# Source:  build/assets/source/app-icon-artwork.png  (1024x1024)
# Outputs:
#   build/icon.icns                macOS app, DMG (Apple icon grid: 824px body + shadow)
#   build/icon.ico                 Windows app and installer (16-256px)
#   build/icons/<N>x<N>.png        Linux icon set, file-association icons
#   assets/icon.png                runtime BrowserWindow icon (512px)
#   assets/favicon.ico             16/32/48px ICO
#   docs/assets/logo.png           MkDocs logo, landing pages, og:image (512px)
#   docs/assets/favicon.png        site favicon (64px)
#   docs/assets/apple-touch-icon.png  iOS home-screen icon (180px, opaque)
#
# Requires ImageMagick 7 (`magick`) and Node.js (packs the .icns). PNGs are
# recompressed with `zopflipng` when it is installed.

set -euo pipefail

cd "$(dirname "$0")/.."

SRC="build/assets/source/app-icon-artwork.png"

if ! command -v magick >/dev/null 2>&1; then
  echo "error: ImageMagick 7 is required (brew install imagemagick)" >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "error: Node.js is required to pack build/icon.icns" >&2
  exit 1
fi
if [ ! -f "$SRC" ]; then
  echo "error: source artwork not found: $SRC" >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Strip timestamps and metadata so regenerated files are byte-stable; always
# write 8-bit RGBA, which is what .icns and .ico entries expect.
PNG_OPTS=(-strip -define png:exclude-chunks=date,time -define png:compression-level=9
          -define png:color-type=6 -depth 8)

# Corner radius ratio of the macOS app icon shape (185/824).
RADIUS_RATIO="0.2245"

HAVE_ZOPFLI=0
command -v zopflipng >/dev/null 2>&1 && HAVE_ZOPFLI=1

# 1. Clean artwork: opaque white background, flatten the near-white noise the
#    original raster carries (the faint inner square, JPEG-like speckle).
magick "$SRC" -resize 1024x1024 -background white -alpha remove -alpha off \
  -channel RGB -white-threshold 97% +channel "$TMP/art.png"

# 2. Full-bleed rounded tile: Windows, Linux and window icons, docs.
R=$(awk "BEGIN { printf \"%d\", 1024 * $RADIUS_RATIO }")
magick "$TMP/art.png" \
  \( -size 1024x1024 xc:none -fill white -draw "roundrectangle 0,0 1023,1023 $R,$R" \) \
  -compose CopyOpacity -composite "$TMP/tile.png"

# 3. macOS tile on the Apple icon grid: 824px body centred on a 1024px canvas,
#    with a soft drop shadow, so the Dock shows it at the same size as other apps.
R=$(awk "BEGIN { printf \"%d\", 824 * $RADIUS_RATIO }")
magick "$TMP/art.png" -filter Lanczos -resize 824x824 \
  \( -size 824x824 xc:none -fill white -draw "roundrectangle 0,0 823,823 $R,$R" \) \
  -compose CopyOpacity -composite \
  -compose Over -background none -gravity center -extent 1024x1024 "$TMP/body.png"
magick -size 1024x1024 xc:black \
  \( "$TMP/body.png" -alpha extract -blur 0x12 -roll +0+10 -evaluate multiply 0.30 \) \
  -alpha off -compose CopyOpacity -composite \
  "$TMP/body.png" -compose Over -composite "$TMP/mac.png"

resize() { # <input> <size> <output>
  magick "$1" -filter Lanczos -resize "$2x$2" "${PNG_OPTS[@]}" "$3"
  if [ "$HAVE_ZOPFLI" = 1 ]; then zopflipng -y --keepcolortype "$3" "$3" >/dev/null; fi
}

# macOS .icns. Packed directly from PNG entries: iconutil re-encodes them and
# produces a much larger file.
ICNS_ARGS=()
for entry in icp4:16 icp5:32 ic11:32 ic12:64 ic07:128 ic13:256 ic08:256 ic14:512 ic09:512 ic10:1024; do
  type="${entry%%:*}"; s="${entry##*:}"
  f="$TMP/icns-$s.png"
  [ -f "$f" ] || resize "$TMP/mac.png" "$s" "$f"
  ICNS_ARGS+=("$type" "$f")
done
node -e '
  const fs = require("fs");
  const [out, ...args] = process.argv.slice(1);
  const parts = [];
  for (let i = 0; i < args.length; i += 2) {
    const data = fs.readFileSync(args[i + 1]);
    const head = Buffer.alloc(8);
    head.write(args[i], 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    parts.push(head, data);
  }
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(out, Buffer.concat([head, body]));
' build/icon.icns "${ICNS_ARGS[@]}"
echo "wrote build/icon.icns"

# Windows .ico and the general-purpose favicon.ico (32-bit entries)
ICO_FRAMES=()
for s in 16 24 32 48 64 128 256; do
  magick "$TMP/tile.png" -filter Lanczos -resize "${s}x${s}" "${PNG_OPTS[@]}" "$TMP/ico-$s.png"
  ICO_FRAMES+=("$TMP/ico-$s.png")
done
magick "${ICO_FRAMES[@]}" -type TrueColorAlpha build/icon.ico
magick "$TMP/ico-16.png" "$TMP/ico-32.png" "$TMP/ico-48.png" -type TrueColorAlpha assets/favicon.ico
echo "wrote build/icon.ico, assets/favicon.ico"

# Linux icon set
mkdir -p build/icons
for s in 16 32 48 64 128 256 512; do
  resize "$TMP/tile.png" "$s" "build/icons/${s}x${s}.png"
done
echo "wrote build/icons/*.png"

# Runtime window icon and documentation site
resize "$TMP/tile.png" 512 assets/icon.png
resize "$TMP/tile.png" 512 docs/assets/logo.png
resize "$TMP/tile.png" 64 docs/assets/favicon.png
# iOS applies its own mask, so the touch icon must be opaque and square.
resize "$TMP/art.png" 180 docs/assets/apple-touch-icon.png
echo "wrote assets/icon.png, docs/assets/{logo,favicon,apple-touch-icon}.png"
