// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import Link from 'next/link';
import type { Metadata } from 'next';
import { assetPath, repoUrl } from '@/lib/site';

export const metadata: Metadata = {
  alternates: { canonical: './' },
};

const NODES = [
  { title: 'AI client', sub: 'Claude Code, Codex, Gemini CLI', tone: 'plain' },
  { title: 'divi-mcp server', sub: 'runs on your computer', tone: 'accent' },
  { title: 'MCP Bridge for Divi', sub: 'small WordPress plugin', tone: 'plain' },
  { title: 'Your WordPress site', sub: 'Divi 5 pages and Theme Builder', tone: 'plain' },
] as const;

const LINKS = ['MCP over stdio', 'REST + Application Password', 'Divi’s own APIs'];

/** Left-to-right flow for wide screens. */
function FlowWide() {
  const w = 210;
  const gap = 66;
  return (
    <svg
      className="dm-flow dm-flow-wide"
      viewBox="0 0 1062 246"
      role="img"
      aria-labelledby="flow-wide-title"
    >
      <title id="flow-wide-title">
        AI client talks MCP to the divi-mcp server on your computer, which calls the MCP Bridge for Divi plugin over
        REST, which edits your WordPress site through Divi&apos;s own APIs.
      </title>
      <defs>
        <marker id="dm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0 L10 5 L0 10 z" className="dm-flow-arrowhead" />
        </marker>
      </defs>
      <rect x="1" y="1" width={w * 2 + gap + 21} height="212" rx="16" className="dm-flow-zone" />
      <text x="16" y="26" className="dm-flow-zone-label">Your computer</text>
      <rect x={w * 2 + gap * 2} y="1" width={w * 2 + gap + 21} height="212" rx="16" className="dm-flow-zone" />
      <text x={w * 2 + gap * 2 + 15} y="26" className="dm-flow-zone-label">Your web host</text>
      {NODES.map((n, i) => {
        const x = 11 + i * (w + gap);
        return (
          <g key={n.title}>
            <rect x={x} y="62" width={w} height="104" rx="12" className={`dm-flow-node is-${n.tone}`} />
            <text x={x + w / 2} y="108" textAnchor="middle" className={`dm-flow-title is-${n.tone}`}>
              {n.title}
            </text>
            <text x={x + w / 2} y="134" textAnchor="middle" className={`dm-flow-sub is-${n.tone}`}>
              {n.sub}
            </text>
          </g>
        );
      })}
      {LINKS.map((label, i) => {
        const x1 = 11 + w + i * (w + gap) + 4;
        const x2 = x1 + gap - 8;
        return (
          <g key={label}>
            <line x1={x1} y1="114" x2={x2} y2="114" className="dm-flow-line" markerEnd="url(#dm-arrow)" />
            <text x={(x1 + x2) / 2} y="240" textAnchor="middle" className="dm-flow-link">
              {label}
            </text>
            <line x1={(x1 + x2) / 2} y1="122" x2={(x1 + x2) / 2} y2="224" className="dm-flow-tick" />
          </g>
        );
      })}
    </svg>
  );
}

/** Top-to-bottom flow for phones. */
function FlowTall() {
  const h = 76;
  const gap = 58;
  return (
    <svg className="dm-flow dm-flow-tall" viewBox="0 0 320 520" role="img" aria-labelledby="flow-tall-title">
      <title id="flow-tall-title">
        AI client, then divi-mcp server on your computer, then MCP Bridge for Divi plugin, then your WordPress site.
      </title>
      <defs>
        <marker id="dm-arrow-t" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0 L10 5 L0 10 z" className="dm-flow-arrowhead" />
        </marker>
      </defs>
      {NODES.map((n, i) => {
        const y = 6 + i * (h + gap);
        return (
          <g key={n.title}>
            <rect x="1" y={y} width="318" height={h} rx="12" className={`dm-flow-node is-${n.tone}`} />
            <text x="160" y={y + 33} textAnchor="middle" className={`dm-flow-title is-${n.tone}`}>
              {n.title}
            </text>
            <text x="160" y={y + 56} textAnchor="middle" className={`dm-flow-sub is-${n.tone}`}>
              {n.sub}
            </text>
          </g>
        );
      })}
      {LINKS.map((label, i) => {
        const y1 = 6 + h + i * (h + gap) + 4;
        const y2 = y1 + gap - 8;
        return (
          <g key={label}>
            <line x1="40" y1={y1} x2="40" y2={y2} className="dm-flow-line" markerEnd="url(#dm-arrow-t)" />
            <text x="58" y={(y1 + y2) / 2 + 5} className="dm-flow-link">
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

const WRITE_STEPS = [
  {
    name: 'Checksum guard',
    body: 'Every edit carries the checksum from your last read. If anyone changed the page since, the write is refused and nothing is saved.',
  },
  {
    name: 'Structure check',
    body: 'The new page is checked against Divi’s own module catalog: section, row, column, child modules, unknown names. An edit that adds errors is refused before saving.',
  },
  {
    name: 'Lock and snapshot',
    body: 'The plugin takes a lock and snapshots the current version. Every write, every time. Old snapshots are pruned daily.',
  },
  {
    name: 'Write and read back',
    body: 'The bytes are written, then read back. If WordPress stored anything different, the write is reverted.',
  },
  {
    name: 'Undo',
    body: 'List snapshots and restore any of them. A restore is snapshotted too, so you can undo the undo.',
  },
];

const FEATURES = [
  {
    name: 'Pages as a tree',
    body: 'Outline a page, find blocks by module, label or text, then set attributes, insert, replace, remove or move by path. Blocks you did not touch keep their exact bytes.',
    href: '/docs/tools',
  },
  {
    name: 'Theme Builder',
    body: 'Create the site-wide header and footer, or templates for specific pages. Edit any header or footer layout with the same snapshotted tree edits.',
    href: '/docs/theme-builder',
  },
  {
    name: 'Colors, variables and presets',
    body: 'Read and change global colors, design variables and presets through Divi’s own API, with a site-wide snapshot before every change.',
    href: '/docs/design-system',
  },
  {
    name: 'SEO',
    body: 'Title, description, focus keyword, canonical and noindex for Rank Math, Yoast SEO, The SEO Framework or SEOPress. Bulk changes go through a plan you review first.',
    href: '/docs/seo',
  },
  {
    name: 'Cross-site transfer',
    body: 'Copy a page or a header, body or footer between your sites. It carries the colors, variables, presets and images the layout uses.',
    href: '/docs/transfer',
  },
  {
    name: 'Divi Library',
    body: 'Save a section, row or module to the library and reuse it. Global items stay linked: edit one once and every page that uses it changes, with a snapshot like any other edit.',
    href: '/docs/tools#divi_library',
  },
  {
    name: 'Everyday WordPress',
    body: 'Posts and pages, categories and tags, media uploads with alt text, classic menus and the site title, through core WordPress REST. Divi layouts are refused there and stay with the validated Divi tools.',
    href: '/docs/tools#wordpress-tools',
  },
];

export default function HomePage() {
  return (
    <main className="dm-home">
      <section className="dm-hero">
        <div className="dm-wrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={assetPath('/divi-mcp-logo-horizontal.png')}
            alt="divi-mcp"
            width={1180}
            height={300}
            className="dm-hero-logo"
          />
          <h1 className="dm-hero-title">Let your AI edit Divi 5 pages without breaking them.</h1>
          <p className="dm-hero-lede">
            divi-mcp is an MCP server and a small WordPress plugin that let Claude, Codex or any MCP client read and edit
            Divi 5 pages as a tree. Every write is version-checked, snapshotted and verified.
          </p>
          <div className="dm-actions">
            <Link href="/docs/getting-started" className="dm-btn dm-btn-primary">
              Get started
            </Link>
            <a href={repoUrl} className="dm-btn dm-btn-ghost" target="_blank" rel="noopener noreferrer">
              View on GitHub
            </a>
          </div>
          <p className="dm-hero-meta">Free and open source. GPL-3.0-or-later. Works with Divi 5 on WordPress 6.5 or later.</p>
        </div>
      </section>

      <section className="dm-section" aria-labelledby="how">
        <div className="dm-wrap">
          <h2 id="how" className="dm-h2">How it works</h2>
          <p className="dm-section-lede">
            The server runs on your computer next to your AI app. It parses Divi&apos;s block markup and makes the edits.
            The plugin on your site only moves raw bytes, guards every write and talks to Divi.
          </p>
          <div className="dm-flow-box">
            <FlowWide />
            <FlowTall />
          </div>
          <p className="dm-note">
            divi-mcp talks only to the sites you configure. It sends no data to MrDemonWolf or anyone else.
          </p>
        </div>
      </section>

      <section className="dm-section dm-section-tint" aria-labelledby="safety">
        <div className="dm-wrap dm-split">
          <div>
            <h2 id="safety" className="dm-h2">Every write takes the same safe path</h2>
            <p className="dm-section-lede">
              AI agents make mistakes. The point of divi-mcp is that a mistake costs you one undo, not a rebuilt page.
              There is no unguarded write route.
            </p>
            <Link href="/docs/safety" className="dm-text-link">
              Read how writes are guarded
            </Link>
          </div>
          <ol className="dm-steps">
            {WRITE_STEPS.map((s) => (
              <li key={s.name}>
                <h3>{s.name}</h3>
                <p>{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="dm-section" aria-labelledby="features">
        <div className="dm-wrap">
          <h2 id="features" className="dm-h2">What it can do</h2>
          <dl className="dm-features">
            {FEATURES.map((f) => (
              <div key={f.name} className="dm-feature">
                <dt>
                  <Link href={f.href}>{f.name}</Link>
                </dt>
                <dd>{f.body}</dd>
              </div>
            ))}
          </dl>
          <p className="dm-note">
            Also: rendered-text checks, byte-for-byte page duplicates, cache flushes through Divi&apos;s own API,
            several named sites in one server, SQLite sites such as WordPress Studio, and one-click plugin updates from GitHub Releases.
          </p>
        </div>
      </section>

      <section className="dm-section dm-cta" aria-labelledby="install">
        <div className="dm-wrap dm-split">
          <div>
            <h2 id="install" className="dm-h2">Install it</h2>
            <p className="dm-section-lede">
              Two parts: the MCP Bridge for Divi plugin on your WordPress site, and the divi-mcp plugin in your AI app.
              Then you tell divi-mcp which site to use.
            </p>
            <div className="dm-actions">
              <Link href="/docs/getting-started" className="dm-btn dm-btn-primary">
                Read Getting started
              </Link>
            </div>
          </div>
          <pre className="dm-code" aria-label="Install commands for Claude Code">
            <code>
              <span className="dm-code-dim"># Claude Code</span>
              {'\n'}claude plugin marketplace add MrDemonWolf/agent-den
              {'\n'}claude plugin install divi-mcp@mrdemonwolf
              {'\n\n'}
              <span className="dm-code-dim"># Codex</span>
              {'\n'}codex plugin marketplace add MrDemonWolf/agent-den
              {'\n'}codex plugin add divi-mcp@mrdemonwolf
            </code>
          </pre>
        </div>
      </section>
    </main>
  );
}
