# Streamer site example

A real design built only through divi-mcp's MCP tools: the MrDemonWolf Twitch
site (copy from the approved bio kit, brand from the website repo's brand kit).
It doubles as a full rebuild test: reset, build, validate, screenshot.

```bash
examples/streamer/run.sh ~/Sites/divi-mcp-test http://divi-mcp-test.local
```

- `reset.sh` empties a WordPress Studio **test** site (refuses any folder
  without "test" in its name) and imports the official mascot art.
- `build.mjs` creates the home page, the default Theme Builder header and
  footer, and SEO, through `divi_page_create`, `divi_theme_builder` and
  `divi_seo`, then validates each layout.
- `screenshot.mjs` captures desktop and phone shots through Chrome DevTools.

Brand artwork is © 2026 MrDemonWolf, Inc., all rights reserved (see the root
LICENSE). The Twitch player is not embedded: Twitch requires an HTTPS parent
site, and the local test site is plain http.
