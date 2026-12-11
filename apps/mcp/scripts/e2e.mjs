#!/usr/bin/env node
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
// End-to-end check: drives the built MCP server over stdio against a live site
// (normally the local wp-env from scripts/dev-wp.sh). Creates one draft page.
//   DIVI_MCP_CONFIG=.local/sites.json node apps/mcp/scripts/e2e.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const transport = new StdioClientTransport({ command: 'node', args: [root + 'apps/mcp/dist/index.js'], env: { ...process.env, DIVI_MCP_UPLOAD_DIRS: root + 'assets' } });
const client = new Client({ name: 'e2e', version: '0' });
await client.connect(transport);

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failed++;
};
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const t = r.content?.[0]?.text ?? '';
  return { error: !!r.isError, text: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() };
};
const checksumOf = (t) => t.match(/checksum=([0-9a-f]{64})/)?.[1];

const { tools } = await client.listTools();
const bytes = JSON.stringify(tools).length;
ok(tools.length <= 22, `${tools.length} tools, ${(bytes / 1024).toFixed(1)} KB of definitions`);

const sites = await call('divi_sites');
const hs = sites.json?.find((s) => s.default) ?? sites.json?.[0];
ok(hs && !hs.error && hs.divi5, `handshake: plugin ${hs?.plugin}, WP ${hs?.wordpress}, Divi ${hs?.divi}`);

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

const created = await call('divi_page_create', { title: 'divi-mcp e2e', markup, status: 'publish' });
const id = created.json?.id;
ok(!created.error && id, `create page #${id}`);

let got = await call('divi_page_get', { id });
const c1 = checksumOf(got.text);
ok(got.text.includes('text [Heading] "Howl at the moon"'), 'outline shows labelled text with path');
console.log(got.text.split('\n').map((l) => '      ' + l).join('\n'));

const html1 = await (await fetch(created.json.link)).text();
ok(html1.includes('Howl at the moon') && html1.includes('Join the pack'), 'Divi renders the created page on the front end');

const found = await call('divi_page_find', { id, module: 'button' });
const btnPath = found.json?.hits?.[0]?.path;
ok(btnPath === '0.0.0.0.1', `find button → ${btnPath}`);

const ops = [
  { op: 'set_attrs', path: '0.0.0.0.0', patch: { content: { innerContent: { desktop: { value: '<h1>Edited by divi-mcp</h1>' } } } } },
  { op: 'insert', parent: '0.0.0.0', index: 1, markup: text('Intro', 'A new paragraph') },
];
const dry = await call('divi_page_edit', { id, checksum: c1, ops, dry_run: true });
ok(dry.json?.dry_run && dry.json.log.length === 2, 'dry run reports 2 ops without writing');

const edit = await call('divi_page_edit', { id, checksum: c1, ops, reason: 'e2e edit' });
ok(!edit.error && edit.json?.snapshot_id, `edit saved, snapshot #${edit.json?.snapshot_id}`);

const stale = await call('divi_page_edit', { id, checksum: c1, ops: [{ op: 'remove', path: '0.0.0.0.0' }] });
ok(stale.error && /changed since/.test(stale.text), 'stale checksum is refused');

const html2 = await (await fetch(created.json.link)).text();
ok(html2.includes('Edited by divi-mcp') && html2.includes('A new paragraph') && !html2.includes('Howl at the moon'), 'front end shows the edit (cache flushed)');

const snaps = await call('divi_snapshots', { id });
ok(Array.isArray(snaps.json) && snaps.json.length === 1, `${snaps.json?.length} snapshot listed`);

const preview = await call('divi_snapshots', { id, preview: snaps.json[0].id });
const pv = preview.json ?? {};
ok(!preview.error && pv.restore_with?.checksum === edit.json.checksum && pv.would_add?.some((l) => l.includes('Howl at the moon')) && pv.would_remove?.some((l) => l.includes('Edited by divi-mcp')),
  'restore preview lists what would come back and what would go, with the checksum to restore with');
ok(checksumOf((await call('divi_page_get', { id })).text) === edit.json.checksum, 'a restore preview changes nothing');
const restored = await call('divi_snapshots', { id, ...pv.restore_with });
ok(!restored.error && restored.json?.checksum === c1, 'restore brings back the exact original bytes');

const html3 = await (await fetch(created.json.link)).text();
ok(html3.includes('Howl at the moon') && !html3.includes('Edited by divi-mcp'), 'front end shows the restored page');

const after = await call('divi_snapshots', { id });
ok(after.json?.length === 2, 'the restore itself was snapshotted (undoable)');

const rendered = await call('divi_page_get', { id, view: 'rendered' });
ok(/rendered [1-9]\d+ bytes/.test(rendered.text) && rendered.text.includes('Howl at the moon'), 'rendered view returns the visible text Divi renders');

const dup = await call('divi_page_create', { from_id: id, title: 'divi-mcp e2e copy' });
const srcMarkup = (await call('divi_page_get', { id, view: 'markup' })).text.split('\n\n').slice(1).join('\n\n');
const dupMarkup = dup.json ? (await call('divi_page_get', { id: dup.json.id, view: 'markup' })).text.split('\n\n').slice(1).join('\n\n') : '';
ok(!dup.error && dup.json?.source_id === id && dupMarkup === srcMarkup, 'duplicate is a byte-for-byte copy');

const stamp = `e2e header ${Date.now()}`;
const tbMarkup = `<!-- wp:divi/section {"builderVersion":"5.18.2"} -->\n<!-- wp:divi/row {"builderVersion":"5.18.2"} -->\n<!-- wp:divi/column {"builderVersion":"5.18.2"} -->\n${text('TB header', stamp)}\n<!-- /wp:divi/column -->\n<!-- /wp:divi/row -->\n<!-- /wp:divi/section -->`;
const tb = await call('divi_theme_builder', { action: 'save', default: true, header: { markup: tbMarkup, title: 'e2e header' } });
const headerId = tb.json?.template?.header?.id;
ok(!tb.error && headerId && tb.json.created_layouts.includes(headerId), `default template got a new header layout (#${headerId})`);
const tbList = await call('divi_theme_builder', { action: 'list' });
ok(tbList.json?.templates?.some((t) => t.default && t.header?.id === headerId), 'theme builder list shows the default template with that header');
const htmlTb = await (await fetch(created.json.link)).text();
ok(htmlTb.includes(stamp), 'front end renders the new Theme Builder header');
const hdrCk = checksumOf((await call('divi_page_get', { id: headerId })).text);
const hdrEdit = await call('divi_page_edit', { id: headerId, checksum: hdrCk, ops: [{ op: 'set_attrs', path: '0.0.0.0.0', patch: { content: { innerContent: { desktop: { value: `${stamp} edited` } } } } }] });
ok(!hdrEdit.error && hdrEdit.json?.snapshot_id && (await (await fetch(created.json.link)).text()).includes(`${stamp} edited`), 'header layout edits are snapshotted and show on the front end');
const prev = tb.json?.previous ?? {};
const back = await call('divi_theme_builder', { action: 'save', default: true, header: { layout_id: prev.header?.id ?? 0, enabled: prev.header?.enabled ?? true } });
ok(!back.error && back.json?.template?.header?.id === (prev.header?.id || undefined), 'the site\'s previous header is put back');

const val = await call('divi_page_get', { id, view: 'validate' });
ok(/0 error\(s\)/.test(val.text), 'page built by the tools validates clean against Divi\'s catalog');
const vck = checksumOf(val.text);
const broken = await call('divi_page_edit', { id, checksum: vck, ops: [
  { op: 'insert', parent: '0', index: 0, markup: text('Loose', 'not in a section') },
  { op: 'insert', parent: '0.1.0.0', markup: '<!-- wp:divi/accordion-item {"builderVersion":"5.18.2"} /-->' },
] });
ok(broken.error && /needs_section/.test(broken.text) && /child_outside_parent/.test(broken.text), 'an edit that breaks Divi structure is refused');
ok(checksumOf((await call('divi_page_get', { id })).text) === vck, 'the refused edit saved nothing');

// --- SEO (runs when an SEO plugin is active; scripts/dev-wp.sh installs Rank Math) ---
const seo0 = await call('divi_seo', { action: 'get', id });
if (seo0.json?.[0]?.provider) {
  const headOf = async () => { const h = await (await fetch(created.json.link)).text(); return { title: h.match(/<title>([^<]*)<\/title>/)?.[1]?.replace(/&amp;/g, '&'), robots: h.match(/<meta name="robots" content="([^"]*)"/)?.[1] ?? '' }; };
  const seoSet = await call('divi_seo', { action: 'set', id, fields: { title: 'e2e SEO title & more', description: 'An end-to-end description that is long enough to look like a real meta description for a page.' } });
  ok(!seoSet.error && (await headOf()).title === 'e2e SEO title & more', `SEO title reaches the page via ${seo0.json[0].label}`);
  await call('divi_seo', { action: 'set', id, fields: { noindex: true } });
  const ni = (await headOf()).robots;
  await call('divi_seo', { action: 'set', id, fields: { noindex: false } });
  const ix = (await headOf()).robots;
  ok(/noindex/.test(ni) && !/noindex/.test(ix), 'noindex on and off reach the robots tag');
  const items = [{ id, fields: { title: 'e2e bulk title' } }];
  const seoPlan = await call('divi_seo', { action: 'plan', items });
  await call('divi_seo', { action: 'set', id, fields: { title: 'changed after plan' } });
  const seoStale = await call('divi_seo', { action: 'apply', items, plan_hash: seoPlan.json.plan_hash });
  const seoPlan2 = await call('divi_seo', { action: 'plan', items });
  const seoApply = await call('divi_seo', { action: 'apply', items, plan_hash: seoPlan2.json.plan_hash });
  ok(seoStale.error && !seoApply.error && (await headOf()).title === 'e2e bulk title', 'bulk SEO: stale plan refused, fresh plan applied');
  const seoUndo = await call('divi_snapshots', { id, restore: seoSet.json.snapshot_id });
  const seoBack = await call('divi_seo', { action: 'get', id });
  ok(!seoUndo.error && JSON.stringify(seoBack.json[0].fields) === JSON.stringify(seo0.json[0].fields), 'SEO undo restores the original fields');
} else {
  console.log('SKIP  SEO checks (no SEO plugin active)');
}

// --- Design writes through Divi's GlobalData API, with site-wide undo ---
const designBefore = await call('divi_design_get', {});
const dset = await call('divi_design_set', {
  colors: { 'gcid-e2e-ink': { color: '#123456', label: 'e2e ink' } },
  variables: { numbers: { 'gvid-e2e-gap': { value: '24px', label: 'e2e gap' } } },
  reason: 'e2e',
});
const designAfter = await call('divi_design_get', {});
ok(!dset.error && designAfter.json?.colors?.['gcid-e2e-ink']?.color === '#123456' && designAfter.json?.variables?.numbers?.['gvid-e2e-gap']?.value === '24px', 'design write adds a global color and a design variable');
const designUndo = await call('divi_snapshots', { id: 0, restore: dset.json?.snapshot_id });
const designRestored = await call('divi_design_get', {});
const gapBefore = designBefore.json?.variables?.numbers?.['gvid-e2e-gap'];
const gap = designRestored.json?.variables?.numbers?.['gvid-e2e-gap'];
const gapOk = gapBefore ? gap?.value === gapBefore.value : !gap || gap.status === 'archived';
const inkOk = !!designBefore.json?.colors?.['gcid-e2e-ink'] === !!designRestored.json?.colors?.['gcid-e2e-ink'];
ok(!designUndo.error && inkOk && gapOk, 'design undo (divi_snapshots id=0) puts colors and variables back (new variables are archived; Divi never drops ids)');
ok(JSON.stringify(Object.keys(designRestored.json?.colors ?? {}).sort()) === JSON.stringify(Object.keys(designBefore.json?.colors ?? {}).sort()), 'design undo leaves the original color set');

// --- Presets through Divi's GlobalPreset API ---
const pid = `e2e${Date.now().toString(36)}`;
const pimp = await call('divi_presets', { action: 'import', reason: 'e2e', presets: { module: { 'divi/button': { items: { [pid]: { id: pid, name: 'e2e primary', moduleName: 'divi/button', version: '5.18.2', type: 'module', attrs: { button: { decoration: { background: { desktop: { value: { color: '#3AAEE3' } } } } } } } } } } } });
const plist = await call('divi_presets', { action: 'list', module: 'divi/button' });
const realId = pimp.json?.preset_id_mappings?.module?.[pid] ?? pid;
ok(!pimp.error && plist.json?.module?.['divi/button']?.some((p) => p.id === realId && p.name === 'e2e primary'), 'preset imported through Divi and listed');
const pupd = await call('divi_presets', { action: 'update', module: 'divi/button', id: realId, label: 'e2e primary (edited)', attrs: { button: { decoration: { border: { desktop: { value: { radius: { topLeft: '8px', topRight: '8px', bottomLeft: '8px', bottomRight: '8px', sync: 'on' } } } } } } } });
const plist2 = await call('divi_presets', { action: 'list', module: 'divi/button' });
const edited = plist2.json?.module?.['divi/button']?.find((p) => p.id === realId);
ok(!pupd.error && edited?.name === 'e2e primary (edited)', 'preset updated (name and attrs)');
await call('divi_snapshots', { id: 0, restore: pimp.json?.snapshot_id });
const plist3 = await call('divi_presets', { action: 'list', module: 'divi/button' });
ok(!(plist3.json?.module?.['divi/button'] ?? []).some((p) => p.id === realId), 'undo of the import removes the preset again');

const design = await call('divi_design_get', { section: 'colors' });
ok(!design.error && design.json?.colors, `design colors read (${Object.keys(design.json?.colors ?? {}).length} entries)`);

const flush = await call('divi_cache_flush', { id });
ok(!flush.error && flush.json?.via === 'divi', `cache flush via ${flush.json?.via}`);

// --- Divi Library ---
const libPage = (await call('divi_page_create', { title: 'divi-mcp e2e library', markup, status: 'publish' })).json?.id;
const read = async (pid) => checksumOf((await call('divi_page_get', { id: pid })).text);
const copySaved = await call('divi_library', { action: 'save', name: 'divi-mcp e2e hero (copy)', id: libPage, path: '0.0', checksum: await read(libPage), categories: ['divi-mcp e2e'] });
ok(!copySaved.error && copySaved.json?.item?.type === 'section' && copySaved.json?.item?.global === false && copySaved.json?.page_unchanged, `section saved to the library (#${copySaved.json?.id})`);
const libList = await call('divi_library', { action: 'list', type: 'section', search: 'divi-mcp e2e hero' });
ok(libList.json?.some((i) => i.id === copySaved.json?.id && i.categories.includes('divi-mcp e2e')), 'library list filters by type and shows categories');

const globalSaved = await call('divi_library', { action: 'save', name: 'divi-mcp e2e hero (global)', global: true, id: libPage, path: '0.0', checksum: await read(libPage) });
ok(!globalSaved.error && globalSaved.json?.item?.global && globalSaved.json?.page?.snapshot_id, `global section saved and the page linked to it (snapshot ${globalSaved.json?.page?.snapshot_id})`);
const linkedOutline = (await call('divi_page_get', { id: libPage })).text;
ok(/0\.0 global-layout/.test(linkedOutline), 'the page now holds a reference block');
ok((await call('divi_page_get', { id: libPage, view: 'rendered' })).text.includes('Howl at the moon'), 'the referenced section renders on the page');

const gid = globalSaved.json?.id;
const itemEdit = await call('divi_page_edit', { id: gid, checksum: await read(gid), ops: [{ op: 'set_attrs', path: '0.0.0.0.0', patch: { content: { innerContent: { desktop: { value: '<h1>Edited once, shown everywhere</h1>' } } } } }] });
ok(!itemEdit.error && itemEdit.json?.snapshot_id, 'the global item is edited like a page (snapshotted)');
await call('divi_cache_flush', { id: libPage });
ok((await call('divi_page_get', { id: libPage, view: 'rendered' })).text.includes('Edited once, shown everywhere'), 'editing the global item changes the page that references it');

const ins = await call('divi_library', { action: 'insert', id: libPage, item: copySaved.json?.id, parent: '0', checksum: await read(libPage) });
ok(!ins.error && ins.json?.linked === false, 'a non-global item is inserted as a copy');
const insG = await call('divi_library', { action: 'insert', id: libPage, item: gid, parent: '0', index: 0, checksum: await read(libPage) });
ok(!insG.error && insG.json?.linked === true, 'a global item is inserted as a reference');
const finalOutline = (await call('divi_page_get', { id: libPage })).text;
ok(/0\.0 global-layout/.test(finalOutline) && /0\.1 global-layout/.test(finalOutline) && /0\.2 section \[Hero\]/.test(finalOutline), 'page holds reference, reference, copied section in order');
const staleIns = await call('divi_library', { action: 'insert', id: libPage, item: gid, parent: '0', checksum: 'stale' });
ok(staleIns.error && /changed since/.test(staleIns.text), 'insert with a stale checksum is refused');

// --- Basic WordPress tools (core REST) ---
const info = await call('wp_site', { action: 'info' });
ok(!info.error && info.json?.name && info.json?.user?.roles?.includes('administrator'), `wp_site info (${info.json?.name}, as ${info.json?.user?.name})`);
const settings = await call('wp_site', { action: 'settings' });
ok(!settings.error && typeof settings.json?.title === 'string', 'wp_site reads reading settings');

const wpPost = await call('wp_content', { action: 'create', type: 'post', fields: { title: 'divi-mcp e2e plain post', content: '<!-- wp:paragraph --><p>Hello</p><!-- /wp:paragraph -->' } });
ok(!wpPost.error && wpPost.json?.status === 'draft', `wp_content creates a draft post (#${wpPost.json?.id})`);
const renamed = await call('wp_content', { action: 'update', type: 'post', id: wpPost.json?.id, fields: { title: 'divi-mcp e2e renamed', excerpt: 'Short.' } });
ok(renamed.json?.title === 'divi-mcp e2e renamed', 'wp_content updates title and excerpt');
const diviRefused = await call('wp_content', { action: 'update', type: 'page', id, fields: { content: '<p>overwrite</p>' } });
ok(diviRefused.error && /divi_page/.test(diviRefused.text), 'wp_content refuses to overwrite a Divi layout');
const diviGet = await call('wp_content', { action: 'get', type: 'page', id });
ok(diviGet.json?.divi === true && diviGet.json?.content === null, 'wp_content get points Divi layouts to divi_page_get');
const listed = await call('wp_content', { action: 'list', type: 'post', search: 'divi-mcp e2e renamed' });
ok(listed.json?.some((p) => p.id === wpPost.json?.id), 'wp_content lists and searches');

let cat = (await call('wp_terms', { action: 'list', taxonomy: 'category', search: 'divi-mcp e2e' })).json?.find((t) => t.name === 'divi-mcp e2e');
if (!cat) cat = (await call('wp_terms', { action: 'create', taxonomy: 'category', fields: { name: 'divi-mcp e2e' } })).json;
ok(cat?.id, `wp_terms category ready (#${cat?.id})`);
const tagged = await call('wp_content', { action: 'update', type: 'post', id: wpPost.json?.id, fields: { categories: [cat.id] } });
ok(!tagged.error, 'post assigned to the category');
const inCat = await call('wp_content', { action: 'list', type: 'post', category: cat.id });
ok(inCat.json?.some((p) => p.id === wpPost.json?.id), 'wp_content lists by category');

const media = await call('wp_media', { action: 'upload', source: fileURLToPath(new URL('../../../assets/logo/divi-mcp-mark-32.png', import.meta.url)), fields: { alt_text: 'divi-mcp mark' } });
ok(!media.error && media.json?.id, `wp_media uploads a local file (#${media.json?.id})`);
const notMedia = await call('wp_media', { action: 'upload', source: fileURLToPath(new URL('../package.json', import.meta.url)) });
ok(notMedia.error && /Only media files/.test(notMedia.text), 'wp_media refuses non-media files from disk');
const outside = await call('wp_media', { action: 'upload', source: fileURLToPath(new URL('../../docs/public/divi-mcp-mark-32.png', import.meta.url)) });
ok(outside.error && /approved folder/.test(outside.text), 'wp_media refuses media outside the approved folders');
const ssrf = await call('wp_media', { action: 'upload', source: 'https://127.0.0.1/x.png' });
ok(ssrf.error && /private or local/.test(ssrf.text), 'wp_media refuses URLs that point at local addresses');
const mediaGet = await call('wp_media', { action: 'get', id: media.json?.id });
ok(mediaGet.json?.alt === 'divi-mcp mark' && mediaGet.json?.width === 32, 'alt text set and dimensions read');
const featured = await call('wp_content', { action: 'update', type: 'post', id: wpPost.json?.id, fields: { featured_media: media.json?.id } });
ok(!featured.error, 'featured image set from the upload');

const menus = await call('wp_menus', { action: 'list' });
ok(!menus.error && Array.isArray(menus.json?.locations), `wp_menus lists menus and ${menus.json?.locations?.length} locations`);
let menu = menus.json.menus.find((m) => m.name === 'divi-mcp e2e');
if (!menu) menu = (await call('wp_menus', { action: 'create', name: 'divi-mcp e2e' })).json;
ok(menu?.id, `menu ready (#${menu?.id})`);
const pageItem = await call('wp_menus', { action: 'add_item', menu: menu.id, fields: { object: 'page', object_id: id, title: 'E2E page' } });
const linkItem = await call('wp_menus', { action: 'add_item', menu: menu.id, fields: { url: 'https://example.com/', title: 'Example', parent: pageItem.json?.id, target: '_blank' } });
ok(!pageItem.error && !linkItem.error && linkItem.json?.parent === pageItem.json?.id, 'menu gets a page item and a custom-link submenu item');
const items = await call('wp_menus', { action: 'items', menu: menu.id });
ok(items.json?.some((i) => i.id === pageItem.json?.id) && items.json?.some((i) => i.url === 'https://example.com/'), 'menu items listed');
for (const it of items.json ?? []) await call('wp_menus', { action: 'remove_item', item: it.id });
ok(((await call('wp_menus', { action: 'items', menu: menu.id })).json ?? []).length === 0, 'menu items removed');

const trashed = await call('wp_content', { action: 'trash', type: 'post', id: wpPost.json?.id });
ok(trashed.json?.status === 'trash', 'wp_content moves the post to the Trash');

// --- Secure Custom Fields: definitions and values, with undo ---
const scf = await call('scf_fields', { action: 'list' });
if (scf.error && /not active/.test(scf.text)) {
  console.log('SKIP  scf_fields (Secure Custom Fields is not active on this site)');
} else {
  ok(!scf.error && scf.json?.version, `scf_fields lists definitions (SCF ${scf.json?.version})`);
  const tag = Date.now().toString(36);
  const group = {
    key: `group_dmcp_${tag}`, title: 'divi-mcp e2e fields', active: true,
    location: [[{ param: 'post_type', operator: '==', value: 'page' }]],
    fields: [
      { key: `field_dmcp_tagline_${tag}`, label: 'Tagline', name: `dmcp_tagline_${tag}`, type: 'text' },
      { key: `field_dmcp_seats_${tag}`, label: 'Seats', name: `dmcp_seats_${tag}`, type: 'number', min: 1 },
    ],
  };
  const cpt = { key: `post_type_dmcp_${tag}`, title: 'Events', post_type: `dmcp_ev_${tag}`.slice(0, 20), active: true, labels: { name: 'Events', singular_name: 'Event' }, public: true };
  const plan = await call('scf_fields', { action: 'import', items: [group, cpt] });
  ok(!plan.error && plan.json?.dry_run && plan.json.plan.every((p) => p.action === 'create'), 'scf import previews by default (both would be created)');
  const imp = await call('scf_fields', { action: 'import', items: [group, cpt], dry_run: false, reason: 'e2e' });
  ok(!imp.error && imp.json?.snapshot_id, `scf import applied with a site snapshot (#${imp.json?.snapshot_id})`);
  const listed = (await call('scf_fields', { action: 'list' })).json;
  ok(listed?.groups?.some((g) => g.key === group.key && g.fields.length === 2) && listed?.post_types?.some((p) => p.key === cpt.key), 'the new field group and post type are listed');
  const exp = await call('scf_fields', { action: 'export', keys: [group.key] });
  ok(exp.json?.items?.[0]?.fields?.length === 2, 'export returns the group with its fields');

  const vals = await call('scf_fields', { action: 'values', id });
  const tagline = `dmcp_tagline_${tag}`;
  ok(vals.json?.fields?.some((f) => f.name === tagline && f.writable) && /^[0-9a-f]{64}$/.test(vals.json?.checksum ?? ''), 'a page shows the applicable fields and a checksum');
  const stale = await call('scf_fields', { action: 'set', id, values: { [tagline]: 'x' }, checksum: '0'.repeat(64) });
  ok(stale.error && /changed since/.test(stale.text), 'a set with a stale checksum is refused');
  const bad = await call('scf_fields', { action: 'set', id, values: { [`dmcp_seats_${tag}`]: 0 }, checksum: vals.json.checksum });
  ok(bad.error && /dmcp_seats/.test(bad.text), 'SCF validation refuses a value below the field minimum');
  const set = await call('scf_fields', { action: 'set', id, values: { [tagline]: 'Howl & prowl "quoted"', [`dmcp_seats_${tag}`]: 12 }, checksum: vals.json.checksum, reason: 'e2e' });
  ok(!set.error && set.json?.stored?.[tagline] === 'Howl & prowl "quoted"' && Number(set.json?.stored?.[`dmcp_seats_${tag}`]) === 12 && !set.json?.unverified?.length, 'set stores and reads back both values');
  const undoVals = await call('divi_snapshots', { id, restore: set.json?.snapshot_id });
  const after = (await call('scf_fields', { action: 'values', id })).json;
  ok(!undoVals.error && after?.fields?.find((f) => f.name === tagline)?.value === null, 'restoring the snapshot removes the values again');

  const renamed = { ...group, title: 'divi-mcp e2e fields (renamed)' };
  const upd = await call('scf_fields', { action: 'import', items: [renamed] });
  ok(upd.json?.plan?.[0]?.action === 'update', 'importing a changed group previews as an update');
  const preview = await call('divi_snapshots', { id: 0, preview: imp.json.snapshot_id });
  ok(preview.json?.trashes?.includes(group.key), 'previewing the import snapshot lists what a restore would remove');
  const undoImp = await call('divi_snapshots', { id: 0, restore: imp.json.snapshot_id });
  const gone = (await call('scf_fields', { action: 'list' })).json;
  ok(!undoImp.error && !gone?.groups?.some((g) => g.key === group.key) && !gone?.post_types?.some((p) => p.key === cpt.key), 'restoring the import snapshot removes the group and post type it created');
}

// --- Checks that need WP-CLI on the wp-env site (skipped with E2E_NO_WPCLI=1) ---
if (!process.env.E2E_NO_WPCLI) {
  const wp = (...args) =>
    execFileSync('npx', ['-y', '@wordpress/env@12.2.0', 'run', 'cli', 'wp', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim().split('\n').filter((l) => !/^(ℹ|✔|Starting|Ran )/.test(l.trim())).pop()?.trim() ?? '';

  ok(wp('post', 'meta', 'get', String(id), '_wp_page_template') === 'default', 'new page uses the default template (Theme Builder header/footer show)');

  wp('post', 'meta', 'update', String(id), '_divi_dynamic_assets_cached_modules', 'stale');
  wp('post', 'meta', 'update', String(id), '_et_pb_first_image', 'stale');
  const cur = checksumOf((await call('divi_page_get', { id })).text);
  const edited = await call('divi_page_edit', { id, checksum: cur, ops: [{ op: 'set_attrs', path: '0.0.0.0.0', patch: { module: { meta: { adminLabel: { desktop: { value: 'Heading (cache check)' } } } } } }] });
  ok(!edited.error && edited.json?.snapshot_id, 'cache-check edit saved');
  ok(wp('post', 'meta', 'list', String(id), '--keys=_divi_dynamic_assets_cached_modules', '--format=count') === '0', 'a write clears Divi\'s dynamic-assets module cache');
  ok(!wp('post', 'meta', 'list', String(id), '--keys=_et_pb_first_image', '--fields=meta_value', '--format=csv').includes('stale'), 'a write runs Divi\'s save hooks (et_save_post cleared the first-image cache)');
  ok(wp('post', 'meta', 'get', String(id), '_et_pb_show_page_creation') === 'off', 'a write marks the page as saved, like the builder does');

  const project = await call('divi_page_create', { title: 'divi-mcp e2e project', markup, type: 'project' });
  ok(!project.error && project.json?.id, `Divi project created (#${project.json?.id})`);
  const projects = await call('divi_page_list', { type: 'project' });
  ok(projects.json?.items?.some((p) => p.id === project.json?.id), 'projects are listed');

  // --- Roles: the security fixes hold for real lower-privileged users ---
  const site = JSON.parse(readFileSync(process.env.DIVI_MCP_CONFIG, 'utf8')).sites[JSON.parse(readFileSync(process.env.DIVI_MCP_CONFIG, 'utf8')).default ?? 'local'].url;
  const userWithPass = (login, role) => {
    wp('user', 'delete', login, '--yes', '--reassign=1');
    wp('user', 'create', login, `${login}@example.test`, `--role=${role}`);
    return wp('user', 'application-password', 'create', login, 'e2e', '--porcelain');
  };
  const rest = async (login, pass, method, route, body) => {
    const res = await fetch(`${site}/?rest_route=/mdw-divi-mcp/v1${route}`, { method, headers: { Authorization: 'Basic ' + Buffer.from(`${login}:${pass}`).toString('base64'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, redirect: 'error' });
    return res.status;
  };
  const edPass = userWithPass('e2e_editor', 'editor');
  const coPass = userWithPass('e2e_contrib', 'contributor');
  // The header layout this run created: still a Theme Builder layout after the site's own header is put back.
  const tbHeader = headerId;
  ok(tbHeader && (await rest('e2e_editor', edPass, 'GET', `/posts/${tbHeader}`)) === 403, 'an Editor cannot read or edit the site-wide header layout');
  ok((await rest('e2e_editor', edPass, 'GET', `/posts/${id}`)) === 200, 'an Editor can still edit ordinary pages');
  ok((await rest('e2e_contrib', coPass, 'GET', '/posts&status=bogus&type=post')) === 400, 'an unknown status filter is refused (no listing of others\' drafts)');
  ok((await rest('e2e_contrib', coPass, 'POST', '/posts', { title: 'x', type: 'post', status: 'private', content: '' })) === 403, 'a Contributor cannot create private posts');
  const seoProvider = (await call('divi_seo', { action: 'get', id })).json?.[0]?.provider;
  if (seoProvider) ok((await rest('e2e_editor', edPass, 'PUT', `/posts/${id}/seo`, { fields: { noindex: true } })) === 200, 'an Editor (edit_others_posts) may set noindex');
  ok((await rest('e2e_editor', edPass, 'PUT', `/posts/${id}`, { content: '', expected_checksum: 'not-a-checksum' })) === 400, 'REST arguments are type-checked (a malformed checksum is a 400)');
  const broken = await (async () => {
    const got = await fetch(`${site}/?rest_route=/mdw-divi-mcp/v1/posts/${id}`, { headers: { Authorization: 'Basic ' + Buffer.from(`e2e_editor:${edPass}`).toString('base64') } }).then((r) => r.json());
    return rest('e2e_editor', edPass, 'PUT', `/posts/${id}`, { content: got.content + '<!-- wp:divi/text {"builderVersion":"5.18.2"} /-->', expected_checksum: got.checksum });
  })();
  ok(broken === 422, `a direct REST write that breaks the structure is refused by the plugin itself (${broken})`);
  wp('user', 'delete', 'e2e_editor', '--yes', '--reassign=1');
  wp('user', 'delete', 'e2e_contrib', '--yes', '--reassign=1');
  if (seoProvider) await call('divi_seo', { action: 'set', id, fields: { noindex: false } });

  // --- GitHub updater: a newer release shows on the Plugins screen; bad assets never do ---
  const upd = wp('eval', `
    $u = 'MrDemonWolf\\\\DiviMcp\\\\Updater';
    $url = 'https://github.com/MrDemonWolf/mcp-for-divi/releases/download/v9.9.9/mcp-bridge-for-divi-9.9.9.zip';
    $ok = ['tag_name' => 'v9.9.9', 'assets' => [['name' => 'mcp-bridge-for-divi-9.9.9.zip', 'browser_download_url' => $url]]];
    $host = $ok; $host['assets'][0]['browser_download_url'] = 'https://example.test/x.zip';
    $pre = $ok; $pre['prerelease'] = true;
    $name = $ok; $name['assets'][0]['name'] = 'other.zip';
    $repo = $ok; $repo['assets'][0]['browser_download_url'] = 'https://github.com/someone/else/releases/download/v9.9.9/mcp-bridge-for-divi-9.9.9.zip';
    $rejects = null === $u::parse_release($host) && null === $u::parse_release($pre) && null === $u::parse_release($name) && null === $u::parse_release($repo);
    set_site_transient('mdw_dmcp_github_release', $u::parse_release($ok), 600);
    delete_site_transient('update_plugins'); wp_update_plugins();
    $r = get_site_transient('update_plugins')->response['mcp-bridge-for-divi/mcp-bridge-for-divi.php'] ?? null;
    echo ($rejects ? 'rejects' : 'accepts-bad') . ' ' . ($r && $r->new_version === '9.9.9' && $r->package === $url ? 'offered' : 'missing');`);
  ok(upd === 'rejects offered', `GitHub updater offers a newer release and rejects bad assets (${upd})`);

  wp('eval', 'define("WP_UNINSTALL_PLUGIN", true); include WP_PLUGIN_DIR . "/mcp-bridge-for-divi/uninstall.php";');
  const left = [
    wp('post', 'list', '--post_type=mdw_dmcp_snapshot', '--post_status=any', '--format=count'),
    wp('db', 'query', "SELECT COUNT(*) FROM wp_postmeta WHERE meta_key LIKE '\\_mdw\\_dmcp%'", '--skip-column-names'),
    wp('db', 'query', "SELECT COUNT(*) FROM wp_options WHERE option_name LIKE '%mdw_dmcp%'", '--skip-column-names'),
    wp('cron', 'event', 'list', '--hook=mdw_dmcp_prune_snapshots', '--format=count'),
  ];
  ok(left.every((n) => n === '0'), `uninstall leaves nothing behind (snapshots, meta, options, cron: ${left.join('/')})`);
  // Uninstall ran without deactivating: put the prune schedule back for the next run.
  wp('eval', 'wp_schedule_event(time() + HOUR_IN_SECONDS, "daily", "mdw_dmcp_prune_snapshots");');
}

await client.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
