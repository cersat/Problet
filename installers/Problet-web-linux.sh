#!/usr/bin/env bash
# Веб-установщик Problet для Linux. Маленький файл, который скачивает настоящий браузер и становится им:
# сам файл заменяется на Problet.AppImage (с индикатором загрузки), после чего браузер запускается.
# Тот же скрипт лежит внутри веб-установщика Problet-<версия>-linux-<архитектура>-web.AppImage (его собирает tools/web-appimage.sh).
#   Problet-web-linux.sh [stable|beta]    — stable по умолчанию; если в имени файла есть «beta» (так сайт называет файл из потока beta), то beta
# Файл с настоящим браузером ищется на сайте Problet; beta при недоступности сайта берётся прямо с GitHub.
set -e

# SELF — сам файл: у AppImage это переменная APPIMAGE (внутри образа $0 указывает в смонтированную папку)
SELF="${APPIMAGE:-$(readlink -f "$0")}"
DEFAULT=stable
case "$(basename "$SELF")" in *beta*) DEFAULT=beta ;; esac
CHANNEL="${1:-$DEFAULT}"
case "$CHANNEL" in stable | beta) ;; *)
	echo "Поток: stable или beta" >&2
	exit 2
	;; esac
SITE="${PROBLET_SITE:-https://problet.dar-site.uk}/download/$CHANNEL"
DIR="$(dirname "$SELF")"
TARGET="$DIR/Problet.AppImage"
TMP="$(mktemp "$DIR/.Problet-download.XXXXXX")"
trap 'rm -f "$TMP"' EXIT

# Название архитектуры в имени файла: Problet-9.4.6-linux-x86_64.AppImage или ...-linux-arm64.AppImage
case "$(uname -m)" in
	x86_64) ARCH="x86_64" ;;
	aarch64 | arm64) ARCH="arm64" ;;
	*)
		echo "Сборки Problet для Linux есть только для x86_64 и arm64, а здесь $(uname -m)" >&2
		exit 1
		;;
esac
command -v curl >/dev/null || { echo "Нужна программа curl" >&2; exit 1; }

# Список файлов потока: {"version": "...", "files": [{"name": "..."}]}
NAME="$(curl -fsSL "$SITE" 2>/dev/null | grep -o "\"name\": *\"[^\"]*linux-$ARCH\\.AppImage\"" | head -n1 | sed 's/.*: *"\(.*\)"/\1/')"
if [ -n "$NAME" ]; then
	URL="$SITE/$NAME"
elif [ "$CHANNEL" = beta ]; then
	URL="$(curl -fsSL https://api.github.com/repos/cersat/Problet/releases/tags/latest | grep -o "https://[^\"]*linux-$ARCH\\.AppImage" | head -n1)"
fi
[ -n "$URL" ] || { echo "Не удалось найти файл Problet ($CHANNEL): сайт не отвечает" >&2; exit 1; }

# Загрузка с индикатором: окно zenity или kdialog, иначе полоса в терминале
percent() { tr '\r' '\n' | grep -o '[0-9][0-9]*\.[0-9]' | cut -d. -f1; }
if command -v zenity >/dev/null && [ -n "$DISPLAY$WAYLAND_DISPLAY" ]; then
	{ curl -fL --progress-bar -o "$TMP" "$URL" 2>&1 | percent; } | zenity --progress --auto-close --no-cancel --title="Problet" --text="Скачиваю Problet…" --percentage=0
elif command -v kdialog >/dev/null && [ -n "$DISPLAY$WAYLAND_DISPLAY" ]; then
	REF="$(kdialog --progressbar "Скачиваю Problet…" 100)"
	curl -fL --progress-bar -o "$TMP" "$URL" 2>&1 | percent | while read -r p; do qdbus $REF Set "" value "$p" >/dev/null 2>&1 || true; done
	qdbus $REF close >/dev/null 2>&1 || true
else
	curl -fL --progress-bar -o "$TMP" "$URL"
fi

[ -s "$TMP" ] || { echo "Загрузка не удалась" >&2; exit 1; }
chmod +x "$TMP"
mv -f "$TMP" "$TARGET"
trap - EXIT
# Если установщик назывался иначе, чем Problet.AppImage, сам он больше не нужен
[ "$SELF" = "$TARGET" ] || rm -f "$SELF"
# Переменные образа, из которого запущен установщик, браузеру не нужны: с ними его AppImage может не смонтироваться
exec env -u APPIMAGE -u APPDIR -u ARGV0 -u OWD "$TARGET"
