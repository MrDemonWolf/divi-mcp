#!/usr/bin/env bash
# Copyright (C) 2026 MrDemonWolf, Inc.
# SPDX-License-Identifier: GPL-3.0-or-later
# Build the installable WordPress plugin zip with runtime files only.
#   scripts/build-plugin-zip.sh            -> dist/mcp-bridge-for-divi-<version>.zip
#   scripts/build-plugin-zip.sh --wporg    -> dist/wporg/mcp-bridge-for-divi-<version>.zip
# The --wporg build drops the GitHub updater (Update URI header and
# class-updater.php), which WordPress.org does not allow; wordpress.org
# delivers updates itself.
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=apps/mcp-bridge-for-divi
VERSION=$(sed -n 's/^ \* Version: *//p' "$SRC/mcp-bridge-for-divi.php" | tr -d '[:space:]')
STAGE=$(mktemp -d)
DEST="$STAGE/mcp-bridge-for-divi"
mkdir -p "$DEST" dist
cp "$SRC/mcp-bridge-for-divi.php" "$SRC/uninstall.php" "$SRC/readme.txt" "$SRC/LICENSE" "$DEST/"
cp -R "$SRC/includes" "$DEST/"
OUTDIR="$PWD/dist"
if [ "${1:-}" = "--wporg" ]; then
  OUTDIR="$PWD/dist/wporg"
  rm "$DEST/includes/class-updater.php"
  sed -i.bak -e '/^ \* Update URI:/d' -e '/class-updater\.php/d' -e '/^Updater::register();$/d' "$DEST/mcp-bridge-for-divi.php"
  rm "$DEST/mcp-bridge-for-divi.php.bak"
  if grep -q 'Updater\|Update URI' "$DEST/mcp-bridge-for-divi.php"; then echo "updater strip failed" >&2; exit 1; fi
fi
mkdir -p "$OUTDIR"
OUT="$OUTDIR/mcp-bridge-for-divi-$VERSION.zip"
rm -f "$OUT"
(cd "$STAGE" && zip -qr "$OUT" mcp-bridge-for-divi -x '*.DS_Store')
rm -rf "$STAGE"
echo "$OUT"
