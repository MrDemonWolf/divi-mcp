# Design

## Why our own

DiviOps (free MCP + plugin, paid Pro) was the reference. Measured from its
public repo (v1.5.81, 2026-11-30):

| Area | DiviOps | divi-mcp |
|---|---|---|
| Tools | 142, ~133 KB of definitions | 10 tools, 7.2 KB (Phase 1) |
| Editing | Raw markup + string search for sections | JSON tree, path-addressed ops |
| Concurrency | Checksum optional; section tools have none | Checksum required on every write + MySQL lock |
| Snapshots | Opt-in, never pruned (pruning is Pro) | Every write, daily prune (25 per post / 30 days, min 5) |
| Global writes | Raw `update_option`, skips Divi lock + CSS flush | Divi's `GlobalData` / `GlobalPreset` APIs |
| Cache flush | Hard-coded `et-cache` glob + double post write | `ET_Core_PageResource::remove_static_resources` |
| Header/footer between sites | Pro; no remapping of colors/presets/variables | Bundle carries its design tokens and remaps them |
| Multi-page SEO | Pro; Rank Math pinned to 2 versions; no Yoast | Yoast, Rank Math, TSF, SEOPress |
| Sites | One per server | Named profiles in one server |

## Architecture

```
MCP client ──stdio──► apps/mcp (TS)
                        • parse/serialize block markup (lossless)
                        • tree ops, outline, find
                        └─ REST + Application Password ─► mcp-bridge-for-divi (PHP)
                                                           • raw read/write + checksum
                                                           • lock → snapshot → write → read back → revert on mismatch
                                                           • Divi cache flush, design read
```

Parsing lives in TypeScript because JavaScript keeps `{}` and `[]` distinct.
Unmodified blocks are re-emitted from their original bytes, so an edit only
changes the blocks it touched.

Paths are dot-separated child indexes over named blocks (`0.0.0.0.1`).
Ops in one `divi_page_edit` call apply in order; each path resolves against the
state left by the previous op.

Auth: WordPress Application Passwords over HTTPS. Plain http is refused except
for localhost / `.local` / `.test`, or a site with `allowInsecure`.

## Tools (Phase 1, done)

| Tool | Toolset |
|---|---|
| `divi_sites` | always |
| `divi_page_list`, `divi_page_get`, `divi_page_find`, `divi_page_edit`, `divi_page_write`, `divi_page_create`, `divi_snapshots` | pages |
| `divi_design_get`, `divi_cache_flush` | design |

Verified live on WordPress 7.1.5 + Divi 5.18.2 with `bun run e2e`: create →
front-end render → find → dry run → edit → stale-checksum refusal → front end
updated → restore to exact original bytes → restore is itself undoable.

## Roadmap

**Phase 1b: free-tier parity**
- Design writes: colors, variables, presets via Divi's APIs (with lock + CSS flush).
- Module schema read (`divi_schema`), so the agent can check attr names before writing.
- Divi nesting validation before writes (section → row → column → module).
- Theme Builder read: templates and their header/body/footer layouts.
- Single-page SEO get/set.
- Render check: fetch the page and report modules that rendered empty.

**Phase 2: the Pro-style extras**
- **Bulk SEO** (`seo` toolset): `plan` (1–50 pages, hashed, expires) → `apply` → `undo`, with per-page recovery records. Providers: Yoast, Rank Math, TSF, SEOPress, detected by capability rather than pinned versions.
- **Header/footer transfer** (`transfer` toolset): `export` builds a bundle of the layout plus every color, variable, preset and image it references; `plan` against the target shows create/map/conflict per token (matched by id, then by value); `apply` creates what's missing, rewrites ids in the markup, then writes the layout through the guarded path.

**Not planned:** FluentCart tools.

## First user: the mrdemonwolf.com rebuild

`../website/docs/migration/DIVI-MCP.md` runs the Divi rebuild on LocalWP
(`mrdemonwolf.local`) with ChatGPT and the third-party Divi Connect plugin as a
stopgap. Its rules shape this project:

| Website requirement | divi-mcp |
|---|---|
| Uninstall leaves nothing behind (`scripts/wp-fingerprint.sh`) | `uninstall.php` removes snapshots, their meta and the cron hook; e2e proves 0 left |
| Edit the Divi `project` post type | Allowed in list, read, edit, create |
| Clear `_divi_dynamic_assets_cached_modules` after programmatic edits | Every write and flush clears it |
| New pages use template `default` (`blank` hides header/footer) | Set on create |
| Theme Builder header 99751 / footer 100218 (Pro-only in Divi Connect) | Editable like any page, snapshotted first |
| Never write colors, variables or presets | Design tools are read-only |
| Claude Code / Codex on the Mac reach `.local` directly, no tunnel | Plain http allowed for `.local` |

Not covered yet, from Divi Connect's tool list: rendered-page read,
duplicate page. Never test against the real LocalWP site without asking.

## Distribution

| Client | How | Verified locally (isolated config) |
|---|---|---|
| Claude Code | `MrDemonWolf/agent-den` marketplace → `plugin/` via git-subdir | Install + server connects, with and without config |
| Codex | Same marketplace (`.agents/plugins/marketplace.json`) | Install + server registered from cache |
| Gemini CLI | `gemini-extension.json` at repo root | Install + server connects |

No install-time settings in Gemini: its prompts are mandatory per field, which
blocks multi-site users. All clients share `~/.config/divi-mcp/sites.json`.
Official directories (ChatGPT/Codex, Claude Connectors, Gemini app) need a hosted
HTTPS server with OAuth; not built.

## Open questions

- Pages built in the Visual Builder after our edit: open one in the VB to confirm it loads clean (not yet checked in a browser).
- Whether to publish to npm / the MrDemonWolf GitHub org, and the final public name ("Divi" is Elegant Themes' trademark: use "for Divi" phrasing).
