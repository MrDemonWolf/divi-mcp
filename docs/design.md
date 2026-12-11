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

## Tools

| Tool | Toolset |
|---|---|
| `divi_sites` | always |
| `divi_page_list`, `divi_page_get` (outline / node / markup / rendered / validate), `divi_page_find`, `divi_page_edit`, `divi_page_write`, `divi_page_create` (new or `from_id` duplicate), `divi_snapshots` | pages |
| `divi_design_get`, `divi_cache_flush` | design |
| `divi_theme_builder` (list / save) | theme-builder |
| `divi_seo` (get / set / plan / apply) | seo |
| `divi_design_set` | design |
| `divi_presets` (list / import / update) | design |
| `divi_library` (list / save / insert; global items as `divi/global-layout` references) | library |
| `divi_transfer` (plan / apply, needs 2+ sites) | transfer |
| `scf_fields` (list / export / import / values / set; needs Secure Custom Fields) | fields |
| `wp_site`, `wp_content`, `wp_terms`, `wp_media`, `wp_menus` (core REST, no bridge needed) | wordpress |

Verified live with `bun run e2e` on wp-env (MySQL) and WordPress Studio
(SQLite), WordPress 7.1–7.2 + Divi 5.18.2: create → render → find → dry run →
edit → stale-checksum refusal → restore to exact bytes → rendered text →
byte-identical duplicate → default Theme Builder header created, listed, shown
on the front end, then edited with a snapshot → uninstall leaves nothing.

Theme Builder writes go through Divi's own `et_theme_builder_insert_layout()`
and `et_theme_builder_store_template()`. Divi does not attach a new template to
the Theme Builder post, so the plugin adds the `_et_template` row (and updates
`et_tb_templates_backup_<id>` if a save is mid-flight). New layouts are deleted
again if any step fails.

## Remote endpoint (MCP over HTTP)

When the official [MCP Adapter](https://wordpress.org/plugins/mcp-adapter/)
plugin is active, the bridge also serves MCP itself, so a client can connect to
WordPress with no local Node server:

```
MCP client ──HTTP (Streamable HTTP)──► /wp-json/mdw-divi-mcp/v1/mcp
                                         MCP Adapter (transport, sessions, auth)
                                         └─ divi-mcp/* abilities (Abilities API)
                                              • PHP port of blocks.ts / tree.ts / validate.ts
                                              • same Rest::guarded_write path, same snapshots
```

- **Soft dependency.** No `Requires Plugins` header and nothing bundled. Without
  the adapter, no abilities or server are registered and the plugin behaves
  exactly as before (the REST routes the Node server uses are unchanged).
  Pinned and tested: MCP Adapter 0.7.2.
- **Server:** id `divi-mcp`, route `mdw-divi-mcp/v1/mcp`, instructions like the
  Node server's. It exposes exactly 16 abilities (`divi-mcp/handshake`,
  `page-list`, `page-get`, `page-find`, `page-edit`, `page-write`,
  `page-create`, `snapshots`, `design-get`, `design-set`, `presets`,
  `cache-flush`, `theme-builder`, `seo`, `library`, `fields`); the adapter names the
  tools `divi-mcp-page-get` and so on. `divi_transfer` and the `wp_*` tools are
  not ported: core WordPress abilities cover plain WordPress work.
- **Auth:** the adapter's default, a logged-in user or an Application Password
  (Basic auth). The transport needs `edit_posts`; each ability's
  `permission_callback` repeats the capability rules of the matching REST route
  (Theme Builder needs `ThemeBuilder::can_manage`, publish/private/future need
  publish rights, design writes need `Design::can_manage`, SEO advanced fields
  are checked inside `Seo`). OAuth will come from the adapter (upstream PR #437).
- **Parsing in PHP.** `class-json.php`, `class-blocks.php`, `class-tree.php` and
  `class-validator.php` port the TypeScript with matching behavior: attrs decode
  to `stdClass` so `{}` and `[]` stay distinct, untouched blocks keep their
  original bytes, and the re-encoder matches `JSON.stringify` (key order,
  number format, escapes, UTF-16 lengths). The adapter decodes tool arguments
  into PHP arrays, which loses `{}` vs `[]` inside `set_attrs` patches, so
  `page-edit` re-reads the raw JSON-RPC body to recover them.
- **Proof.** `bun run parity` runs the same reads and edits through both
  implementations on the same stored bytes (fixtures from the unit tests, encoder
  edge cases, real site pages and Theme Builder layouts) and compares outline
  text, find hits, validation reports, refusal messages and serialized bytes.
  `bun run e2e:remote` drives the endpoint with the MCP SDK's
  `StreamableHTTPClientTransport`.

Known differences from the Node server, all deliberate:

| Area | Node server | Remote endpoint |
|---|---|---|
| Tool names in messages | `divi_snapshots`, `divi_library` | `divi-mcp-snapshots`, `divi-mcp-library` |
| `page-get` result | text | `{ id, title, type, status, checksum, view, text }` (same `text`) |
| List results | bare arrays | wrapped: `{ snapshots }`, `{ items }`, `{ pages }` (MCP structured content must be an object) |
| JSON parse error wording | V8's message | PHP's message (same "bad block attrs" prefix and offset) |
| `rendered` view | GET to the render route | Rendered with the request treated as GET: Divi skips global Library expansion on POST REST requests, and MCP is always POST |

## Roadmap

**Done in 0.3.0: structure validation**
The plugin serves Divi's own catalog (`ModuleRegistration::get_all_core_modules_metadata()` + every registered block type). `src/validate.ts` checks every write: unknown module names, section/row/column nesting, child modules outside their parent, wrong or extra children, fullwidth placement. Warnings: missing `builderVersion`, attribute groups the module does not define, `var(--x)` that is not a `gcid-`/`gvid-` token. A write is refused only when it adds errors (`newErrors`), so legacy quirks never block unrelated edits. Divi has no server-side validator; none of the open-source Divi MCPs checks nesting either.

**Done in 0.4.0: settings checks and SEO**
- Validation also checks each group's setting keys (`meta`, `advanced`, `decoration`, `innerContent`) and the style keys under `decoration`, as warnings. Divi's metadata lists for `advanced` are incomplete (rows use `advanced.flexColumnStructure`, which is not listed), so those are not checked.
- `divi_seo`: Rank Math, Yoast SEO, The SEO Framework, SEOPress, detected by loaded constants/classes, not pinned versions. Fields: title, description, focus_keyword, canonical, noindex. Each write snapshots the provider's raw meta (`kind: meta` snapshots; restore needs no checksum). Bulk is stateless: `plan` returns a sha256 over the touched fields' current values plus the proposal; `apply` recomputes it and refuses on any difference. Yoast's indexable is rebuilt after a write. Verified live with Rank Math 1.0.284 (newer than the versions DiviOps pins). Note: Rank Math prints nothing in `<head>` until its setup wizard is completed or skipped.

**Done in 0.5.0: design writes, transfer, guidance**
- `divi_design_set` writes colors and variables via `GlobalData`. Divi's variables lock uses `GET_LOCK`, which SQLite answers with `'1=1'`; the plugin supplies the lock through Divi's `et_builder_5_global_variables_got_lock` filter, backed by an atomic option row, for its own call only. Divi returns variable buckets as `stdClass`, so values are normalized to arrays before merging. Variables are archived, never dropped (Divi rejects missing ids).
- `divi_transfer` plans and applies page or header/body/footer copies between configured sites, carrying `gcid-*`/`gvid-*` tokens and source-hosted images (re-uploaded through core `/wp/v2/media`). Missing presets block unless explicitly dropped. Verified both directions between MySQL and SQLite.
- `plugin/skills/divi-mcp/SKILL.md`: the extended guidance, also Gemini's context file.

**Done after 0.5.0: builder-faithful saves and safety**
- Every write runs the hooks Divi's Visual Builder runs around a save (`SyncToServerController::update`): `et_save_post` and `divi_visual_builder_rest_save_post` (Display Conditions tracking, Loop id de-duplication, Theme Builder post cache, blog excerpt caches, WooCommerce layout meta), then `et_update_post` and `divi_visual_builder_rest_update_post`. It drops the saving user's autosave and sets `_et_pb_show_page_creation` off, as the builder does (`Divi::saved()`).
- `SavingUtility::prepare_content_for_db()` is not called: for users with `unfiltered_html` it returns the content unchanged, and for users without it, WordPress's own filters already change the markup, which the read-back check catches and reverts.
- The plugin validates every non-restore write itself (`Rest::check_content()`: PHP validator plus Divi's component reference-cycle check), so direct REST and remote MCP callers get the same refusals as the Node server. Restores and verbatim duplicates skip validation so undo always works.
- Global-layout guard: edits refuse `set_attrs`, `insert` and `move` into a `divi/global-layout` link; detaching (remove/replace) still works.
- New pages, copies and Library items are created as drafts and only get their requested status after the content is stored and verified. SEO writes and SEO restores share a per-post lock. The SQLite write lock takes over an expired row with one conditional `UPDATE`.
- REST routes declare typed `args`; the updater accepts only this repository's release assets.
- Secure Custom Fields (`scf_fields`, `Fields` class): definitions go through SCF's own internal-post-type import/export (the same path as SCF's Tools screen), previewed by default and snapshotted site-wide (`kind=fields`; a restore re-imports the previous definitions and trashes the ones the import created). Values: only single-value field types, validated with `acf_validate_value`, checksum-guarded, snapshotted as post meta and read back. Definitions need SCF's capability setting; values need `edit_post` and refuse protected keys.
- Remote HTTP is done through the MCP Adapter (above). OAuth waits for the adapter (upstream PR #437).

**Not planned:** FluentCart tools. Repeater, group and flexible-content values in `scf_fields set`.

## Prior art (researched 2026-12-10)

Ideas, not code, unless the license allows and the notice is kept:

| Project | License | Took from it |
|---|---|---|
| rubicon/diviops (fork of oaris-dev/diviops) | MIT server, GPL-2.0-or-later plugins | Theme Builder template semantics, raw-copy duplicate, global-layout guard idea, validator rule catalog |
| oaris-dev/diviops | MIT / GPL-2.0-or-later | Cross-site preflight (verdict + fingerprint) design |
| SaschaKohler/diviskit | MIT server / GPL plugins | Attribute evidence levels; reject undeclared CSS variables |
| oussamaelhajoui/divi5-mcp | MIT + Commons Clause | Ideas only: dry-run plan tokens, OAuth 2.1 in-plugin, transfer bundles |
| Devon107/wp-divi-mcp, staffzeno/mcp-divi | GPL-2.0-or-later (header only) | Ideas only: module.json catalog, signed preview links |

Divi 5.18.2 has no Abilities API or MCP code; Elegant Themes' official Divi MCP
was announced but not shipped.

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
| Colors, variables and presets change only through Divi's own APIs | `divi_design_set` / `divi_presets` call GlobalData and GlobalPreset, with a site-wide snapshot first |
| Claude Code / Codex on the Mac reach local sites directly, no tunnel | Plain http allowed only when the host resolves to this machine |

Never test against the real LocalWP site without asking.

## Distribution

| Client | How | Verified locally (isolated config) |
|---|---|---|
| Claude Code | `MrDemonWolf/agent-den` marketplace → `plugin/` via git-subdir | Install + server connects, with and without config |
| Codex | Same marketplace (`.agents/plugins/marketplace.json`) | Install + server registered from cache |
| Gemini CLI | `gemini-extension.json` at repo root | Install + server connects |

No install-time settings in Gemini: its prompts are mandatory per field, which
blocks multi-site users. All clients share `~/.config/divi-mcp/sites.json`.
Official directories (ChatGPT/Codex, Claude Connectors, Gemini app) need a hosted
HTTPS server with OAuth. The remote endpoint (above) is that server; it waits
on OAuth from the MCP Adapter.

## Open questions

- Answered: an MCP-edited page opens clean in the Visual Builder (`bun run e2e:vb`, headless Chrome, run in CI).
- Whether to publish to npm / the MrDemonWolf GitHub org, and the final public name ("Divi" is Elegant Themes' trademark: use "for Divi" phrasing).
