/**
 * @vitest-environment jsdom
 */
/**
 * Compressed-mode (scroll-space compression) suite for VirtualScroller.
 *
 * Harness geometry (used by most cases):
 *   rowHeight 32, maxVirtualHeight 3200, bufferRows 5, clientHeight 320,
 *   totalRows 1000
 *   → V (virtual height)          = 32,000 px
 *   → P (requested spacer height) = 3,200 px
 *   → maxScroll                   = 3,200 − 320  = 2,880 px
 *   → maxVTop                     = 32,000 − 320 = 31,680 px
 *   → compression ratio           = 31,680 / 2,880 = 11
 *
 * jsdom reports scrollHeight = 0, so the mapping's measured-extent fallback
 * (P = physicalHeight) is exercised for free; scrollHeight is stubbed only
 * where a case needs a measured value. Plain `scrollTop` writes persist in
 * jsdom, and recalculation is driven synchronously via `refresh()`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { VirtualScroller } from '@/table/VirtualScroller';

const ROW_HEIGHT = 32;
const MAX_VIRTUAL_HEIGHT = 3_200;
const VIEWPORT_HEIGHT = 320;
const TOTAL_ROWS = 1_000;
const MAX_SCROLL = 2_880; // 3200 − 320
const MAX_V_TOP = 31_680; // 32000 − 320

describe('VirtualScroller scroll-space compression', () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  /** Compressed harness: V = 32,000 px against a 3,200 px cap (ratio 11). */
  const createCompressedScroller = () => {
    const scroller = new VirtualScroller(container, {
      rowHeight: ROW_HEIGHT,
      maxVirtualHeight: MAX_VIRTUAL_HEIGHT,
      bufferRows: 5,
    });
    Object.defineProperty(scroller.getScrollContainer(), 'clientHeight', {
      value: VIEWPORT_HEIGHT,
      configurable: true,
    });
    scroller.setTotalRows(TOTAL_ROWS);
    return scroller;
  };

  // Case 1 — spacer heights capped (legacy + external-scroller modes)
  it('caps the spacer height at maxVirtualHeight in both construction modes', () => {
    const scroller = createCompressedScroller();
    expect(scroller.getContentContainer().style.height).toBe('3200px');
    scroller.destroy();

    // External-scroller mode: the body container is capped identically.
    const external = document.createElement('div');
    const body = document.createElement('div');
    external.appendChild(body);
    document.body.appendChild(external);
    Object.defineProperty(external, 'clientHeight', {
      value: VIEWPORT_HEIGHT,
      configurable: true,
    });
    const externalScroller = new VirtualScroller(body, {
      rowHeight: ROW_HEIGHT,
      maxVirtualHeight: MAX_VIRTUAL_HEIGHT,
      bufferRows: 5,
      externalScrollContainer: external,
    });
    externalScroller.setTotalRows(TOTAL_ROWS);

    expect(externalScroller.getContentContainer().style.height).toBe('3200px');
    expect(body.style.height).toBe('3200px');

    externalScroller.destroy();
    document.body.removeChild(external);
  });

  // Case 2 — top boundary
  it('maps scrollTop 0 to the top of the virtual range', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    scrollContainer.scrollTop = 0;
    scroller.refresh();

    const range = scroller.getVisibleRange();
    expect(range.start).toBe(0);
    expect(range.offsetY).toBe(0);

    scroller.destroy();
  });

  // Case 3 — bottom boundary
  it('maps max physical scroll to the true last row, flush with the spacer bottom', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    scrollContainer.scrollTop = MAX_SCROLL;
    scroller.refresh();

    const range = scroller.getVisibleRange();
    expect(range.end).toBe(TOTAL_ROWS);
    expect(range.start).toBe(985);
    // offsetY = s − vTop + start·H = 2880 − 31680 + 985·32
    expect(range.offsetY).toBe(2_720);
    // Last row's physical bottom coincides with the spacer's bottom edge (P).
    expect(range.offsetY + (range.end - range.start) * ROW_HEIGHT).toBe(3_200);

    scroller.destroy();
  });

  // Case 4 — linear branch: small deltas track physical motion 1:1
  it('moves the virtual position by exactly the physical delta for small deltas', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    // Mid anchor: row 500 → vTop 16,000, physical round(16000/11) = 1455.
    scroller.scrollToRow(500, 'start');
    expect(scroller.getVirtualScrollTop()).toBe(16_000);
    expect(scrollContainer.scrollTop).toBe(1_455);

    scrollContainer.scrollTop = 1_455 + 32;
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(16_032);

    scrollContainer.scrollTop = 1_487 + 100;
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(16_132);

    scrollContainer.scrollTop = 1_587 - 100;
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(16_032);

    scroller.destroy();
  });

  // Case 5 — proportional branch: large deltas map across the full range
  it('maps large deltas proportionally across the virtual range', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    // Delta 1000 > viewport height 320 → proportional: 1000/2880 · 31680 = 11,000.
    scrollContainer.scrollTop = 1_000;
    scroller.refresh();

    expect(scroller.getVirtualScrollTop()).toBeCloseTo((1_000 / MAX_SCROLL) * MAX_V_TOP, 6);
    expect(scroller.getVirtualScrollTop()).toBeCloseTo(11_000, 6);

    scroller.destroy();
  });

  // Case 6 — top-trap regression: linear steps down always reach row 0
  it('reconciles to row 0 when linear scrolling reaches physical scrollTop 0', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    // Proportional jump to s = 500 (vTop = 5,500)...
    scrollContainer.scrollTop = 500;
    scroller.refresh();

    // ...then linear steps down to 0. Without the s ≤ 0 reconciliation the
    // anchor would strand at 5500 − 500 = 5,000 with no further scroll
    // events possible.
    for (const s of [400, 300, 200, 100, 0]) {
      scrollContainer.scrollTop = s;
      scroller.refresh();
    }

    const range = scroller.getVisibleRange();
    expect(range.start).toBe(0);
    expect(range.offsetY).toBe(0);
    expect(scroller.getVirtualScrollTop()).toBe(0);

    scroller.destroy();
  });

  // Case 7 — bottom snap tolerance (fractional scrollTop on hidpi)
  it('snaps to the bottom within 1 px of max scroll', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    scrollContainer.scrollTop = 2_879.5;
    scroller.refresh();

    expect(scroller.getVirtualScrollTop()).toBe(MAX_V_TOP);
    expect(scroller.getVisibleRange().end).toBe(TOTAL_ROWS);

    scroller.destroy();
  });

  // Case 8 — scrollToRow exactness
  it('scrollToRow start-alignment lands exactly on any row index', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    for (const { k, scrollTop } of [
      { k: 0, scrollTop: 0 },
      // Nearer an edge than a quarter of the scrollbar's way, the scrollbar
      // keeps as far from it as the rows are, up to that quarter.
      { k: 20, scrollTop: 640 },
      { k: 123, scrollTop: MAX_SCROLL / 4 },
      { k: 500, scrollTop: Math.round(((500 * ROW_HEIGHT) / MAX_V_TOP) * MAX_SCROLL) },
      { k: 970, scrollTop: MAX_SCROLL - (MAX_V_TOP - 970 * ROW_HEIGHT) },
    ]) {
      scroller.scrollToRow(k, 'start');
      expect(Math.floor(scroller.getVirtualScrollTop() / ROW_HEIGHT)).toBe(k);
      expect(scroller.getVirtualScrollTop()).toBe(k * ROW_HEIGHT);
      expect(scrollContainer.scrollTop).toBe(scrollTop);
    }

    scroller.destroy();
  });

  it('scrollToRow(999) clamps to max virtual scroll with row 999 visible', () => {
    // Row 999's raw start-target (31,968) exceeds maxVTop (31,680), so it
    // clamps — rows 990–999 share the final viewport page, same clamp
    // behavior scrollToRow has always had at max scroll.
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    scroller.scrollToRow(999, 'start');

    expect(scroller.getVirtualScrollTop()).toBe(MAX_V_TOP);
    // Physical target derives from the POST-clamp virtual target: exactly maxScroll.
    expect(scrollContainer.scrollTop).toBe(MAX_SCROLL);
    const range = scroller.getVisibleRange();
    expect(range.end).toBe(TOTAL_ROWS);
    expect(range.start).toBeLessThanOrEqual(999);

    scroller.destroy();
  });

  it('scrollToRow honors center and end alignment in virtual space', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    // center: 500·32 − 320/2 + 32/2 = 15,856 → physical round(15856/11) = 1441
    scroller.scrollToRow(500, 'center');
    expect(scroller.getVirtualScrollTop()).toBe(15_856);
    expect(scrollContainer.scrollTop).toBe(1_441);

    // end: 500·32 − 320 + 32 = 15,712 → physical round(15712/11) = 1428
    scroller.scrollToRow(500, 'end');
    expect(scroller.getVirtualScrollTop()).toBe(15_712);
    expect(scrollContainer.scrollTop).toBe(1_428);

    scroller.destroy();
  });

  // A target short of an edge by less than about one compression ratio
  // rounds onto the edge's last physical pixel, which the mapping snaps to
  // the edge: the row stayed clipped.
  it('scrollToRow lands exactly just short of the bottom edge', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();
    // 340 px: at max scroll (maxVTop 31,660) row 989 is 12 px clipped.
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 340, configurable: true });
    scrollContainer.scrollTop = 3_200 - 340;
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(31_660);

    scroller.scrollToRow(989, 'start');
    expect(scroller.getVirtualScrollTop()).toBe(989 * ROW_HEIGHT);
    expect(scrollContainer.scrollTop).toBeLessThan(3_200 - 340 - 1);
    // The scroll event that follows keeps it.
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(989 * ROW_HEIGHT);

    // A wheel tick down still reaches the bottom.
    scrollContainer.scrollTop = 3_200 - 340;
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(31_660);

    scroller.destroy();
  });

  it('scrollToRow lands exactly just short of the top edge', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();
    // 347 px: row 10 end-aligned is 5 virtual px down, under half a
    // physical px.
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 347, configurable: true });
    scroller.refresh();

    scroller.scrollToRow(10, 'end');
    expect(scroller.getVirtualScrollTop()).toBe(5);
    expect(scrollContainer.scrollTop).toBeGreaterThan(0);
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(5);
    expect(scroller.getVisibleRange().end).toBeGreaterThanOrEqual(11);

    // A wheel tick up still reaches the top.
    scrollContainer.scrollTop = 0;
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(0);

    scroller.destroy();
  });

  it('keeps wheel continuity after a scrollToRow jump', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    scroller.scrollToRow(123, 'start');
    const startBefore = scroller.getVisibleRange().start;

    // One wheel tick after the jump: +32 physical px → +32 virtual px → +1 row.
    scrollContainer.scrollTop = scrollContainer.scrollTop + 32;
    scroller.refresh();

    expect(scroller.getVisibleRange().start).toBe(startBefore + 1);

    scroller.destroy();
  });

  // Case 9 — shrink under live scroll (guards the negative-LIMIT bug)
  it('keeps start ≤ end when totalRows shrinks under a live scroll (compressed)', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    scrollContainer.scrollTop = 2_000;
    scroller.refresh();

    scroller.setTotalRows(10);

    const range = scroller.getVisibleRange();
    expect(range.start).toBeLessThanOrEqual(range.end);
    expect(range.end).toBe(10);

    scroller.destroy();
  });

  it('keeps start ≤ end when totalRows shrinks under a live scroll (identity)', () => {
    const scroller = new VirtualScroller(container, { rowHeight: ROW_HEIGHT, bufferRows: 5 });
    const scrollContainer = scroller.getScrollContainer();
    Object.defineProperty(scrollContainer, 'clientHeight', {
      value: VIEWPORT_HEIGHT,
      configurable: true,
    });
    scroller.setTotalRows(TOTAL_ROWS);

    scrollContainer.scrollTop = 2_000;
    scroller.refresh();

    scroller.setTotalRows(10);

    const range = scroller.getVisibleRange();
    expect(range.start).toBeLessThanOrEqual(range.end);
    expect(range.end).toBe(10);

    scroller.destroy();
  });

  // Case 10 — identity purity: below the cap, scrollHeight is never read and
  // offsetY stays start·rowHeight
  it('never reads scrollHeight below the cap and keeps offsetY = start·rowHeight', () => {
    const external = document.createElement('div');
    const body = document.createElement('div');
    external.appendChild(body);
    document.body.appendChild(external);

    // Spy installed BEFORE construction so every lifecycle phase is covered.
    const scrollHeightSpy = vi.fn(() => 32_000);
    Object.defineProperty(external, 'clientHeight', {
      value: VIEWPORT_HEIGHT,
      configurable: true,
    });
    Object.defineProperty(external, 'scrollHeight', {
      get: scrollHeightSpy,
      configurable: true,
    });

    const scroller = new VirtualScroller(body, {
      rowHeight: ROW_HEIGHT,
      bufferRows: 5,
      externalScrollContainer: external,
    });

    const expectIdentityOffset = () => {
      const range = scroller.getVisibleRange();
      expect(range.offsetY).toBe(range.start * ROW_HEIGHT);
    };

    scroller.setTotalRows(TOTAL_ROWS); // V = 32,000 ≪ default 15M cap
    expectIdentityOffset();

    external.scrollTop = 640;
    scroller.refresh();
    expectIdentityOffset();

    scroller.refresh();
    expectIdentityOffset();

    scroller.scrollToRow(500, 'start');
    expectIdentityOffset();

    scroller.scrollToRow(999, 'end');
    expectIdentityOffset();

    expect(scrollHeightSpy).not.toHaveBeenCalled();

    scroller.destroy();
    document.body.removeChild(external);
  });

  // Case 11 — measured extent below the requested spacer height
  it('reaches the last row when the engine clamps below the requested height', () => {
    const scroller = createCompressedScroller();
    const scrollContainer = scroller.getScrollContainer();

    // Engine granted only 1,600 px of the requested 3,200 px.
    Object.defineProperty(scrollContainer, 'scrollHeight', {
      value: 1_600,
      configurable: true,
    });

    // Measured maxScroll = 1600 − 320 = 1280 → bottom reconciliation.
    scrollContainer.scrollTop = 1_280;
    scroller.refresh();

    const range = scroller.getVisibleRange();
    expect(range.end).toBe(TOTAL_ROWS);
    expect(range.start).toBe(985);

    scroller.destroy();
  });

  // Case 12 — growing across the cap boundary preserves the anchor
  it('preserves the scroll anchor when totalRows grows across the cap boundary', () => {
    const scroller = new VirtualScroller(container, {
      rowHeight: ROW_HEIGHT,
      maxVirtualHeight: MAX_VIRTUAL_HEIGHT,
      bufferRows: 5,
    });
    const scrollContainer = scroller.getScrollContainer();
    Object.defineProperty(scrollContainer, 'clientHeight', {
      value: VIEWPORT_HEIGHT,
      configurable: true,
    });

    // Identity dataset: 50 rows → V = 1,600 ≤ 3,200 cap.
    scroller.setTotalRows(50);
    scrollContainer.scrollTop = 800;
    scroller.refresh();
    expect(scroller.getVirtualScrollTop()).toBe(800);

    // Growth pushes V to 32,000, past the cap: the physical position WAS the
    // virtual position, so the anchor must carry over unchanged (no
    // proportional teleport to 800 · 11 = 8,800).
    scroller.setTotalRows(TOTAL_ROWS);
    expect(scroller.getVirtualScrollTop()).toBe(800);

    scroller.destroy();
  });

  describe('keeps the row at the top through every change of height', () => {
    it('when fewer rows bring the height under the cap', () => {
      const scroller = createCompressedScroller();
      const scrollContainer = scroller.getScrollContainer();
      scroller.scrollToRow(40, 'start');

      // 90 rows are 2,880 px, under the cap: `scrollTop` is the row position.
      scroller.setTotalRows(90);
      expect(scroller.getVirtualScrollTop()).toBe(40 * ROW_HEIGHT);
      expect(scrollContainer.scrollTop).toBe(40 * ROW_HEIGHT);

      scroller.destroy();
    });

    it('and shows the last rows when that row is gone', () => {
      const scroller = createCompressedScroller();
      scroller.scrollToRow(500, 'start');

      scroller.setTotalRows(90);
      expect(scroller.getVirtualScrollTop()).toBe(90 * ROW_HEIGHT - VIEWPORT_HEIGHT);
      expect(scroller.getVisibleRange().end).toBe(90);

      scroller.destroy();
    });

    it('when rows are added while the scrollbar is at its end', () => {
      // At the cap exactly, then over it, then over it again.
      const scroller = createCompressedScroller();
      const scrollContainer = scroller.getScrollContainer();
      scroller.setTotalRows(100);
      scrollContainer.scrollTop = MAX_SCROLL;
      scroller.refresh();
      expect(scroller.getVirtualScrollTop()).toBe(90 * ROW_HEIGHT);

      scroller.setTotalRows(TOTAL_ROWS);
      expect(scroller.getVirtualScrollTop()).toBe(90 * ROW_HEIGHT);

      scrollContainer.scrollTop = MAX_SCROLL;
      scroller.refresh();
      expect(scroller.getVirtualScrollTop()).toBe(MAX_V_TOP);
      scroller.setTotalRows(2 * TOTAL_ROWS);
      expect(scroller.getVirtualScrollTop()).toBe(MAX_V_TOP);

      scroller.destroy();
    });

    it('while the table is hidden, once it shows again', () => {
      const scroller = createCompressedScroller();
      const scrollContainer = scroller.getScrollContainer();
      scroller.scrollToRow(40, 'start');

      // Under `display: none` there is no height, and `scrollTop` reads 0.
      const shownAt = scrollContainer.scrollTop;
      Object.defineProperty(scrollContainer, 'clientHeight', { value: 0, configurable: true });
      scrollContainer.scrollTop = 0;
      scroller.setTotalRows(90);
      expect(scroller.getVirtualScrollTop()).toBe(40 * ROW_HEIGHT);

      // The browser puts back the `scrollTop` the element had.
      Object.defineProperty(scrollContainer, 'clientHeight', {
        value: VIEWPORT_HEIGHT,
        configurable: true,
      });
      scrollContainer.scrollTop = shownAt;
      scroller.refresh();
      expect(scroller.getVirtualScrollTop()).toBe(40 * ROW_HEIGHT);
      expect(scrollContainer.scrollTop).toBe(40 * ROW_HEIGHT);

      scroller.destroy();
    });
  });

  describe('initialVirtualScrollTop', () => {
    /** A scroller as a body rebuilt or loaded anew makes one, opened at `top`. */
    const openAt = (top: number, rows: number, scrollTop = 0) => {
      const external = document.createElement('div');
      const body = document.createElement('div');
      external.appendChild(body);
      container.appendChild(external);
      Object.defineProperty(external, 'clientHeight', {
        value: VIEWPORT_HEIGHT,
        configurable: true,
      });
      external.scrollTop = scrollTop;
      const scroller = new VirtualScroller(body, {
        rowHeight: ROW_HEIGHT,
        maxVirtualHeight: MAX_VIRTUAL_HEIGHT,
        externalScrollContainer: external,
        initialVirtualScrollTop: top,
      });
      scroller.setTotalRows(rows);
      return scroller;
    };

    it.each([
      ['under the cap', 90],
      ['over the cap', TOTAL_ROWS],
    ])('opens at that position %s, wherever the scroll container was', (_, rows) => {
      for (const scrollTop of [0, 900]) {
        const scroller = openAt(40 * ROW_HEIGHT, rows, scrollTop);
        expect(scroller.getVirtualScrollTop()).toBe(40 * ROW_HEIGHT);
        // It stays there with the scroll event the write causes.
        scroller.refresh();
        expect(scroller.getVirtualScrollTop()).toBe(40 * ROW_HEIGHT);
        scroller.destroy();
      }
    });

    it('opens at the last rows when there are fewer', () => {
      const scroller = openAt(40 * ROW_HEIGHT, 20);
      expect(scroller.getVirtualScrollTop()).toBe(20 * ROW_HEIGHT - VIEWPORT_HEIGHT);
      scroller.destroy();
    });

    it('is for the first rows only', () => {
      const scroller = openAt(40 * ROW_HEIGHT, 0);
      scroller.setTotalRows(TOTAL_ROWS);
      expect(scroller.getVirtualScrollTop()).toBe(0);
      scroller.destroy();
    });
  });

  describe('at the default cap', () => {
    const createLargeScroller = (rows = 1_000_000) => {
      const scroller = new VirtualScroller(container, { rowHeight: ROW_HEIGHT });
      Object.defineProperty(scroller.getScrollContainer(), 'clientHeight', {
        value: VIEWPORT_HEIGHT,
        configurable: true,
      });
      scroller.setTotalRows(rows);
      return scroller;
    };

    it('moves the rows as far as a wheel whose events piled up in one frame', () => {
      const scroller = createLargeScroller();
      const scrollContainer = scroller.getScrollContainer();
      scroller.scrollToRow(100_000, 'start');
      for (let i = 0; i < 100; i++) {
        scrollContainer.scrollTop += 100;
        scroller.refresh();
      }
      const before = scroller.getVirtualScrollTop();

      scrollContainer.scrollTop += 2_400;
      scroller.refresh();
      expect(scroller.getVirtualScrollTop()).toBe(before + 2_400);

      scroller.destroy();
    });

    it('still maps the smallest drag of the scrollbar in proportion', () => {
      const scroller = createLargeScroller();
      const scrollContainer = scroller.getScrollContainer();
      scroller.scrollToRow(100_000, 'start');

      // Half a px of a track as long as the viewport.
      const maxScroll = 15_000_000 - VIEWPORT_HEIGHT;
      scrollContainer.scrollTop += Math.round(maxScroll / VIEWPORT_HEIGHT / 2);
      scroller.refresh();
      expect(scroller.getVirtualScrollTop()).toBeCloseTo(
        (scrollContainer.scrollTop / maxScroll) * (32_000_000 - VIEWPORT_HEIGHT),
        3,
      );

      scroller.destroy();
    });

    it.each([
      ['up from row 100', 100, -100],
      ['down from the last 100 rows', 1_000_000 - 110, 100],
    ])('wheels %s to the edge without skipping a row', (_, row, step) => {
      const scroller = createLargeScroller();
      const scrollContainer = scroller.getScrollContainer();
      scroller.scrollToRow(row, 'start');

      const edge = step < 0 ? 0 : 1_000_000 * ROW_HEIGHT - VIEWPORT_HEIGHT;
      let at = scroller.getVirtualScrollTop();
      for (let i = 0; i < 40 && at !== edge; i++) {
        scrollContainer.scrollTop += step;
        scroller.refresh();
        const next = scroller.getVirtualScrollTop();
        expect(Math.abs(next - at)).toBeLessThanOrEqual(Math.abs(step));
        at = next;
      }
      expect(at).toBe(edge);

      scroller.destroy();
    });
  });

  describe('on a screen of many pixels to the CSS px', () => {
    let changeRatio: (ratio: number) => void;
    let listeners: Map<string, () => void>;

    beforeEach(() => {
      listeners = new Map();
      vi.stubGlobal('devicePixelRatio', 1);
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: true,
        addEventListener: (_type: string, listener: () => void) => listeners.set(query, listener),
        removeEventListener: () => listeners.delete(query),
      }));
      changeRatio = (ratio) => {
        const query = `(resolution: ${window.devicePixelRatio}dppx)`;
        vi.stubGlobal('devicePixelRatio', ratio);
        listeners.get(query)?.();
      };
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    // 14,080,000 px: under the default cap, over what Chrome lays out at a
    // ratio of 2.5 (33,554,432 / 2.5 = 13,421,772).
    const ROWS = 440_000;

    const create = () => {
      const scroller = new VirtualScroller(container, { rowHeight: ROW_HEIGHT });
      Object.defineProperty(scroller.getScrollContainer(), 'clientHeight', {
        value: VIEWPORT_HEIGHT,
        configurable: true,
      });
      scroller.setTotalRows(ROWS);
      return scroller;
    };
    const heightOf = (scroller: VirtualScroller) =>
      Number.parseFloat(scroller.getContentContainer().style.height);

    it('asks for no more height than the browser gives', () => {
      vi.stubGlobal('devicePixelRatio', 2);
      const retina = create();
      expect(heightOf(retina)).toBe(ROWS * ROW_HEIGHT);
      retina.destroy();

      vi.stubGlobal('devicePixelRatio', 2.5);
      const zoomed = create();
      expect(heightOf(zoomed)).toBeLessThanOrEqual(33_554_432 / 2.5);
      zoomed.scrollToRow(ROWS - 1, 'end');
      expect(zoomed.getVisibleRange().end).toBe(ROWS);
      expect(zoomed.getScrollTop()).toBeLessThanOrEqual(33_554_432 / 2.5 - VIEWPORT_HEIGHT);
      zoomed.destroy();
    });

    it('follows a zoom, with or without a resize, and keeps the row at the top', () => {
      const scroller = create();
      scroller.scrollToRow(430_000, 'start');
      const top = 430_000 * ROW_HEIGHT;

      changeRatio(2.5);
      expect(heightOf(scroller)).toBeLessThanOrEqual(33_554_432 / 2.5);
      expect(scroller.getVirtualScrollTop()).toBe(top);

      changeRatio(4);
      expect(heightOf(scroller)).toBeLessThanOrEqual(33_554_432 / 4);
      expect(scroller.getVirtualScrollTop()).toBe(top);

      vi.stubGlobal('devicePixelRatio', 1);
      scroller.refresh();
      expect(heightOf(scroller)).toBe(ROWS * ROW_HEIGHT);
      expect(scroller.getVirtualScrollTop()).toBe(top);
      expect(scroller.getScrollTop()).toBe(top);

      scroller.destroy();
      expect(listeners.size).toBe(0);
    });

    it('keeps that row though the browser has cut the height and the position already', () => {
      const scroller = create();
      const scrollContainer = scroller.getScrollContainer();
      scroller.scrollToRow(430_000, 'start');

      scrollContainer.scrollTop = 13_421_772 - VIEWPORT_HEIGHT;
      changeRatio(2.5);
      expect(scroller.getVirtualScrollTop()).toBe(430_000 * ROW_HEIGHT);

      scroller.destroy();
    });
  });
});
