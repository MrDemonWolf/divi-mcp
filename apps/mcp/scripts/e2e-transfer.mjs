#!/usr/bin/env node
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
// Cross-site transfer e2e. Needs two configured sites with the plugin active:
//   DIVI_MCP_CONFIG=<file with two sites> FROM=<site> TO=<site> node scripts/e2e-transfer.mjs
// Creates a token-using page on FROM, transfers it (and FROM's default header)
// to TO, verifies tokens, images and rendering, then cleans both sites up.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const FROM = process.env.FROM ?? 'test';
const TO = process.env.TO ?? 'local';
const root = fileURLToPath(new URL('../../..', import.meta.url));
const client = new Client({ name: 'e2e-transfer', version: '0' });
await client.connect(new StdioClientTransport({ command: 'node', args: [root + 'apps/mcp/dist/index.js'], env: { ...process.env } }));

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failed++; };
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const t = r.content?.[0]?.text ?? '';
  return { error: !!r.isError, text: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() };
};

const sites = await call('divi_sites');
const urlOf = (name) => sites.json.find((s) => s.name === name)?.site;
ok(urlOf(FROM) && urlOf(TO), `two sites configured: ${FROM} (${urlOf(FROM)}) → ${TO} (${urlOf(TO)})`);
const tools = (await client.listTools()).tools.map((t) => t.name);
ok(tools.includes('divi_transfer'), 'divi_transfer is offered when more than one site is configured');

// Source: a global color and a page that uses it plus a source-hosted image.
const stamp = Date.now().toString(36);
const colorId = `gcid-xfer-${stamp}`;
await call('divi_design_set', { site: FROM, colors: { [colorId]: { color: '#7A3EE6', label: 'transfer test' } }, reason: 'e2e transfer' });
const fromDesign = (await call('divi_design_get', { site: FROM })).json;
ok(fromDesign.colors[colorId]?.color === '#7A3EE6', 'source color created');
// Use an image that really exists on the source (e.g. the streamer example's mascot), if any.
const existingImg = (await fetch(`${urlOf(FROM)}/?rest_route=/wp/v2/media&per_page=1`).then((r) => r.json()).catch(() => []))?.[0]?.source_url;
const imgUrl = existingImg ?? `${urlOf(FROM)}/wp-content/uploads/missing-${stamp}.png`;
const token = `$variable({\\u0022type\\u0022:\\u0022color\\u0022,\\u0022value\\u0022:{\\u0022name\\u0022:\\u0022${colorId}\\u0022,\\u0022settings\\u0022:{}}})$`;
const markup = `<!-- wp:divi/section {"builderVersion":"5.18.2"} -->
<!-- wp:divi/row {"builderVersion":"5.18.2"} -->
<!-- wp:divi/column {"builderVersion":"5.18.2"} -->
<!-- wp:divi/text {"content":{"innerContent":{"desktop":{"value":"\\u003cp\\u003eTransfer ${stamp}\\u003c/p\\u003e"}},"decoration":{"bodyFont":{"body":{"font":{"desktop":{"value":{"color":"${token}"}}}}}}},"builderVersion":"5.18.2"} /-->
<!-- wp:divi/button {"modulePreset":["PRESET_ID"],"button":{"innerContent":{"desktop":{"value":{"text":"Preset button","linkUrl":"#"}}}},"builderVersion":"5.18.2"} /-->
<!-- wp:divi/image {"image":{"innerContent":{"desktop":{"value":{"src":"${imgUrl}","alt":"x"}}}},"builderVersion":"5.18.2"} /-->
<!-- /wp:divi/column -->
<!-- /wp:divi/row -->
<!-- /wp:divi/section -->`;
const presetId = `xfer${stamp}`;
const pimp = await call('divi_presets', { site: FROM, action: 'import', reason: 'e2e transfer', presets: { module: { 'divi/button': { items: { [presetId]: { id: presetId, name: `xfer ${stamp}`, moduleName: 'divi/button', version: '5.18.2', type: 'module', attrs: { button: { decoration: { background: { desktop: { value: { color: '#7A3EE6' } } } } } } } } } } } });
const realPreset = pimp.json?.preset_id_mappings?.module?.[presetId] ?? presetId;
const srcPage = await call('divi_page_create', { site: FROM, title: `Transfer ${stamp}`, markup: markup.replace('PRESET_ID', realPreset), status: 'publish' });
ok(!srcPage.error && srcPage.json?.id, `source page #${srcPage.json?.id}${existingImg ? '' : ' (no media on source; image check is skipped)'}`);

// Make the token-using text a global library item, so the page only holds a reference to it.
const srcRead = (await call('divi_page_get', { site: FROM, id: srcPage.json.id })).text.match(/checksum=([0-9a-f]{64})/)?.[1];
const linked = await call('divi_library', { site: FROM, action: 'save', name: `xfer ${stamp}`, global: true, id: srcPage.json.id, path: '0.0.0.0.0', checksum: srcRead });
ok(!linked.error && linked.json?.item?.global && linked.json?.page, `source text saved as global library item #${linked.json?.id} and linked`);

const plan = await call('divi_transfer', { action: 'plan', from_site: FROM, from_id: srcPage.json.id, to_site: TO, as: 'page' });
const row = (kind, id) => plan.json?.rows?.find((r) => r.kind === kind && (id ? r.id === id : true));
ok(!plan.error && row('color', colorId)?.status === 'missing', 'plan: the color is missing on the target');
ok(row('preset', realPreset)?.status === 'missing', 'plan: the preset is missing on the target and will be imported');
if (existingImg) ok(row('image')?.status === 'missing', 'plan: the source-hosted image will be copied');
ok(row('library', String(linked.json?.id)), 'plan: the global library item is listed and will be copied in as plain blocks');

const bad = await call('divi_transfer', { action: 'apply', from_site: FROM, from_id: srcPage.json.id, to_site: TO, as: 'page', plan_hash: 'stale' });
ok(bad.error && /plan/i.test(bad.text), 'apply refuses a stale or wrong plan_hash');

const apply = await call('divi_transfer', { action: 'apply', from_site: FROM, from_id: srcPage.json.id, to_site: TO, as: 'page', plan_hash: plan.json.plan_hash, title: `Transferred ${stamp}` });
ok(!apply.error && apply.json?.applied, `apply created target page #${apply.json?.created?.id}`);
const toDesign = (await call('divi_design_get', { site: TO })).json;
ok(toDesign.colors[colorId]?.color === '#7A3EE6', 'the color now exists on the target with the source value');
const target = (await call('divi_page_get', { site: TO, id: apply.json.created.id, view: 'markup' })).text;
ok(target.includes(colorId), 'the target page still references the color token');
ok(!target.includes('divi/global-layout') && target.includes(`Transfer ${stamp}`), 'the library reference was expanded into plain blocks on the target');
const targetPresetId = apply.json?.preset_mappings?.[realPreset] ?? realPreset;
const toPresets = (await call('divi_presets', { site: TO, action: 'list', module: 'divi/button' })).json;
ok(toPresets?.module?.['divi/button']?.some((p) => p.id === targetPresetId) && target.includes(targetPresetId), `the preset was imported on the target and the page uses it (${targetPresetId})`);
if (existingImg) {
  const newUrl = Object.values(apply.json.images ?? {})[0];
  ok(newUrl && newUrl.startsWith(urlOf(TO)) && target.includes(newUrl) && !target.includes(imgUrl), 'the image was copied to the target and its URL rewritten');
}
const rendered = (await call('divi_page_get', { site: TO, id: apply.json.created.id, view: 'rendered' })).text;
ok(rendered.includes(`Transfer ${stamp}`), 'Divi on the target renders the transferred content');

// Header transfer: the source's default Theme Builder header into the target.
const fromTb = (await call('divi_theme_builder', { site: FROM, action: 'list' })).json;
const fromHeader = fromTb.templates?.find((t) => t.default)?.header?.id;
if (fromHeader) {
  const toTbBefore = (await call('divi_theme_builder', { site: TO, action: 'list' })).json.templates?.find((t) => t.default);
  const hp = await call('divi_transfer', { action: 'plan', from_site: FROM, from_id: fromHeader, to_site: TO, as: 'header' });
  const ha = await call('divi_transfer', { action: 'apply', from_site: FROM, from_id: fromHeader, to_site: TO, as: 'header', plan_hash: hp.json?.plan_hash, title: `Header from ${FROM}` });
  const newHeader = ha.json?.created?.template?.header?.id;
  ok(!ha.error && newHeader, `header transferred into the target's default template (layout #${newHeader})`);
  // Put the target's previous header back.
  await call('divi_theme_builder', { site: TO, action: 'save', default: true, header: { layout_id: toTbBefore?.header?.id ?? 0 } });
} else {
  console.log('SKIP  header transfer (source has no default Theme Builder header)');
}

// Clean up: archive test tokens, trash pages.
await call('divi_design_set', { site: FROM, colors: { [colorId]: null }, reason: 'e2e transfer cleanup' });
await call('divi_design_set', { site: TO, colors: { [colorId]: null }, reason: 'e2e transfer cleanup' });
await client.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
