#!/usr/bin/env node
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
// End-to-end check for the remote endpoint: talks MCP over HTTP straight to
// WordPress (MCP Adapter + the plugin's abilities), no local Node server.
// Creates draft pages and library items titled "divi-mcp e2e-remote …".
//   DIVI_MCP_CONFIG=.local/sites.json node apps/mcp/scripts/e2e-remote.mjs
//   SITE=<profile>    profile to test (default: the config default)
//   E2E_NO_WPCLI=1    skip the role checks (they create users with WP-CLI)
//   E2E_WP="<cmd>"    WP-CLI command for the site (default: wp-env's `wp`)
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../dist/config.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const config = loadConfig();
const site = config.sites.get(process.env.SITE ?? config.defaultSite);
if (!site) throw new Error(`Unknown site ${process.env.SITE}`);
const endpoint = new URL(`${site.url}/?rest_route=/mdw-divi-mcp/v1/mcp`);
const basic = (user, pass) => 'Basic ' + Buffer.from(`${user}:${pass.replace(/\s+/g, '')}`).toString('base64');

// The web server closes idle keep-alive sockets while slow WP-CLI calls run; retry once on a reset.
const retryFetch = async (url, init) => {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (e?.cause?.code !== 'UND_ERR_SOCKET' && e?.cause?.code !== 'ECONNRESET') throw e;
    return fetch(url, init);
  }
};
const connect = async (user, pass) => {
  const client = new Client({ name: 'e2e-remote', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { fetch: retryFetch, requestInit: { headers: { Authorization: basic(user, pass) } } }));
  return client;
};
const client = await connect(site.user, site.appPassword);

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failed++;
};
const callAs = async (c, name, args = {}) => {
  const r = await c.callTool({ name: `divi-mcp-${name}`, arguments: args });
  const t = r.content?.[0]?.text ?? '';
  return { error: !!r.isError, text: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() };
};
const call = (name, args) => callAs(client, name, args);
const checksumOf = async (pid) => (await call('page-get', { id: pid })).json?.checksum;
const created = [];

// --- Endpoint and tool list ---
const unauth = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '0' } } }) });
ok(unauth.status === 401 || unauth.status === 403, `an unauthenticated request is refused (HTTP ${unauth.status})`);

const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
const want = ['cache-flush', 'design-get', 'design-set', 'fields', 'handshake', 'library', 'page-create', 'page-edit', 'page-find', 'page-get', 'page-list', 'page-write', 'presets', 'seo', 'snapshots', 'theme-builder'].map((n) => `divi-mcp-${n}`);
ok(JSON.stringify(names) === JSON.stringify(want), `${tools.length} tools, ${(JSON.stringify(tools).length / 1024).toFixed(1)} KB of definitions`);
ok(tools.find((t) => t.name === 'divi-mcp-page-get')?.annotations?.readOnlyHint === true, 'read-only tools carry readOnlyHint');

const hs = await call('handshake');
ok(!hs.error && hs.json?.divi5, `handshake: plugin ${hs.json?.plugin}, WP ${hs.json?.wordpress}, Divi ${hs.json?.divi}, MCP Adapter ${hs.json?.mcp_adapter}`);

// --- Pages ---
const text = (label, html) =>
  `<!-- wp:divi/text {"module":{"meta":{"adminLabel":{"desktop":{"value":"${label}"}}}},"content":{"innerContent":{"desktop":{"value":"${html}"}}},"builderVersion":"5.18.2"} /-->`;
const markup = `<!-- wp:divi/section {"module":{"meta":{"adminLabel":{"desktop":{"value":"Hero"}}}},"builderVersion":"5.18.2"} -->
<!-- wp:divi/row {"builderVersion":"5.18.2"} -->
<!-- wp:divi/column {"builderVersion":"5.18.2"} -->
${text('Heading', '\\u003ch1\\u003eHowl at the moon\\u003c/h1\\u003e')}
<!-- wp:divi/button {"button":{"innerContent":{"desktop":{"value":{"text":"Join the pack","linkUrl":"/contact"}}}},"builderVersion":"5.18.2"} /-->
<!-- /wp:divi/column -->
<!-- /wp:divi/row -->
<!-- /wp:divi/section -->`;

const page = await call('page-create', { title: 'divi-mcp e2e-remote', markup });
const id = page.json?.id;
if (id) created.push(id);
ok(!page.error && id, `create page #${id}`);

const got = await call('page-get', { id });
const c1 = got.json?.checksum;
ok(/^[0-9a-f]{64}$/.test(c1 ?? '') && got.json?.text?.includes('text [Heading] "Howl at the moon"'), 'outline shows labelled text with path and a checksum');
const original = (await call('page-get', { id, view: 'markup' })).json?.text;

const found = await call('page-find', { id, module: 'button' });
ok(found.json?.hits?.[0]?.path === '0.0.0.0.1', `find button → ${found.json?.hits?.[0]?.path}`);

const ops = [
  { op: 'set_attrs', path: '0.0.0.0.0', patch: { content: { innerContent: { desktop: { value: '<h1>Edited over HTTP</h1>' } } } } },
  { op: 'insert', parent: '0.0.0.0', index: 1, markup: text('Intro', 'A new paragraph') },
];
const dry = await call('page-edit', { id, checksum: c1, ops, dry_run: true });
ok(dry.json?.dry_run && dry.json.log.length === 2 && (await checksumOf(id)) === c1, 'dry run reports 2 ops without writing');

const edit = await call('page-edit', { id, checksum: c1, ops, reason: 'e2e-remote edit' });
ok(!edit.error && edit.json?.snapshot_id, `edit saved, snapshot #${edit.json?.snapshot_id}`);
ok((await call('page-get', { id, view: 'rendered' })).json?.text?.includes('Edited over HTTP'), 'rendered view shows the edit');

const stale = await call('page-edit', { id, checksum: c1, ops: [{ op: 'remove', path: '0.0.0.0.0' }] });
ok(stale.error && /changed since you read it/.test(stale.text), 'stale checksum is refused');

const c2 = await checksumOf(id);
const broken = await call('page-edit', { id, checksum: c2, ops: [
  { op: 'insert', parent: '0', index: 0, markup: text('Loose', 'not in a section') },
  { op: 'insert', parent: '0.1.0.0', markup: '<!-- wp:divi/accordion-item {"builderVersion":"5.18.2"} /-->' },
] });
ok(broken.error && /needs_section/.test(broken.text) && /child_outside_parent/.test(broken.text), 'an edit that breaks Divi structure is refused');
ok((await checksumOf(id)) === c2, 'the refused edit saved nothing');

const snaps = await call('snapshots', { id });
ok(snaps.json?.snapshots?.length === 1, `${snaps.json?.snapshots?.length} snapshot listed`);
const pv = await call('snapshots', { id, preview: snaps.json?.snapshots?.[0]?.id });
ok(!pv.error && pv.json?.restore_with?.checksum === c2 && Array.isArray(pv.json?.would_add), 'restore preview over HTTP returns the plan and the checksum to restore with');
const restored = await call('snapshots', { id, restore: snaps.json?.snapshots?.[0]?.id, checksum: c2 });
ok(!restored.error && restored.json?.checksum === c1, 'restore brings back the original checksum');
ok((await call('page-get', { id, view: 'markup' })).json?.text === original, 'restored markup is byte-for-byte the original');
ok((await call('snapshots', { id })).json?.snapshots?.length === 2, 'the restore itself was snapshotted (undoable)');

const write = await call('page-write', { id, checksum: c1, markup: markup.replace('Join the pack', 'Join us') });
ok(!write.error && write.json?.snapshot_id, 'page-write replaces the whole markup');

// --- Design, cache ---
const design = await call('design-get', { section: 'colors' });
ok(!design.error && design.json && typeof design.json === 'object', 'design-get reads global colors');
const presets = await call('presets', { action: 'list' });
ok(!presets.error, 'presets list works');
const flush = await call('cache-flush', { id });
ok(!flush.error && flush.json?.via, `cache flush via ${flush.json?.via}`);

// --- SEO (when an SEO plugin is active) ---
const seo0 = await call('seo', { action: 'get', id });
const provider = seo0.json?.pages?.[0]?.provider;
if (provider) {
  const before = seo0.json.pages[0].fields ?? {};
  const set = await call('seo', { action: 'set', id, fields: { title: 'e2e-remote SEO title' } });
  ok(!set.error && set.json?.snapshot_id, `seo set via ${provider} (snapshot #${set.json?.snapshot_id})`);
  ok((await call('seo', { action: 'get', id })).json?.pages?.[0]?.fields?.title === 'e2e-remote SEO title', 'seo get reads the new title');
  const undo = await call('snapshots', { id, restore: set.json?.snapshot_id });
  ok(!undo.error && ((await call('seo', { action: 'get', id })).json?.pages?.[0]?.fields?.title ?? '') === (before.title ?? ''), 'seo restore puts the old title back');
} else {
  console.log(`SKIP  seo (no SEO plugin active: ${seo0.text.slice(0, 80)})`);
}

// --- Library ---
const libPage = (await call('page-create', { title: 'divi-mcp e2e-remote library', markup, status: 'publish' })).json?.id;
if (libPage) created.push(libPage);
const globalSaved = await call('library', { action: 'save', name: 'divi-mcp e2e-remote hero (global)', global: true, id: libPage, path: '0.0', checksum: await checksumOf(libPage) });
const gid = globalSaved.json?.id;
ok(!globalSaved.error && globalSaved.json?.item?.global && globalSaved.json?.page?.snapshot_id, `global section saved (#${gid}) and the page linked to it`);
ok(/0\.0 global-layout/.test((await call('page-get', { id: libPage })).json?.text ?? ''), 'the page now holds a reference block');
const listed = await call('library', { action: 'list', search: 'divi-mcp e2e-remote hero' });
ok(listed.json?.items?.some((i) => i.id === gid), 'library list finds the item');
const insG = await call('library', { action: 'insert', id: libPage, item: gid, parent: '0', checksum: await checksumOf(libPage) });
ok(!insG.error && insG.json?.linked === true, 'a global item is inserted as a reference');
const itemEdit = await call('page-edit', { id: gid, checksum: await checksumOf(gid), ops: [{ op: 'set_attrs', path: '0.0.0.0.0', patch: { content: { innerContent: { desktop: { value: '<h1>Edited once, shown everywhere</h1>' } } } } }] });
ok(!itemEdit.error && itemEdit.json?.snapshot_id, 'the global item is edited like a page');
await call('cache-flush', { id: libPage });
const libRendered = (await call('page-get', { id: libPage, view: 'rendered' })).json?.text ?? '';
ok(libRendered.split('Edited once, shown everywhere').length === 3, 'both references render the edited global item');
const linkGuard = await call('page-edit', { id: libPage, checksum: await checksumOf(libPage), ops: [{ op: 'set_attrs', path: '0.0', patch: { globalModule: '1' } }] });
ok(linkGuard.error && /global/i.test(linkGuard.text), 'edits to a global Library link are refused');

// --- Theme Builder ---
const tbList = await call('theme-builder', { action: 'list' });
const tbHeader = tbList.json?.templates?.find((t) => t.default)?.header?.id;
ok(!tbList.error && Array.isArray(tbList.json?.templates), `theme builder list (${tbList.json?.templates?.length} template(s))`);

// --- Roles over the MCP endpoint (needs WP-CLI) ---
if (!process.env.E2E_NO_WPCLI) {
  const [cmd, ...pre] = process.env.E2E_WP ? process.env.E2E_WP.split(' ') : ['npx', '-y', '@wordpress/env@12.2.0', 'run', 'cli', 'wp'];
  const wp = (...args) => {
    try {
      return execFileSync(cmd, [...pre, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .trim().split('\n').filter((l) => !/^(ℹ|✔|Starting|Ran )/.test(l.trim())).pop()?.trim() ?? '';
    } catch {
      return '';
    }
  };
  const userWithPass = (login, role) => {
    wp('user', 'delete', login, '--yes', '--reassign=1');
    wp('user', 'create', login, `${login}@example.test`, `--role=${role}`);
    return wp('user', 'application-password', 'create', login, 'e2e-remote', '--porcelain');
  };
  const edPass = userWithPass('e2e_remote_editor', 'editor');
  const subPass = userWithPass('e2e_remote_sub', 'subscriber');
  const editor = await connect('e2e_remote_editor', edPass);
  if (tbHeader) {
    const hdr = await callAs(editor, 'page-get', { id: tbHeader });
    ok(hdr.error, `an Editor cannot read the site-wide header layout #${tbHeader}`);
  } else {
    console.log('SKIP  no default Theme Builder header on this site');
  }
  const tbSave = await callAs(editor, 'theme-builder', { action: 'save', default: true, header: { layout_id: 0, enabled: false } });
  ok(tbSave.error, 'an Editor cannot change Theme Builder templates');
  ok(!(await callAs(editor, 'page-get', { id })).error, 'an Editor can still read ordinary pages');
  const ds = await callAs(editor, 'design-set', { colors: { 'gcid-e2e-remote': { color: '#000000', label: 'x' } } });
  ok(ds.error, 'an Editor cannot change global design');
  const fi = await callAs(editor, 'fields', { action: 'import', items: [{ key: 'group_e2e_remote_ed', title: 'x', fields: [] }], dry_run: false });
  ok(fi.error, 'an Editor cannot import SCF definitions');
  await editor.close();
  let subRefused = false;
  try {
    const sub = await connect('e2e_remote_sub', subPass);
    subRefused = (await callAs(sub, 'page-list', {})).error;
    await sub.close();
  } catch {
    subRefused = true;
  }
  ok(subRefused, 'a Subscriber is refused by the endpoint');
  wp('user', 'delete', 'e2e_remote_editor', '--yes', '--reassign=1');
  wp('user', 'delete', 'e2e_remote_sub', '--yes', '--reassign=1');
  if (gid) wp('post', 'delete', String(gid), '--force');
}

// --- Secure Custom Fields (when SCF is active) ---
const scf = await call('fields', { action: 'list' });
if (scf.error && /not active/.test(scf.text)) {
  console.log('SKIP  Secure Custom Fields is not active');
} else {
  const group = { key: 'group_e2e_remote', title: 'E2E remote fields', location: [[{ param: 'post_type', operator: '==', value: 'page' }]],
    fields: [{ key: 'field_e2e_remote_tag', name: 'e2e_remote_tag', label: 'Tag', type: 'text' }] };
  const plan = await call('fields', { action: 'import', items: [group] });
  ok(plan.json?.dry_run && plan.json?.plan?.[0]?.action === 'create', 'SCF import previews by default');
  const applied = await call('fields', { action: 'import', items: [group], dry_run: false, reason: 'e2e-remote' });
  ok(!applied.error && applied.json?.snapshot_id, `SCF import applied, snapshot #${applied.json?.snapshot_id}`);
  const vals = await call('fields', { action: 'values', id });
  ok(vals.json?.fields?.some((f) => f.name === 'e2e_remote_tag'), 'the page lists the imported field');
  const set = await call('fields', { action: 'set', id, values: { e2e_remote_tag: 'howl' }, checksum: vals.json?.checksum });
  ok(!set.error && set.json?.stored?.e2e_remote_tag === 'howl', 'field value set and read back over HTTP');
  const undo = await call('snapshots', { id: 0, restore: applied.json?.snapshot_id });
  ok(!undo.error && !(await call('fields', { action: 'list' })).json?.groups?.some((g) => g.key === 'group_e2e_remote'), 'restoring the import snapshot removes the field group');
}

// --- Clean up the pages this run made ---
for (const pid of created) {
  await retryFetch(`${site.url}/?rest_route=/wp/v2/pages/${pid}&force=true`, { method: 'DELETE', headers: { Authorization: basic(site.user, site.appPassword) } });
}

await client.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
