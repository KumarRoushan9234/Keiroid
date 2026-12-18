#!/bin/sh
# Installs the latest Keiroid release on macOS or Linux:
#   curl -fsSL https://raw.githubusercontent.com/KumarRoushan9234/Keiroid/main/install.sh | sh
# Downloads from the GitHub release and checks it against SHA256SUMS.txt first.
# Linux: puts the AppImage at ~/.local/bin/keiroid. macOS: opens the disk image to drag Keiroid to Applications.
# KEIROID_REPO=owner/name installs from another repository (a fork).
set -eu
REPO="${KEIROID_REPO:-KumarRoushan9234/Keiroid}"
API="https://api.github.com/repos/$REPO/releases/latest"

case "$(uname -s)" in
  Linux) PATTERN='Keiroid-[0-9.]+-linux-(x64|x86_64)\.AppImage' ;;
  Darwin) if [ "$(uname -m)" = "arm64" ]; then PATTERN='Keiroid-[0-9.]+-mac-arm64\.dmg'; else PATTERN='Keiroid-[0-9.]+-mac-x64\.dmg'; fi ;;
  *) echo "This script is for macOS and Linux. On Windows use install.ps1." >&2; exit 1 ;;
esac

release="$(curl -fsSL -H 'User-Agent: keiroid-install' "$API")"
urls="$(printf '%s' "$release" | grep -o '"browser_download_url": *"[^"]*"' | sed 's/.*: *"//; s/"$//')"
url="$(printf '%s\n' "$urls" | grep -E "/$PATTERN\$" | head -n 1 || true)"
sums_url="$(printf '%s\n' "$urls" | grep '/SHA256SUMS.txt$' | head -n 1 || true)"
[ -n "$url" ] || { echo "No build for this system in the latest release of $REPO." >&2; exit 1; }
[ -n "$sums_url" ] || { echo "The release has no SHA256SUMS.txt, so the download can't be checked. Not installing." >&2; exit 1; }

dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
name="$(basename "$url")"
echo "Downloading $name"
curl -fL --progress-bar -o "$dir/$name" "$url"
curl -fsSL -o "$dir/SHA256SUMS.txt" "$sums_url"
expected="$(grep " $name\$" "$dir/SHA256SUMS.txt" | head -n 1 | cut -d ' ' -f 1)"
if command -v sha256sum >/dev/null 2>&1; then actual="$(sha256sum "$dir/$name" | cut -d ' ' -f 1)"; else actual="$(shasum -a 256 "$dir/$name" | cut -d ' ' -f 1)"; fi
[ -n "$expected" ] && [ "$expected" = "$actual" ] || { echo "The download does not match SHA256SUMS.txt. Not installing." >&2; exit 1; }
echo "Checksum matches."

if [ "$(uname -s)" = "Linux" ]; then
  mkdir -p "$HOME/.local/bin"
  install -m 755 "$dir/$name" "$HOME/.local/bin/keiroid"
  echo "Installed to $HOME/.local/bin/keiroid. Run: keiroid"
else
  mkdir -p "$HOME/Downloads"
  cp "$dir/$name" "$HOME/Downloads/$name"
  open "$HOME/Downloads/$name"
  echo "Opened $name. Drag Keiroid to Applications. The build is unsigned: right-click, Open the first time."
fi
