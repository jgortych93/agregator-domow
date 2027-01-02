#!/bin/sh
# Buduje „Agregator domów.app” do uruchamiania wersji webowej.
# Użycie: scripts/build-app.sh [katalog docelowy, domyślnie katalog projektu]
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
app="${1:-$root}/Agregator domów.app"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

swift "$root/scripts/macos/icon.swift" "$tmp/icon.png"
mkdir "$tmp/icon.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s "$tmp/icon.png" --out "$tmp/icon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$tmp/icon.png" --out "$tmp/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$tmp/icon.iconset" -o "$tmp/icon.icns"

# osacompile czyta polskie znaki poprawnie tylko z UTF-16
sed -e "s|__PROJECT__|$root|g" -e "s|__DATA__|${DATA_DIR:-$root/data}|g" -e "s|__PORT__|${PORT:-8787}|g" \
  "$root/scripts/macos/launcher.applescript" | iconv -f UTF-8 -t UTF-16 > "$tmp/launcher.applescript"
rm -rf "$app"
# -s: aplikacja zostaje w Docku, dopóki jej nie zamkniesz
osacompile -s -o "$app" "$tmp/launcher.applescript"

# własna ikona zamiast domyślnej ikony skryptu
cp "$tmp/icon.icns" "$app/Contents/Resources/applet.icns"
rm -f "$app/Contents/Resources/Assets.car"
plutil -remove CFBundleIconName "$app/Contents/Info.plist" 2>/dev/null || true
plutil -replace CFBundleIdentifier -string pl.agregatordomow.launcher "$app/Contents/Info.plist"
codesign --force --sign - "$app"
echo "Gotowe: $app"
