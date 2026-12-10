#!/usr/bin/env node
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
// PHP/TypeScript parity: runs the same reads and edits through the plugin's
// abilities over MCP HTTP (MCP Adapter endpoint) and through the TypeScript
// functions in apps/mcp/dist directly, on the same stored bytes, and compares
// outline text, find hits, validation reports and serialized bytes.
// Needs `bun run build`. Creates draft pages titled "divi-mcp parity …".
//   DIVI_MCP_CONFIG=.local/sites.json node apps/mcp/scripts/parity.mjs
//   SITE=<profile>        profile to test (default: the config default)
//   PARITY_IMPORT=<name>  also copy that profile's newest pages and Theme Builder layouts in as fixtures
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ensurePlaceholder, parse, serialize, serializeBlock } from '../dist/blocks.js';
import { WpClient } from '../dist/client.js';
import { loadConfig } from '../dist/config.js';
import { guard } from '../dist/tools/guard.js';
import { stripScripts } from '../dist/tools/pages.js';
import { applyOps, find, outline, resolve } from '../dist/tree.js';
import { formatIssues, validate } from '../dist/validate.js';

const config = loadConfig();
const site = config.sites.get(process.env.SITE ?? config.defaultSite);
if (!site) throw new Error(`Unknown site ${process.env.SITE}`);
const wp = new WpClient(site);

const transport = new StreamableHTTPClientTransport(new URL(`${site.url}/?rest_route=/mdw-divi-mcp/v1/mcp`), {
  requestInit: { headers: { Authorization: 'Basic ' + Buffer.from(`${site.user}:${site.appPassword.replace(/\s+/g, '')}`).toString('base64') } },
});
const mcp = new Client({ name: 'divi-mcp-parity', version: '0' });
await mcp.connect(transport);

const tally = {};
let failed = 0;
const diffAt = (a, b) => {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `first difference at ${i}:\n      php: ${JSON.stringify(a.slice(Math.max(0, i - 40), i + 60))}\n      ts:  ${JSON.stringify(b.slice(Math.max(0, i - 40), i + 60))}`;
};
const same = (kind, label, php, ts) => {
  const a = typeof php === 'string' ? php : JSON.stringify(php);
  const b = typeof ts === 'string' ? ts : JSON.stringify(ts);
  tally[kind] ??= { pass: 0, fail: 0 };
  if (a === b) tally[kind].pass++;
  else {
    tally[kind].fail++;
    failed++;
    console.log(`FAIL  ${kind}: ${label}\n      ${diffAt(a, b)}`);
  }
};
const call = async (name, args) => {
  const r = await mcp.callTool({ name: `divi-mcp-${name}`, arguments: args });
  const text = r.content?.[0]?.text ?? '';
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { error: !!r.isError, text, json };
};
// Tool names in messages: the Node server's divi_library is divi-mcp-library over HTTP.
const remoteNames = (s) => s.replace(/\bdivi_([a-z_]+)/g, (_, n) => `divi-mcp-${n.replace(/_/g, '-')}`);
const head = (p) => `#${p.id} "${p.title}" (${p.type}, ${p.status}) checksum=${p.checksum}`;
const catalog = await wp.catalog();

// ---------- fixtures (from apps/mcp/test/*.test.ts, plus encoder edge cases) ----------
const V = '"builderVersion":"5.18.2"';
const text = (label, html, extra = '') =>
  `<!-- wp:divi/text {"module":{"meta":{"adminLabel":{"desktop":{"value":"${label}"}}}},"content":{"innerContent":{"desktop":{"value":"${html}"}}}${extra}} /-->`;
const leaf = (name, extra = '') => `<!-- wp:divi/${name} {${V}${extra}} /-->`;
const wrap = (name, ...kids) => `<!-- wp:divi/${name} {${V}} -->${kids.join('')}<!-- /wp:divi/${name} -->`;
const pageOf = (...s) => `<!-- wp:divi/placeholder -->${s.join('')}<!-- /wp:divi/placeholder -->`;
const good = (...m) => wrap('section', wrap('row', wrap('column', ...m)));
const BLOCKS_PAGE = `<!-- wp:divi/placeholder -->
<!-- wp:divi/section {"module":{"meta":{"adminLabel":{"desktop":{"value":"Hero"}}}}} -->
<!-- wp:divi/row -->
<!-- wp:divi/column {"list":[]} -->
${text('Heading', '\\u003ch1\\u003eHello wolf\\u003c/h1\\u003e', ',"empty":{}')}
${text('Body', 'Some \\u0026 body', ',"empty":{}')}
<!-- /wp:divi/column -->
<!-- /wp:divi/row -->
<!-- /wp:divi/section -->
<!-- /wp:divi/placeholder -->`;
const EDGE = `<!-- just a note -->
<!-- wp:divi/placeholder -->
<!-- wp:divi/section {"module":{"meta":{"adminLabel":{"desktop":{"value":"Edge ✓ 🐺"}}}},${V},"modulePreset":["abc"]} -->
<!-- wp:divi/row {${V},"z":1,"10":"ten","2":"two","a":{"9":true,"1":false}} -->
<!-- wp:divi/column {${V},"nums":[1.0,1.5,-0.0,1e21,1e-7,123456789012345678,0.1,2.5e-8,1e300],"s":"tab\\there \\u2028 nbsp\\u00a0 \\\\ end\\\\","e":{},"l":[],"n":null} -->
${text('Unicode', 'Ünïcödé \\u003cem\\u003e🐺 howl\\u003c/em\\u003e \\u0026nbsp; long '.repeat(3), `,${V}`)}
<!-- wp:divi/button {"button":{"innerContent":{"desktop":{"value":{"text":"Join \\u0022the\\u0022 pack","linkUrl":"/contact"}}}},${V}} /-->
<!-- wp:divi/text {"content":{"innerContent":{"desktop":{"value":"var(--brand-pink) and var(--gcid-primary-color)"}}},${V}} /-->
<!-- /wp:divi/column -->
<!-- /wp:divi/row -->
<!-- /wp:divi/section -->
<!-- /wp:divi/placeholder -->
<!-- wp:not-a-block`;
const fixtures = [
  ['blocks.test PAGE', BLOCKS_PAGE],
  ['encoder edge cases', EDGE],
  ['validate: well formed', pageOf(good(leaf('text'), leaf('button'), wrap('accordion', leaf('accordion-item'), leaf('accordion-item'))))],
  ['validate: module at top', pageOf(leaf('text'))],
  ['validate: module in section', pageOf(wrap('section', leaf('text')))],
  ['validate: module in row', pageOf(wrap('section', wrap('row', leaf('button'))))],
  ['validate: inner row', pageOf(good(wrap('row-inner', wrap('column', leaf('text')))))],
  ['validate: column outside row', pageOf(wrap('column', leaf('text')))],
  ['validate: child outside parent', pageOf(good(leaf('accordion-item')))],
  ['validate: wrong child', pageOf(good(wrap('accordion', leaf('text'))))],
  ['validate: leaf with children', pageOf(good(wrap('text', leaf('button'))))],
  ['validate: fullwidth', pageOf(wrap('section', leaf('fullwidth-header')), good(leaf('fullwidth-header')))],
  ['validate: nested section', pageOf(good(wrap('section', wrap('row', wrap('column')))))],
  ['validate: unknown and third-party', pageOf(good(leaf('texxt'), '<!-- wp:core/paragraph {} /-->', '<!-- wp:acme/widget {} /-->'))],
  ['validate: hints', pageOf(good('<!-- wp:divi/text {"content":{"innerContent":"var(--brand-pink)"},"color":"red"} /-->', leaf('text', ',"module":{"decoration":{"background":"var(--gcid-primary-color)"}}')))],
  ['validate: settings', pageOf(good(leaf('text', ',"content":{"decorations":{},"decoration":{"bodyfont":{}}}'), leaf('text', ',"module":{"advanced":{"anything":{}},"decoration":{"spacing":{}}},"content":{"innerContent":{},"decoration":{"bodyFont":{}}}')))],
  ['self-closing parent', pageOf(good(text('Solo', 'x', `,${V}`)))],
  ['empty page', ''],
  ['global Library link', pageOf('<!-- wp:divi/global-layout {"globalModule":"42"} /-->', good(text('Beside', 'the link', `,${V}`)))],
  ['parse error: unclosed', '<!-- wp:divi/row -->'],
  ['parse error: wrong closer', 'text <!-- wp:divi/row --><!-- /wp:divi/column -->'],
];

const ids = [];
const created = []; // deleted again at the end
// Seed through core REST: the bridge itself now refuses broken structure,
// and several fixtures are broken on purpose.
const seed = async (title, content) => {
  const r = await wp.core('POST', '/wp/v2/pages', { title, status: 'draft', content }, { _fields: 'id' }); // _fields skips rendering the (broken) content
  return { id: r.id };
};
for (const [name, content] of fixtures) {
  const r = await seed(`divi-mcp parity ${name}`, content);
  ids.push([`fixture: ${name}`, r.id]);
  created.push(r.id);
}
if (process.env.PARITY_IMPORT) {
  const src = new WpClient(config.sites.get(process.env.PARITY_IMPORT));
  const pick = [...(await src.listPosts({ type: 'page', per_page: 5 })).items, ...(await src.listPosts({ type: 'et_header_layout', per_page: 2 })).items, ...(await src.listPosts({ type: 'et_footer_layout', per_page: 2 })).items];
  for (const p of pick) {
    const full = await src.getPost(p.id);
    const r = await seed(`divi-mcp parity import ${p.title}`, full.content);
    created.push(r.id);
    ids.push([`imported from ${process.env.PARITY_IMPORT}: ${p.type} "${p.title}"`, r.id]);
  }
}
// Real pages already on the site (newest first), plus its Theme Builder layouts.
for (const type of ['page', 'et_header_layout', 'et_footer_layout', 'et_pb_layout']) {
  const items = (await wp.listPosts({ type, per_page: 100 })).items.filter((p) => !p.title.startsWith('divi-mcp parity'));
  for (const p of items.slice(0, type === 'page' ? 12 : 4)) ids.push([`site ${p.type} "${p.title}"`, p.id]);
}

// ---------- read checks ----------
const visible = (html) =>
  stripScripts(html).replace(/<\/(p|h[1-6]|li|div|section|a)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

for (const [label, id] of ids) {
  const post = await wp.getPost(id);
  const h = head(post);
  let doc;
  try {
    doc = parse(post.content);
  } catch (e) {
    const r = await call('page-get', { id });
    same('parse errors', label, r.error ? r.text : 'no error', e.message);
    continue;
  }
  same('round trip (TS)', label, serialize(doc), post.content);

  const o = await call('page-get', { id });
  same('outline', label, o.json?.text, `${h}\n\n${outline(doc) || '(empty page)'}`);
  const o1 = await call('page-get', { id, depth: 1 });
  same('outline depth=1', label, o1.json?.text, `${h}\n\n${outline(doc, { maxDepth: 1 }) || '(empty page)'}`);
  if (doc.some((b) => b.name)) {
    const o2 = await call('page-get', { id, path: '0', depth: 2 });
    same('outline root=0', label, o2.json?.text, `${h}\n\n${outline(doc, { maxDepth: 2, root: '0' }) || '(empty page)'}`);
  }

  const mk = await call('page-get', { id, view: 'markup' });
  same('markup view', label, mk.json?.text, `${h}\n\n${post.content}`);

  const issues = validate(doc, catalog);
  const errors = issues.filter((i) => i.level === 'error').length;
  const v = await call('page-get', { id, view: 'validate' });
  same('validate', label, v.json?.text, `${h}\nDivi ${catalog.divi}: ${errors} error(s), ${issues.length - errors} warning(s)\n\n${formatIssues(issues, 60) || 'No problems found.'}`);

  const all = find(doc, {});
  for (const hit of all.slice(0, 6)) {
    const n = await call('page-get', { id, view: 'node', path: hit.path });
    const b = resolve(doc, hit.path);
    same('node view', `${label} @${hit.path}`, n.json?.text, `${h}\npath=${hit.path} module=${b.name}\nattrs=${JSON.stringify(b.attrs, null, 1)}\n\nmarkup:\n${serializeBlock(b)}`);
  }
  const queries = [{}, { module: 'text' }, { module: 'divi/button' }, { label: 'he' }, { text: 'the' }, { text: 'WOLF' }, { module: 'section', label: 'o' }];
  for (const q of queries) {
    const f = await call('page-find', { id, ...q });
    same('find', `${label} ${JSON.stringify(q)}`, f.json, { checksum: post.checksum, hits: find(doc, q) });
  }
  {
    // Divi itself can fatal on malformed attrs; then both sides must fail.
    const [r, phpR] = await Promise.all([wp.render(id).catch(() => null), call('page-get', { id, view: 'rendered' })]);
    if (!r) same('rendered view', `${label} (Divi fails to render)`, phpR.error ? 'error' : 'rendered', 'error');
    else {
      const vis = visible(r.html);
      same('rendered view', label, phpR.json?.text, `${h}\nrendered ${r.bytes} bytes of HTML; visible text:\n\n${vis.slice(0, 6000)}${vis.length > 6000 ? '\n…' : ''}`);
    }
  }
}

// ---------- edit checks: same ops through PHP page-edit (real writes) and TS applyOps ----------
const sec = (label) =>
  `<!-- wp:divi/section {"module":{"meta":{"adminLabel":{"desktop":{"value":"${label}"}}}},${V}} -->\n<!-- wp:divi/row {${V}} -->\n<!-- wp:divi/column {${V}} -->\n${text(label + ' text', 'Inserted \\u0026 checked', `,${V}`)}\n<!-- /wp:divi/column -->\n<!-- /wp:divi/row -->\n<!-- /wp:divi/section -->`;
const editTargets = ids.filter(([l]) => !l.startsWith('site ')).concat(ids.filter(([l]) => l.startsWith('site ')).slice(0, 4));
for (const [label, srcId] of editTargets) {
  const src = await wp.getPost(srcId);
  let doc;
  try { doc = parse(src.content); } catch { continue; }
  const copy = await wp.duplicate(srcId, { title: `divi-mcp parity edit ${label}`.slice(0, 120), status: 'draft' });
  const id = copy.id;
  created.push(id);
  const hits = find(doc, {});
  const leafHit = hits.find((x) => x.module === 'text') ?? hits.filter((x) => !resolve(doc, x.path).inner.length)[0] ?? hits[0];
  const plans = [];
  if (leafHit) {
    const p = leafHit.path;
    const parent = p.split('.').slice(0, -1).join('.');
    plans.push(
      [{ op: 'set_attrs', path: p, patch: { module: { meta: { adminLabel: { desktop: { value: 'Parity ✓ "q" <b>&amp; -- \\ 🐺' } } } }, parityEmpty: {}, parityList: [], parityNested: { a: {}, b: [{}, []], c: null }, '10': 'ten', '2': 2.5, builderVersion: null, empty: null } }],
      [{ op: 'insert', parent, index: 0, markup: text('Inserted', 'New \\u003cb\\u003etext\\u003c/b\\u003e', `,${V}`) }],
      [{ op: 'move', path: parent ? `${parent}.0` : '0', parent }],
      [{ op: 'replace', path: p, markup: text('Replaced', 'one', `,${V}`) + '\n' + text('Replaced', 'two', `,${V}`) }],
      [{ op: 'remove', path: parent ? `${parent}.0` : '0' }],
    );
  }
  plans.push([{ op: 'insert', parent: '', index: 0, markup: sec('Root first') }], [{ op: 'insert', parent: '', markup: sec('Root last') }]);
  if (doc.some((b) => b.name === 'divi/placeholder')) plans.push([{ op: 'insert', parent: '0', markup: sec('In placeholder') }, { op: 'move', path: '0.0', parent: '0' }]);
  const link = hits.find((x) => x.module === 'global-layout');
  if (link) plans.push([{ op: 'insert', parent: link.path, markup: text('Inside', 'a link', `,${V}`) }], [{ op: 'set_attrs', path: link.path, patch: { globalModule: '7' } }]);
  plans.push([{ op: 'insert', parent: '', index: 0, markup: text('Loose', 'not in a section', `,${V}`) }]); // structure-breaking: refused by both
  plans.push([{ op: 'remove', path: '9.9.9' }]); // bad path: same error text

  for (const ops of plans) {
    const cur = await wp.getPost(id);
    const tsDoc = parse(cur.content);
    let next = null;
    let tsError = null;
    let validation = null;
    try {
      const log = applyOps(tsDoc, ops);
      next = serialize(tsDoc);
      validation = await guard(wp, parse(cur.content), parse(next));
      const dry = await call('page-edit', { id, checksum: cur.checksum, ops, dry_run: true });
      same('dry run', `${label} ${ops[0].op}`, dry.json, { dry_run: true, log, validation, bytes_before: cur.content.length, bytes_after: next.length });
    } catch (e) {
      tsError = remoteNames(e.message);
    }
    const res = await call('page-edit', { id, checksum: cur.checksum, ops, reason: 'parity' });
    if (tsError) {
      same('refusals', `${label} ${ops.map((o) => o.op).join('+')}`, res.error ? res.text : `accepted: ${res.text.slice(0, 200)}`, tsError);
      continue;
    }
    if (res.error) {
      same('edits', `${label} ${ops[0].op}`, `refused: ${res.text}`, 'accepted');
      continue;
    }
    const after = await wp.getPost(id);
    same('serialized bytes', `${label} ${ops.map((o) => o.op).join('+')}`, after.content, next);
  }
}

// ensurePlaceholder on create and full writes: stored bytes match the TS wrapper.
const loose = `\n  ${good(text('Wrapped', 'wrap me', `,${V}`))}\u00a0\n`;
const made = await call('page-create', { title: 'divi-mcp parity create', markup: loose });
same('serialized bytes', 'page-create wraps in placeholder', made.error ? made.text : (await wp.getPost(made.json.id)).content, ensurePlaceholder(loose));
if (!made.error) {
  created.push(made.json.id);
  const cur = await wp.getPost(made.json.id);
  const w = await call('page-write', { id: made.json.id, checksum: cur.checksum, markup: good(text('Rewritten', 'all of it', `,${V}`)) });
  same('serialized bytes', 'page-write wraps in placeholder', w.error ? w.text : (await wp.getPost(made.json.id)).content, ensurePlaceholder(good(text('Rewritten', 'all of it', `,${V}`))));
}

// Stale checksum, both sides refuse with the same words.
const anyId = ids[0][1];
const stale = await call('page-edit', { id: anyId, checksum: 'stale', ops: [{ op: 'remove', path: '0' }] });
const now = await wp.getPost(anyId);
same('refusals', 'stale checksum', stale.text, `Page #${anyId} changed since you read it (checksum is now ${now.checksum}). Re-read before editing.`);

await mcp.close();
for (const id of created) await wp.core('DELETE', `/wp/v2/pages/${id}`, undefined, { force: true }).catch(() => {});
console.log('\nparity results (pass / fail):');
for (const [k, v] of Object.entries(tally)) console.log(`  ${k.padEnd(18)} ${String(v.pass).padStart(4)} / ${v.fail}`);
const total = Object.values(tally).reduce((n, v) => n + v.pass + v.fail, 0);
console.log(failed ? `\n${failed} of ${total} comparison(s) differ` : `\nall ${total} comparisons identical`);
process.exit(failed ? 1 : 0);
