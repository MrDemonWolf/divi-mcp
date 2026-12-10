// Copyright (C) 2026 MrDemonWolf, Inc.
// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, test } from 'bun:test';
import { parse } from '../src/blocks';
import { type Catalog, newErrors, validate } from '../src/validate';

// Minimal hand-written catalog with Divi's real category/children semantics.
const catalog: Catalog = {
  divi: '5.18.2',
  registered: ['core/paragraph', 'difl/flipbox'],
  modules: {
    'divi/section': { category: 'structure', children: ['divi/row'], attrs: ['module'] },
    'divi/row': { category: 'structure', children: ['divi/column'], attrs: ['module'] },
    'divi/row-inner': { category: 'structure', children: ['divi/column-inner'], attrs: ['module'] },
    'divi/column': { category: 'structure', children: [], attrs: ['module'] },
    'divi/column-inner': { category: 'structure', children: [], attrs: ['module'] },
    'divi/group': { category: 'structure', children: [], attrs: ['module'] },
    'divi/text': {
      category: 'module', children: [], attrs: ['module', 'content'],
      settings: { module: { meta: null, advanced: null, decoration: ['background', 'spacing'] }, content: { innerContent: null, decoration: ['headingFont', 'bodyFont'] } },
    },
    'divi/button': { category: 'module', children: [], attrs: ['module', 'button'] },
    'divi/accordion': { category: 'module', children: ['divi/accordion-item'], attrs: ['module', 'title'] },
    'divi/accordion-item': { category: 'child-module', children: [], attrs: ['module', 'title', 'content'] },
    'divi/fullwidth-header': { category: 'fullwidth-module', children: [], attrs: ['module', 'title'] },
  },
};

const v = '"builderVersion":"5.18.2"';
const leaf = (name: string, extra = '') => `<!-- wp:divi/${name} {${v}${extra}} /-->`;
const wrap = (name: string, ...kids: string[]) => `<!-- wp:divi/${name} {${v}} -->${kids.join('')}<!-- /wp:divi/${name} -->`;
const page = (...sections: string[]) => `<!-- wp:divi/placeholder -->${sections.join('')}<!-- /wp:divi/placeholder -->`;
const good = (...modules: string[]) => wrap('section', wrap('row', wrap('column', ...modules)));
const codes = (markup: string, level: 'error' | 'warning' = 'error') =>
  validate(parse(markup), catalog).filter((i) => i.level === level).map((i) => i.code);

describe('structure', () => {
  test('a well-formed page has no errors or warnings', () => {
    const m = page(good(leaf('text'), leaf('button'), wrap('accordion', leaf('accordion-item'), leaf('accordion-item'))));
    expect(validate(parse(m), catalog)).toEqual([]);
  });

  test('nested rows inside a column are fine', () => {
    expect(codes(page(good(wrap('row', wrap('column', leaf('text'))))))).toEqual([]);
  });

  test('module at the top of the page', () => {
    expect(codes(page(leaf('text')))).toEqual(['needs_section']);
  });

  test('module directly in a section', () => {
    expect(codes(page(wrap('section', leaf('text'))))).toEqual(['module_in_section']);
  });

  test('module directly in a row', () => {
    expect(codes(page(wrap('section', wrap('row', leaf('button')))))).toEqual(['row_child_not_column']);
  });

  test('inner row only takes inner columns', () => {
    expect(codes(page(good(wrap('row-inner', wrap('column', leaf('text'))))))).toContain('row_child_not_column');
  });

  test('column outside a row', () => {
    expect(codes(page(wrap('column', leaf('text'))))).toEqual(['column_outside_row']);
  });

  test('child module outside its parent', () => {
    expect(codes(page(good(leaf('accordion-item'))))).toEqual(['child_outside_parent']);
  });

  test('parent module holding the wrong child', () => {
    expect(codes(page(good(wrap('accordion', leaf('text')))))).toEqual(['wrong_child']);
  });

  test('leaf module with children', () => {
    expect(codes(page(good(wrap('text', leaf('button')))))).toEqual(['leaf_has_children']);
  });

  test('fullwidth module must sit in a section', () => {
    expect(codes(page(wrap('section', leaf('fullwidth-header'))))).toEqual([]);
    expect(codes(page(good(leaf('fullwidth-header'))))).toEqual(['fullwidth_outside_section']);
  });

  test('section nested in a column', () => {
    expect(codes(page(good(wrap('section', wrap('row', wrap('column'))))))).toEqual(['section_not_top_level']);
  });

  test('unknown divi module is an error; registered third-party is fine', () => {
    expect(codes(page(good(leaf('texxt'))))).toEqual(['unknown_module']);
    expect(codes(page(good('<!-- wp:difl/flipbox {} /-->')))).toEqual([]);
    expect(codes(page(good('<!-- wp:acme/widget {} /-->')), 'warning')).toEqual(['unregistered_block']);
  });

  test('messages name the place in plain words', () => {
    const [issue] = validate(parse(page(leaf('text'))), catalog);
    expect(issue!.message).toContain('top of the page');
    expect(issue!.path).toBe('0.0');
  });
});

describe('hints', () => {
  test('missing builderVersion, unknown attr group, foreign CSS variable', () => {
    const m = page(good('<!-- wp:divi/text {"content":{"innerContent":"var(--brand-pink)"},"color":"red"} /-->', leaf('text', ',"module":{"decoration":{"background":"var(--gcid-primary-color)"}}')));
    expect(codes(m, 'warning').sort()).toEqual(['foreign_css_variable', 'missing_builder_version', 'unknown_attr_group']);
  });
});

describe('settings', () => {
  test('known settings and decoration styles pass; advanced is not second-guessed', () => {
    const ok = leaf('text', ',"module":{"advanced":{"anything":{}},"decoration":{"spacing":{}}},"content":{"innerContent":{},"decoration":{"bodyFont":{}}}');
    expect(codes(page(good(ok)), 'warning')).toEqual([]);
  });

  test('a misplaced setting and a misspelled style are flagged', () => {
    const bad = leaf('text', ',"content":{"decorations":{},"decoration":{"bodyfont":{}}}');
    expect(codes(page(good(bad)), 'warning').sort()).toEqual(['unknown_setting', 'unknown_style']);
  });

  test('catalogs without settings (plugin 0.3.0) skip the check', () => {
    const bare = { ...catalog, modules: { ...catalog.modules, 'divi/text': { category: 'module', children: [], attrs: ['module', 'content'] } } };
    expect(validate(parse(page(good(leaf('text', ',"content":{"decorations":{}}')))), bare)).toEqual([]);
  });
});

describe('newErrors', () => {
  test('legacy errors already on the page do not block an edit', () => {
    const before = validate(parse(page(wrap('section', leaf('text')))), catalog);
    const after = validate(parse(page(wrap('section', leaf('text')), good(leaf('button')))), catalog);
    expect(newErrors(before, after)).toEqual([]);
  });

  test('an edit that adds an error is caught', () => {
    const before = validate(parse(page(good(leaf('text')))), catalog);
    const after = validate(parse(page(good(leaf('text')), leaf('button'))), catalog);
    expect(newErrors(before, after).map((i) => i.code)).toEqual(['needs_section']);
  });
});
