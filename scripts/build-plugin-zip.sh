#!/usr/bin/env bash
# Copyright (C) 2026 MrDemonWolf, Inc.
# SPDX-License-Identifier: GPL-3.0-or-later
# Build the installable WordPress plugin zip with runtime files only.
#   scripts/build-plugin-zip.sh            -> dist/mcp-bridge-for-divi-<version>.zip
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=apps/mcp-bridge-for-divi
VERSION=$(sed -n 's/^ \* Version: *//p' "$SRC/mcp-bridge-for-divi.php" | tr -d '[:space:]')
STAGE=$(mktemp -d)
DEST="$STAGE/mcp-bridge-for-divi"
mkdir -p "$DEST" dist
cp "$SRC/mcp-bridge-for-divi.php" "$SRC/uninstall.php" "$SRC/readme.txt" "$SRC/LICENSE" "$DEST/"
cp -R "$SRC/includes" "$DEST/"
OUT="$PWD/dist/mcp-bridge-for-divi-$VERSION.zip"
rm -f "$OUT"
(cd "$STAGE" && zip -qr "$OUT" mcp-bridge-for-divi -x '*.DS_Store')
rm -rf "$STAGE"
echo "$OUT"
