/**
 * Scrolling up lands where it should, with a pinned column too.
 *
 * Browsers keep what is in view in place when content above it grows, by
 * moving the scroll position with it. The grid adds the rows above the view
 * itself as it scrolls up, and Chromium took them for such content whenever
 * something had it lay the page out between two steps of a render, as a
 * pinned cell's style does: it scrolled back down, by a row at each step. The
 * stylesheet turns that off for the body.
 */

import { expect, test, type Page } from '@playwright/test';
import { settle } from './helpers/demo';
import { HOST_ID, type TestWindow, mountTable } from './helpers/table';

const ROW_HEIGHT = 32;
const START = 200 * ROW_HEIGHT;

/** Wait until the body's scroll position has held still for 300 ms, and return it. */
async function restingScrollTop(page: Page): Promise<number> {
  const body = page.locator(`#${HOST_ID} .dt-body-scroll`);
  let last = -1;
  let still = 0;
  while (still < 5) {
    await page.waitForTimeout(60);
    const top = await body.evaluate((el) => el.scrollTop);
    still = top === last ? still + 1 : 0;
    last = top;
  }
  return last;
}

async function scrollTo(page: Page, top: number): Promise<void> {
  await page.locator(`#${HOST_ID} .dt-body-scroll`).evaluate((el, y) => {
    el.scrollTop = y;
  }, top);
  await settle(page);
}

/** Mount 1,000 rows, pin a column if asked to, and scroll down to row 200. */
async function openAtRow200(page: Page, pinned: boolean): Promise<void> {
  await mountTable(page, { columns: 6, rows: 1_000, width: 900, height: 600 });
  if (pinned) {
    await page.evaluate(() => {
      (window as unknown as TestWindow).__dt.actions.toggleColumnPin('c1');
    });
  }
  await scrollTo(page, START);
  expect(await restingScrollTop(page)).toBe(START);
}

/** How far the keyboard cursor's row is out of the body's view, in px. */
function cursorOutOfView(page: Page): Promise<number> {
  return page.evaluate(
    ({ hostId, rowHeight }) => {
      const body = document.querySelector<HTMLElement>(`#${hostId} .dt-body-scroll`)!;
      const { row } = (window as unknown as TestWindow).__dt.state.focusedCell.get()!;
      const top = row * rowHeight - body.scrollTop;
      return Math.max(0, -top, top + rowHeight - body.clientHeight);
    },
    { hostId: HOST_ID, rowHeight: ROW_HEIGHT },
  );
}

for (const pinned of [false, true]) {
  test.describe(pinned ? 'with a pinned column' : 'without a pinned column', () => {
    test('the wheel scrolls up as far as it turns', async ({ page }) => {
      await openAtRow200(page, pinned);
      const box = (await page.locator(`#${HOST_ID} .dt-body-scroll`).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 15; i++) {
        await page.mouse.wheel(0, -120);
        await page.waitForTimeout(16);
      }
      expect(await restingScrollTop(page)).toBe(START - 15 * 120);
    });

    test('ArrowUp keeps the cursor in view', async ({ page }) => {
      await openAtRow200(page, pinned);
      await page.evaluate((hostId) => {
        (window as unknown as TestWindow).__dt.actions.setFocusedCell({ row: 200, column: 'c0' });
        document.querySelector<HTMLElement>(`#${hostId} .dt-grid`)!.focus({ preventScroll: true });
      }, HOST_ID);
      const out: number[] = [];
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('ArrowUp');
        await restingScrollTop(page);
        out.push(await cursorOutOfView(page));
      }
      expect(out).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    });

    test('a scrollbar dragged up stays where it is put', async ({ page }) => {
      await openAtRow200(page, pinned);
      const steps = [START - 100, START - 200, START - 300, START - 400];
      const rests: number[] = [];
      for (const top of steps) {
        await scrollTo(page, top);
        rests.push(await restingScrollTop(page));
      }
      expect(rests).toEqual(steps);
    });
  });
}
