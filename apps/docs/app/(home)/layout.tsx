// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import Link from 'next/link';
import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';
import { repoUrl } from '@/lib/site';

export default function Layout({ children }: LayoutProps<'/'>) {
  const year = new Date().getFullYear();
  return (
    <HomeLayout {...baseOptions()}>
      {children}
      <footer className="dm-footer">
        <div className="dm-wrap dm-footer-inner">
          <p>
            &copy; {year}{' '}
            <a href="https://www.mrdemonwolf.com" target="_blank" rel="noopener noreferrer">
              MrDemonWolf, Inc.
            </a>{' '}
            Code under GPL-3.0-or-later.
          </p>
          <nav aria-label="Footer" className="dm-footer-links">
            <Link href="/docs">Docs</Link>
            <Link href="/docs/license">License</Link>
            <Link href="/docs/security">Security</Link>
            <a href={repoUrl} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
          </nav>
          <p className="dm-footer-note">
            Divi is a registered trademark of Elegant Themes, Inc. MCP for Divi is not affiliated with or endorsed by
            Elegant Themes.
          </p>
        </div>
      </footer>
    </HomeLayout>
  );
}
