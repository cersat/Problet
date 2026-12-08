#!/usr/bin/env bash
# Веб-установщик Problet в виде AppImage: маленький файл, который скачивает настоящий браузер и заменяет собой (см. installers/Problet-web-linux.sh).
# Собирается для архитектуры той машины, на которой запущен:
#   tools/web-appimage.sh <папка для результата>
# Результат: Problet-<версия>-linux-x86_64-web.AppImage или Problet-<версия>-linux-arm64-web.AppImage
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mkdir -p "${1:?Нужна папка для результата}" && cd "$1" && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
case "$(uname -m)" in
	x86_64) TOOL=x86_64 NAME=x86_64 ;;
	aarch64 | arm64) TOOL=aarch64 NAME=arm64 ;;
	*) echo "Сборка веб-установщика возможна только на x86_64 и arm64, а здесь $(uname -m)" >&2; exit 1 ;;
esac

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
APP="$WORK/AppDir"
mkdir -p "$APP"
cp "$ROOT/installers/Problet-web-linux.sh" "$APP/AppRun"
chmod +x "$APP/AppRun"
cp "$ROOT/icon.png" "$APP/problet.png"
cp "$ROOT/icon.png" "$APP/.DirIcon"
cat > "$APP/problet-web.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=Problet
Comment=Скачивает и запускает Problet
Exec=AppRun
Icon=problet
Categories=Network;WebBrowser;
Terminal=false
EOF

TOOLFILE="$WORK/appimagetool"
curl -fsSL -o "$TOOLFILE" "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-$TOOL.AppImage"
chmod +x "$TOOLFILE"
FILE="$OUT/Problet-$VERSION-linux-$NAME-web.AppImage"
# --appimage-extract-and-run: на сборочных машинах может не быть FUSE
ARCH="$TOOL" "$TOOLFILE" --appimage-extract-and-run --no-appstream "$APP" "$FILE"
chmod +x "$FILE"
echo "$FILE"
