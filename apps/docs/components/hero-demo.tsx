'use client';
// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from 'react';

/**
 * The landing hero's demo window: one request from chat to a saved,
 * undoable edit. It plays once on load (CSS delays; reduced motion shows
 * everything at once) and Replay remounts it. Content is illustrative.
 */
export function HeroDemo() {
  const [run, setRun] = useState(0);
  return (
    <figure className="dm-demo">
      <div className="dm-window" key={run}>
        <div className="dm-window-bar">
          <span className="dm-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="dm-window-title">Claude Code</span>
        </div>
        <ol className="dm-demo-steps">
          <li className="dm-demo-step dm-demo-ask" style={{ '--d': '0.1s' } as React.CSSProperties}>
            Make the hero button say “Join the pack” and send it to /contact.
          </li>
          <li className="dm-demo-step" style={{ '--d': '0.7s' } as React.CSSProperties}>
            <p className="dm-demo-call">
              <span>divi_page_get</span> id 42, outline
            </p>
            <div className="dm-tree" role="presentation">
              <p>
                <b>0.0</b> section [Hero]
              </p>
              <p className="dm-tree-in">
                <b>0.0.0.0.0</b> text “Howl at the moon”
              </p>
              <p className="dm-tree-in dm-tree-hit">
                <b>0.0.0.0.1</b> button <s>“Watch live”</s> <ins>“Join the pack”</ins>
              </p>
            </div>
          </li>
          <li className="dm-demo-step" style={{ '--d': '1.5s' } as React.CSSProperties}>
            <p className="dm-demo-call">
              <span>divi_page_edit</span> set text and link on 0.0.0.0.1
            </p>
          </li>
          <li className="dm-demo-step dm-demo-done" style={{ '--d': '2.2s' } as React.CSSProperties}>
            <span className="dm-live-dot" aria-hidden="true" />
            Saved. The page matched your last read, the structure checks out, and snapshot #212 is kept for undo.
          </li>
        </ol>
      </div>
      <figcaption className="dm-demo-caption">
        <span>Illustrative preview. Page and snapshot numbers are made up.</span>
        <button type="button" className="dm-replay" onClick={() => setRun((n) => n + 1)}>
          Replay
        </button>
      </figcaption>
    </figure>
  );
}
