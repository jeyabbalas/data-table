/**
 * WCAG contrast guard for the stylesheet.
 *
 * axe-core's `color-contrast` rule is permanently disabled in
 * `tests/a11y/axe.test.ts` because jsdom implements neither layout nor colour
 * resolution, so nothing in CI checked contrast — which is how
 * `--dt-text-tertiary` at #9ca3af shipped reading 2.31:1 against a hovered
 * column header. This suite closes that hole by computing the ratios straight
 * from the CSS, no browser required.
 *
 * Three layers, because guarding only the first left real holes:
 *
 *   1. Token pairs — the text tokens against the surfaces they land on.
 *      Necessary, but it only sees 01-variables.css: reintroducing
 *      `opacity: 0.8` on `.dt-col-stats .dt-stats-line2` (the original bug)
 *      left every token assertion green.
 *   2. Component rules — read as authored, `var()` and `color-mix()` and
 *      `opacity` resolved the way a browser resolves them, so a rule that
 *      dims its own text or picks the wrong token fails here.
 *   3. Lint — the two antipatterns that produced the failures above: text
 *      tokens used as backgrounds (they invert with the theme, so one scheme
 *      always loses), and scrollable regions with nothing focusable in them.
 *
 * Every size the library renders text at (0.875rem / 0.75rem / 0.7rem /
 * 0.55rem) is below the WCAG "large text" threshold (18pt, or 14pt bold), so
 * every text pair here needs the full 4.5:1 — there is no relaxed row to add.
 */
import { describe, it, expect } from 'vitest';
import {
  blocks,
  colorIn,
  componentStyleFiles,
  contrastRatio,
  declarationFor,
  flatten,
  formatHex,
  NON_COLOUR_KEYWORDS,
  pageBackground,
  parseColor,
  relativeLuminance,
  resolveColor,
  rulesFor,
  rulesIn,
  themes,
  withOpacity,
  type Rgba,
  type Rule,
  type ThemeName,
} from './cssContrast';
import { inkFor } from '../../src/visualizations/palette';

/** WCAG AA for text below 18pt / 14pt-bold. Nothing here qualifies as large. */
const AA_NORMAL_TEXT = 4.5;

/**
 * WCAG 1.4.11 for non-text content: focus rings, state indicators, and icons
 * that are the only signal a control exists (sort arrows, action glyphs).
 */
const AA_NON_TEXT = 3;

const THEME_NAMES = ['light', 'dark'] as const;

/** A colour resolved lazily, because most of them differ per theme. */
type Paint = (theme: ThemeName) => Rgba;

const token =
  (name: string): Paint =>
  (theme) =>
    resolveColor(`var(${name})`, theme);

/**
 * The colour a rule paints, carrying any `opacity` the rule dims itself with.
 * `opacity` composites against whatever is behind the element, so a dimmed
 * foreground has a different ratio on every surface — the reason
 * `.dt-col-stats .dt-stats-line2` sets a colour instead.
 */
function paintedBy(file: string, selector: string, property = 'color'): Paint {
  return (theme) => {
    const color = resolveColor(colorIn(declarationFor(file, selector, property)), theme);
    const opacity = rulesFor(file, selector)
      .map((rule) => rule.declarations['opacity'])
      .filter((value): value is string => value !== undefined)
      .at(-1);
    return opacity === undefined ? color : withOpacity(color, Number(opacity));
  };
}

/** A surface painted on top of another — an alpha tint over its container. */
const layered =
  (over: Paint, under: Paint): Paint =>
  (theme) =>
    flatten(over(theme), under(theme));

function expectRatio(fg: Paint, bg: Paint, min: number, label: string, theme: ThemeName): void {
  const surface = flatten(bg(theme), pageBackground(theme));
  const ink = flatten(fg(theme), surface);
  const ratio = contrastRatio(ink, surface);
  expect(
    Number(ratio.toFixed(2)),
    `${label} — ${formatHex(ink)} on ${formatHex(surface)} is ${ratio.toFixed(2)}:1 in ${theme}`,
  ).toBeGreaterThanOrEqual(min);
}

// ---------------------------------------------------------------------------
// 1. Theme tokens
// ---------------------------------------------------------------------------

const TEXT_TOKENS = ['--dt-text', '--dt-text-secondary', '--dt-text-tertiary'] as const;

/**
 * Surfaces text is painted on. `--dt-bg-tertiary` is the hovered column
 * header — the strictest of the neutrals and the one the original
 * `.dt-col-stats` violation was reported against. `--dt-primary-lighter` is a
 * selected *and* hovered row.
 */
const SURFACE_TOKENS = [
  '--dt-bg',
  '--dt-bg-secondary',
  '--dt-bg-tertiary',
  '--dt-primary-light',
  '--dt-primary-lighter',
] as const;

/**
 * Semantic colours painted as *text*, which the two suites below cannot see:
 * some are set from code rather than CSS — the CodeMirror highlight style in
 * `src/sql-editor/theme.ts` and the `style.color` type previews in the
 * derived-column and SQL filter modals — and the rest are set by rules whose
 * background comes from an ancestor panel.
 */
const SEMANTIC_TEXT = [
  '--dt-syntax-string',
  '--dt-syntax-type',
  '--dt-primary',
  '--dt-success',
  '--dt-error',
] as const;

/** The two surfaces a panel, dialog or editor puts that text on. */
const PANEL_SURFACES = ['--dt-bg', '--dt-bg-secondary'] as const;

describe('theme tokens — WCAG AA contrast', () => {
  describe.each(THEME_NAMES)('%s theme', (themeName) => {
    it.each(TEXT_TOKENS.flatMap((fg) => SURFACE_TOKENS.map((bg) => [fg, bg] as const)))(
      `%s on %s clears ${AA_NORMAL_TEXT}:1`,
      (fgToken, bgToken) => {
        expectRatio(
          token(fgToken),
          token(bgToken),
          AA_NORMAL_TEXT,
          `${fgToken} on ${bgToken}`,
          themeName,
        );
      },
    );

    it.each(SEMANTIC_TEXT.flatMap((fg) => PANEL_SURFACES.map((bg) => [fg, bg] as const)))(
      `%s as text on %s clears ${AA_NORMAL_TEXT}:1`,
      (fgToken, bgToken) => {
        expectRatio(
          token(fgToken),
          token(bgToken),
          AA_NORMAL_TEXT,
          `${fgToken} on ${bgToken}`,
          themeName,
        );
      },
    );

    it('keeps text darker than secondary, and secondary darker than tertiary', () => {
      // The semantic ordering is "text is the most prominent, tertiary the
      // least", which in light mode means increasing luminance and in dark
      // mode decreasing. Contrast fixes that flatten or invert this would
      // pass the ratio checks above while destroying the visual hierarchy.
      const [text, secondary, tertiary] = TEXT_TOKENS.map((t) =>
        relativeLuminance(resolveColor(`var(${t})`, themeName)),
      );
      if (themeName === 'light') {
        expect(text!).toBeLessThan(secondary!);
        expect(secondary!).toBeLessThan(tertiary!);
      } else {
        expect(text!).toBeGreaterThan(secondary!);
        expect(secondary!).toBeGreaterThan(tertiary!);
      }
    });
  });

  it('keeps the duplicated theme blocks in sync', () => {
    // 01-variables.css declares each palette twice (CSS has no mixins): once
    // at top level and once inside the prefers-color-scheme media query. A
    // contrast fix applied to only one copy would leave half the users on the
    // failing value. Every colour token is compared, not just the text ones —
    // the arrow, semantic and primary ramps all moved for contrast reasons.
    // The light restore block only mirrors the colours (sizing and z-index
    // tokens never differ per scheme), so it is checked in that direction.
    for (const [name, value] of Object.entries(blocks.lightRestore)) {
      expect(blocks.light[name], `${name} drifted between the two light blocks`).toBe(value);
    }
    expect(
      Object.keys(blocks.darkMedia).sort(),
      'the two dark blocks declare the same tokens',
    ).toEqual(Object.keys(blocks.dark).sort());
    for (const [name, value] of Object.entries(blocks.dark)) {
      expect(blocks.darkMedia[name], `${name} drifted between the two dark blocks`).toBe(value);
    }
  });

  it('declares every token made of another one where a scheme redeclares colours', () => {
    // A `var()` in a token is replaced where the token is declared, so on
    // `:root` alone it keeps the page's colours in a table that forces the
    // other scheme: hovered annotations read 1.12:1 there.
    for (const block of ['light', 'dark', 'darkMedia', 'lightRestore'] as const) {
      for (const [name, value] of Object.entries(blocks[block])) {
        expect(value, `${name} in the ${block} block belongs in the mixed one`).not.toContain(
          'var(',
        );
      }
    }
    expect(Object.keys(blocks.mixed).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Component rules
// ---------------------------------------------------------------------------

/** Which schemes a rule actually paints in. */
function themesFor(rule: Rule): readonly ThemeName[] {
  const inDarkMedia = rule.atRules.some((at) => /prefers-color-scheme:\s*dark/.test(at));
  const selector = rule.selectors.join(' ');
  if (inDarkMedia) {
    return selector.includes("[data-dt-color-scheme='light']") ? ['light'] : ['dark'];
  }
  if (selector.includes("[data-dt-color-scheme='dark']")) return ['dark'];
  if (selector.includes("[data-dt-color-scheme='light']")) return ['light'];
  return THEME_NAMES;
}

interface FilledRule {
  label: string;
  file: string;
  selector: string;
  theme: ThemeName;
}

/**
 * Rules that paint their own text on their own fill — buttons, badges, chips,
 * pills, error boxes, annotated cells. Self-contained, so the pair is exact
 * with no assumption about what is behind the element.
 */
function filledRules(): FilledRule[] {
  const out: FilledRule[] = [];
  for (const file of componentStyleFiles()) {
    for (const rule of rulesIn(file)) {
      const background = rule.declarations['background'] ?? rule.declarations['background-color'];
      const color = rule.declarations['color'];
      if (background === undefined || color === undefined) continue;
      // WCAG 1.4.3 exempts inactive controls, which is the only reason the
      // library's `opacity: 0.5` disabled states are allowed to be dim.
      if (/:disabled|--disabled/.test(rule.selectors.join(' '))) continue;
      if (NON_COLOUR_KEYWORDS.has(background.toLowerCase())) continue;
      for (const theme of themesFor(rule)) {
        // Alpha fills sit on an unknown surface; the explicit cases below
        // pair those with the container they are painted over.
        if (parseColor(background, themes[theme])[3] < 1) continue;
        const selector = rule.selectors[0]!;
        out.push({ label: `${file} ${selector} [${theme}]`, file, selector, theme });
      }
    }
  }
  return out;
}

describe('component rules — text on its own fill', () => {
  const cases = filledRules();

  it('finds the filled components to check', () => {
    // Guards against a parser regression silently emptying the table below.
    expect(cases.length).toBeGreaterThan(20);
    expect(cases.map((c) => c.selector)).toContain('.dt-export-btn');
    expect(cases.map((c) => c.selector)).toContain('.dt-annotation-pill--warning');
  });

  it.each(cases.map((c) => [c.label, c] as const))(`%s clears ${AA_NORMAL_TEXT}:1`, (_label, c) => {
    expectRatio(
      paintedBy(c.file, c.selector),
      paintedBy(
        c.file,
        c.selector,
        rulesFor(c.file, c.selector).some((r) => r.declarations['background'] !== undefined)
          ? 'background'
          : 'background-color',
      ),
      AA_NORMAL_TEXT,
      `${c.file} ${c.selector}`,
      c.theme,
    );
  });
});

/**
 * Text whose surface comes from an ancestor, and indicators whose "surface" is
 * whatever they are drawn over. Each pair is a state the table actually
 * renders — a hovered header, a selected+hovered row, an annotated cell.
 */
const HEADER_SURFACES: Array<[string, Paint]> = [
  ['a resting header', paintedBy('03-columns.css', '.dt-col-header', 'background')],
  ['a hovered header', paintedBy('03-columns.css', '.dt-col-header:hover', 'background')],
  ['a derived header', paintedBy('03-columns.css', '.dt-col-header--derived', 'background')],
  [
    'a hovered derived header',
    paintedBy('03-columns.css', '.dt-col-header--derived:hover', 'background'),
  ],
];

/** Every surface the keyboard cursor can come to rest on. */
const CURSOR_SURFACES: Array<[string, Paint]> = [
  ...HEADER_SURFACES,
  ['a row', paintedBy('05-data-grid.css', '.dt-row', 'background')],
  ['a hovered row', paintedBy('05-data-grid.css', '.dt-row:hover', 'background')],
  ['a selected row', paintedBy('05-data-grid.css', '.dt-row--selected', 'background')],
  [
    'a selected+hovered row',
    paintedBy('05-data-grid.css', '.dt-row--selected:hover', 'background'),
  ],
  ...(['error', 'warning', 'info'] as const).flatMap((severity): Array<[string, Paint]> => [
    [
      `an ${severity}-annotated cell`,
      paintedBy('05-data-grid.css', `.dt-cell--annotation-${severity}`, 'background-color'),
    ],
    [
      `a hovered ${severity}-annotated cell`,
      paintedBy('05-data-grid.css', `.dt-cell--annotation-${severity}:hover`, 'background-color'),
    ],
  ]),
];

describe('component rules — text on an inherited surface', () => {
  describe.each(THEME_NAMES)('%s theme', (themeName) => {
    // Both stats lines, on every header state. The line-2 case is the
    // regression guard: `opacity: 0.8` here composites the colour toward the
    // header and drops it below 4.5:1 on all four surfaces.
    it.each(
      (
        [
          ['.dt-col-stats', '03-columns.css'],
          ['.dt-col-stats .dt-stats-line2', '03-columns.css'],
        ] as const
      ).flatMap(([selector, file]) =>
        HEADER_SURFACES.map(([surface, bg]) => [selector, surface, file, bg] as const),
      ),
    )(`%s on %s clears ${AA_NORMAL_TEXT}:1`, (selector, surface, file, bg) => {
      expectRatio(
        paintedBy(file, selector),
        bg,
        AA_NORMAL_TEXT,
        `${selector} on ${surface}`,
        themeName,
      );
    });

    it.each(HEADER_SURFACES)(
      `column name and type on %s clear ${AA_NORMAL_TEXT}:1`,
      (_surface, bg) => {
        expectRatio(
          paintedBy('03-columns.css', '.dt-col-name'),
          bg,
          AA_NORMAL_TEXT,
          '.dt-col-name',
          themeName,
        );
        expectRatio(
          paintedBy('03-columns.css', '.dt-col-type'),
          bg,
          AA_NORMAL_TEXT,
          '.dt-col-type',
          themeName,
        );
      },
    );

    // The No of a preset's delete confirmation is the bare action button:
    // transparent over the panel, or over its row while the pointer is on
    // it. It had no colour, and a button inherits none: it showed the host
    // page's button colour, white on white on the demo.
    it.each([
      ['the panel', paintedBy('06-filters.css', '.dt-filter-preset-panel', 'background')],
      [
        'a hovered preset',
        paintedBy('06-filters.css', '.dt-filter-preset-item:hover', 'background'),
      ],
    ] as const)(`a preset's No clears ${AA_NORMAL_TEXT}:1 on %s`, (surface, bg) => {
      expectRatio(
        paintedBy('06-filters.css', '.dt-filter-preset-action-btn'),
        bg,
        AA_NORMAL_TEXT,
        `.dt-filter-preset-action-btn on ${surface}`,
        themeName,
      );
    });

    // Under the pointer, No stays transparent, over its hovered row.
    it(`a preset's hovered No clears ${AA_NORMAL_TEXT}:1 on its row`, () => {
      expectRatio(
        paintedBy('06-filters.css', '.dt-filter-preset-action-btn:hover'),
        paintedBy('06-filters.css', '.dt-filter-preset-item:hover', 'background'),
        AA_NORMAL_TEXT,
        '.dt-filter-preset-action-btn:hover on a hovered preset',
        themeName,
      );
    });

    // Placeholder text is text (WCAG 1.4.3), and no axe scan sees it: it is
    // not a text node. Each field that shows one colours it.
    it.each([
      ['.dt-filter-input', '06-filters.css'],
      ['.dt-expr-editor-input', '03-columns.css'],
      ['.dt-derived-modal-vector-textarea', '04-authoring-modals.css'],
    ] as const)(`%s's placeholder clears ${AA_NORMAL_TEXT}:1 on the field`, (field, file) => {
      expectRatio(
        paintedBy(file, `${field}::placeholder`),
        paintedBy(file, field, 'background'),
        AA_NORMAL_TEXT,
        `${field}::placeholder`,
        themeName,
      );
    });

    // An annotated cell under the pointer: `tests/browser/host-styles.spec.ts`,
    // with the scheme the system has and with the other one forced.
  });
});

describe('component rules — indicators (WCAG 1.4.11)', () => {
  describe.each(THEME_NAMES)('%s theme', (themeName) => {
    // The keyboard cursor is a box-shadow ring, not an outline, so it has to
    // clear 3:1 against every tint the same cell can carry.
    it.each(CURSOR_SURFACES)(`the cursor ring clears ${AA_NON_TEXT}:1 on %s`, (surface, bg) => {
      expectRatio(
        paintedBy('05-data-grid.css', '.dt-cell--focused', 'box-shadow'),
        bg,
        AA_NON_TEXT,
        `.dt-cell--focused ring on ${surface}`,
        themeName,
      );
      expectRatio(
        paintedBy('03-columns.css', '.dt-col-header--focused', 'box-shadow'),
        bg,
        AA_NON_TEXT,
        `.dt-col-header--focused ring on ${surface}`,
        themeName,
      );
    });

    it.each(HEADER_SURFACES)(
      `the filtered-column underline clears ${AA_NON_TEXT}:1 on %s`,
      (_surface, bg) => {
        expectRatio(
          paintedBy('03-columns.css', '.dt-col-header--filtered', 'box-shadow'),
          bg,
          AA_NON_TEXT,
          '.dt-col-header--filtered',
          themeName,
        );
      },
    );

    // Sort arrows and action glyphs are the only indication those controls
    // exist — the icon *is* the affordance, so it is non-text content rather
    // than decoration.
    const GLYPHS: Array<[string, Paint]> = [
      ['unsorted arrows', paintedBy('05-data-grid.css', '.dt-col-sort-btn .arrow-up', 'fill')],
      [
        'the sorted arrow',
        paintedBy('05-data-grid.css', '.dt-col-sort-btn--asc .arrow-up', 'fill'),
      ],
      ['action-panel icons', paintedBy('03-columns.css', '.dt-col-action-btn')],
      ['an active action icon', paintedBy('03-columns.css', '.dt-col-action-btn--active')],
      [
        'the extract icon while its panel is open',
        paintedBy('03-columns.css', ".dt-col-extract-btn[aria-expanded='true']"),
      ],
    ];

    it.each(
      GLYPHS.flatMap(([glyph, fg]) =>
        HEADER_SURFACES.map(([s, bg]) => [glyph, s, fg, bg] as const),
      ),
    )(`%s clear ${AA_NON_TEXT}:1 on %s`, (glyph, surface, fg, bg) => {
      expectRatio(fg, bg, AA_NON_TEXT, `${glyph} on ${surface}`, themeName);
    });

    it(`hovered glyphs clear ${AA_NON_TEXT}:1 on their own hover wash`, () => {
      // The button's hover fill is an alpha wash over the header, and it is
      // declared per scheme (black in light, white in dark), so the surface
      // has to be composed the same way.
      const wash =
        themeName === 'dark'
          ? paintedBy(
              '03-columns.css',
              "[data-dt-color-scheme='dark'] .dt-col-action-btn:hover",
              'background',
            )
          : paintedBy('03-columns.css', '.dt-col-action-btn:hover', 'background');
      const surface = layered(
        wash,
        paintedBy('03-columns.css', '.dt-col-header:hover', 'background'),
      );
      expectRatio(
        paintedBy('03-columns.css', '.dt-col-action-btn:hover'),
        surface,
        AA_NON_TEXT,
        'hovered action icon',
        themeName,
      );
      expectRatio(
        paintedBy('05-data-grid.css', '.dt-col-sort-btn:hover .arrow-up', 'fill'),
        layered(
          paintedBy('05-data-grid.css', '.dt-col-sort-btn:hover', 'background'),
          paintedBy('03-columns.css', '.dt-col-header:hover', 'background'),
        ),
        AA_NON_TEXT,
        'hovered sort arrow',
        themeName,
      );
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Lint — the antipatterns behind the failures above
// ---------------------------------------------------------------------------

describe('stylesheet antipatterns', () => {
  it('never uses a text token as a background', () => {
    // Text tokens invert between schemes by definition: --dt-text-secondary is
    // #374151 in light and #d1d5db in dark. Filling with one means the label
    // on top is legible in exactly one scheme — `.dt-export-btn--loading`
    // reached 1.47:1 in dark this way. Use a surface token instead.
    const offenders: string[] = [];
    for (const file of componentStyleFiles()) {
      for (const rule of rulesIn(file)) {
        // Scrollbar thumbs are the exception: nothing is ever painted on top
        // of one, and a text token is exactly the right contrast against the
        // track in both schemes.
        if (rule.selectors.some((s) => s.includes('::-webkit-scrollbar'))) continue;
        for (const property of ['background', 'background-color']) {
          const value = rule.declarations[property];
          if (value && /var\(--dt-text/.test(value)) {
            offenders.push(`${file} ${rule.selectors[0]} { ${property}: ${value} }`);
          }
        }
      }
    }
    expect(offenders, 'text tokens used as backgrounds').toEqual([]);
  });

  it('gives every rule that clears its background a colour of its own', () => {
    // A button does not inherit `color`: the browser paints its own, black
    // whatever the theme, and a host page's `button { color: white }` reaches
    // it too. The preset confirmation's No cleared its background and set no
    // colour, so it read white on white on the demo, a pair no case above
    // could see. The exceptions put no text of their own on the surface.
    const allowed = new Set([
      '.dt-col-resize-handle', // a 5px strip, filled only while in use
      '.dt-col-drag-handle', // its dots are filled with a token
      '.dt-col-sort-btn', // its arrows are filled with tokens, its badge has its own fill
      '.dt-filter-scroll::-webkit-scrollbar-track', // nothing is painted on a track
      '.dt-hidden-scroll::-webkit-scrollbar-track',
    ]);
    const found: string[] = [];
    for (const file of componentStyleFiles()) {
      for (const rule of rulesIn(file)) {
        if (rule.atRules.some((at) => at.startsWith('@keyframes'))) continue;
        const clears = ['background', 'background-color'].some((property) =>
          /^(transparent|none)$/i.test(rule.declarations[property] ?? ''),
        );
        if (
          clears &&
          rule.declarations['color'] === undefined &&
          !rule.selectors.every((s) => allowed.has(s))
        ) {
          found.push(`${file} ${rule.selectors.join(', ')}`);
        }
      }
    }
    expect(found, 'rules that clear their background and set no colour').toEqual([]);
  });

  it('keeps its own background under the pointer', () => {
    // A host page's `button:hover { background: … }` (0,1,1) outranks a
    // class's own background (0,1,0) under the pointer, unless a `:hover`
    // rule of the class's (0,2,0) sets one. The preset confirmation's No had
    // no hover rule, and two confirmations' Cancel had one that set no
    // background: on the demo's blue they read 1.5:1 and 2.65:1. So a rule
    // that clears its background, or styles its hover, sets a hover one.
    const background = (rule: Rule): string | undefined =>
      rule.declarations['background'] ?? rule.declarations['background-color'];
    const rules = componentStyleFiles().flatMap((file) =>
      rulesIn(file).map((rule) => ({ file, rule })),
    );
    const found: string[] = [];
    for (const { file, rule } of rules) {
      const value = background(rule);
      if (value === undefined || rule.atRules.some((at) => at.startsWith('@keyframes'))) continue;
      for (const selector of rule.selectors) {
        if (selector.includes('::') || selector.includes(':hover')) continue;
        const hovers = rules.filter(({ rule: hover }) =>
          hover.selectors.some((s) => s.startsWith(`${selector}:hover`)),
        );
        const cleared = /^(transparent|none)$/i.test(value);
        if (
          (cleared || hovers.length > 0) &&
          !hovers.some(({ rule: hover }) => background(hover) !== undefined)
        ) {
          found.push(`${file} ${selector}`);
        }
      }
    }
    expect(found, "backgrounds a page's `button:hover` would replace").toEqual([]);
  });

  it('adds no scrollable region without focusable content', () => {
    // axe `scrollable-region-focusable`: a region that scrolls but holds
    // nothing focusable is unreachable by keyboard. The fix is never
    // `tabindex="0"` on a text block — that is what put one tab stop per
    // column into the header. Clip instead, the way `.dt-col-stats` does.
    const allowed = new Set([
      '.dt-header-scroll', // column headers — every one holds buttons
      // The toolbars' chips, and their buttons too, so that the toolbar's one
      // roving stop is inside the region, wherever it rests.
      '.dt-filter-scroll',
      '.dt-hidden-scroll',
      '.dt-body-scroll', // the grid, focusable through the roving cursor
      '.dt-derived-modal-dialog', // dialogs: inputs, editor, footer buttons
      '.dt-sql-filter-modal-dialog',
      '.dt-export-dialog',
      '.dt-filter-panel-body', // filter inputs
      '.dt-filter-preset-list', // preset rows, each with load/delete buttons
      '.dt-value-tree', // treeitems, the active one the tree's tab stop
      '.dt-extract-panel__body', // the type's tree, inputs, the name field
      // One per table, outside it, for messages too long to clip: a tab stop
      // of its own while it overflows (`AnnotationPopover.position`), never
      // one per column or per annotation.
      '.dt-annotation-popover',
    ]);
    const found: string[] = [];
    for (const file of componentStyleFiles()) {
      for (const rule of rulesIn(file)) {
        // Two-value forms count too: `overflow: hidden auto` scrolls on y.
        const scrolls = ['overflow', 'overflow-x', 'overflow-y'].some((property) =>
          (rule.declarations[property] ?? '')
            .split(/\s+/)
            .some((v) => v === 'auto' || v === 'scroll'),
        );
        if (scrolls && !rule.selectors.every((s) => allowed.has(s))) {
          found.push(`${file} ${rule.selectors.join(', ')}`);
        }
      }
    }
    expect(found, 'scrollable regions outside the reviewed allowlist').toEqual([]);
  });

  it("lays both toolbars' chips in one row that scrolls sideways under a pinned end", () => {
    // The hidden-columns gutter wrapped its chips onto rows, up to 200px of
    // the table's height, so hiding many columns left the grid a row or two.
    // Both toolbars now keep one row, as the filter bar always did. It has to
    // scroll, not clip: the roving tabindex scrolls to the keyboard's chip,
    // but a mouse has no equivalent. The allowlist above only permits these
    // regions to scroll; this asserts they still do.
    const wraps = (selector: string): boolean =>
      rulesFor('02-shell.css', selector).some((rule) => rule.declarations['flex-wrap'] === 'wrap');
    for (const kind of ['filter', 'hidden']) {
      expect(declarationFor('02-shell.css', `.dt-${kind}-scroll`, 'overflow-x')).toMatch(
        /^(auto|scroll)$/,
      );
      expect(wraps(`.dt-${kind}-chips`), `.dt-${kind}-chips wraps`).toBe(false);
      // A chip keeps its width rather than shrink to its button.
      expect(declarationFor('02-shell.css', `.dt-${kind}-chip`, 'flex-shrink')).toBe('0');
      expect(declarationFor('02-shell.css', `.dt-${kind}-actions`, 'position')).toBe('sticky');
    }
    expect(wraps('.dt-hidden-gutter'), '.dt-hidden-gutter wraps').toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4. Canvas labels — the nested summary bar
// ---------------------------------------------------------------------------

/**
 * The summary chart of a nested column labels its segments on the canvas,
 * where no stylesheet rule can be checked: "99%" on the primary fill and "∅"
 * on the accent, in the ink `inkFor` picks for the fill, and on a faded or
 * ghost segment (another one hovered, or filters on) in `--dt-text`. The
 * type outline under the bar is `--dt-text-secondary` on the chart slot.
 */
describe('canvas labels — the nested summary bar', () => {
  /** Fills a label is drawn on solid: the segments, resting and hovered. */
  const SOLID_FILLS = [
    '--dt-primary',
    '--dt-primary-hover',
    '--dt-accent',
    '--dt-accent-hover',
  ] as const;

  /** Translucent fills, labelled in `--dt-text`: faded (hover) and ghost (filters). */
  const TINTED_FILLS = [
    '--dt-primary-alpha-30',
    '--dt-primary-alpha-50',
    '--dt-accent-soft',
  ] as const;

  /** The chart slot, which the tints are painted over. */
  const chartSlot = paintedBy('03-columns.css', '.dt-col-viz', 'background');

  describe.each(THEME_NAMES)('%s theme', (themeName) => {
    it.each(SOLID_FILLS)(`the ink inkFor picks clears ${AA_NORMAL_TEXT}:1 on %s`, (fillToken) => {
      // What the chart reads from the computed style: the token's colour.
      const fill = formatHex(resolveColor(`var(${fillToken})`, themeName));
      const ink = inkFor(fill);
      expectRatio(
        () => parseColor(ink, {}),
        token(fillToken),
        AA_NORMAL_TEXT,
        `inkFor(${fill}) = ${ink} on ${fillToken}`,
        themeName,
      );
    });

    it.each(TINTED_FILLS)(
      `--dt-text clears ${AA_NORMAL_TEXT}:1 on %s over the chart slot`,
      (fillToken) => {
        expectRatio(
          token('--dt-text'),
          layered(token(fillToken), chartSlot),
          AA_NORMAL_TEXT,
          `--dt-text on ${fillToken} over .dt-col-viz`,
          themeName,
        );
      },
    );

    it(`the type outline clears ${AA_NORMAL_TEXT}:1 on the chart slot`, () => {
      expectRatio(
        token('--dt-text-secondary'),
        chartSlot,
        AA_NORMAL_TEXT,
        '--dt-text-secondary on .dt-col-viz',
        themeName,
      );
    });
  });

  it(`picks an ink that clears ${AA_NORMAL_TEXT}:1 on any opaque fill`, () => {
    const fills: string[] = [];
    for (let v = 0; v <= 255; v += 5) {
      const h = v.toString(16).padStart(2, '0');
      fills.push(`#${h}${h}${h}`, `#${h}0000`, `#00${h}00`, `#0000${h}`, `#${h}${h}00`);
    }
    // Mid-tones, where white and near-black both fall short of 4.5:1.
    fills.push('#767676', '#808080', '#7a7a7a', '#2f9e44', '#e8590c', '#d6336c', '#1c7ed6');
    for (const fill of fills) {
      const ratio = contrastRatio(parseColor(inkFor(fill), {}), parseColor(fill, {}));
      expect(
        ratio,
        `inkFor(${fill}) = ${inkFor(fill)} is ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    }
  });

  it('prefers white, then near-black, and black only for a mid-tone', () => {
    expect(inkFor('#2563eb')).toBe('#ffffff');
    expect(inkFor('#60a5fa')).toBe('#111827');
    expect(inkFor('#f59e0b')).toBe('#111827');
    expect(inkFor('#000000')).toBe('#ffffff');
    expect(inkFor('#ffffff')).toBe('#111827');
    // Neither white (4.24:1) nor #111827 (4.19:1) reaches 4.5:1 on #6b7d8f; black is 4.96:1.
    expect(inkFor('#6b7d8f')).toBe('#000000');
  });

  it('reads short and long hex, rgb() and rgba() in either syntax', () => {
    expect(inkFor('#25E')).toBe(inkFor('#2255ee'));
    expect(inkFor('  #2563EB ')).toBe('#ffffff');
    expect(inkFor('rgb(37, 99, 235)')).toBe('#ffffff');
    expect(inkFor('rgb(37 99 235)')).toBe('#ffffff');
    expect(inkFor('rgb(14.5% 38.8% 92.2%)')).toBe('#ffffff');
    expect(inkFor('rgba(96, 165, 250, 1)')).toBe('#111827');
    expect(inkFor('#60a5faff')).toBe('#111827');
  });

  it('reads a translucent fill as painted over its backdrop', () => {
    // 30% primary over white is a pale blue; over the dark slot, a dark one.
    expect(inkFor('rgba(37, 99, 235, 0.3)')).toBe('#111827');
    expect(inkFor('rgba(37, 99, 235, 0.3)', { backdrop: '#1f2937' })).toBe('#ffffff');
    expect(inkFor('#2563eb4d', { backdrop: '#1f2937' })).toBe('#ffffff');
    expect(inkFor('transparent', { backdrop: '#111827' })).toBe('#ffffff');
  });

  it('falls back for a fill it cannot read', () => {
    expect(inkFor('oklch(0.62 0.19 260)')).toBe('#ffffff');
    expect(inkFor('rebeccapurple', { fallback: '#111827' })).toBe('#111827');
    expect(inkFor('rgb(1, 2)')).toBe('#ffffff');
    expect(inkFor('#12345')).toBe('#ffffff');
  });
});

// ---------------------------------------------------------------------------
// 5. The value inspector — the cell's inspect icon, the tree's text
// ---------------------------------------------------------------------------

describe('the value inspector', () => {
  describe.each(THEME_NAMES)('%s theme', (themeName) => {
    // The icon is the only sign that the cell opens a dialog: non-text
    // content, drawn in the glyph's colour on the chip behind it.
    it(`the inspect glyph clears ${AA_NON_TEXT}:1 on its chip`, () => {
      const icon = '.dt-cell--inspectable:is(:hover, .dt-cell--focused)';
      expectRatio(
        paintedBy('05-data-grid.css', `${icon}::after`),
        paintedBy('05-data-grid.css', `${icon}::before`, 'background'),
        AA_NON_TEXT,
        'the inspect glyph on its chip',
        themeName,
      );
    });

    /** Every text style a tree row shows, by the rule that colours it. */
    const TREE_TEXT = [
      '.dt-value-tree__key--column',
      '.dt-value-tree__key--field',
      '.dt-value-tree__key--bucket',
      '.dt-value-tree__key--position',
      '.dt-value-tree__key--json-index',
      '.dt-value-tree__key--part',
      '.dt-value-tree__sep',
      '.dt-value-tree__type',
      '.dt-value-tree__count',
      '.dt-value-tree__more',
      '.dt-value-tree__preview',
      '.dt-value-tree__value--string',
      '.dt-value-tree__value--number',
      '.dt-value-tree__value--keyword',
      '.dt-value-tree__value--null',
    ] as const;

    /** The surfaces a row sits on: the panel, and a hovered or active row. */
    const ROW_SURFACES: Array<[string, Paint]> = [
      ['the panel', paintedBy('11-nested.css', '.dt-value-inspector', 'background')],
      [
        'an active row',
        paintedBy('11-nested.css', ".dt-value-tree__item[aria-selected='true']", 'background'),
      ],
    ];

    it.each(
      TREE_TEXT.flatMap((selector) =>
        ROW_SURFACES.map(([surface, bg]) => [selector, surface, bg] as const),
      ),
    )(`%s clears ${AA_NORMAL_TEXT}:1 on %s`, (selector, surface, bg) => {
      expectRatio(
        paintedBy('11-nested.css', selector),
        bg,
        AA_NORMAL_TEXT,
        `${selector} on ${surface}`,
        themeName,
      );
    });

    it(`the active row's marker and the "add" glyph clear ${AA_NON_TEXT}:1`, () => {
      const activeRow = paintedBy(
        '11-nested.css',
        ".dt-value-tree__item[aria-selected='true']",
        'background',
      );
      expectRatio(
        paintedBy('11-nested.css', ".dt-value-tree__item[aria-selected='true']", 'box-shadow'),
        activeRow,
        AA_NON_TEXT,
        'the active row marker',
        themeName,
      );
      expectRatio(
        paintedBy('11-nested.css', '.dt-value-tree__add'),
        activeRow,
        AA_NON_TEXT,
        'the add glyph on a hovered row',
        themeName,
      );
    });
  });
});

// ---------------------------------------------------------------------------
// 6. The extract panel — its labels, hint, errors and buttons
// ---------------------------------------------------------------------------

describe('the extract panel', () => {
  describe.each(THEME_NAMES)('%s theme', (themeName) => {
    const panel = paintedBy('11-nested.css', '.dt-extract-panel', 'background');

    /** Text set on the panel's own surface; its tree's text is checked above. */
    const PANEL_TEXT = [
      '.dt-extract-panel__label',
      '.dt-extract-panel__hint',
      '.dt-extract-panel__error',
      '.dt-extract-panel__alert',
    ] as const;

    it.each(PANEL_TEXT)(`%s clears ${AA_NORMAL_TEXT}:1 on the panel`, (selector) => {
      expectRatio(paintedBy('11-nested.css', selector), panel, AA_NORMAL_TEXT, selector, themeName);
    });

    it(`Add column clears ${AA_NORMAL_TEXT}:1 at rest and hovered`, () => {
      const button = '.dt-extract-panel__button--primary';
      expectRatio(
        paintedBy('11-nested.css', button),
        paintedBy('11-nested.css', button, 'background'),
        AA_NORMAL_TEXT,
        'Add column',
        themeName,
      );
      const hovered = `${button}:hover:not(:disabled)`;
      expectRatio(
        paintedBy('11-nested.css', hovered),
        paintedBy('11-nested.css', hovered, 'background'),
        AA_NORMAL_TEXT,
        'a hovered Add column',
        themeName,
      );
    });

    it(`the expression preview clears ${AA_NORMAL_TEXT}:1 on its well`, () => {
      const preview = '.dt-extract-panel__expression';
      expectRatio(
        paintedBy('11-nested.css', preview),
        paintedBy('11-nested.css', preview, 'background'),
        AA_NORMAL_TEXT,
        'the expression preview',
        themeName,
      );
    });
  });
});
