import { expect, test, type Page } from '@playwright/test';
import { mountIn, type HostWindow } from './helpers/hostPage';

/**
 * The stylesheet against the page around the table: a color scheme the system
 * does not have, and text styles the page sets for its own text. Only a
 * browser resolves `color-mix()` and inheritance; the token-level checks are in
 * `tests/styles/contrast.test.ts`.
 */

const SCHEMES = [
  { system: 'light', forced: 'dark' },
  { system: 'dark', forced: 'light' },
] as const;

const setScheme = (page: Page, scheme: 'light' | 'dark' | 'auto'): Promise<void> =>
  page.evaluate((s) => (window as unknown as HostWindow).__dt.setColorScheme(s), scheme);

test.describe('a forced color scheme', () => {
  /** Tokens the stylesheet mixes from another token, as the table resolves them. */
  const mixedTokens = (page: Page): Promise<Record<string, string>> =>
    page.evaluate(() => {
      const mixed = new Set<string>();
      for (const sheet of document.styleSheets) {
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule) || !rule.selectorText.includes(':root')) continue;
          for (const name of rule.style) {
            if (name.startsWith('--dt-') && rule.style.getPropertyValue(name).includes('color-mix'))
              mixed.add(name);
          }
        }
      }
      const probe = document.createElement('span');
      document.querySelector('.dt-root')!.appendChild(probe);
      const colors: Record<string, string> = {};
      for (const name of mixed) {
        probe.style.color = `var(${name})`;
        colors[name] = getComputedStyle(probe).color;
      }
      probe.remove();
      return colors;
    });

  for (const { system, forced } of SCHEMES) {
    test(`${forced} on a ${system} system mixes its tints as a ${forced} system does`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: forced });
      await mountIn(page, 'page');
      await setScheme(page, 'auto');
      const reference = await mixedTokens(page);
      expect(Object.keys(reference).length).toBeGreaterThanOrEqual(10);

      await page.emulateMedia({ colorScheme: system });
      await setScheme(page, forced);
      expect(await mixedTokens(page)).toEqual(reference);
    });
  }

  for (const { system, forced } of [
    ...SCHEMES,
    { system: 'light', forced: 'auto' },
    { system: 'dark', forced: 'auto' },
  ] as const) {
    test(`an annotated cell stays readable under the pointer: ${forced} on a ${system} system`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: system });
      await mountIn(page, 'page');
      await setScheme(page, forced);
      const severities = ['error', 'warning', 'info'] as const;
      await page.evaluate((severities) => {
        const { __dt: table } = window as unknown as HostWindow;
        table.annotations.addMany(
          severities.map((severity, i) => ({
            scope: 'cell' as const,
            rowId: i * 2,
            column: 'grp',
            severity,
            message: severity,
          })),
        );
      }, severities);
      for (const [i, severity] of severities.entries()) {
        const cell = page.locator(
          `.dt-row[data-row-index="${i * 2}"] .dt-cell--annotation-${severity}[data-column="grp"]`,
        );
        const tint = () => cell.evaluate((el) => getComputedStyle(el).backgroundColor);
        await page.mouse.move(600, 480);
        const atRest = await tint();
        await cell.hover();
        await expect.poll(tint).not.toBe(atRest);
        // Once a transition of the color is over.
        await expect
          .poll(() =>
            cell.evaluate((el) => el.getAnimations().every((a) => a.playState === 'finished')),
          )
          .toBe(true);
        expect(await contrast(page, cell), severity).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

/** WCAG contrast of an element's text on its own background, both opaque. */
async function contrast(page: Page, cell: ReturnType<Page['locator']>): Promise<number> {
  return cell.evaluate((el) => {
    const { color, backgroundColor } = getComputedStyle(el);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const luminance = (value: string): number => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      if (a !== 255) throw new Error(`${value} is not opaque`);
      const linear = [r!, g!, b!].map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
    };
    const [hi, lo] = [luminance(color), luminance(backgroundColor)].sort((a, b) => b - a);
    return (hi! + 0.05) / (lo! + 0.05);
  });
}

test('text styles the page gives its own text stop at the table', async ({ page }) => {
  await mountIn(page, 'page');
  /** Alignment, case and spacing of what the table and its layers show. */
  const textStyles = async (): Promise<Record<string, string>> => {
    await page.evaluate(() => (window as unknown as HostWindow).__dt.openExportDialog());
    // Focus, and with it the Escape below, arrives a frame after it opens.
    await expect(page.locator('.dt-export-dialog :focus')).toBeVisible();
    const styles = await page.evaluate(() => {
      const out: Record<string, string> = {};
      for (const selector of [
        '.dt-filter-bar',
        '.dt-col-header[data-column="grp"] .dt-col-name',
        '.dt-col-header[data-column="grp"] .dt-col-stats',
        '.dt-row .dt-cell[data-column="grp"]',
        '.dt-row .dt-cell[data-column="val"]',
        '.dt-export-dialog h2, .dt-export-dialog h3, .dt-export-title',
        '.dt-export-dialog label',
      ]) {
        const s = getComputedStyle(document.querySelector(selector)!);
        out[selector] = [
          s.textAlign,
          s.textTransform,
          s.letterSpacing,
          s.wordSpacing,
          s.whiteSpace,
          s.fontStyle,
        ].join(' | ');
      }
      return out;
    });
    await page.keyboard.press('Escape');
    await expect(page.locator('.dt-export-dialog')).toBeHidden();
    return styles;
  };
  const before = await textStyles();
  await page.addStyleTag({
    content: `body {
      text-align: center; text-transform: uppercase; letter-spacing: 2px;
      word-spacing: 4px; white-space: pre; font-style: italic;
    }`,
  });
  expect(await textStyles()).toEqual(before);
});

/** Close a panel or dialog with Escape, once it has taken the focus. */
async function closeLayer(page: Page, selector: string): Promise<void> {
  const layer = page.locator(selector);
  await expect.poll(() => layer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(layer).toBeHidden();
}

/** Leave the library's stylesheet alone: the demo page the table is in declares a scheme. */
const dropPageStyles = (page: Page): Promise<void> =>
  page.evaluate(() => {
    document.querySelector('meta[name="color-scheme"]')?.remove();
    for (const sheet of document.querySelectorAll('style, link[rel="stylesheet"]')) {
      if (!sheet.textContent.includes('--dt-stylesheet-loaded')) sheet.remove();
    }
  });

/** The `color-scheme` in force on the first element `selector` finds. */
const schemeOf = (page: Page, selector: string): Promise<string> =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).colorScheme);

test.describe('color-scheme', () => {
  for (const system of ['light', 'dark'] as const) {
    test(`the page keeps its own on a ${system} system`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: system });
      await mountIn(page, 'page');
      await setScheme(page, system === 'dark' ? 'light' : 'dark');
      await dropPageStyles(page);
      expect(await schemeOf(page, '.dt-root')).not.toBe('normal');
      expect(await schemeOf(page, 'html')).toBe('normal');
      expect(await schemeOf(page, 'body')).toBe('normal');

      // Declared ahead of the library's stylesheet, which weighs the same.
      for (const own of ['light', 'dark']) {
        await page.evaluate((own) => {
          document.getElementById('own-scheme')?.remove();
          const style = document.createElement('style');
          style.id = 'own-scheme';
          style.textContent = `:root { color-scheme: ${own}; }`;
          document.head.prepend(style);
        }, own);
        expect(await schemeOf(page, 'html')).toBe(own);
      }
    });
  }

  for (const { system, forced } of [
    ...SCHEMES,
    { system: 'light', forced: 'auto' },
    { system: 'dark', forced: 'auto' },
  ] as const) {
    test(`the table and its layers have the table's: ${forced} on a ${system} system`, async ({
      page,
    }) => {
      const expected = forced === 'auto' ? system : forced;
      await page.emulateMedia({ colorScheme: system });
      await mountIn(page, 'page');
      await dropPageStyles(page);
      // The other one on the page, for nothing to come from there.
      await page.addStyleTag({
        content: `:root { color-scheme: ${expected === 'dark' ? 'light' : 'dark'}; }`,
      });
      await setScheme(page, forced);
      await page.evaluate(() => {
        const { __dt: table } = window as unknown as HostWindow;
        table.actions.setColumnHeaderTooltip('grp', 'A group');
        table.annotations.add({
          scope: 'cell',
          rowId: 0,
          column: 'grp',
          severity: 'error',
          message: 'wrong',
        });
      });
      const schemes: Record<string, string> = {};
      const read = async (selector: string) => {
        await expect(page.locator(selector).first()).toBeVisible();
        schemes[selector] = await schemeOf(page, selector);
      };

      await read('.dt-root');
      await read('.dt-body-scroll');
      await read('.dt-add-column-btn');

      await page.locator('.dt-col-header[data-column="val"]').hover();
      await page.locator('.dt-col-header[data-column="val"] .dt-col-filter-btn').click();
      await read('.dt-filter-panel input');
      await closeLayer(page, '.dt-filter-panel');

      await page.locator('.dt-col-header[data-column="grp"] .dt-col-name').hover();
      await read('.dt-col-tooltip');
      await page.locator('.dt-row[data-row-index="0"] .dt-cell[data-column="grp"]').hover();
      await read('.dt-annotation-popover');
      await page.mouse.move(5, 5);

      await page.locator('.dt-filter-expression-btn').click();
      await read('.dt-sql-filter-modal-dialog .dt-cm-expr-editor');
      await closeLayer(page, '.dt-sql-filter-modal-dialog');
      await page.locator('.dt-add-column-btn').click();
      await read('.dt-derived-modal-dialog input');
      await closeLayer(page, '.dt-derived-modal-dialog');
      await page.evaluate(() => (window as unknown as HostWindow).__dt.openExportDialog());
      await read('.dt-export-dialog select, .dt-export-dialog input');

      expect(schemes).toEqual(
        Object.fromEntries(Object.keys(schemes).map((selector) => [selector, expected])),
      );
    });
  }

  test('a part of the page marked dark gives its scheme, as its colors, to a table in it', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await mountIn(page, 'page');
    await setScheme(page, 'auto');
    const background = () =>
      page.locator('.dt-root').evaluate((el) => getComputedStyle(el).backgroundColor);
    const light = await background();
    await page
      .locator('.dt-root')
      .evaluate((el) =>
        el.parentElement!.parentElement!.setAttribute('data-dt-color-scheme', 'dark'),
      );
    expect(await background()).not.toBe(light);
    expect(await schemeOf(page, '.dt-root')).toBe('dark');
  });
});

test('the filled buttons stay filled under a reset that empties [type=button]', async ({
  page,
}) => {
  await mountIn(page, 'page', { presets: true });
  // Tailwind's preflight up to 3.4.1, loaded after the library's stylesheet.
  await page.addStyleTag({
    content: `button, [type='button'], [type='reset'], [type='submit'] {
      -webkit-appearance: button; background-color: transparent; background-image: none;
    }`,
  });
  const fills: Record<string, string> = {};
  const read = async (selector: string) => {
    const button = page.locator(selector).first();
    await expect(button).toBeVisible();
    fills[selector] = await button.evaluate((el) => {
      el.style.transition = 'none';
      return getComputedStyle(el).backgroundColor;
    });
  };
  const primary = 'rgb(37, 99, 235)';

  await page.locator('.dt-col-header[data-column="val"]').hover();
  await page.locator('.dt-col-header[data-column="val"] .dt-col-filter-btn').click();
  await read('.dt-filter-field-apply');
  await closeLayer(page, '.dt-filter-panel');
  await page.locator('.dt-filter-presets-btn').click();
  await read('.dt-filter-preset-save-btn');
  await closeLayer(page, '.dt-filter-preset-panel');
  await page.locator('.dt-filter-expression-btn').click();
  await read('.dt-sql-filter-modal-apply');
  await closeLayer(page, '.dt-sql-filter-modal-dialog');
  await page.locator('.dt-add-column-btn').click();
  await read('.dt-derived-modal-create');
  await closeLayer(page, '.dt-derived-modal-dialog');
  await page.evaluate(() => (window as unknown as HostWindow).__dt.openExportDialog());
  await read('.dt-export-btn');
  expect(Object.keys(fills)).toHaveLength(5);
  expect(fills).toEqual(
    Object.fromEntries(Object.keys(fills).map((selector) => [selector, primary])),
  );

  // While an export runs, the button shows that it is busy, not its fill.
  await page
    .locator('.dt-export-btn')
    .first()
    .evaluate((el) => el.classList.add('dt-export-btn--loading'));
  await read('.dt-export-btn');
  expect(fills['.dt-export-btn']).toBe('rgb(243, 244, 246)');
});
