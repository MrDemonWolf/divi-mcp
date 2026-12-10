// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Structure checks against Divi's own module catalog (served by the plugin's
 * /schema route from ModuleRegistration). Divi has no server-side validator:
 * a misplaced module saves fine and then renders empty or breaks the builder.
 *
 * Errors are structural facts from Divi's metadata. Warnings are hints.
 * Writes are refused only when an edit ADDS errors, so pages that already
 * carry legacy quirks stay editable.
 */
import type { Block } from './blocks.js';
import { adminLabel, shortName, topLevel } from './tree.js';

export interface ModuleInfo {
  category: string; // structure | module | child-module | fullwidth-module
  children: string[];
  attrs: string[];
  /** group -> setting key -> decoration style keys (null = not checked). Absent on plugin 0.3.0. */
  settings?: Record<string, Record<string, string[] | null>>;
}

export interface Catalog {
  divi: string | null;
  modules: Record<string, ModuleInfo>;
  registered: string[];
}

export interface Issue {
  level: 'error' | 'warning';
  code: string;
  path: string;
  module: string;
  message: string;
}

// Not module definitions, but valid page structure.
const WRAPPERS = new Set(['divi/placeholder', 'divi/global-layout', 'divi/global-slot', 'divi/canvas-portal']);
// Attribute keys any block may carry besides its metadata groups.
const COMMON_ATTRS = new Set(['builderVersion', 'modulePreset', 'groupPreset', 'localAttrsMap', 'themeBuilderArea', 'globalModule', 'globalParent']);

export function validate(doc: Block[], catalog: Catalog): Issue[] {
  const issues: Issue[] = [];
  const registered = new Set(catalog.registered);
  const parentOf = new Map<string, string[]>(); // child-module -> modules that accept it
  for (const [name, info] of Object.entries(catalog.modules)) {
    for (const child of info.children) parentOf.set(child, [...(parentOf.get(child) ?? []), name]);
  }
  // Divi names the social follow child differently in childrenName and on disk.
  if (catalog.modules['divi/social-media-follow-item']) {
    parentOf.set('divi/social-media-follow-item', [...(parentOf.get('divi/social-media-follow-item') ?? []), 'divi/social-media-follow']);
  }

  const where = (n: string | null) => (n && n !== 'divi/placeholder' ? shortName(n) : 'the top of the page');
  const add = (level: Issue['level'], code: string, path: string, b: Block, message: string) =>
    issues.push({ level, code, path, module: shortName(b.name) + (adminLabel(b) ? ` [${adminLabel(b)}]` : ''), message });

  const walk = (list: Block[], parent: Block | null, prefix: string) => {
    list.forEach((b, i) => {
      const path = prefix ? `${prefix}.${i}` : String(i);
      check(b, parent, path);
      walk(b.inner, b, path);
    });
  };

  const check = (b: Block, parent: Block | null, path: string) => {
    const name = b.name!;
    const pName = parent?.name ?? null;
    const info = catalog.modules[name];
    const pInfo = pName ? catalog.modules[pName] : undefined;

    if (!info && !WRAPPERS.has(name)) {
      if (name.startsWith('divi/') && !registered.has(name)) {
        add('error', 'unknown_module', path, b, `"${name}" is not a Divi module on this site (Divi ${catalog.divi ?? '?'}). Check the name.`);
      } else if (!name.startsWith('divi/') && !registered.has(name)) {
        add('warning', 'unregistered_block', path, b, `"${name}" is not registered on this site; it may not render.`);
      }
      return; // unknown or third-party: no nesting rules to apply
    }
    if (WRAPPERS.has(name)) return;

    const cat = info!.category;
    const inContainer = pName === null || pName === 'divi/placeholder' || pName === 'divi/global-layout' || pName === 'divi/global-slot';

    // Where this block may sit.
    if (name === 'divi/section') {
      if (!inContainer) add('error', 'section_not_top_level', path, b, `A section must be at the top of the page, not inside ${where(pName)}.`);
    } else if (name === 'divi/column' || name === 'divi/column-inner') {
      const ok = name === 'divi/column' ? ['divi/row', 'divi/section'] : ['divi/row-inner'];
      if (!pName || !ok.includes(pName)) add('error', 'column_outside_row', path, b, `${shortName(name)} must be inside ${ok.map(shortName).join(' or ')}, not ${where(pName)}.`);
    } else if (cat === 'child-module') {
      const parents = parentOf.get(name) ?? [];
      if (!pName || !parents.includes(pName)) {
        add('error', 'child_outside_parent', path, b, `${shortName(name)} only works inside ${parents.map(shortName).join(' or ') || 'its parent module'}, not ${where(pName)}.`);
      }
    } else if (cat === 'fullwidth-module') {
      if (pName !== 'divi/section') add('error', 'fullwidth_outside_section', path, b, `${shortName(name)} must sit directly in a (fullwidth) section, not ${where(pName)}.`);
    } else if (cat === 'module' || name === 'divi/group' || name === 'divi/row' || name === 'divi/row-inner') {
      if (inContainer) {
        add('error', 'needs_section', path, b, `${shortName(name)} cannot sit at the top of the page; wrap it in section → row → column.`);
      } else if (pName === 'divi/section' && cat === 'module') {
        add('error', 'module_in_section', path, b, `${shortName(name)} cannot sit directly in a section; put it in a row → column.`);
      }
    }

    // What this block may contain.
    if (pInfo && pName === 'divi/row' && name !== 'divi/column') {
      add('error', 'row_child_not_column', path, b, `A row can only hold columns, not ${shortName(name)}.`);
    } else if (pInfo && pName === 'divi/row-inner' && name !== 'divi/column-inner') {
      add('error', 'row_child_not_column', path, b, `An inner row can only hold inner columns, not ${shortName(name)}.`);
    }
    if (b.inner.length && cat === 'module' && info!.children.length === 0) {
      add('error', 'leaf_has_children', path, b, `${shortName(name)} cannot contain other modules (it has ${b.inner.length}).`);
    }
    if (cat === 'module' && info!.children.length) {
      for (const c of b.inner) {
        if (c.name && !info!.children.includes(c.name) && catalog.modules[c.name]) {
          // reported from the child's side too when it is a child-module; this covers plain modules.
          if (catalog.modules[c.name]!.category !== 'child-module') {
            add('error', 'wrong_child', path, b, `${shortName(name)} can only hold ${info!.children.map(shortName).join(', ')}, not ${shortName(c.name)}.`);
          }
        }
      }
    }

    // Hints.
    if (!('builderVersion' in b.attrs)) add('warning', 'missing_builder_version', path, b, 'No builderVersion attr; Divi may migrate this block on next open.');
    const known = new Set([...info!.attrs, ...COMMON_ATTRS]);
    for (const key of Object.keys(b.attrs)) {
      if (!known.has(key)) {
        add('warning', 'unknown_attr_group', path, b, `Attribute group "${key}" is not defined for ${shortName(name)}; Divi will ignore it.`);
        continue;
      }
      const groupSettings = info!.settings?.[key];
      const value = b.attrs[key];
      if (!groupSettings || !value || typeof value !== 'object' || Array.isArray(value)) continue;
      for (const [setting, inner] of Object.entries(value as Record<string, unknown>)) {
        if (!(setting in groupSettings)) {
          add('warning', 'unknown_setting', path, b, `"${key}.${setting}" is not a ${shortName(name)} setting (expected ${Object.keys(groupSettings).join(', ')}); Divi will ignore it.`);
          continue;
        }
        const styles = groupSettings[setting];
        if (!styles || !inner || typeof inner !== 'object' || Array.isArray(inner)) continue;
        for (const style of Object.keys(inner as Record<string, unknown>)) {
          if (!styles.includes(style)) {
            add('warning', 'unknown_style', path, b, `"${key}.${setting}.${style}" is not a ${shortName(name)} style option; Divi will ignore it.`);
          }
        }
      }
    }
    const raw = JSON.stringify(b.attrs);
    for (const m of raw.matchAll(/var\(\s*--([a-zA-Z0-9_-]+)/g)) {
      if (!/^(gcid|gvid)-/.test(m[1]!)) {
        add('warning', 'foreign_css_variable', path, b, `var(--${m[1]}) is not a Divi global color/variable; it renders empty if the site does not define it.`);
      }
    }
  };

  walk(topLevel(doc), null, '');
  return issues;
}

/**
 * Errors in `after` that `before` did not already have. An error at the same
 * path with the same code, module and message is the old one. Edits shift
 * paths, so what is left over is then matched by code, module and message
 * alone, each old error absorbing at most one new one.
 */
export function newErrors(before: Issue[], after: Issue[]): Issue[] {
  const loose = (i: Issue) => `${i.code}|${i.module}|${i.message}`;
  const exact = (i: Issue) => `${loose(i)}|${i.path}`;
  const errs = (xs: Issue[]) => xs.filter((i) => i.level === 'error');
  const take = (m: Map<string, number>, k: string) => {
    const n = m.get(k) ?? 0;
    if (n > 0) m.set(k, n - 1);
    return n > 0;
  };
  const exactSeen = new Map<string, number>();
  for (const i of errs(before)) exactSeen.set(exact(i), (exactSeen.get(exact(i)) ?? 0) + 1);
  const unmatchedAfter = errs(after).filter((i) => !take(exactSeen, exact(i)));
  const looseSeen = new Map<string, number>();
  for (const i of errs(before)) if ((exactSeen.get(exact(i)) ?? 0) > 0) {
    exactSeen.set(exact(i), exactSeen.get(exact(i))! - 1);
    looseSeen.set(loose(i), (looseSeen.get(loose(i)) ?? 0) + 1);
  }
  const added = unmatchedAfter.filter((i) => !take(looseSeen, loose(i)));
  return added;
}

export function formatIssues(issues: Issue[], max = 25): string {
  const lines = issues.slice(0, max).map((i) => `${i.level === 'error' ? '✖' : '⚠'} ${i.path} ${i.module}: ${i.message} (${i.code})`);
  if (issues.length > max) lines.push(`… and ${issues.length - max} more`);
  return lines.join('\n');
}
