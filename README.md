<p align="center">
  <img src="assets/logo/divi-mcp-logo-horizontal.png" alt="divi-mcp" width="480">
</p>

# divi-mcp - Tree-Based Divi 5 Editing for AI Agents

An MCP server and a small WordPress plugin that let Claude, Codex or any MCP
client read and edit Divi 5 pages safely. Pages are edited as a tree with
precise operations; every write is version-checked, snapshotted and verified.

Divi is a registered trademark of Elegant Themes, Inc. This project is not
affiliated with or endorsed by Elegant Themes.

## Features

- **Small tool surface** - 21 tools (22 with several sites), grouped into toolsets you can switch off with `DIVI_MCP_TOOLSETS`.
- **Tree editing** - Outline a page, find blocks by module, label or text, then set attrs, insert, replace, remove or move by path.
- **Lossless** - Blocks you didn't touch keep their exact bytes.
- **Safe writes** - Checksum guard, MySQL lock, automatic snapshot, read-back check, revert on mismatch.
- **Undo** - List and restore snapshots; restores are snapshotted too.
- **Structure validation** - Every write is checked against Divi's own module catalog: sections, rows, columns, child modules and unknown module names. An edit that would break the structure is refused before anything is saved; legacy quirks already on a page never block you.
- **Theme Builder** - Create the site-wide header and footer, or templates for specific pages, and edit any header/footer layout with the same snapshotted tree edits.
- **Divi Library** - List saved layouts, sections, rows and modules; save part of a page to the library (global items replace the block with a live reference); insert library items into pages. Edit a global item once and every page that uses it changes.
- **Design system** - Change global colors and design variables through Divi's own API, with a site-wide undo.
- **Cross-site transfer** - Copy a page or a header/body/footer between your sites, carrying the colors, variables and images it uses.
- **Guidance built in** - An agent skill with the verified Divi 5 attribute paths and the safe edit loop.
- **SEO** - Title, description, focus keyword, canonical and noindex for Rank Math, Yoast SEO, The SEO Framework or SEOPress. Change one page, or plan a bulk change, review the diff, and apply it; a plan is refused if anything changed in between. Every SEO change can be undone.
- **Check and copy** - Read the rendered page text to verify output; duplicate a page byte-for-byte.
- **Runs anywhere WordPress does** - MySQL hosts, LocalWP, wp-env, and SQLite sites like WordPress Studio.
- **Native Divi** - Cache flush and design data go through Divi's own APIs.
- **Many sites** - Named site profiles in one server.
- **Everyday WordPress too** - Posts and pages (titles, slugs, status, excerpts), categories and tags, media uploads with alt text, navigation menus, and the site title, through core WordPress REST. Divi layouts stay with the Divi tools, so they are always validated and snapshotted.
- **Easy updates** - The WordPress plugin updates from the Plugins screen like any other.

## Getting Started

1. Install the WordPress plugin: download `mcp-bridge-for-divi-<version>.zip` from the [latest release](https://github.com/MrDemonWolf/mcp-for-divi/releases/latest), upload it under Plugins → Add New → Upload Plugin, and activate it. Later updates show up on the Plugins screen like any other plugin.
2. Create an Application Password: WP Admin → Users → Profile.
3. Install the AI side:

   ```bash
   # Claude Code
   claude plugin marketplace add MrDemonWolf/agent-den
   claude plugin install divi-mcp@mrdemonwolf

   # Codex
   codex plugin marketplace add MrDemonWolf/agent-den
   codex plugin add divi-mcp@mrdemonwolf

   # Gemini CLI
   gemini extensions install https://github.com/MrDemonWolf/mcp-for-divi
   ```

4. Save the password in your keychain and add the site to `~/.config/divi-mcp/sites.json` (steps in [`plugin/README.md`](plugin/README.md)). Until then the server offers one tool, `divi_setup`, that prints the steps.

## Connect over HTTP

No local server needed: with the free [MCP Adapter](https://wordpress.org/plugins/mcp-adapter/) plugin (tested with 0.7.2) active next to the bridge, WordPress serves the Divi tools itself at:

```
https://example.com/wp-json/mdw-divi-mcp/v1/mcp
```

Sites without pretty permalinks use `https://example.com/?rest_route=/mdw-divi-mcp/v1/mcp`. Sign in with an Application Password as HTTP Basic auth. In Claude Code, keep the password in your keychain and build the header on demand:

```json
{
  "mcpServers": {
    "divi": {
      "type": "http",
      "url": "https://example.com/wp-json/mdw-divi-mcp/v1/mcp",
      "headersHelper": "printf '{\"Authorization\":\"Basic %s\"}' \"$(printf 'admin:%s' \"$(security find-generic-password -s divi-mcp-mysite -w)\" | base64)\""
    }
  }
}
```

The endpoint offers the page, design, Theme Builder, SEO, Library and Secure Custom Fields tools (named `divi-mcp-page-get` and so on) with the same checksums, structure checks and snapshots. Cross-site transfer and the plain WordPress tools stay in the local server. OAuth sign-in will come from the MCP Adapter. Without the adapter, the plugin works exactly as before.

## Development

```bash
bun run check    # typecheck, unit tests, build
bun run wp:up    # local WordPress + Divi on http://localhost:8890 (needs Docker and your Divi zip)
bun run e2e      # live end-to-end test
bun run e2e:remote   # live test of the HTTP endpoint (MCP Adapter)
bun run parity   # PHP and TypeScript give identical results
```

See `docs/design.md` for the architecture and roadmap.

## License

GPL-3.0-or-later. Copyright © 2026 MrDemonWolf, Inc. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Brand artwork (the divi-mcp logo and the MrDemonWolf mascot) is not covered by the GPL; all rights reserved.
