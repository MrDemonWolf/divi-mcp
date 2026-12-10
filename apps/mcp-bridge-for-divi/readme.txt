=== MCP Bridge for Divi ===
Contributors: mrdemonwolf
Tags: divi, mcp, ai, rest-api, page-builder
Requires at least: 6.5
Tested up to: 7.2
Requires PHP: 8.0
Stable tag: 0.5.0
License: GPLv3 or later
License URI: https://www.gnu.org/licenses/gpl-3.0.html

Lets AI agents edit Divi 5 pages safely through the divi-mcp server, with version-checked writes and automatic snapshots.

== Description ==

MCP Bridge for Divi is the WordPress half of divi-mcp, an MCP server that lets
AI clients such as Claude or Codex read and edit Divi 5 pages as a tree.

Every write through the bridge:

* is refused if the page changed since it was read,
* snapshots the previous version first,
* is read back and reverted if WordPress stored anything different,
* clears Divi's generated CSS through Divi's own cache API.

Snapshots can be listed and restored, and old ones are pruned daily.

Divi is a registered trademark of Elegant Themes, Inc. This plugin is not
affiliated with or endorsed by Elegant Themes.

== Installation ==

1. Download mcp-bridge-for-divi-<version>.zip from the latest GitHub release: https://github.com/MrDemonWolf/divi-mcp/releases/latest
2. In WordPress go to Plugins → Add New → Upload Plugin, choose the zip, then activate it on a site running Divi 5.
3. Create an Application Password under Users → Profile.
4. Add the site to the divi-mcp server's sites.json.

Updates arrive on the normal Plugins screen. The plugin's Update URI header
points WordPress at this project's GitHub releases; it checks at most twice a
day, accepts only the release zip served from github.com, and never
auto-updates unless you turn that on.

== Changelog ==

= 0.5.0 =
* Design writes: global colors and design variables through Divi's own GlobalData API, with a site-wide snapshot before every change. Works on SQLite sites (WordPress Studio), where Divi's own variable lock cannot.
* Security: Theme Builder layouts need Theme Builder rights on every route; unknown list statuses are refused; private posts need publish rights; SEO canonical and noindex need the SEO plugin's advanced permission; unchanged writes skip snapshots; uninstall covers multisite.
* Code passes PHPCS (WordPress-Extra and security sniffs), PHPStan and WordPress.org Plugin Check.

= 0.4.0 =
* SEO: read and set title, description, focus keyword, canonical and noindex for Rank Math, Yoast SEO, The SEO Framework or SEOPress, detected by what is active rather than by version.
* Every SEO change is snapshotted and can be restored like a content edit.
* Validation catalog now includes each module's setting and style keys, so misplaced or misspelled settings are reported.

= 0.3.0 =
* Module catalog route for structure validation, read from Divi's own module registry plus every registered block type (third-party Divi modules count as known).
* Theme Builder: layout_id 0 removes a header, body or footer from a template.

= 0.2.0 =
* Theme Builder: list templates and create or update them (site-wide default or by condition) with new header, body and footer layouts, using Divi's own Theme Builder functions. Nothing is left half-built if a step fails.
* Rendered view: read the HTML Divi renders for a page, to check nothing rendered empty.
* Duplicate: byte-for-byte copy of a page, post or project with its template, featured image and terms.
* Cache clearing uses Divi's own post-meta cache API (modules, fonts and features).
* Writes work on SQLite sites such as WordPress Studio.

= 0.1.0 =
* First release: page read, tree edits, create, snapshots and restore, design read, cache flush.
* Divi projects and Theme Builder layouts can be read and edited.
* Every write clears Divi's dynamic-assets module cache, so sliders and animations keep working.
* New pages use the default template, so the Theme Builder header and footer show.
* Uninstall removes every snapshot, its meta and the prune schedule.
