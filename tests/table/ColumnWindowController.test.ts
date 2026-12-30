/**
 * @vitest-environment jsdom
 *
 * `ColumnWindowController` on its own: the header and body scrollers kept
 * together, the table's programmatic sideways scrolls, and the columns it
 * publishes to mount. The same scrolling through a whole `TableContainer`
 * (the gutter, the header's echo, the filter hold, `render()`'s restore) is
 * in `TableContainer.test.ts` and `TableContainer.scroll.test.ts`.
 *
 * jsdom does no layout: widths are stubbed, `scrollLeft` is stored as written,
 * and no scroll event fires unless a test dispatches one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { batch } from '@/core/Signal';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import type { TableState } from '@/core/State';
import { StateActions } from '@/core/Actions';
import type { ColumnSchema } from '@/core/types';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { getColumnLayout } from '@/table/ColumnLayout';
import { ColumnWindowController, revealTarget } from '@/table/ColumnWindowController';

class MockResizeObserver implements ResizeObserver {
  static instances: MockResizeObserver[] = [];
  readonly observed = new Set<Element>();
  constructor(readonly callback: ResizeObserverCallback) {
    MockResizeObserver.instances.push(this);
  }
  observe(element: Element): void {
    this.observed.add(element);
  }
  unobserve(element: Element): void {
    this.observed.delete(element);
  }
  disconnect(): void {
    this.observed.clear();
  }
}

const bridge = {
  query: vi.fn().mockResolvedValue([]),
  clearQueryCache: vi.fn(),
} as unknown as WorkerBridge;

/** Ten 100px columns, `a`…`j`: the content is 1,000px wide. */
const SCHEMA: ColumnSchema[] = 'abcdefghij'
  .split('')
  .map((name) => ({ name, type: 'float', nullable: false, originalType: 'DOUBLE' }));

let state: TableState;
let actions: StateActions;
let root: HTMLElement;
let grid: HTMLElement;
let headerArea: HTMLElement;
let headerScroll: HTMLElement;
let gutter: HTMLElement;
let bodyScroll: HTMLElement;
let controller: ColumnWindowController;

function viewport(el: HTMLElement, width: number): void {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width });
}

/**
 * Give `el` a `scrollLeft` that reads back what was written until the
 * returned `settle()` moves it to the nearest half pixel, as Chrome at a
 * device pixel ratio of 2 can settle a scroller once it is drawn.
 */
function settlingScrollLeft(el: HTMLElement): () => void {
  let left = 0;
  Object.defineProperty(el, 'scrollLeft', {
    configurable: true,
    get: () => left,
    set: (v: number) => {
      left = v;
    },
  });
  return () => {
    left = Math.round(left * 2) / 2;
  };
}

function makeController(): ColumnWindowController {
  return new ColumnWindowController({
    state,
    rootElement: root,
    headerArea,
    headerScroll,
    scrollbarGutter: gutter,
    bodyScroll,
    gridElement: grid,
  });
}

beforeEach(() => {
  MockResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });

  state = createTableState();
  state.schema.set(SCHEMA);
  initializeColumnsFromSchema(state, SCHEMA);
  actions = new StateActions(state, bridge);
  for (const { name } of SCHEMA) actions.setColumnWidth(name, 100);

  root = document.createElement('div');
  grid = document.createElement('div');
  headerArea = document.createElement('div');
  headerScroll = document.createElement('div');
  gutter = document.createElement('div');
  bodyScroll = document.createElement('div');
  headerArea.append(headerScroll, gutter);
  grid.append(headerArea, bodyScroll);
  root.append(grid);
  document.body.appendChild(root);
  viewport(bodyScroll, 300);

  controller = makeController();
});

afterEach(() => {
  controller.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('revealTarget', () => {
  const at = (column: string, scrollLeft: number, width = 300) =>
    revealTarget(getColumnLayout(state), column, scrollLeft, width);

  it('leaves a column in view where it is', () => {
    expect(at('b', 0)).toBeNull();
    expect(at('e', 200)).toBeNull();
  });

  it('brings a column on the left to the left edge, and one on the right to the right edge', () => {
    expect(at('b', 400)).toBe(100);
    expect(at('h', 0)).toBe(500);
  });

  it('counts the pinned block as covering the left of the view', () => {
    actions.toggleColumnPin('a');
    // `c` spans 200–300; right of a 100px block, it is in view at 100.
    expect(at('c', 400)).toBe(100);
    expect(at('c', 100)).toBeNull();
  });

  it('leaves pinned, hidden and unknown columns alone, and a view with no width', () => {
    actions.toggleColumnPin('a');
    actions.hideColumn('e');
    expect(at('a', 500)).toBeNull();
    expect(at('e', 0)).toBeNull();
    expect(at('zz', 0)).toBeNull();
    expect(at('h', 0, 0)).toBeNull();
  });

  it('shows the start of a column wider than the view, and leaves it once it fills the view', () => {
    actions.setColumnWidth('e', 500);
    // `e` spans 400–900 in a 300px view.
    expect(at('e', 0)).toBe(400);
    expect(at('e', 450)).toBeNull();
    expect(at('e', 700)).toBe(400);
  });
});

describe('ColumnWindowController', () => {
  it('reveals a column by scrolling the body and the header together', () => {
    expect(controller.revealColumn('h')).toBe(true);
    expect(bodyScroll.scrollLeft).toBe(500);
    // At once, not on the body's scroll event a frame later.
    expect(headerScroll.scrollLeft).toBe(500);
    expect(controller.revealColumn('h')).toBe(false);
  });

  it('keeps the header on the body when the body scrolls', () => {
    bodyScroll.scrollLeft = 240;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(240);
  });

  it('moves the body when the header scrolls on its own', () => {
    headerScroll.scrollLeft = 180;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(180);
  });

  it("drops the header's echo of a sync that the body has moved on from", () => {
    bodyScroll.scrollLeft = 100;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(100);
    // A smooth scroll moves the body on before the header's event for that
    // sync arrives, as Chrome was seen to order them at device pixel ratio 2.
    bodyScroll.scrollLeft = 150;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(150);
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(150);
  });

  it("drops the body's echo of a sync that the header has moved on from", () => {
    headerScroll.scrollLeft = 100;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(100);
    // An animated scroll of the header moves it on first.
    headerScroll.scrollLeft = 150;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(150);
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(150);
  });

  it('follows either scroller back to where it last put it', () => {
    bodyScroll.scrollLeft = 100;
    bodyScroll.dispatchEvent(new Event('scroll'));
    headerScroll.scrollLeft = 60;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(60);
    headerScroll.scrollLeft = 100;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(100);

    bodyScroll.scrollLeft = 40;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(40);
    bodyScroll.scrollLeft = 100;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(100);
  });

  it('takes positions less than a pixel apart for the same one', () => {
    const settleHeader = settlingScrollLeft(headerScroll);
    const settleBody = settlingScrollLeft(bodyScroll);

    // A smooth scroll of the body. The header's echo reads where the header
    // settled, a fraction from where it was written, and is still dropped.
    bodyScroll.scrollLeft = 100.3;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(100.3);
    settleHeader();
    bodyScroll.scrollLeft = 112.7;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(112.7);

    // An animated scroll of the header. The body's echo, the same.
    headerScroll.scrollLeft = 150.3;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(150.3);
    settleBody();
    headerScroll.scrollLeft = 160.2;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(160.2);
  });

  it('lets the body land a fraction of a pixel from the header, and passes on a whole pixel', () => {
    // A body that settles on the half pixel as it is written.
    let bodyLeft = 0;
    Object.defineProperty(bodyScroll, 'scrollLeft', {
      configurable: true,
      get: () => bodyLeft,
      set: (v: number) => {
        bodyLeft = Math.round(v * 2) / 2;
      },
    });
    headerScroll.scrollLeft = 150.3;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(150.5);
    // Not pulled back to the body: writing the header would stop an animated
    // scroll of it.
    expect(headerScroll.scrollLeft).toBe(150.3);

    // A header a fraction of a pixel from the body is where the body is.
    bodyLeft = 171.8;
    headerScroll.scrollLeft = 172;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(171.8);

    // A whole pixel from both is a scroll of the header's own.
    bodyLeft = 172;
    headerScroll.scrollLeft = 173;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(173);
  });

  it('keeps the header on a body that scrolls a fraction of a pixel at a time', () => {
    const steps = [100, 100.5, 101, 101.5];
    for (const left of steps) {
      bodyScroll.scrollLeft = left;
      bodyScroll.dispatchEvent(new Event('scroll'));
      expect(headerScroll.scrollLeft).toBe(left);
    }
  });

  it('pulls the header back to a body that cannot scroll as far', () => {
    // A body that stops at 500, as when its viewport is still wider than a
    // header whose gutter has not caught up with a scrollbar that went away.
    let bodyLeft = 0;
    Object.defineProperty(bodyScroll, 'scrollLeft', {
      configurable: true,
      get: () => bodyLeft,
      set: (v: number) => {
        bodyLeft = Math.min(v, 500);
      },
    });
    bodyScroll.scrollLeft = 500;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(500);

    // The header scrolls on past it. The body cannot follow, so it does not
    // move, and fires no scroll event that could bring the header back.
    headerScroll.scrollLeft = 520;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(bodyScroll.scrollLeft).toBe(500);
    expect(headerScroll.scrollLeft).toBe(500);
  });

  it('puts a saved position back on both scrollers', () => {
    bodyScroll.scrollLeft = 350;
    bodyScroll.scrollTop = 64;
    const saved = controller.savePosition();
    bodyScroll.scrollLeft = 0;
    bodyScroll.scrollTop = 0;
    headerScroll.scrollLeft = 0;

    controller.restorePosition(saved);
    expect(bodyScroll.scrollLeft).toBe(350);
    expect(bodyScroll.scrollTop).toBe(64);
    expect(headerScroll.scrollLeft).toBe(350);
  });

  it('names the first column in view right of the pinned block', () => {
    expect(controller.firstUnpinnedColumnInView()).toBe('a');
    actions.toggleColumnPin('a');
    bodyScroll.scrollLeft = 250;
    // The block ends at 350 in content: `d` (300–400) is the first past it.
    expect(controller.firstUnpinnedColumnInView()).toBe('d');
  });

  describe('scrollToEnd', () => {
    /** `scrollTo` that jumps, as jsdom has none; the smooth part is the test's to play. */
    function stubScrollTo(): ReturnType<typeof vi.fn> {
      const scrollTo = vi.fn();
      bodyScroll.scrollTo = scrollTo as unknown as typeof bodyScroll.scrollTo;
      return scrollTo;
    }

    it('smooth-scrolls the body to the end two frames on, and the header follows it', () => {
      const scrollTo = stubScrollTo();
      Object.defineProperty(bodyScroll, 'scrollWidth', { configurable: true, value: 1000 });
      controller.scrollToEnd();
      expect(scrollTo).not.toHaveBeenCalled();

      vi.advanceTimersToNextFrame();
      vi.advanceTimersToNextFrame();
      expect(scrollTo).toHaveBeenCalledWith({ left: 1000, behavior: 'smooth' });
      bodyScroll.scrollLeft = 300;
      bodyScroll.dispatchEvent(new Event('scroll'));
      expect(headerScroll.scrollLeft).toBe(300);
    });

    it("drops the header's echo mid-scroll, however long the body seems to stand still", () => {
      stubScrollTo();
      controller.scrollToEnd();
      vi.advanceTimersToNextFrame();
      vi.advanceTimersToNextFrame();
      bodyScroll.scrollLeft = 300;
      bodyScroll.dispatchEvent(new Event('scroll'));

      // Stalled frames on a loaded machine: the body reads the same for a
      // while, then has moved on when the header's event for the last sync
      // arrives.
      vi.advanceTimersByTime(200);
      bodyScroll.scrollLeft = 450;
      headerScroll.dispatchEvent(new Event('scroll'));
      expect(bodyScroll.scrollLeft).toBe(450);
    });

    it("lets a scroll of the header's own take over from it", () => {
      stubScrollTo();
      controller.scrollToEnd();
      vi.advanceTimersToNextFrame();
      vi.advanceTimersToNextFrame();
      bodyScroll.scrollLeft = 300;
      bodyScroll.dispatchEvent(new Event('scroll'));

      headerScroll.scrollLeft = 200;
      headerScroll.dispatchEvent(new Event('scroll'));
      expect(bodyScroll.scrollLeft).toBe(200);
    });

    it('does nothing once destroyed', () => {
      const scrollTo = stubScrollTo();
      controller.scrollToEnd();
      controller.destroy();
      vi.advanceTimersByTime(100);
      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  it('stops syncing, observing and holding once destroyed', () => {
    const observer = MockResizeObserver.instances.find((o) => o.observed.has(bodyScroll))!;
    bodyScroll.scrollLeft = 400;
    actions.addFilter({ type: 'range', column: 'a', min: 0, max: 1 });
    controller.destroy();

    expect(observer.observed.size).toBe(0);
    bodyScroll.scrollLeft = 0;
    vi.advanceTimersByTime(50);
    expect(bodyScroll.scrollLeft).toBe(0);
    bodyScroll.scrollLeft = 120;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(headerScroll.scrollLeft).toBe(0);
    expect(controller.revealColumn('j')).toBe(false);
    const before = controller.mountedColumns.get();
    controller.hold('j')();
    expect(controller.mountedColumns.get()).toBe(before);
  });
});

describe('the columns to mount', () => {
  const mounted = () => controller.mountedColumns.get().join(' ');

  /** Scroll the body as a user would, which reports it with a scroll event. */
  function scrollBody(left: number): void {
    bodyScroll.scrollLeft = left;
    bodyScroll.dispatchEvent(new Event('scroll'));
  }

  /** Resize the body. Hidden, at 0, it reads as scrolled to 0 too, as in a browser. */
  function resizeBody(width: number): void {
    viewport(bodyScroll, width);
    const observer = MockResizeObserver.instances.find((o) => o.observed.has(bodyScroll))!;
    observer.callback(
      [{ target: bodyScroll, contentRect: { width } } as unknown as ResizeObserverEntry],
      observer,
    );
  }

  it('are the columns in view and a viewport either side', () => {
    // A 300px view at 0: a, b, c in view; d, e, f within a viewport.
    expect(mounted()).toBe('a b c d e f');
    scrollBody(600);
    expect(mounted()).toBe('d e f g h i j');
  });

  it('are every visible column until the body has a width', () => {
    controller.destroy();
    viewport(bodyScroll, 0);
    controller = makeController();
    expect(mounted()).toBe('a b c d e f g h i j');
    resizeBody(300);
    expect(mounted()).toBe('a b c d e f');
  });

  it('are those a window has room for in a table that starts out hidden', () => {
    controller.destroy();
    viewport(bodyScroll, 0);
    // jsdom has no `checkVisibility`; a browser says that nothing is drawn.
    bodyScroll.checkVisibility = () => false;
    vi.stubGlobal('innerWidth', 200);
    controller = makeController();
    expect(mounted()).toBe('a b c d');
    resizeBody(300);
    expect(mounted()).toBe('a b c d e f');
  });

  it('stay those of the last view while the table is hidden', () => {
    const heard: string[] = [];
    scrollBody(600);
    expect(mounted()).toBe('d e f g h i j');
    controller.mountedColumns.subscribe((columns) => heard.push(columns.join(' ')));

    // Under `display: none` a browser says 0 for both, and puts the scroll
    // position back once the element shows again.
    bodyScroll.scrollLeft = 0;
    resizeBody(0);
    expect(heard).toEqual([]);

    // What changes meanwhile is worked out for that view.
    actions.setFocusedCell({ row: 0, column: 'a' });
    expect(mounted()).toBe('a d e f g h i j');
    actions.clearFocusedCell();
    actions.hideColumn('e');
    expect(mounted()).toBe('d f g h i j');
    actions.showColumn('e');
    heard.length = 0;

    bodyScroll.scrollLeft = 600;
    resizeBody(300);
    expect(heard).toEqual([]);
    expect(mounted()).toBe('d e f g h i j');
  });

  it('stay put for a scroll that keeps half a viewport in hand, and are republished only on change', () => {
    const heard: string[] = [];
    controller.mountedColumns.subscribe((columns) => heard.push(columns.join(' ')));

    // At 100 the view needs up to 550: `f`, which ends at 600, is enough.
    scrollBody(100);
    scrollBody(50);
    expect(heard).toEqual([]);

    // At 300 it needs up to 750, so `g` and `h`: recomputed around the view.
    scrollBody(300);
    expect(heard).toEqual(['a b c d e f g h i']);
  });

  it('always start with the pinned block, however far the view is from it', () => {
    actions.toggleColumnPin('j');
    scrollBody(600);
    expect(mounted().split(' ')[0]).toBe('j');
    expect(mounted()).toBe('j d e f g h i');
  });

  it("keep the cursor's column mounted wherever it is, in its place in the order", () => {
    actions.setFocusedCell({ row: 3, column: 'i' });
    expect(mounted()).toBe('a b c d e f i');
    // A header cursor too.
    actions.setFocusedCell({ row: -1, column: 'h' });
    expect(mounted()).toBe('a b c d e f h');
    actions.clearFocusedCell();
    expect(mounted()).toBe('a b c d e f');
  });

  it('keep the column holding DOM focus while the window is away, which leaves it focused', async () => {
    const cell = document.createElement('div');
    cell.setAttribute('data-column', 'j');
    cell.tabIndex = -1;
    bodyScroll.appendChild(cell);
    cell.focus();
    await Promise.resolve();
    expect(mounted()).toBe('a b c d e f j');

    // What switching apps sends: a focusout to nowhere, focus left in place.
    cell.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    await Promise.resolve();
    expect(document.activeElement).toBe(cell);
    expect(mounted()).toBe('a b c d e f j');
  });

  it('keep the column holding DOM focus mounted until focus leaves the grid', async () => {
    const cell = document.createElement('div');
    cell.setAttribute('data-column', 'j');
    cell.tabIndex = -1;
    bodyScroll.appendChild(cell);
    const outside = document.createElement('button');
    document.body.appendChild(outside);

    cell.focus();
    await Promise.resolve();
    expect(mounted()).toBe('a b c d e f j');
    // Within the grid, to an element of no column: nothing is held.
    grid.tabIndex = 0;
    grid.focus();
    await Promise.resolve();
    expect(mounted()).toBe('a b c d e f');
    cell.focus();
    outside.focus();
    await Promise.resolve();
    expect(mounted()).toBe('a b c d e f');
  });

  it('follow a focus change a microtask later, never while the change is being made', async () => {
    const cell = document.createElement('div');
    cell.setAttribute('data-column', 'j');
    cell.tabIndex = -1;
    bodyScroll.appendChild(cell);
    const heard: string[] = [];
    controller.mountedColumns.subscribe((columns) => heard.push(columns.join(' ')));

    cell.focus();
    expect(heard).toEqual([]);
    await Promise.resolve();
    expect(heard).toEqual(['a b c d e f j']);
  });

  it('keep a held column mounted wherever it is, until every hold on it is released', async () => {
    const heard: string[] = [];
    controller.mountedColumns.subscribe((columns) => heard.push(columns.join(' ')));
    const first = controller.hold('i');
    // Published at once.
    expect(heard).toEqual(['a b c d e f i']);
    const second = controller.hold('i');
    first();
    // A release counts once, however often it is called.
    first();
    await Promise.resolve();
    expect(mounted()).toBe('a b c d e f i');
    second();
    // A release is published a microtask later, as a focus change is: it
    // comes in the middle of other work, such as a render destroying a
    // panel.
    expect(mounted()).toBe('a b c d e f i');
    await Promise.resolve();
    expect(mounted()).toBe('a b c d e f');
    expect(heard).toEqual(['a b c d e f i', 'a b c d e f']);
  });

  it('keep a held column through scrolls and column changes, publishing only changes', async () => {
    const heard: string[] = [];
    controller.mountedColumns.subscribe((columns) => heard.push(columns.join(' ')));
    const release = controller.hold('a');
    // Already in the run: nothing to publish.
    expect(heard).toEqual([]);
    scrollBody(600);
    expect(mounted()).toBe('a d e f g h i j');
    // Hiding `b` works the run out afresh, 100px further left.
    actions.hideColumn('b');
    expect(mounted()).toBe('a e f g h i j');
    release();
    await Promise.resolve();
    expect(mounted()).toBe('e f g h i j');
    expect(heard).toEqual(['a d e f g h i j', 'a e f g h i j', 'e f g h i j']);
  });

  it('hold a hidden column for when it is shown', async () => {
    actions.hideColumn('j');
    const release = controller.hold('j');
    expect(mounted()).toBe('a b c d e f');
    actions.showColumn('j');
    expect(mounted()).toBe('a b c d e f j');
    release();
    await Promise.resolve();
    expect(mounted()).toBe('a b c d e f');
  });

  it('are worked out afresh when the columns change', () => {
    scrollBody(300);
    expect(mounted()).toBe('a b c d e f g h i');
    // Hiding `a` moves every column left by 100; the old run's indices
    // would now name other columns.
    actions.hideColumn('a');
    expect(mounted()).toBe('b c d e f g h i j');
  });

  it('follow new widths', () => {
    scrollBody(600);
    expect(mounted()).toBe('d e f g h i j');
    // `a` 700px wide puts b–j at 700–1,600: at 600, only `a` and the next
    // few are in reach.
    actions.setColumnWidth('a', 700);
    expect(mounted()).toBe('a b c d e f');
  });

  it('follow pinning alone, which moves no column', () => {
    scrollBody(600);
    expect(mounted()).toBe('d e f g h i j');
    // `a` leads the order already, so pinning it changes nothing else, as
    // undoing an unpin of it does.
    state.pinnedColumns.set(['a']);
    expect(mounted().split(' ')[0]).toBe('a');
  });

  it('are worked out from where the body can still scroll, when a change shortens the table', () => {
    // `a` 1,000px wide: 1,900px of content, at its far right.
    actions.setColumnWidth('a', 1000);
    scrollBody(1600);
    expect(mounted()).toBe('e f g h i j');
    // Hiding `a` leaves 900px, and the body will be clamped to 600 a frame
    // later; jsdom never clamps, which is that frame. From 1,600 the view
    // would meet no column at all, and the set would be empty.
    actions.hideColumn('a');
    expect(mounted()).toBe('e f g h i j');
  });

  it('are current for a subscriber to `schema` when a batch writes it before the columns', () => {
    // As loading data does, and `TableContainer` renders on `schema`.
    const seen: string[] = [];
    const unsubscribe = state.schema.subscribe(() => seen.push(mounted()));
    const k: ColumnSchema = { name: 'k', type: 'float', nullable: false, originalType: 'DOUBLE' };
    batch(() => {
      state.schema.set([k, ...SCHEMA]);
      state.columnOrder.set(['k', ...state.columnOrder.get()]);
      state.visibleColumns.set(['k', ...state.visibleColumns.get()]);
    });
    unsubscribe();
    expect(seen).toEqual(['k a b c d e']);
  });

  it('follow the controller’s own scrolls at once', () => {
    controller.revealColumn('j');
    expect(bodyScroll.scrollLeft).toBe(700);
    expect(mounted()).toBe('e f g h i j');
    controller.restorePosition({ left: 0, top: 0 });
    expect(mounted()).toBe('a b c d e f');
  });

  it('follow the header when it scrolls on its own', () => {
    headerScroll.scrollLeft = 600;
    headerScroll.dispatchEvent(new Event('scroll'));
    expect(mounted()).toBe('d e f g h i j');
  });

  it('are recomputed when the body is resized', () => {
    resizeBody(600);
    expect(mounted()).toBe('a b c d e f g h i j');
    resizeBody(100);
    expect(mounted()).toBe('a b');
  });
});

describe('the columns to mount, on a resize', () => {
  function resize(width: number, height: number): void {
    viewport(bodyScroll, width);
    const observer = MockResizeObserver.instances.find((o) => o.observed.has(bodyScroll))!;
    observer.callback(
      [{ target: bodyScroll, contentRect: { width, height } } as unknown as ResizeObserverEntry],
      observer,
    );
  }

  it('keep the run through a resize that leaves the width as it was', () => {
    bodyScroll.scrollLeft = 300;
    bodyScroll.dispatchEvent(new Event('scroll'));
    const before = controller.mountedColumns.get();
    expect(before.join(' ')).toBe('a b c d e f g h i');
    // Back to 150, where the run still covers the view: kept. A run worked
    // out afresh here would end at `h`.
    bodyScroll.scrollLeft = 150;
    bodyScroll.dispatchEvent(new Event('scroll'));
    expect(controller.mountedColumns.get()).toBe(before);
    resize(300, 200);
    expect(controller.mountedColumns.get()).toBe(before);
    // A new width is worked out afresh.
    resize(290, 200);
    expect(controller.mountedColumns.get().join(' ')).toBe('a b c d e f g h');
  });
});

describe('onBodyResize', () => {
  function resize(target: Element, width: number, height: number): void {
    viewport(bodyScroll, width);
    const observer = MockResizeObserver.instances.find((o) => o.observed.has(bodyScroll))!;
    observer.callback(
      [{ target, contentRect: { width, height } } as unknown as ResizeObserverEntry],
      observer,
    );
  }

  /** Swap the controller for one that records what `onBodyResize` sees. */
  function withCallback(): string[] {
    controller.destroy();
    const seen: string[] = [];
    controller = new ColumnWindowController({
      state,
      rootElement: root,
      headerArea,
      headerScroll,
      scrollbarGutter: gutter,
      bodyScroll,
      gridElement: grid,
      onBodyResize: () => seen.push(controller.mountedColumns.get().join(' ')),
    });
    return seen;
  }

  it('is called when the body resizes, once the columns are worked out for it', () => {
    const seen = withCallback();
    resize(bodyScroll, 600, 200);
    // A 600px view: a…f in view, and a viewport's worth after them.
    expect(seen).toEqual(['a b c d e f g h i j']);
    // A height alone changes no column, and still calls it: the rows in view
    // follow the height.
    resize(bodyScroll, 600, 400);
    expect(seen).toHaveLength(2);
  });

  it('is not called for another element, or once destroyed', () => {
    const seen = withCallback();
    resize(headerScroll, 600, 200);
    expect(seen).toEqual([]);
    const observer = MockResizeObserver.instances.find((o) => o.observed.has(bodyScroll))!;
    controller.destroy();
    observer.callback(
      [
        {
          target: bodyScroll,
          contentRect: { width: 600, height: 400 },
        } as unknown as ResizeObserverEntry,
      ],
      observer,
    );
    expect(seen).toEqual([]);
  });
});

describe('a scroll of the table’s own, right after a filter change', () => {
  /** A filter change at 500, which holds the table there for a second. */
  function filterAt500(): void {
    bodyScroll.scrollLeft = 500;
    actions.addFilter({ type: 'range', column: 'a', min: 0, max: 1 });
  }

  it('stays at the column it brought into view', () => {
    filterAt500();
    expect(controller.revealColumn('a')).toBe(true);
    vi.advanceTimersByTime(100);
    expect(bodyScroll.scrollLeft).toBe(0);
  });

  it('stays at the header control it brought into view', () => {
    filterAt500();
    const header = document.createElement('div');
    header.dataset.column = 'i';
    const control = document.createElement('button');
    control.getBoundingClientRect = () => ({ left: 290, right: 317, width: 27 }) as DOMRect;
    header.appendChild(control);
    headerScroll.appendChild(header);
    viewport(headerScroll, 300);

    expect(controller.revealHeaderElement(control)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(bodyScroll.scrollLeft).toBe(520);
  });

  it('goes on to the end, where a new column lands', () => {
    bodyScroll.scrollTo = vi.fn() as unknown as typeof bodyScroll.scrollTo;
    filterAt500();
    controller.scrollToEnd();
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(bodyScroll.scrollTo).toHaveBeenCalled();
    // The first frame of the smooth scroll.
    bodyScroll.scrollLeft = 560;
    vi.advanceTimersByTime(100);
    expect(bodyScroll.scrollLeft).toBe(560);
  });

  it('leaves the hold on when it does not scroll', () => {
    filterAt500();
    expect(controller.revealColumn('g')).toBe(false);
    bodyScroll.scrollLeft = 0;
    vi.advanceTimersByTime(100);
    expect(bodyScroll.scrollLeft).toBe(500);
  });
});

describe('revealing a header element', () => {
  /** An element in `column`'s header at `[left, right)` of the header viewport, on screen. */
  function element(column: string, left: number, right: number): HTMLElement {
    const header = document.createElement('div');
    header.dataset.column = column;
    const el = document.createElement('button');
    el.getBoundingClientRect = () =>
      ({ left, right, width: right - left, top: 0, bottom: 22, height: 22 }) as DOMRect;
    header.appendChild(el);
    headerScroll.appendChild(header);
    return el;
  }

  function view(width: number, onScreen = width): void {
    viewport(headerScroll, width);
    Object.defineProperty(headerScroll, 'offsetWidth', { configurable: true, value: width });
    headerScroll.getBoundingClientRect = () =>
      ({ left: 0, right: onScreen, width: onScreen, top: 0, bottom: 120, height: 120 }) as DOMRect;
  }

  beforeEach(() => view(300));

  it('scrolls a control past the right edge into view, with room for its ring', () => {
    expect(controller.revealHeaderElement(element('d', 290, 312))).toBe(true);
    // 312 + 3 of room, less the 300 in view.
    expect(bodyScroll.scrollLeft).toBe(15);
    expect(headerScroll.scrollLeft).toBe(15);
    expect(controller.revealHeaderElement(element('d', 200, 222))).toBe(false);
    expect(bodyScroll.scrollLeft).toBe(15);
  });

  it('scrolls one beneath the pinned block back out from under it', () => {
    actions.toggleColumnPin('a');
    bodyScroll.scrollLeft = 200;
    expect(controller.revealHeaderElement(element('e', 90, 112))).toBe(true);
    // 90 - 3 is 13 short of the block's edge at 100.
    expect(bodyScroll.scrollLeft).toBe(187);
  });

  it('leaves a pinned column’s controls, which do not scroll', () => {
    actions.toggleColumnPin('a');
    expect(controller.revealHeaderElement(element('a', 290, 312))).toBe(false);
    expect(bodyScroll.scrollLeft).toBe(0);
  });

  it('reads the element in the header’s own pixels when the table is scaled', () => {
    // Half size on screen: 145–156 is 290–312 of the header's own 300.
    view(300, 150);
    expect(controller.revealHeaderElement(element('d', 145, 156))).toBe(true);
    expect(bodyScroll.scrollLeft).toBe(15);
  });

  it('does nothing for an element outside the header', () => {
    // A body cell's, say: it belongs to a column, but not to the header.
    const cell = document.createElement('div');
    cell.dataset.column = 'd';
    const outside = document.createElement('button');
    outside.getBoundingClientRect = () =>
      ({ left: 400, right: 422, width: 22, top: 0, bottom: 22, height: 22 }) as DOMRect;
    cell.appendChild(outside);
    document.body.appendChild(cell);
    expect(controller.revealHeaderElement(outside)).toBe(false);
    expect(bodyScroll.scrollLeft).toBe(0);
  });
});
