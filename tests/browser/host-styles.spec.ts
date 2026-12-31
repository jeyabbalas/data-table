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
