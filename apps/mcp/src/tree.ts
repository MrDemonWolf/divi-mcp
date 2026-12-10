// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Path-addressed view of a parsed Divi page, plus the edit operations the
 * `divi_page_edit` tool applies.
 *
 * A path is dot-separated child indexes over named blocks only, e.g. `0.2.1`
 * = first top-level block → its third child → that block's second child.
 * Freeform whitespace between blocks never gets an index.
 */
import { type Attrs, type Block, parse } from './blocks.js';

export class TreeError extends Error {}

export function topLevel(doc: Block[]): Block[] {
  return doc.filter((b) => b.name !== null);
}

function parsePath(path: string): number[] {
  if (!/^\d+(\.\d+)*$/.test(path)) throw new TreeError(`Bad path "${path}" (expected e.g. 0.2.1)`);
  return path.split('.').map(Number);
}

/** Children list of a container; the document root is addressed as "". */
function childrenOf(doc: Block[], parentPath: string): { list: Block[]; parent: Block | null } {
  if (parentPath === '') return { list: topLevel(doc), parent: null };
  const parent = resolve(doc, parentPath);
  return { list: parent.inner, parent };
}

export function resolve(doc: Block[], path: string): Block {
  const idx = parsePath(path);
  let list = topLevel(doc);
  let node: Block | undefined;
  for (const [depth, i] of idx.entries()) {
    node = list[i];
    if (!node) throw new TreeError(`No block at path ${idx.slice(0, depth + 1).join('.')}`);
    list = node.inner;
  }
  return node!;
}

function splitPath(path: string): { parent: string; index: number } {
  const idx = parsePath(path);
  return { parent: idx.slice(0, -1).join('.'), index: idx[idx.length - 1]! };
}

// ---------- reading helpers ----------

export function shortName(name: string | null): string {
  return name?.startsWith('divi/') ? name.slice(5) : (name ?? '#html');
}

function get(obj: unknown, keys: string[]): unknown {
  return keys.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Attrs)[k] : undefined), obj);
}

export function adminLabel(b: Block): string | undefined {
  const v = get(b.attrs, ['module', 'meta', 'adminLabel', 'desktop', 'value']);
  return typeof v === 'string' && v ? v : undefined;
}

function stringLeaves(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => stringLeaves(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => stringLeaves(x, out));
  return out;
}

const stripHtml = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** First human-readable text in a module's content-ish attributes. */
export function textSnippet(b: Block, max = 60): string | undefined {
  for (const key of ['title', 'content', 'text', 'button', 'name', 'heading']) {
    for (const s of stringLeaves(b.attrs[key])) {
      const t = stripHtml(s);
      if (t && !t.startsWith('$variable(') && !/^(#|rgba?\(|\d+(px|em|rem|%)?$)/.test(t)) {
        return t.length > max ? t.slice(0, max - 1) + '…' : t;
      }
    }
  }
  return undefined;
}

export interface OutlineOptions {
  maxDepth?: number;
  root?: string;
}

/** Compact one-line-per-block outline — cheap for an agent to read. */
export function outline(doc: Block[], opts: OutlineOptions = {}): string {
  const lines: string[] = [];
  const walk = (list: Block[], prefix: string, depth: number) => {
    list.forEach((b, i) => {
      const path = prefix ? `${prefix}.${i}` : String(i);
      const label = adminLabel(b);
      const text = textSnippet(b);
      const preset = get(b.attrs, ['modulePreset']);
      lines.push(
        `${'  '.repeat(depth)}${path} ${shortName(b.name)}` +
          (label ? ` [${label}]` : '') +
          (text ? ` "${text}"` : '') +
          (preset ? ` preset=${JSON.stringify(preset)}` : '') +
          (b.inner.length && opts.maxDepth !== undefined && depth >= opts.maxDepth ? ` (+${b.inner.length} children)` : ''),
      );
      if (opts.maxDepth === undefined || depth < opts.maxDepth) walk(b.inner, path, depth + 1);
    });
  };
  if (opts.root) walk(resolve(doc, opts.root).inner, opts.root, 0);
  else walk(topLevel(doc), '', 0);
  return lines.join('\n');
}

export interface FindQuery {
  module?: string;
  label?: string;
  text?: string;
}

export function find(doc: Block[], q: FindQuery): { path: string; module: string; label?: string; text?: string }[] {
  const hits: { path: string; module: string; label?: string; text?: string }[] = [];
  const mod = q.module && (q.module.includes('/') ? q.module : `divi/${q.module}`);
  const walk = (list: Block[], prefix: string) =>
    list.forEach((b, i) => {
      const path = prefix ? `${prefix}.${i}` : String(i);
      const label = adminLabel(b);
      const ok =
        (!mod || b.name === mod) &&
        (!q.label || (label ?? '').toLowerCase().includes(q.label.toLowerCase())) &&
        (!q.text || stringLeaves(b.attrs).some((s) => stripHtml(s).toLowerCase().includes(q.text!.toLowerCase())));
      if (ok) hits.push({ path, module: shortName(b.name), label, text: textSnippet(b) });
      walk(b.inner, path);
    });
  walk(topLevel(doc), '');
  return hits;
}

// ---------- edit operations ----------

export type EditOp =
  | { op: 'set_attrs'; path: string; patch: Attrs }
  | { op: 'insert'; parent: string; index?: number; markup: string }
  | { op: 'replace'; path: string; markup: string }
  | { op: 'remove'; path: string }
  | { op: 'move'; path: string; parent: string; index?: number };

/** RFC 7396 JSON Merge Patch: objects merge, `null` deletes, anything else replaces. */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out: Attrs = target && typeof target === 'object' && !Array.isArray(target) ? { ...(target as Attrs) } : {};
  for (const [k, v] of Object.entries(patch as Attrs)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

function parseFragment(markup: string): Block[] {
  const blocks = topLevel(parse(markup));
  if (!blocks.length) throw new TreeError('Markup contains no blocks');
  return blocks;
}

/** Insert blocks into a parent's children at `index` (default: append). */
function insertAt(doc: Block[], parentPath: string, index: number | undefined, blocks: Block[]): void {
  const { list, parent } = childrenOf(doc, parentPath);
  const at = index ?? list.length;
  if (at < 0 || at > list.length) throw new TreeError(`Index ${at} out of range 0..${list.length} under "${parentPath || 'root'}"`);

  if (!parent) {
    // Root: splice into the document array next to the at-th named block.
    const anchor = list[at];
    const pos = anchor ? doc.indexOf(anchor) : doc.length;
    doc.splice(pos, 0, ...blocks);
    return;
  }
  if (parent.selfClosing) {
    parent.selfClosing = false;
    parent.dirty = true;
    parent.rawClose = undefined;
  }
  parent.inner.splice(at, 0, ...blocks);
  // Find the slot of the at-th child in innerContent.
  let seen = 0;
  let slot = parent.innerContent.length;
  for (let i = 0; i < parent.innerContent.length; i++) {
    if (parent.innerContent[i] === null) {
      if (seen === at) {
        slot = i;
        break;
      }
      seen++;
    }
  }
  if (at === seen && slot === parent.innerContent.length) {
    // Appending: place after the last child, before any trailing text.
    const lastNull = parent.innerContent.lastIndexOf(null);
    slot = lastNull === -1 ? parent.innerContent.length : lastNull + 1;
  }
  parent.innerContent.splice(slot, 0, ...blocks.map(() => null));
}

function removeAt(doc: Block[], path: string): Block {
  const { parent: parentPath, index } = splitPath(path);
  const { list, parent } = childrenOf(doc, parentPath);
  const node = list[index];
  if (!node) throw new TreeError(`No block at path ${path}`);
  if (!parent) {
    doc.splice(doc.indexOf(node), 1);
    return node;
  }
  parent.inner.splice(index, 1);
  let seen = 0;
  const slot = parent.innerContent.findIndex((p) => p === null && seen++ === index);
  parent.innerContent.splice(slot, 1);
  return node;
}

const GLOBAL_LAYOUT = 'divi/global-layout';
const GLOBAL_MSG =
  'That block is a link to a global Divi Library item. Edit the item itself with divi_library (it updates every page that uses it), or remove/replace the link to detach this page from it.';

export function applyOps(doc: Block[], ops: EditOp[]): string[] {
  const log: string[] = [];
  ops.forEach((op, n) => {
    try {
      switch (op.op) {
        case 'set_attrs': {
          const b = resolve(doc, op.path);
          if (b.name === GLOBAL_LAYOUT) throw new TreeError(GLOBAL_MSG);
          b.attrs = mergePatch(b.attrs, op.patch) as Attrs;
          b.dirty = true;
          log.push(`set_attrs ${op.path} (${shortName(b.name)})`);
          break;
        }
        case 'insert': {
          if (op.parent && resolve(doc, op.parent).name === GLOBAL_LAYOUT) throw new TreeError(GLOBAL_MSG);
          const blocks = parseFragment(op.markup);
          insertAt(doc, op.parent, op.index, blocks);
          log.push(`insert ${blocks.length} block(s) under "${op.parent || 'root'}" at ${op.index ?? 'end'}`);
          break;
        }
        case 'replace': {
          const blocks = parseFragment(op.markup);
          const { parent, index } = splitPath(op.path);
          removeAt(doc, op.path);
          insertAt(doc, parent, index, blocks);
          log.push(`replace ${op.path} with ${blocks.length} block(s)`);
          break;
        }
        case 'remove': {
          const b = removeAt(doc, op.path);
          log.push(`remove ${op.path} (${shortName(b.name)})`);
          break;
        }
        case 'move': {
          if (op.parent && resolve(doc, op.parent).name === GLOBAL_LAYOUT) throw new TreeError(GLOBAL_MSG);
          const b = removeAt(doc, op.path);
          insertAt(doc, op.parent, op.index, [b]);
          log.push(`move ${op.path} → "${op.parent || 'root'}" at ${op.index ?? 'end'}`);
          break;
        }
      }
    } catch (e) {
      throw new TreeError(`op #${n} (${op.op}) failed: ${(e as Error).message}`);
    }
  });
  return log;
}
