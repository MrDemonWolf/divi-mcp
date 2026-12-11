#!/usr/bin/env bash
# Copyright (C) 2026 MrDemonWolf, Inc.
# SPDX-License-Identifier: GPL-3.0-or-later
# Local WordPress + Divi for testing. Divi is not committed: it is unzipped
# from $DIVI_ZIP (default ~/Downloads/Divi.zip) into .local/.
#   scripts/dev-wp.sh up     start, activate Divi + plugin, write .local/sites.json
#   scripts/dev-wp.sh down   stop containers (data kept)
#   scripts/dev-wp.sh reset  wipe the database back to a fresh install
set -euo pipefail
cd "$(dirname "$0")/.."
WP_ENV=(npx -y @wordpress/env@12.2.0)
cmd=${1:-up}

case "$cmd" in
  up)
    if [[ ! -d .local/Divi ]]; then
      zip=${DIVI_ZIP:-$HOME/Downloads/Divi.zip}
      [[ -f $zip ]] || { echo "Divi zip not found at $zip (set DIVI_ZIP)" >&2; exit 1; }
      mkdir -p .local && unzip -q "$zip" -d .local
    fi
    "${WP_ENV[@]}" start
    "${WP_ENV[@]}" run cli wp theme activate Divi
    "${WP_ENV[@]}" run cli wp plugin activate mcp-bridge-for-divi
    # MCP Adapter 0.7.2 (pinned in .wp-env.json) serves the plugin's abilities
    # as an MCP server at /wp-json/mdw-divi-mcp/v1/mcp (bun run e2e:remote).
    "${WP_ENV[@]}" run cli wp plugin activate mcp-adapter
    # Secure Custom Fields 6.9.10 (pinned in .wp-env.json) for the scf_fields checks.
    "${WP_ENV[@]}" run cli wp plugin activate secure-custom-fields
    # Rank Math for the SEO checks; marking its wizard skipped turns on its <head> output.
    "${WP_ENV[@]}" run cli wp plugin install seo-by-rank-math --activate >/dev/null
    "${WP_ENV[@]}" run cli wp option update rank_math_registration_skip 1 >/dev/null
    "${WP_ENV[@]}" run cli wp option update rank_math_wizard_completed 1 >/dev/null
    "${WP_ENV[@]}" run cli wp rewrite structure '/%postname%/' --hard >/dev/null
    "${WP_ENV[@]}" run cli wp user application-password delete admin --all >/dev/null 2>&1 || true
    pass=$("${WP_ENV[@]}" run cli wp user application-password create admin divi-mcp --porcelain 2>/dev/null | tail -1 | tr -d '\r')
    cat > .local/sites.json <<JSON
{ "default": "local", "sites": { "local": { "url": "http://localhost:8890", "user": "admin", "appPassword": "$pass" } } }
JSON
    echo "WordPress: http://localhost:8890/wp-admin (admin / password)"
    echo "MCP config: DIVI_MCP_CONFIG=$PWD/.local/sites.json"
    ;;
  down) "${WP_ENV[@]}" stop ;;
  reset) "${WP_ENV[@]}" clean all ;;
  *) echo "usage: $0 up|down|reset" >&2; exit 1 ;;
esac
