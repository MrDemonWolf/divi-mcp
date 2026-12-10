'use client';
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from 'react';

const CLIENTS = [
  {
    id: 'claude',
    label: 'Claude Code',
    lines: ['claude plugin marketplace add MrDemonWolf/agent-den', 'claude plugin install divi-mcp@mrdemonwolf'],
  },
  {
    id: 'codex',
    label: 'Codex',
    lines: ['codex plugin marketplace add MrDemonWolf/agent-den', 'codex plugin add divi-mcp@mrdemonwolf'],
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    lines: ['gemini extensions install https://github.com/MrDemonWolf/mcp-for-divi'],
  },
] as const;

/** Install commands per AI app, with a copy button. */
export function InstallTabs() {
  const [active, setActive] = useState<(typeof CLIENTS)[number]['id']>('claude');
  const [copied, setCopied] = useState(false);
  const client = CLIENTS.find((c) => c.id === active)!;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(client.lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="dm-window dm-install">
      <div className="dm-tabs" role="tablist" aria-label="AI app">
        {CLIENTS.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            id={`tab-${c.id}`}
            aria-selected={c.id === active}
            aria-controls="install-panel"
            className="dm-tab"
            onClick={() => {
              setActive(c.id);
              setCopied(false);
            }}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="dm-install-body" role="tabpanel" id="install-panel" aria-labelledby={`tab-${active}`}>
        <pre className="dm-code">
          {client.lines.map((l) => (
            <span key={l} className="dm-code-line">
              {l}
            </span>
          ))}
        </pre>
        <button type="button" className="dm-copy" onClick={copy} aria-live="polite">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}
