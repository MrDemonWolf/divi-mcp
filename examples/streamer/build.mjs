#!/usr/bin/env node
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the MrDemonWolf streamer site through divi-mcp's MCP tools only — the
// same calls an AI agent makes. Run after reset.sh (see README.md).
//   MASCOT_URL=... node examples/streamer/build.mjs
// Copy comes from mrdemonwolf/social/bio-kit.md (approved fields A01, A04,
// A20, A21, A24, A25) and its facts of record; brand from the website repo's
// brand.json. Nothing here is invented.
import { Client } from '../../apps/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../apps/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { serializeAttrs } from '../../apps/mcp/dist/blocks.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const MASCOT = process.env.MASCOT_URL;
if (!MASCOT) throw new Error('Set MASCOT_URL (printed by reset.sh).');

const client = new Client({ name: 'streamer-example', version: '1' });
await client.connect(new StdioClientTransport({ command: 'node', args: [root + 'apps/mcp/dist/index.js'], env: { ...process.env } }));
const call = async (name, args) => {
  const r = await client.callTool({ name, arguments: args });
  const t = r.content?.[0]?.text ?? '';
  if (r.isError) throw new Error(`${name}: ${t}`);
  return t;
};

// ---- Tokens (website apps/website/src/data/brand.json) ----
const C = { navy: '#0A1633', smoke: '#0D2A56', deep: '#0D4D8C', sky: '#3AAEE3', frost: '#90DDFC', ice: '#EFF7FF', ink: '#1F2A40', white: '#FFFFFF' };
const F = { display: 'Montserrat', body: 'Roboto' };
const V = '5.18.2';

// ---- Divi 5 block helpers ----
const block = (name, attrs, kids) => {
  const a = serializeAttrs({ ...attrs, builderVersion: V });
  return kids ? `<!-- wp:divi/${name} ${a} -->\n${kids.join('\n')}\n<!-- /wp:divi/${name} -->` : `<!-- wp:divi/${name} ${a} /-->`;
};
const meta = (label) => ({ meta: { adminLabel: { desktop: { value: label } } } });
const pad = (t, b, l, r) => ({ padding: { top: t, bottom: b, ...(l ? { left: l, right: r ?? l } : {}) } });
const radius = (x) => ({ radius: { topLeft: x, topRight: x, bottomLeft: x, bottomRight: x, sync: 'on' } });

const section = (label, bg, { py = '112px', pyPhone = '64px', pb, overflow, z } = {}, rows) =>
  block('section', {
    module: { ...meta(label), decoration: {
      background: { desktop: { value: { color: bg } } },
      spacing: { desktop: { value: pad(py, pb ?? py) }, phone: { value: pad(pyPhone, pb ?? pyPhone) } },
      ...(overflow ? { overflow: { desktop: { value: { x: 'visible', y: 'visible' } } } } : {}),
      ...(z ? { zIndex: { desktop: { value: z } }, position: { desktop: { value: { mode: 'relative' } } } } : {}),
    } },
  }, rows);

const row = (cols, kids, { gap = '48px', align = 'flex-start', max = '1160px', borderTop } = {}) =>
  block('row', {
    module: {
      advanced: { flexColumnStructure: { desktop: { value: `equal-columns_${cols}` } } },
      decoration: {
        layout: { desktop: { value: { flexWrap: 'nowrap', columnGap: gap, alignItems: align } }, phone: { value: { flexWrap: 'wrap', rowGap: '24px' } } },
        sizing: { desktop: { value: { maxWidth: max } } },
        ...(borderTop ? { border: { desktop: { value: { styles: { top: { width: '1px', color: borderTop, style: 'solid' } } } } }, spacing: { desktop: { value: pad('28px', '28px') } } } : {}),
      },
    },
  }, kids);

const column = (flex, kids, { pb, bottom } = {}) =>
  block('column', { module: { decoration: {
    sizing: { desktop: { value: { flexType: flex } }, phone: { value: { flexType: '24_24' } } },
    ...(bottom ? { layout: { desktop: { value: { justifyContent: 'flex-end' } } } } : {}),
    ...(pb ? { spacing: { desktop: { value: { padding: { bottom: pb } } }, phone: { value: { padding: { bottom: '40px' } } } } } : {}),
  } } }, kids);

// Type scale 72 / 44 / 28 / 18, display tracking -0.03em like the website.
const heading = (tag, size, color, extra = {}) => ({
  [tag]: { font: {
    desktop: { value: { family: F.display, weight: '500', color, size, lineHeight: '1.05em', letterSpacing: '-0.03em', ...extra } },
    tablet: { value: { size: tag === 'h1' ? '56px' : tag === 'h2' ? '38px' : size } },
    phone: { value: { size: tag === 'h1' ? '42px' : tag === 'h2' ? '32px' : size } },
  } },
});
const text = (label, html, { color = C.ice, size = '18px', h = {}, maxWidth } = {}) =>
  block('text', {
    module: { ...meta(label), ...(maxWidth ? { decoration: { sizing: { desktop: { value: { maxWidth } } } } } : {}) },
    content: { innerContent: { desktop: { value: html } }, decoration: {
      bodyFont: { body: { font: { desktop: { value: { family: F.body, weight: '400', color, size, lineHeight: '1.65em' } } } } },
      headingFont: h,
    } },
  });

const button = (label, words, url, { solid = true, on = 'dark' } = {}) =>
  block('button', {
    module: { ...meta(label), advanced: { alignment: { desktop: { value: 'left' } } } },
    button: { innerContent: { desktop: { value: { text: words, linkUrl: url, linkTarget: 'on' } } }, decoration: {
      button: { desktop: { value: { enable: 'on' } } },
      background: { desktop: { value: { color: solid ? C.sky : 'transparent' }, hover: { color: solid ? C.frost : 'rgba(58,174,227,0.12)' } } },
      border: { desktop: { value: { ...radius('8px'), styles: { all: { width: '2px', color: solid ? C.sky : (on === 'dark' ? C.frost : C.navy), style: 'solid' } } } } },
      spacing: { desktop: { value: pad('14px', '14px', '28px') } },
      font: { font: { desktop: { value: { family: F.display, weight: '600', size: '17px', letterSpacing: '0px', color: solid ? C.navy : (on === 'dark' ? C.ice : C.navy) } } } },
    } },
  });

// Several modules side by side (Divi 5 module group with a flex row).
const group = (label, kids) =>
  block('group', {
    module: { ...meta(label), decoration: {
      layout: { desktop: { value: { flexDirection: 'row', flexWrap: 'wrap', columnGap: '14px', rowGap: '14px', alignItems: 'center' } } },
      spacing: { desktop: { value: { margin: { top: '12px' } } } },
    } },
  }, kids);

const image = (label, src, alt, maxWidth, { marginBottom } = {}) =>
  block('image', {
    module: { ...meta(label),
      advanced: {
        sizing: { desktop: { value: { width: '100%', maxWidth } }, phone: { value: { maxWidth: '300px' } } },
        align: { desktop: { value: 'right' }, phone: { value: 'center' } },
        ...(marginBottom ? { spacing: { desktop: { value: { margin: { bottom: marginBottom } } }, phone: { value: { margin: { bottom: '0px' } } } } } : {}),
      },
      decoration: { zIndex: { desktop: { value: '5' } }, position: { desktop: { value: { mode: 'relative' } } } },
    },
    image: { innerContent: { desktop: { value: { src, alt } } } },
  });

const TWITCH = 'https://www.twitch.tv/mrdemonwolf';
const DISCORD = 'https://mrdwolf.net/discord';

// ---- Page ----
// The wolf stands on the edge of the light "bench" section below: the hero has
// no bottom padding and the row aligns to the bottom.
const hero = section('Hero', C.navy, { py: '104px', pb: '0px' }, [
  row(2, [
    column('15_24', [
      text('Headline', '<h1>Come build something<br>with me.</h1>', { h: heading('h1', '68px', C.white) }),
      text('Intro', "<p>Hey, I'm Nathanial, aka MrDemonWolf. I stream co-working sessions and games on Twitch every Tuesday and Thursday, 11 a.m. to 3 p.m. Central. Bring a project, or just hang out with the pack.</p>", { color: C.frost, size: '20px', maxWidth: '560px' }),
      group('Hero actions', [
        button('Watch on Twitch', 'Watch on Twitch', TWITCH),
        button('Join the Discord', 'Join the Discord', DISCORD, { solid: false }),
      ]),
    ], { pb: '112px' }),
    column('9_24', [image('Mascot', MASCOT, 'MrDemonWolf, a blue wolf in a red hoodie', '520px', { marginBottom: '-64px' })], { bottom: true }),
  ], { align: 'stretch' }),
]);

const project = (name, line, url, linkWords) =>
  row(2, [
    column('8_24', [text(`${name} name`, `<h3><a href="${url}" style="color:inherit;text-decoration:none">${name}</a></h3>`, { h: heading('h3', '28px', C.navy) })]),
    column('16_24', [text(`${name} line`, `<p>${line} <a href="${url}" style="color:${C.deep}">${linkWords}</a></p>`, { color: C.ink })]),
  ], { borderTop: '#CFD5E1', align: 'baseline' });

const bench = section('On the bench', C.ice, { py: '112px' }, [
  row(1, [column('24_24', [
    text('Bench title', '<h2>On the bench right now</h2>', { h: heading('h2', '44px', C.navy) }),
    text('Bench intro', "<p>Websites, useful tools, and the experiments that happen along the way. These are the projects that show up on stream.</p>", { color: C.ink, maxWidth: '620px' }),
  ])]),
  project('divi-mcp', 'Lets AI agents edit Divi 5 sites safely: every change is checked, saved as an undoable snapshot, and verified. This page was built with it.', 'https://github.com/MrDemonWolf/mcp-for-divi', 'Source on GitHub'),
  project('WolfWave', 'A menu bar app that bridges Apple Music with Twitch, Discord and stream overlays.', 'https://github.com/MrDemonWolf/wolfwave', 'Source on GitHub'),
  project('ConPaws', 'An iOS and Android app for furry convention attendees, in progress.', 'https://github.com/MrDemonWolf/conpaws', 'Source on GitHub'),
]);

const schedule = section('Schedule', C.navy, { py: '112px' }, [
  row(2, [
    column('12_24', [text('Schedule title', '<h2>When I’m live</h2>', { h: heading('h2', '44px', C.white) })]),
    column('12_24', [
      text('Days', '<p><strong>Tuesday and Thursday</strong><br>11 a.m. to 3 p.m. Central</p>', { color: C.white, size: '28px' }),
      text('Formats', '<p>Co-working sessions are a chance to bring your own project and work alongside the pack. Gaming streams are for games, demos, and seeing where the session goes. Check the Schedule tab on Twitch for what’s next.</p>', { color: C.frost }),
    ]),
  ], { align: 'flex-start' }),
]);

const aboutRules = section('About and rules', C.smoke, { py: '112px' }, [
  row(2, [
    column('12_24', [
      text('About title', '<h2>About the pack</h2>', { h: heading('h2', '44px', C.white) }),
      text('About body', "<p>I'm a web developer, blue wolf VTuber, gamer, and music maker. This is a place to work on something, play a few games, and hang out with the pack. Chatting is welcome. Lurking is welcome too.</p><p>The distance between dreams and reality is called action.</p>", { color: C.ice }),
    ]),
    column('12_24', [
      text('Rules title', '<h3>House rules</h3>', { h: heading('h3', '28px', C.white) }),
      text('Rules body', "<ul><li>Be kind and respect each other.</li><li>No hate, harassment, spam, or sharing private information.</li><li>Ask before posting links or promoting your work.</li><li>Let people enjoy games without spoilers or backseating unless invited.</li><li>Follow the moderators' guidance.</li></ul>", { color: C.ice }),
    ]),
  ], { gap: '72px' }),
]);

const community = section('Community', C.sky, { py: '96px' }, [
  row(2, [
    column('16_24', [
      text('Community title', '<h2>The conversation doesn’t end when the stream does.</h2>', { h: heading('h2', '40px', C.navy) }),
      text('Community body', '<p>Join the MrDemonWolf community to share projects, chat about games and music, and hang out between streams. Read the rules, choose your roles, and say hello when you’re ready.</p>', { color: C.navy }),
    ]),
    column('8_24', [button('Community Discord', 'Join the Discord', DISCORD, { solid: false, on: 'light' })]),
  ], { align: 'center' }),
]);

const links = [
  ['Twitch', TWITCH], ['YouTube', 'https://www.youtube.com/@mrdemonwolf'], ['Bluesky', 'https://bsky.app/profile/mrdemonwolf.com'],
  ['Instagram', 'https://www.instagram.com/mrdemonwolf'], ['X', 'https://x.com/mrdemonwolf'], ['TikTok', 'https://www.tiktok.com/@mrdemonwolfofficial'],
  ['Ko-fi', 'https://ko-fi.com/mrdemonwolf'], ['mrdemonwolf.com', 'https://mrdemonwolf.com'],
].map(([n, u]) => `<a href="${u}" style="color:${C.ice};margin-right:28px;white-space:nowrap">${n}</a>`).join(' ');
const elsewhere = section('Elsewhere', C.navy, { py: '80px' }, [
  row(1, [column('24_24', [
    text('Elsewhere title', '<h3>Find me elsewhere</h3>', { h: heading('h3', '28px', C.white) }),
    text('Elsewhere links', `<p>${links}</p>`, { color: C.ice, size: '19px' }),
  ])]),
]);

const header = section('Site header', C.navy, { py: '18px', pyPhone: '14px' }, [
  row(2, [
    column('12_24', [text('Brand', `<p><a href="/" style="color:${C.white};text-decoration:none;display:inline-flex;align-items:center;gap:12px"><img src="${MASCOT}" alt="" width="44" height="44"><span style="font-family:${F.display};font-weight:500;font-size:22px;letter-spacing:-0.02em">MrDemonWolf</span></a></p>`)]),
    column('12_24', [text('Header nav', `<p style="text-align:right"><a href="${TWITCH}" style="color:${C.navy};background:${C.sky};padding:10px 18px;border-radius:8px;font-family:${F.display};font-weight:600;text-decoration:none">Watch on Twitch</a></p>`)]),
  ], { align: 'center' }),
]);
const footer = section('Site footer', C.navy, { py: '40px' }, [
  row(1, [column('24_24', [text('Footer', "<p>© 2026 MrDemonWolf, Inc. That's the bark.</p>", { color: C.frost, size: '15px' })])], { borderTop: C.smoke }),
]);

// ---- Build through the MCP ----
const page = [hero, bench, schedule, aboutRules, community, elsewhere].join('\n');
const created = JSON.parse(await call('divi_page_create', { title: 'Home', markup: page, status: 'publish' }));
console.log('home', created.id, 'validation', JSON.stringify(created.validation));
const tb = JSON.parse(await call('divi_theme_builder', { action: 'save', default: true, title: 'Default Website Template', header: { markup: header, title: 'MrDemonWolf header' }, footer: { markup: footer, title: 'MrDemonWolf footer' } }));
console.log('theme builder template', tb.template_id, 'layouts', tb.created_layouts.join(','));
await call('divi_seo', { action: 'set', id: created.id, fields: { title: 'MrDemonWolf | Co-working, games and music on Twitch', description: 'Co-work, play games and hang out with MrDemonWolf on Twitch, Tuesdays and Thursdays 11 a.m. to 3 p.m. Central. See what I am building and join the pack.', focus_keyword: 'MrDemonWolf' } }).catch((e) => console.log('seo skipped:', e.message.split('\n')[0]));
for (const id of [created.id, ...tb.created_layouts]) console.log((await call('divi_page_get', { id, view: 'validate' })).split('\n').slice(0, 2).join(' | '));
console.log(`PAGE_ID=${created.id}`);
await client.close();
