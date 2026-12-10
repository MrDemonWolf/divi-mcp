// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { assetPath, repoUrl } from '@/lib/site';

/** Shared nav, links and theme options for the home and docs layouts. */
export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="inline-flex items-center gap-2.5">
          {/* Static export with a base path: a plain <img> is simplest for the mark. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={assetPath('/divi-mcp-mark.svg')} alt="" aria-hidden="true" className="h-7 w-7" />
          <span className="dm-heading text-[1.05rem] text-fd-foreground">divi-mcp</span>
        </span>
      ),
      url: '/',
    },
    githubUrl: repoUrl,
    links: [
      { text: 'Docs', url: '/docs', active: 'nested-url' },
      { text: 'Tools', url: '/docs/tools', active: 'url' },
      { text: 'Changelog', url: '/docs/changelog', active: 'url' },
    ],
    themeSwitch: { enabled: true, mode: 'light-dark-system' },
    searchToggle: { enabled: true },
  };
}
