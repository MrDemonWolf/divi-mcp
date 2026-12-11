---
name: divi-mcp
description: How to build and edit Divi 5 WordPress pages safely with the divi-mcp tools — reading pages as a tree, making targeted edits, Theme Builder headers and footers, design tokens, SEO, and undo. Use whenever a divi_* or divi-mcp-* tool is available or the user asks to change a Divi site.
---

# Working with Divi through divi-mcp

## The loop

1. **Read before you write.** `divi_page_get` (outline first; `view: "node"` for one block's attrs; `view: "validate"` to check structure; `view: "rendered"` to see the text Divi actually outputs).
2. **Edit narrowly.** `divi_page_edit` with ops (`set_attrs` merge patch, `insert`, `replace`, `remove`, `move`). Pass the `checksum` from your last read. Paths shift after each op in the same call.
3. **Dry-run anything big** (`dry_run: true`), then apply.
4. **Undo is always there.** Every write is snapshotted: `divi_snapshots` lists and restores (pages need the current checksum; SEO and site design do not; site design uses `id: 0`).

Writes that would break Divi's structure are refused before saving, with the reason and path. Fix the markup and retry; never work around the validator.

## Structure rules (checked by the tools)

- Page → `divi/placeholder` → `divi/section` → `divi/row` → `divi/column` → modules.
- Child modules only inside their parent (`accordion-item` in `accordion`, `tab` in `tabs`, `slide` in `slider`, …).
- Fullwidth modules sit directly in a section. Rows may nest inside columns.
- Every block carries `"builderVersion"`.

## Divi 5 attribute paths that are easy to get wrong (verified on Divi 5.18)

| Want | Path |
|---|---|
| Columns in a row | row `module.advanced.flexColumnStructure.desktop.value: "equal-columns_2"`; column `module.decoration.sizing.<bp>.value.flexType: "12_24"` (24ths; phone `24_24`) |
| Row gap / alignment | row `module.decoration.layout.desktop.value: { flexWrap, columnGap, alignItems }` |
| Text alignment | text `module.advanced.text.text.desktop.value.orientation: "center"` (not bodyFont `textAlign`) |
| Heading font | text `content.decoration.headingFont.h1.font.<bp>.value: { family, weight, size, color, letterSpacing }` |
| Body font | text `content.decoration.bodyFont.body.font.desktop.value` |
| Button alignment | button `module.advanced.alignment.desktop.value: "center"` |
| Button colors | button `button.decoration.{background,border,font,spacing}` |
| Image size | image `module.advanced.sizing` and `module.advanced.align` (**not** `module.decoration.sizing`) |
| Side-by-side modules | `divi/group` with `module.decoration.layout.desktop.value: { flexDirection: "row", columnGap }` |
| Bottom-align a column's content | column `module.decoration.layout.desktop.value.justifyContent: "flex-end"` with row `alignItems: "stretch"` |

Breakpoints: `desktop`, `tablet` (≤980px), `phone` (≤767px). Always set phone sizes for large headings.

## Theme Builder

`divi_theme_builder` `list` shows templates and their header/body/footer layout ids. `save` with `default: true` sets the site-wide header/footer; other templates need `use_on` conditions (`"homepage"`, `"singular:post_type:page:all"`, `"singular:post_type:page:id:12"`, `"404"`). Edit an existing header/footer by its layout id with `divi_page_edit`.

## Design system

Read tokens with `divi_design_get` and use them instead of hard-coded values. `divi_design_set` writes global colors (`gcid-*`) and variables (`gvid-*`) through Divi's own API; batch changes (each call rebuilds site CSS). Deleting a variable archives it — Divi never drops variable ids.

## SEO

`divi_seo` works with Rank Math, Yoast SEO, The SEO Framework and SEOPress. Several pages: `plan`, review the diff and hints, then `apply` with the same items and `plan_hash`. Rank Math prints nothing until its setup wizard is completed or skipped.

## Divi Library

`divi_library list` shows saved items. `save` with `id`, `path` and `checksum` stores a page block; `global: true` also swaps that block for a `divi/global-layout` reference, so the page follows later edits to the item. `insert` adds an item under a parent path (`"0"` is the top of the page): global items go in as references, others as copies. To change a global item, edit it with `divi_page_get` / `divi_page_edit` using the library id; every page that references it changes. Don't edit the reference block's attrs by hand.

## Secure Custom Fields

`scf_fields` works when Secure Custom Fields (or ACF) is active. `list` shows field groups, SCF post types and taxonomies; `export` returns definitions in SCF's export shape. To add or change definitions, `import` them: it previews first, so check the plan, then repeat with `dry_run: false`. Undo an import with `divi_snapshots id=0`. For values, read `values` (gives a checksum), then `set` by field name with that checksum. Only single-value fields can be set; SCF's own validation applies.

## Connected over HTTP (divi-mcp-* tools)

When the site serves the tools itself (MCP Adapter endpoint), the names use dashes: `divi-mcp-page-get`, `divi-mcp-page-edit`, `divi-mcp-snapshots`, and so on. Everything above applies, with three differences: `divi-mcp-page-get` returns JSON whose `checksum` field is the one to pass back and whose `text` is the outline; lists come wrapped (`{ "snapshots": [...] }`, `{ "items": [...] }`, `{ "pages": [...] }`); and there is no transfer or `wp_*` tool (use the site's core WordPress abilities for plain WordPress jobs).

## Plain WordPress jobs

`wp_site`, `wp_content`, `wp_terms`, `wp_media` and `wp_menus` cover what isn't a Divi layout: post titles, slugs, status, excerpts, categories, featured images, media alt text, menus and the site title. `wp_content` refuses to touch Divi layout content; use the `divi_page_*` tools for that. Upload images with `wp_media upload` and use the returned URL in image modules. Menu items for pages take `object: "page"` and `object_id`; custom links take `url` and `title`.

## Don'ts

- Don't paste whole pages with `divi_page_write` when a targeted edit will do.
- Don't invent module names or attribute groups; the validator flags unknown ones.
- Don't hard-code brand colors that already exist as global colors.
