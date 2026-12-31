#!/bin/sh
# Installs Greenroom for the current user on Linux and macOS. No root needed.
#
#   curl -fsSL https://raw.githubusercontent.com/dboudreau00/greenroom/main/install.sh | sh
#
# Settings, as environment variables:
#   GREENROOM_VERSION   a release such as v0.8.1 (default: the latest)
#   GREENROOM_BIN_DIR   where the program goes (default: ~/.local/bin)
set -eu

repo="dboudreau00/greenroom"
version="${GREENROOM_VERSION:-latest}"
bin_dir="${GREENROOM_BIN_DIR:-$HOME/.local/bin}"

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) echo "Greenroom is published for Linux and macOS here. On Windows use install.ps1." >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=amd64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "No Greenroom build for $(uname -m). Build it from source: https://github.com/$repo" >&2; exit 1 ;;
esac
asset="greenroom-$os-$arch"

if command -v curl >/dev/null 2>&1; then
  fetch() { curl -fsSL -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then
  fetch() { wget -q -O "$2" "$1"; }
else
  echo "curl or wget is needed." >&2
  exit 1
fi
if command -v sha256sum >/dev/null 2>&1; then
  sum() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  sum() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
  echo "sha256sum or shasum is needed to check the download." >&2
  exit 1
fi

if [ "$version" = latest ]; then
  base="https://github.com/$repo/releases/latest/download"
else
  base="https://github.com/$repo/releases/download/$version"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "Downloading Greenroom ($version, $os/$arch)"
if ! fetch "$base/$asset" "$tmp/$asset" || ! fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS"; then
  echo "Could not download the $version release. Releases: https://github.com/$repo/releases" >&2
  exit 1
fi

want="$(awk -v f="$asset" '{ n = $2; sub(/^\*/, "", n); if (n == f) print $1 }' "$tmp/SHA256SUMS")"
got="$(sum "$tmp/$asset")"
if [ -z "$want" ] || [ "$want" != "$got" ]; then
  echo "The download does not match its checksum. Nothing was installed." >&2
  exit 1
fi

mkdir -p "$bin_dir"
chmod 755 "$tmp/$asset"
mv -f "$tmp/$asset" "$bin_dir/greenroom"

echo "Greenroom $("$bin_dir/greenroom" version | cut -d' ' -f2) is installed in $bin_dir"
case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) echo "Add it to your PATH:  export PATH=\"$bin_dir:\$PATH\"" ;;
esac
echo "Start the portal, which walks you through the setup:"
echo "  greenroom -C ~/greenroom serve --open"
