#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Used only at image build time on Debian bookworm. Never download at startup.
set -eu
mode="$1"
shift
src=/usr/src/lukas
mkdir -p "$src"
case "$mode" in
  system)
    # Use the same signed Debian repositories and suites for source and binary.
    sed -i 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/debian.sources
    set -- "$@" ffmpeg
    ;;
  external) ;;
  *) echo "Use LUKAS_VIDEO=system or external" >&2; exit 1 ;;
esac
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "$@"
if [ "$mode" = system ]; then
  version="$(dpkg-query -W -f='${source:Version}' ffmpeg)"
  test -n "$version"
  mkdir -p "$src/ffmpeg"
  cd "$src/ffmpeg"
  apt-get source --download-only --only-source "ffmpeg=$version"
  test -s "$(find . -name '*.dsc' -print -quit)"
  test -s "$(find . -name '*.orig.tar.*' -print -quit)"
  test -s /usr/share/doc/ffmpeg/copyright
  sha256sum ./*.dsc ./*.tar.* /usr/bin/ffmpeg > SHA256SUMS
  sha256sum -c SHA256SUMS
  ffmpeg -version > build.txt
  cp /usr/share/doc/ffmpeg/copyright .
  chmod -R a+rX "$src/ffmpeg"
elif command -v ffmpeg >/dev/null 2>&1; then
  echo "Unexpected FFmpeg in external image" >&2
  exit 1
fi
dpkg-query -W -f='${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n' > "$src/packages.tsv"
test -s "$src/packages.tsv"
rm -rf /var/lib/apt/lists/*
