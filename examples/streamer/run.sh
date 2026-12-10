#!/usr/bin/env bash
# Copyright (C) 2026 MrDemonWolf, Inc.
# SPDX-License-Identifier: GPL-3.0-or-later
# Reset the Studio test site, rebuild the streamer site through divi-mcp, and
# screenshot it.   examples/streamer/run.sh ~/Sites/divi-mcp-test http://divi-mcp-test.local
set -euo pipefail
SITE=${1:?studio site path}; URL=${2:?site url}
cd "$(dirname "$0")/../.."
(cd apps/mcp && bun run build >/dev/null)
eval "$(examples/streamer/reset.sh "$SITE" | grep '^MASCOT_URL=')"
export MASCOT_URL
OUT=$(node examples/streamer/build.mjs)
echo "$OUT"
PAGE_ID=$(echo "$OUT" | sed -n 's/^PAGE_ID=//p')
studio wp --path "$SITE" option update show_on_front page >/dev/null
studio wp --path "$SITE" option update page_on_front "$PAGE_ID" >/dev/null
mkdir -p .local/shots
node examples/streamer/screenshot.mjs "$URL/" .local/shots/streamer-desktop.png 1280
node examples/streamer/screenshot.mjs "$URL/" .local/shots/streamer-phone.png 390 mobile
echo "screenshots in $PWD/.local/shots/"
