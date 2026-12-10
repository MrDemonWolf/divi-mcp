// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowLeftRight, Library, ListTree, Palette, PanelTop, Search } from 'lucide-react';
import { HeroDemo } from '@/components/hero-demo';
import { InstallTabs } from '@/components/install-tabs';
import { assetPath, releasesUrl, repoUrl } from '@/lib/site';

export const metadata: Metadata = {
  alternates: { canonical: './' },
};

/** Numbered section tag, shared by every section (same spine as WolfWave's landing). */
function Kicker({ index, children }: { index: string; children: React.ReactNode }) {
  return (
    <span className="dm-kicker">
      <span className="dm-kicker-num">{index}</span>
      {children}
    </span>
  );
}

function CenterHead({ index, kicker, title, sub }: { index: string; kicker: string; title: string; sub?: string }) {
  return (
    <div className="dm-center-head">
      <Kicker index={index}>{kicker}</Kicker>
      <h2 className="dm-display dm-h2">{title}</h2>
      {sub ? <p className="dm-sub">{sub}</p> : null}
    </div>
  );
}

const FEATURES = [
  {
    icon: ListTree,
    title: 'Pages as a tree.',
    body: 'Your AI reads an outline, finds a block by name or text, and changes just that block. Everything it did not touch keeps its exact bytes.',
    href: '/docs/tools#divi_page_edit',
    cta: 'Editing tools',
  },
  {
    icon: PanelTop,
    title: 'Header and footer too.',
    body: 'Create the site-wide header and footer in the Theme Builder, or templates for chosen pages, with the same checked, undoable edits.',
    href: '/docs/theme-builder',
    cta: 'Theme Builder',
  },
  {
    icon: Palette,
    title: 'Your colors, not new ones.',
    body: 'Global colors, design variables and presets change through Divi’s own API, with one site-wide undo.',
    href: '/docs/design-system',
    cta: 'Design system',
  },
  {
    icon: Library,
    title: 'Reuse with the Library.',
    body: 'Save a section to the Divi Library. Make it global and one edit updates every page that uses it.',
    href: '/docs/tools#divi_library',
    cta: 'Divi Library',
  },
  {
    icon: Search,
    title: 'SEO in bulk.',
    body: 'Titles, descriptions and noindex for Rank Math, Yoast SEO, The SEO Framework or SEOPress. Review a plan, then apply it.',
    href: '/docs/seo',
    cta: 'SEO',
  },
  {
    icon: ArrowLeftRight,
    title: 'Copy between sites.',
    body: 'Move a page or header from staging to live. The colors, presets and images it uses come along.',
    href: '/docs/transfer',
    cta: 'Transfer',
  },
];

const SAFE_STEPS = [
  {
    title: 'It checks your last read.',
    body: 'Every edit carries the checksum of the page it was based on. If someone changed the page since, nothing is saved.',
  },
  {
    title: 'It checks Divi’s rules.',
    body: 'Sections, rows, columns and modules are checked against Divi’s own module catalog. An edit that breaks the structure is refused.',
  },
  {
    title: 'It keeps the old version.',
    body: 'A snapshot is taken first and the save is read back. Restore any snapshot later; the restore can be undone too.',
  },
];

const FLOW = [
  { title: 'Your AI app', sub: 'Claude Code, Codex or Gemini CLI', link: 'MCP' },
  { title: 'divi-mcp', sub: 'runs on your computer', link: 'REST with an Application Password', accent: true },
  { title: 'MCP Bridge for Divi', sub: 'small plugin on your site', link: 'Divi’s own APIs' },
  { title: 'Your Divi 5 site', sub: 'pages, Theme Builder, Library' },
];

const FAQ = [
  {
    q: 'Does it work with Divi 4?',
    a: 'No. MCP for Divi reads and writes Divi 5 block markup. A page still in the Divi 4 format needs to be opened and saved in the Divi 5 builder first, which converts it.',
  },
  {
    q: 'Can it break my pages?',
    a: 'Every change is checked against your last read and Divi’s module rules, snapshotted first, and read back after saving. If anything looks wrong, restore a snapshot.',
  },
  {
    q: 'What can the AI change?',
    a: 'Only what the WordPress user behind its Application Password can change. An Editor can edit pages but not the site-wide header, footer or design settings.',
  },
  {
    q: 'Does it send my site data anywhere?',
    a: 'It talks only to the sites you configure. Nothing goes to MrDemonWolf.',
  },
  {
    q: 'Does it work with ChatGPT or Claude on the web?',
    a: 'Not yet. Today it runs in AI apps on your computer: Claude Code, Codex, Gemini CLI and other MCP clients.',
  },
  {
    q: 'Does it cost anything?',
    a: 'No. MCP for Divi and its WordPress plugin are free and open source under GPL-3.0-or-later. You need your own Divi 5 license.',
  },
];

export default function HomePage() {
  return (
    <main className="dm-home">
      <section className="dm-hero-band">
        <div className="dm-hero">
          <div className="dm-hero-copy">
            <h1 className="dm-display dm-hero-headline">
              Your AI edits Divi.
              <br />
              <span className="dm-brand-text">You keep every version.</span>
            </h1>
            <p className="dm-hero-lede">
              MCP for Divi lets Claude, Codex and other AI apps change your Divi 5 pages one block at a time. Every change
              is checked, saved with a snapshot, and easy to undo.
            </p>
            <div className="dm-actions">
              <Link href="/docs/getting-started" className="dm-btn dm-btn-primary">
                Get started
              </Link>
              <a href={repoUrl} className="dm-btn dm-btn-ghost" target="_blank" rel="noopener noreferrer">
                View on GitHub
              </a>
            </div>
            <p className="dm-hero-meta">Free and open source. Works with Divi 5 on WordPress 6.5 or later.</p>
          </div>
          <HeroDemo />
        </div>
      </section>

      <section className="dm-band dm-band-alt">
        <div className="dm-wrap">
          <CenterHead
            index="01"
            kicker="What it does"
            title="One server. Your whole Divi site."
            sub="Pages, header and footer, design system, library and SEO, from the AI app you already use."
          />
          <ul className="dm-features">
            {FEATURES.map((f) => (
              <li key={f.title} className="dm-feature">
                <span className="dm-feature-icon" aria-hidden="true">
                  <f.icon size={18} strokeWidth={2} />
                </span>
                <h3 className="dm-display">{f.title}</h3>
                <p>{f.body}</p>
                <Link href={f.href} className="dm-text-link">
                  {f.cta}
                </Link>
              </li>
            ))}
          </ul>

          <div className="dm-safe">
            <div className="dm-safe-head">
              <div>
                <h3 className="dm-display">How a change stays safe</h3>
                <p>Every write takes the same three steps. There is no unguarded way in.</p>
              </div>
              <Link href="/docs/safety" className="dm-text-link">
                Read how writes are guarded
              </Link>
            </div>
            <ol className="dm-steps">
              {SAFE_STEPS.map((s, i) => (
                <li key={s.title}>
                  <span className="dm-step-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <h4>{s.title}</h4>
                  <p>{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="dm-band">
        <div className="dm-wrap dm-split">
          <div>
            <Kicker index="02">How it connects</Kicker>
            <h2 className="dm-display dm-h2">Your computer does the thinking. Your site stays in charge.</h2>
            <p className="dm-sub dm-sub-left">
              The server on your computer reads Divi’s markup and plans each edit. The small plugin on your site checks
              permissions, saves, and talks to Divi. Your Application Password goes nowhere else.
            </p>
            <Link href="/docs" className="dm-text-link">
              See the overview
            </Link>
          </div>
          <div className="dm-window dm-flow">
            <div className="dm-window-bar">
              <span className="dm-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="dm-window-title">How a request travels</span>
            </div>
            <ol className="dm-flow-list">
              {FLOW.map((n) => (
                <li key={n.title}>
                  <div className={n.accent ? 'dm-flow-node is-accent' : 'dm-flow-node'}>
                    <strong>{n.title}</strong>
                    <span>{n.sub}</span>
                  </div>
                  {n.link ? <p className="dm-flow-link">{n.link}</p> : null}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="dm-band dm-band-alt">
        <div className="dm-wrap">
          <CenterHead index="03" kicker="Install" title="Set up in three steps." />
          <ol className="dm-install-steps">
            <li>
              <h3 className="dm-display">Add the plugin to WordPress.</h3>
              <p>
                Download <code>mcp-bridge-for-divi-&lt;version&gt;.zip</code> from the{' '}
                <a href={`${releasesUrl}/latest`} target="_blank" rel="noopener noreferrer">
                  latest release
                </a>
                , then upload it under Plugins, Add New. Updates show up on the Plugins screen after that.
              </p>
            </li>
            <li>
              <h3 className="dm-display">Add divi-mcp to your AI app.</h3>
              <InstallTabs />
            </li>
            <li>
              <h3 className="dm-display">Connect your site.</h3>
              <p>
                Create an Application Password in WordPress and add the site to divi-mcp.{' '}
                <Link href="/docs/getting-started">Getting started</Link> walks through it.
              </p>
            </li>
          </ol>
        </div>
      </section>

      <section className="dm-band">
        <div className="dm-wrap">
          <CenterHead index="04" kicker="Questions" title="Before you connect a site." />
          <div className="dm-faq-list">
            {FAQ.map((f) => (
              <details key={f.q} className="dm-faq">
                <summary>
                  <span>{f.q}</span>
                  <span className="dm-faq-plus" aria-hidden="true">
                    +
                  </span>
                </summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
          <p className="dm-more">
            More in the <Link href="/docs/faq">full FAQ</Link>.
          </p>
        </div>
      </section>

      <section className="dm-band dm-band-alt dm-final">
        <div className="dm-wrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={assetPath('/divi-mcp-mark.svg')} alt="" aria-hidden="true" className="dm-final-mark" />
          <h2 className="dm-display dm-final-title">
            Ask for a change.
            <br />
            <span className="dm-brand-text">Undo it if you don’t like it.</span>
          </h2>
          <div className="dm-actions dm-actions-center">
            <Link href="/docs/getting-started" className="dm-btn dm-btn-primary">
              Get started
            </Link>
            <Link href="/docs" className="dm-btn dm-btn-ghost">
              Read the docs
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
