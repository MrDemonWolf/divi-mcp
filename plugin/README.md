# Divi MCP plugin

Agent plugin for Claude Code and Codex; the repo root also holds a Gemini CLI extension (`gemini-extension.json`). It runs the divi-mcp server
(`server/index.mjs`, a single bundled file built from `apps/mcp`; don't edit it
by hand, run `bun run bundle`).

## Setup

1. Install and activate the **MCP Bridge for Divi** plugin on your WordPress site.
2. Create an Application Password: WP Admin → Users → Profile.
3. Tell divi-mcp about the site, either:
   - **Recommended (works in Claude, Codex and Gemini):** save the password in the macOS Keychain and list the site in `~/.config/divi-mcp/sites.json`:
     ```bash
     security add-generic-password -a "$USER" -s divi-mcp-mysite -w
     ```
     ```json
     { "default": "mysite", "sites": { "mysite": { "url": "https://example.com", "user": "you",
       "appPasswordCommand": ["security", "find-generic-password", "-s", "divi-mcp-mysite", "-w"] } } }
     ```
     Add more sites under `sites`; tools take a `site` name.
   - **One site, Claude Code only:** it can ask for the URL, username and password at install and keeps the password in your keychain.

Until a site is set up, the plugin shows one tool, `divi_setup`, that prints these steps.

## Privacy

divi-mcp runs on your computer and talks only to the WordPress sites you
configure. It sends no data to MrDemonWolf or anyone else. Your Application
Password stays in your keychain, environment, or config file.
