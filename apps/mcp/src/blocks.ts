// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * WordPress block-comment grammar, parsed and serialized losslessly.
 *
 * Divi 5 stores a page as `<!-- wp:divi/<module> {json} -->…<!-- /wp:divi/<module> -->`
 * in `post_content`. We parse it here (not in PHP) because JavaScript keeps the
 * difference between `{}` and `[]`, which PHP's `json_decode(..., true)` loses.
 *
 * Fidelity rule: a block whose attributes were not changed is written back with
 * its original opener/closer bytes, so an untouched page round-trips exactly.
 */

export type Attrs = Record<string, unknown>;

export interface Block {
  /** Full name, e.g. `divi/text`. `null` for freeform HTML between blocks. */
  name: string | null;
  attrs: Attrs;
  /** Child blocks, in order. */
  inner: Block[];
  /** Raw HTML pieces; `null` marks where the next child block goes. */
  innerContent: (string | null)[];
  selfClosing: boolean;
  /** Original opener/closer text, reused while the block is not dirty. */
  rawOpen?: string;
  rawClose?: string;
  /** Set when `attrs` was changed; forces the opener to be regenerated. */
  dirty?: boolean;
}

// Same tokenizer as @wordpress/block-serialization-default-parser.
const TOKEN =
  /<!--\s+(\/)?wp:([a-z][a-z0-9_-]*\/)?([a-z][a-z0-9_-]*)\s+({(?:(?=([^}]+|}+(?=})|(?!}\s+\/?-->)[^])*)\5|[^]*?)}\s+)?(\/)?-->/g;

const ANCHORED = new RegExp(`^${TOKEN.source}$`);

export class BlockParseError extends Error {}

export function parse(doc: string): Block[] {
  const top: Block[] = [];
  const stack: Block[] = [];
  let offset = 0;

  const addText = (text: string) => {
    if (!text) return;
    const parent = stack[stack.length - 1];
    if (parent) parent.innerContent.push(text);
    else top.push({ name: null, attrs: {}, inner: [], innerContent: [text], selfClosing: false });
  };
  const addBlock = (b: Block) => {
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.inner.push(b);
      parent.innerContent.push(null);
    } else top.push(b);
  };

  // Match one comment at a time, bounded by its own "-->". Serialized block
  // attributes never contain "--" (WordPress escapes it), so a block comment
  // always ends at the first "-->". Running TOKEN over the whole document
  // instead made each unclosed "<!-- wp:x {" rescan to the end: quadratic time.
  let search = 0;
  for (;;) {
    const start = doc.indexOf('<!--', search);
    if (start === -1) break;
    const end = doc.indexOf('-->', start + 4);
    if (end === -1) break;
    const candidate = doc.slice(start, end + 3);
    search = end + 3;
    const m = ANCHORED.exec(candidate);
    if (!m) continue; // an ordinary HTML comment: stays part of the text
    const [token, closer, ns, short, json, , isVoid] = m;
    addText(doc.slice(offset, start));
    offset = start + token.length;
    const name = (ns ?? 'core/') + short;

    if (closer) {
      const open = stack.pop();
      if (!open || open.name !== name) {
        throw new BlockParseError(
          `Unexpected closer <!-- /wp:${name} --> at offset ${start}` +
            (open ? ` (open block is ${open.name})` : ' (nothing is open)'),
        );
      }
      open.rawClose = token;
      addBlock(open);
      continue;
    }

    let attrs: Attrs = {};
    if (json) {
      try {
        attrs = JSON.parse(json) as Attrs;
      } catch (e) {
        throw new BlockParseError(`Invalid attribute JSON on ${name} at offset ${start}: ${(e as Error).message}`);
      }
    }
    const block: Block = { name, attrs, inner: [], innerContent: [], selfClosing: !!isVoid, rawOpen: token };
    if (isVoid) addBlock(block);
    else stack.push(block);
  }
  addText(doc.slice(offset));
  if (stack.length) {
    throw new BlockParseError(`Unclosed block(s): ${stack.map((b) => b.name).join(' > ')}`);
  }
  return top;
}

/** WordPress core's attribute encoding (serialize_block_attributes). */
export function serializeAttrs(attrs: Attrs): string {
  return JSON.stringify(attrs)
    .replace(/--/g, '\\u002d\\u002d')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    // Escaped quotes inside strings become ". Match `\\` pairs first so a
    // string ending in a backslash is not misread as `\"`.
    .replace(/\\\\|\\"/g, (s) => (s === '\\"' ? '\\u0022' : s));
}

function displayName(name: string): string {
  return name.startsWith('core/') ? name.slice(5) : name;
}

export function serializeBlock(b: Block): string {
  if (b.name === null) return b.innerContent.join('');
  let open: string;
  if (!b.dirty && b.rawOpen) open = b.rawOpen;
  else {
    const hasAttrs = Object.keys(b.attrs).length > 0;
    open = `<!-- wp:${displayName(b.name)} ${hasAttrs ? serializeAttrs(b.attrs) + ' ' : ''}${b.selfClosing ? '/-->' : '-->'}`;
  }
  if (b.selfClosing) return open;
  let i = 0;
  const body = b.innerContent.map((piece) => (piece === null ? serializeBlock(b.inner[i++]!) : piece)).join('');
  return open + body + (b.rawClose ?? `<!-- /wp:${displayName(b.name)} -->`);
}

export function serialize(blocks: Block[]): string {
  return blocks.map(serializeBlock).join('');
}

/** Wraps blocks in Divi's page-level placeholder unless already wrapped. */
export function ensurePlaceholder(markup: string): string {
  const named = parse(markup).filter((b) => b.name !== null);
  if (named.length === 1 && named[0]!.name === 'divi/placeholder') return markup;
  return `<!-- wp:divi/placeholder -->\n${markup.trim()}\n<!-- /wp:divi/placeholder -->`;
}
