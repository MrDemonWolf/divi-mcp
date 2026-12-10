// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { JetBrains_Mono, Montserrat, Roboto } from 'next/font/google';
import type { Metadata } from 'next';
import { Provider } from '@/components/provider';
import { assetPath, siteUrl } from '@/lib/site';
import './global.css';

// MrDemonWolf brand type: Montserrat headings, Roboto body, JetBrains Mono code.
const montserrat = Montserrat({ subsets: ['latin'], weight: ['500', '600'], variable: '--font-montserrat', display: 'swap' });
const roboto = Roboto({ subsets: ['latin'], weight: ['400', '500', '700'], variable: '--font-roboto', display: 'swap' });
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

const description =
  'MCP for Divi lets Claude, Codex and other AI clients edit Divi 5 pages on your WordPress site safely: tree edits, checksum-guarded writes, automatic snapshots and undo.';

export const metadata: Metadata = {
  metadataBase: new URL(`${siteUrl}/`),
  title: { default: 'MCP for Divi: safe Divi 5 editing for AI agents', template: '%s | MCP for Divi' },
  description,
  authors: [{ name: 'MrDemonWolf, Inc.' }],
  creator: 'MrDemonWolf, Inc.',
  icons: {
    icon: [
      { url: assetPath('/divi-mcp-mark.svg'), type: 'image/svg+xml' },
      { url: assetPath('/divi-mcp-mark-32.png'), type: 'image/png', sizes: '32x32' },
    ],
  },
  openGraph: { type: 'website', locale: 'en_US', siteName: 'MCP for Divi', description },
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      className={`${montserrat.variable} ${roboto.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
