# AGENTS.md

Our own MCP server for Divi 5 on WordPress: a TypeScript MCP server plus a thin
WordPress plugin. Built as a leaner alternative to DiviOps; design and roadmap
in `docs/design.md`.

## Layout

| Path | What |
|---|---|
| `apps/mcp/` | MCP server (`@mrdemonwolf/divi-mcp`). Parsing and tree edits live here. |
| `apps/docs/` | Docs site (Fumadocs on Next.js, static export to GitHub Pages). Standalone: own `bun.lock`, not a workspace, so Next.js stays out of the root lockfile. `bun run docs:dev` / `docs:build`. |
| `apps/mcp-bridge-for-divi/` | WordPress plugin (GPL-3.0-or-later, © MrDemonWolf, Inc.; wordpress.org-style `readme.txt`). The folder name is the plugin slug — don't rename it. With the optional MCP Adapter plugin it also serves the Divi tools as an MCP server at `/wp-json/mdw-divi-mcp/v1/mcp` (`class-abilities.php`, `class-tools.php`). |
| `plugin/` | Agent plugin for Claude Code and Codex (`.claude-plugin/plugin.json`, portable `plugin.json` + `mcp.json`). Listed in the `MrDemonWolf/agent-den` marketplace. |
| `plugin/server/index.mjs` | **Generated** single-file bundle of `apps/mcp`. Never edit; run `bun run bundle`. Committed so plugin installs need no build. |
| `gemini-extension.json` | Gemini CLI extension (repo root, as Gemini requires). Points at the same bundle. |
| `docs/design.md` | Architecture, decisions, roadmap. |
| `scripts/dev-wp.sh` | Local WordPress + Divi + Rank Math + MCP Adapter 0.7.2 via `@wordpress/env` (Docker), port 8890. |

## Commands

```bash
bun install
bun run check          # typecheck + unit tests + build (apps/mcp)
bun run wp:up          # local WP + Divi from ~/Downloads/Divi.zip (DIVI_ZIP to override)
bun run e2e            # live end-to-end test against the local site
bun run e2e:remote     # live test of the HTTP endpoint (MCP Adapter); SITE=<profile>, E2E_WP="<wp-cli cmd>"
bun run e2e:vb         # an MCP-edited page opens clean in the Visual Builder (headless Chrome, wp-env login)
bun run parity         # PHP port vs TypeScript on the same bytes (needs bun run build)
bun run bundle         # rebuild plugin/server/index.mjs after any apps/mcp change
bun run bundle:check   # fails if the committed bundle is stale
claude plugin validate plugin
(cd apps/mcp-bridge-for-divi && composer install && composer check)   # PHPCS (WordPress-Extra + security) + PHPStan
scripts/build-plugin-zip.sh   # installable zip, runtime files only (GitHub build, with updater)
scripts/build-plugin-zip.sh --wporg   # WordPress.org build: updater stripped; CI Plugin Check runs on this
node scripts/check-versions.mjs   # every version string agrees
```

Run `bun run check`, `composer check` (plugin), `bun run e2e`, `bun run e2e:remote`, `bun run e2e:vb`, `bun run parity` and `bun run bundle:check` before calling a change done. CI runs all of them plus WordPress.org Plugin Check; the live e2e job needs the `DIVI_ZIP_URL` secret.
A version bump touches `apps/mcp/package.json`, `src/index.ts` VERSION, both plugin manifests, `gemini-extension.json`, and the two agent-den marketplace entries.
Unit tests don't prove Divi behaviour; only the e2e run does.

## License

The whole repository is GPL-3.0-or-later, Copyright (C) 2026 MrDemonWolf, Inc.
(`LICENSE`, `NOTICE`). Every new source file starts with the copyright line and
`SPDX-License-Identifier: GPL-3.0-or-later` (PHP: `@copyright` / `@license` in
the file docblock). Brand art is excluded from the GPL (see `NOTICE`).

## Rules

- **Parse block markup in TypeScript, or in the PHP port, never ad hoc.** PHP's
  `json_decode(..., true)` turns `{}` into `[]` and breaks Divi attrs. The REST
  routes only move raw bytes. The remote endpoint's PHP port
  (`class-json.php`, `class-blocks.php`, `class-tree.php`, `class-validator.php`)
  decodes attrs to `stdClass` and mirrors `apps/mcp/src/blocks.ts`, `tree.ts` and
  `validate.ts`: change both together and run `bun run parity`.
- **Untouched blocks keep their original bytes.** Only a block whose attrs
  changed is re-serialized (`dirty`). Keep it that way — it is what makes
  edits safe on pages built by hand in the Visual Builder.
- **Every write is checksum-guarded, snapshotted, read back, and reverted on
  mismatch.** New write routes go through `Rest::guarded_write`.
- **Use Divi's own APIs** (`ET_Core_PageResource`, `GlobalData`, `GlobalPreset`)
  for cache flushes and global writes, never raw `update_option` on Divi options.
- **Keep the tool surface small.** Add an operation to an existing tool before
  adding a tool; put new areas behind a toolset (`DIVI_MCP_TOOLSETS`).
- **Every permission_callback checks a real capability**; per-post routes check
  `edit_post` for that post.
- The divi-mcp logo lives in `assets/logo/` (SVG source; PNGs rendered from it, concept generated with Codex image gen and redrawn as vector). Plugin icons are `divi-mcp-mark-512.png`. MrDemonWolf mascot art (examples only) comes byte-for-byte from `../website/apps/website/public/brand/kit/`. Brand art is © 2026 MrDemonWolf, Inc., all rights reserved, outside the MIT/GPL licenses.
- **Uninstall must stay clean.** Anything new the plugin stores (option, meta, table, cron) gets removed in `uninstall.php` and checked in the e2e "uninstall leaves nothing behind" step. The website repo proves this with `scripts/wp-fingerprint.sh`.
- The real Divi site is `mrdemonwolf.local` (LocalWP, see `../website/docs/migration/DIVI-MCP.md`). Test on wp-env; touch LocalWP only when Nathanial asks.
- Never commit `.local/` (Divi zip contents, app passwords).
- **Credentials:** recommend `appPasswordCommand` (macOS Keychain) in docs. Codex
  doesn't forward arbitrary env vars to MCP servers, and plugins can't prompt
  for secrets, so env-var-only setups fail there.
- DiviOps (MIT/GPL) may be read for reference; never copy its paid Pro plugin
  or anything from DiviOps that isn't in its public repo.
