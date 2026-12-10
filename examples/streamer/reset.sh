#!/usr/bin/env bash
# Copyright (C) 2026 MrDemonWolf, Inc.
# SPDX-License-Identifier: GPL-3.0-or-later
# Reset a WordPress Studio test site to an empty Divi site, ready for build.mjs.
# Wipes all posts, pages, Theme Builder layouts and uploads; keeps users,
# plugins, theme and options. NEVER point this at a real site.
#   examples/streamer/reset.sh ~/Sites/divi-mcp-test
set -euo pipefail
SITE=${1:?usage: reset.sh <studio-site-path>}
case "$(basename "$SITE")" in *test*) ;; *) echo "Refusing: site folder name must contain 'test'." >&2; exit 1 ;; esac
WEBSITE=${MDW_WEBSITE:-"$(cd "$(dirname "$0")/../.." && pwd)/../website"}
wp() { studio wp --path "$SITE" "$@"; }

wp site empty --uploads --yes
# "site empty --uploads" can leave files behind on Studio; clear the test site's uploads too.
rm -rf "$SITE/wp-content/uploads/"*
# Theme Builder posts are not covered by "site empty".
for t in et_template et_header_layout et_body_layout et_footer_layout et_theme_builder et_pb_layout; do
  ids=$(wp post list --post_type="$t" --post_status=any --format=ids)
  [ -n "$ids" ] && wp post delete $ids --force >/dev/null
done
wp option update show_on_front posts >/dev/null
wp option update blogname "MrDemonWolf" >/dev/null
wp option update blogdescription "Building a better web, one bark at a time." >/dev/null

# Official brand art, copied byte-for-byte from the website repo's brand kit.
MASCOT=$(wp media import "$WEBSITE/apps/website/public/brand/kit/logo-main.png" --title="MrDemonWolf" --alt="MrDemonWolf, a blue wolf in a red hoodie" --porcelain)
echo "MASCOT_URL=$(wp eval "echo wp_get_attachment_url($MASCOT);")"
