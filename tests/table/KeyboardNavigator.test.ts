/**
 * @vitest-environment jsdom
 *
 * Unit tests for the extracted KeyboardNavigator. Uses a stub TableBody
 * that satisfies the getTableBody() contract so we can exercise
 * PageUp/PageDown without mounting the full TableContainer DOM tree.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HEADER_ROW_INDEX, KeyboardNavigator } from '@/table/KeyboardNavigator';
import { ColumnHeader } from '@/table/ColumnHeader';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import type { TableState } from '@/core/State';
import { StateActions } from '@/core/Actions';
import { defaultStrings } from '@/core/Strings';
import type { ColumnSchema } from '@/core/types';
import type { TableBody } from '@/table/TableBody';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { __resetModalHostForTests, ModalHost } from '@/core/ModalHost';
import { intoShadowRoot } from '../helpers/shadow';

const schema: ColumnSchema[] = [
  { name: 'a', type: 'integer', nullable: false, originalType: 'INTEGER' },
  { name: 'b', type: 'text', nullable: true, originalType: 'VARCHAR' },
  { name: 'c', type: 'float', nullable: false, originalType: 'DOUBLE' },
];

const mockBridge = {
  initialize: vi.fn(),
  query: vi.fn(),
  terminate: vi.fn(),
  clearQueryCache: vi.fn(),
} as unknown as WorkerBridge;

function makeStubBody(pageRows = 10): TableBody {
  const vs = {
    getViewportHeight: () => pageRows * 32,
    getRowHeight: () => 32,
    getScrollTop: () => 0,
    getVirtualScrollTop: () => 0,
    scrollToRow: vi.fn(),
  };
  return {
    getVirtualScroller: () => vs,
  } as unknown as TableBody;
}

function setup(rows = 100) {
  const state = createTableState();
  state.schema.set(schema);
  initializeColumnsFromSchema(state, schema);
  state.totalRows.set(rows);
  const actions = new StateActions(state, mockBridge);

  const root = document.createElement('div');
  root.setAttribute('tabindex', '0');
  document.body.appendChild(root);
  const bodyScroll = document.createElement('div');

  const nav = new KeyboardNavigator({
    rootElement: root,
    bodyScroll,
    state,
    actions,
    getTableBody: () => makeStubBody(),
  });

  return { state, actions, root, nav };
}

function keydown(el: Element, init: KeyboardEventInit): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
}

describe('KeyboardNavigator', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    __resetModalHostForTests();
  });

  // ---- Arrow navigation ----

  it('ArrowDown with no focus enters the grid and advances one row', () => {
    // Preserves pre-extraction behavior: moveFocus with no current cell
    // starts at (0,0) and applies the delta, so ArrowDown lands at row 1.
    const { state, root, nav } = setup();
    keydown(root, { key: 'ArrowDown' });
    expect(state.focusedCell.get()).toEqual({ row: 1, column: 'a' });
    nav.destroy();
  });

  it('ArrowRight / ArrowDown advance the focused cell', () => {
    const { state, actions, root, nav } = setup();
    actions.setFocusedCell({ row: 2, column: 'a' });

    keydown(root, { key: 'ArrowRight' });
    expect(state.focusedCell.get()).toEqual({ row: 2, column: 'b' });

    keydown(root, { key: 'ArrowDown' });
    expect(state.focusedCell.get()).toEqual({ row: 3, column: 'b' });
    nav.destroy();
  });

  it('ArrowLeft clamps at column 0', () => {
    const { state, actions, root, nav } = setup();
    actions.setFocusedCell({ row: 0, column: 'a' });
    keydown(root, { key: 'ArrowLeft' });
    expect(state.focusedCell.get()).toEqual({ row: 0, column: 'a' });
    nav.destroy();
  });

  // ---- Copy ----

  it('Ctrl+C logs why the selected rows could not be copied, and says that it failed', async () => {
    const state = createTableState();
    initializeColumnsFromSchema(state, schema);
    state.tableName.set('t');
    state.totalRows.set(100);
    state.selectedRows.set(new Set([2, 5]));
    const failure = new Error('Out of Memory Error');
    const bridge = { query: vi.fn().mockRejectedValue(failure) } as unknown as WorkerBridge;
    const root = document.createElement('div');
    document.body.appendChild(root);
    const announce = vi.fn();
    const nav = new KeyboardNavigator({
      rootElement: root,
      bodyScroll: document.createElement('div'),
      state,
      actions: new StateActions(state, bridge),
      getTableBody: () => makeStubBody(),
      getBridge: () => bridge,
      announce,
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    keydown(root, { key: 'c', ctrlKey: true });
    await vi.waitFor(() =>
      expect(logged).toHaveBeenCalledWith('Error copying the selected rows:', failure),
    );
    expect(announce.mock.calls).toEqual([['Copy failed']]);

    // Not for a table taken off the page meanwhile, as its worker may be gone.
    logged.mockClear();
    announce.mockClear();
    keydown(root, { key: 'c', ctrlKey: true });
    nav.destroy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(bridge.query).toHaveBeenCalledTimes(2);
    expect(logged).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  // ---- Home / End ----

  it('Home → first column, same row', () => {
    const { state, actions, root, nav } = setup();
    actions.setFocusedCell({ row: 5, column: 'c' });
    keydown(root, { key: 'Home' });
    expect(state.focusedCell.get()).toEqual({ row: 5, column: 'a' });
    nav.destroy();
  });

  it('End → last column, same row', () => {
    const { state, actions, root, nav } = setup();
    actions.setFocusedCell({ row: 5, column: 'a' });
    keydown(root, { key: 'End' });
    expect(state.focusedCell.get()).toEqual({ row: 5, column: 'c' });
    nav.destroy();
  });

  it('Ctrl+Home → row 0, first column', () => {
    const { state, actions, root, nav } = setup(50);
    actions.setFocusedCell({ row: 40, column: 'c' });
    keydown(root, { key: 'Home', ctrlKey: true });
    expect(state.focusedCell.get()).toEqual({ row: 0, column: 'a' });
    nav.destroy();
  });

  it('Ctrl+End → last row, last column', () => {
    const { state, root, nav } = setup(50);
    keydown(root, { key: 'End', ctrlKey: true });
    expect(state.focusedCell.get()).toEqual({ row: 49, column: 'c' });
    nav.destroy();
  });

  // ---- PageUp / PageDown ----

  it('PageDown moves by one viewport of rows', () => {
    const { state, actions, root, nav } = setup(100);
    actions.setFocusedCell({ row: 0, column: 'a' });
    keydown(root, { key: 'PageDown' });
    // makeStubBody has pageRows=10
    expect(state.focusedCell.get()).toEqual({ row: 10, column: 'a' });
    nav.destroy();
  });

  it('PageUp near the top of the data stops at row 0, not the header row', () => {
    // A page jump is a body-scrolling gesture. Overshooting into the sticky
    // header is a surprise; the header is one ArrowUp away.
    const { state, actions, root, nav } = setup(100);
    actions.setFocusedCell({ row: 3, column: 'b' });
    keydown(root, { key: 'PageUp' });
    expect(state.focusedCell.get()).toEqual({ row: 0, column: 'b' });
    nav.destroy();
  });

  it('PageUp on the header row leaves the cursor there', () => {
    // The floor cannot be a flat "body row 0" — from the header that would
    // move the cursor *down* into the data.
    const { state, actions, root, nav } = setup(100);
    actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
    keydown(root, { key: 'PageUp' });
    expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });
    nav.destroy();
  });

  it('PageUp with no rows at all stays on the header row', () => {
    const { state, actions, root, nav } = setup(0);
    actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
    keydown(root, { key: 'PageUp' });
    expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });
    nav.destroy();
  });

  // ---- Scroll-into-view (compressed mode) ----

  it('scrollFocusedCellIntoView compares against virtual scroll space, not physical', () => {
    // Above the height cap the physical scrollTop is compressed: comparing
    // row * rowHeight (virtual space) against it would wrongly re-scroll rows
    // that are already on screen. The navigator must read getVirtualScrollTop().
    const state = createTableState();
    state.schema.set(schema);
    initializeColumnsFromSchema(state, schema);
    state.totalRows.set(40_000);
    const actions = new StateActions(state, mockBridge);

    const root = document.createElement('div');
    root.setAttribute('tabindex', '0');
    document.body.appendChild(root);

    // One stable stub instance so the scrollToRow spy sees every call
    // (getTableBody: () => makeStubBody() would mint a fresh spy per call).
    const scrollToRow = vi.fn();
    const vs = {
      getViewportHeight: () => 320,
      getRowHeight: () => 32,
      getScrollTop: () => 5, // compressed physical position — must be ignored
      getVirtualScrollTop: () => 1_000_000, // rows 31,250–31,259 visible
      scrollToRow,
    };
    const body = { getVirtualScroller: () => vs } as unknown as TableBody;

    const nav = new KeyboardNavigator({
      rootElement: root,
      bodyScroll: document.createElement('div'),
      state,
      actions,
      getTableBody: () => body,
    });

    // Row 31,255 sits inside the virtual viewport → no scroll needed. (Under
    // the old physical read, rowTop 1,000,160 > 5 + 320 would force a scroll.)
    actions.setFocusedCell({ row: 31_254, column: 'a' });
    keydown(root, { key: 'ArrowDown' });
    expect(state.focusedCell.get()).toEqual({ row: 31_255, column: 'a' });
    expect(scrollToRow).not.toHaveBeenCalled();

    // Row 100 is far above the virtual viewport → scrolls with 'start'
    actions.setFocusedCell({ row: 101, column: 'a' });
    keydown(root, { key: 'ArrowUp' });
    expect(state.focusedCell.get()).toEqual({ row: 100, column: 'a' });
    expect(scrollToRow).toHaveBeenCalledWith(100, 'start');

    nav.destroy();
  });

  // ---- Tab is never intercepted (WCAG 2.1.2, issue #84) ----
  //
  // jsdom does not implement sequential focus navigation, so we cannot press
  // Tab and watch focus travel; the end-to-end walk is verified in a real
  // browser under tests/browser/. What jsdom *can* see is the two ways the
  // grid could break that walk: calling preventDefault() on Tab, and moving
  // DOM focus during a Tab keydown. The second is what reopened #84 — a
  // focus() call is as good as preventDefault(), because the browser then
  // starts sequential navigation from the element the grid just focused.

  describe('Tab', () => {
    it('does not preventDefault Tab or Shift+Tab, from the root or any descendant', () => {
      const { actions, root, nav } = setup();
      actions.setFocusedCell({ row: 0, column: 'c' });

      const headerCell = document.createElement('div');
      headerCell.setAttribute('role', 'columnheader');
      headerCell.setAttribute('tabindex', '-1');
      const headerButton = document.createElement('button');
      headerButton.setAttribute('tabindex', '-1');
      headerCell.appendChild(headerButton);
      root.appendChild(headerCell);

      for (const target of [root, headerCell, headerButton]) {
        for (const shiftKey of [false, true]) {
          const event = new KeyboardEvent('keydown', {
            key: 'Tab',
            shiftKey,
            bubbles: true,
            cancelable: true,
          });
          target.dispatchEvent(event);
          expect(event.defaultPrevented).toBe(false);
        }
      }

      nav.destroy();
    });

    it('leaves the cursor alone on Tab — it is the browser’s key, not the grid’s', () => {
      const { state, actions, root, nav } = setup();
      actions.setFocusedCell({ row: 0, column: 'c' });
      keydown(root, { key: 'Tab' });
      expect(state.focusedCell.get()).toEqual({ row: 0, column: 'c' });
      keydown(root, { key: 'Tab', shiftKey: true });
      expect(state.focusedCell.get()).toEqual({ row: 0, column: 'c' });
      nav.destroy();
    });

    it('does not move DOM focus out of a scroll container inside the grid', () => {
      // The exact regression: the dispatcher reclaimed the grid for every key
      // that passed the cursor-key gate, Tab included. Focus went
      // .dt-header-scroll → .dt-grid before the browser ran sequential
      // navigation, which then walked back into .dt-grid's first tabbable
      // descendant — .dt-header-scroll — and looped forever.
      const state = createTableState();
      state.schema.set(schema);
      initializeColumnsFromSchema(state, schema);
      state.totalRows.set(100);
      const actions = new StateActions(state, mockBridge);

      const root = document.createElement('div');
      document.body.appendChild(root);
      const grid = document.createElement('div');
      grid.setAttribute('tabindex', '0');
      root.appendChild(grid);
      const headerScroll = document.createElement('div');
      headerScroll.setAttribute('tabindex', '0');
      grid.appendChild(headerScroll);

      const nav = new KeyboardNavigator({
        rootElement: root,
        gridElement: grid,
        bodyScroll: headerScroll,
        state,
        actions,
        getTableBody: () => makeStubBody(),
      });

      actions.setFocusedCell({ row: 0, column: 'a' });
      headerScroll.focus();
      expect(document.activeElement).toBe(headerScroll);

      for (const shiftKey of [false, true]) {
        keydown(headerScroll, { key: 'Tab', shiftKey });
        expect(document.activeElement).toBe(headerScroll);
      }

      nav.destroy();
    });

    it('does not move DOM focus for any key the grid does not act on', () => {
      // Stated as a general rule rather than a Tab special case: a branch
      // that does not act must not touch focus, so every unhandled key is
      // correct by construction instead of by enumeration.
      const state = createTableState();
      state.schema.set(schema);
      initializeColumnsFromSchema(state, schema);
      state.totalRows.set(100);
      const actions = new StateActions(state, mockBridge);

      const root = document.createElement('div');
      document.body.appendChild(root);
      const grid = document.createElement('div');
      grid.setAttribute('tabindex', '0');
      root.appendChild(grid);
      const scroller = document.createElement('div');
      scroller.setAttribute('tabindex', '0');
      grid.appendChild(scroller);

      const nav = new KeyboardNavigator({
        rootElement: root,
        gridElement: grid,
        bodyScroll: scroller,
        state,
        actions,
        getTableBody: () => makeStubBody(),
      });

      actions.setFocusedCell({ row: 0, column: 'a' });

      for (const key of ['Tab', 'a', 'F5', 'Insert', 'Shift', 'Alt', 'ContextMenu']) {
        scroller.focus();
        keydown(scroller, { key });
        expect(document.activeElement, `"${key}" moved DOM focus`).toBe(scroller);
      }

      nav.destroy();
    });
  });

  // ---- Escape ----

  it('Escape clears focus', () => {
    const { state, actions, root, nav } = setup();
    actions.setFocusedCell({ row: 2, column: 'b' });
    keydown(root, { key: 'Escape' });
    expect(state.focusedCell.get()).toBeNull();
    nav.destroy();
  });

  // ---- Enter → row selection ----

  it('Enter on a focused cell toggles row selection', () => {
    const { state, actions, root, nav } = setup();
    actions.setFocusedCell({ row: 3, column: 'b' });

    keydown(root, { key: 'Enter' });
    expect(state.selectedRows.get().has(3)).toBe(true);

    keydown(root, { key: 'Enter' });
    expect(state.selectedRows.get().has(3)).toBe(false);

    nav.destroy();
  });

  it('Enter with no focused cell is a no-op', () => {
    const { state, root, nav } = setup();
    keydown(root, { key: 'Enter' });
    expect(state.selectedRows.get().size).toBe(0);
    nav.destroy();
  });

  // ---- Modal guard ----

  it('keystrokes are ignored while a ModalHost is open', () => {
    const { state, actions, root, nav } = setup();
    actions.setFocusedCell({ row: 5, column: 'a' });

    // Open a ModalHost-managed panel
    const panel = document.createElement('div');
    document.body.appendChild(panel);
    const host = new ModalHost();
    host.open({
      mode: 'panel',
      element: panel,
      trapFocus: false,
      restoreFocus: false,
    });

    keydown(root, { key: 'ArrowDown' });
    // focus should not move while modal is open
    expect(state.focusedCell.get()).toEqual({ row: 5, column: 'a' });

    host.close();
    host.destroy();
    nav.destroy();
  });

  // ---- destroy ----

  it('destroy detaches the keydown listener', () => {
    const { state, actions, root, nav } = setup();
    actions.setFocusedCell({ row: 0, column: 'a' });
    nav.destroy();
    keydown(root, { key: 'ArrowDown' });
    // Still at the original cell — listener is gone
    expect(state.focusedCell.get()).toEqual({ row: 0, column: 'a' });
  });

  // ---- Phase 8: undo/redo/copy shortcut wiring ----

  describe('Phase 8 — undo / redo / copy shortcuts', () => {
    it('Cmd/Ctrl+Z routes to actions.undo()', () => {
      const { actions, root, nav } = setup();
      const undo = vi.spyOn(actions, 'undo').mockResolvedValue(true);
      keydown(root, { key: 'z', ctrlKey: true });
      expect(undo).toHaveBeenCalledTimes(1);

      keydown(root, { key: 'z', metaKey: true });
      expect(undo).toHaveBeenCalledTimes(2);
      nav.destroy();
    });

    it('Cmd/Ctrl+Shift+Z routes to actions.redo()', () => {
      const { actions, root, nav } = setup();
      const redo = vi.spyOn(actions, 'redo').mockResolvedValue(true);
      keydown(root, { key: 'z', ctrlKey: true, shiftKey: true });
      expect(redo).toHaveBeenCalledTimes(1);

      keydown(root, { key: 'Z', metaKey: true, shiftKey: true });
      expect(redo).toHaveBeenCalledTimes(2);
      nav.destroy();
    });

    it('Ctrl+Y routes to actions.redo() (Windows convention)', () => {
      const { actions, root, nav } = setup();
      const redo = vi.spyOn(actions, 'redo').mockResolvedValue(true);
      keydown(root, { key: 'y', ctrlKey: true });
      expect(redo).toHaveBeenCalledTimes(1);
      nav.destroy();
    });

    it('Ctrl/Cmd+C is a no-op when no rows are selected', () => {
      const { state, root, nav } = setup();
      // No rows selected.
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        key: 'c',
        ctrlKey: true,
        cancelable: true,
      });
      root.dispatchEvent(event);
      expect(state.selectedRows.get().size).toBe(0);
      // Default not prevented when there's no selection — the browser
      // still receives the keystroke for native copy of the URL bar etc.
      expect(event.defaultPrevented).toBe(false);
      nav.destroy();
    });

    it('Ctrl/Cmd+C with selection prevents default and triggers copy path', () => {
      const { state, actions, root } = setup();
      const root2 = root;
      // Set up nav with a getBridge stub so the copy path runs.
      const bodyScroll = document.createElement('div');
      const getBridge = vi.fn(() => mockBridge);
      const nav = new KeyboardNavigator({
        rootElement: root2,
        bodyScroll,
        state,
        actions,
        getTableBody: () => makeStubBody(),
        getBridge,
      });

      state.selectedRows.set(new Set([0, 1, 2]));
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        key: 'c',
        ctrlKey: true,
        cancelable: true,
      });
      root2.dispatchEvent(event);

      // Default IS prevented when there's a selection — async copy fired.
      expect(event.defaultPrevented).toBe(true);
      expect(getBridge).toHaveBeenCalled();
      nav.destroy();
    });

    describe('Ctrl/Cmd+C with text selected on the page', () => {
      /** Select the text of `el`, press the copy key, and say whether the rows are copied. */
      function copiesRowsWith(select: (root: HTMLElement) => void): boolean {
        const { state, actions, root, nav: plain } = setup();
        plain.destroy();
        const getBridge = vi.fn(() => mockBridge);
        const nav = new KeyboardNavigator({
          rootElement: root,
          bodyScroll: document.createElement('div'),
          state,
          actions,
          getTableBody: () => makeStubBody(),
          getBridge,
        });
        state.selectedRows.set(new Set([0]));
        select(root);
        const event = new KeyboardEvent('keydown', {
          bubbles: true,
          key: 'c',
          ctrlKey: true,
          cancelable: true,
        });
        root.dispatchEvent(event);
        nav.destroy();
        document.getSelection()!.removeAllRanges();
        expect(getBridge).toHaveBeenCalledTimes(event.defaultPrevented ? 1 : 0);
        return event.defaultPrevented;
      }

      /** An element with `text`, whose text is then selected. */
      function selectNew(parent: Element, text: string): void {
        const el = parent.appendChild(document.createElement('p'));
        el.textContent = text;
        document.getSelection()!.selectAllChildren(el);
        expect(document.getSelection()!.toString()).toBe(text);
      }

      it('leaves it to the browser when the text is in the table', () => {
        expect(copiesRowsWith((root) => selectNew(root, 'price'))).toBe(false);
      });

      it('leaves it to the browser when the text runs through the table', () => {
        const page = document.createElement('main');
        document.body.append(page);
        const copiesRows = copiesRowsWith((root) => {
          page.append('Before ', root, ' and after');
          document.getSelection()!.selectAllChildren(page);
        });
        page.remove();
        expect(copiesRows).toBe(false);
      });

      it('copies the rows when the text is elsewhere on the page', () => {
        const page = document.createElement('main');
        document.body.append(page);
        const copiesRows = copiesRowsWith(() => selectNew(page, 'Quarterly'));
        page.remove();
        expect(copiesRows).toBe(true);
      });

      it('copies the rows when white space is all that is selected', () => {
        expect(copiesRowsWith((root) => selectNew(root, '\n'))).toBe(true);
      });
    });

    it('Ctrl/Cmd+C leaves the browser its copy when no selected row is in the view', () => {
      const { state, actions, root, nav: plain } = setup();
      plain.destroy();
      const getBridge = vi.fn(() => mockBridge);
      const nav = new KeyboardNavigator({
        rootElement: root,
        bodyScroll: document.createElement('div'),
        state,
        actions,
        getTableBody: () => makeStubBody(),
        getBridge,
      });

      // Rows 50–60 selected, then a filter down to 10 rows.
      state.selectedRows.set(new Set(Array.from({ length: 11 }, (_, i) => 50 + i)));
      actions.addFilter({ column: 'a', type: 'range', min: 0, max: 9 });
      state.filteredRows.set(10);
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        key: 'c',
        ctrlKey: true,
        cancelable: true,
      });
      root.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      expect(getBridge).not.toHaveBeenCalled();

      // One of them back in the view: copied as before.
      state.filteredRows.set(51);
      const again = new KeyboardEvent('keydown', {
        bubbles: true,
        key: 'c',
        ctrlKey: true,
        cancelable: true,
      });
      root.dispatchEvent(again);
      expect(again.defaultPrevented).toBe(true);
      expect(getBridge).toHaveBeenCalled();
      nav.destroy();
    });

    it('native browser undo (Cmd+Z) inside a child input is NOT hijacked', () => {
      const { actions, root, nav } = setup();
      const undo = vi.spyOn(actions, 'undo').mockResolvedValue(true);

      // A modal-hosted input — the modal-open guard short-circuits.
      const modal = document.createElement('div');
      modal.setAttribute('role', 'dialog');
      const input = document.createElement('input');
      modal.appendChild(input);
      document.body.appendChild(modal);
      input.focus();

      keydown(root, { key: 'z', ctrlKey: true });
      // Document-active-element is inside the dialog → grid yields.
      expect(undo).not.toHaveBeenCalled();
      nav.destroy();
    });

    it('answers its keys inside the page’s own role="dialog"', () => {
      const { state, actions, root, nav } = setup();
      const undo = vi.spyOn(actions, 'undo').mockResolvedValue(true);
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
      dialog.appendChild(root);
      root.focus();

      keydown(root, { key: 'ArrowDown' });
      expect(state.focusedCell.get()).toEqual({ row: 1, column: 'a' });
      keydown(root, { key: 'z', ctrlKey: true });
      expect(undo).toHaveBeenCalledOnce();

      // A dialog the page put inside the table still owns its keys.
      const inner = document.createElement('div');
      inner.setAttribute('role', 'dialog');
      const input = document.createElement('input');
      inner.appendChild(input);
      root.appendChild(inner);
      input.focus();
      keydown(input, { key: 'ArrowDown' });
      keydown(input, { key: 'z', ctrlKey: true });
      expect(state.focusedCell.get()).toEqual({ row: 1, column: 'a' });
      expect(undo).toHaveBeenCalledOnce();
      nav.destroy();
    });
  });

  // ---- Focus ownership ----

  describe('focus ownership', () => {
    /**
     * Mirrors the real shape: a root that hosts chrome OUTSIDE the grid (the
     * filter bar, the hidden-columns gutter) alongside the grid itself. The
     * keydown listener is on the root, so both bubble to it.
     */
    function setupWithChrome() {
      const state = createTableState();
      state.schema.set(schema);
      initializeColumnsFromSchema(state, schema);
      state.totalRows.set(100);
      const actions = new StateActions(state, mockBridge);

      const root = document.createElement('div');
      document.body.appendChild(root);
      const chromeButton = document.createElement('button');
      root.appendChild(chromeButton);
      const grid = document.createElement('div');
      grid.setAttribute('tabindex', '0');
      root.appendChild(grid);
      const bodyScroll = document.createElement('div');
      bodyScroll.setAttribute('tabindex', '0');
      grid.appendChild(bodyScroll);
      const cell = document.createElement('div');
      cell.setAttribute('tabindex', '-1');
      bodyScroll.appendChild(cell);

      const nav = new KeyboardNavigator({
        rootElement: root,
        gridElement: grid,
        bodyScroll,
        state,
        actions,
        getTableBody: () => makeStubBody(),
      });
      return { state, actions, root, grid, bodyScroll, cell, chromeButton, nav };
    }

    it('does not steal Enter or Space from chrome outside the grid', () => {
      const { state, actions, chromeButton, nav } = setupWithChrome();
      const toggleSort = vi.spyOn(actions, 'toggleSort');
      // Header cursor active — this is what made the branch fire everywhere.
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      chromeButton.focus();

      for (const key of [' ', 'Enter']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        chromeButton.dispatchEvent(event);
        // Space on "Clear all filters" must clear filters, not sort a column.
        expect(event.defaultPrevented).toBe(false);
      }
      expect(toggleSort).not.toHaveBeenCalled();
      expect(state.selectedRows.get().size).toBe(0);

      nav.destroy();
    });

    it('leaves chrome outside the grid its keys in a shadow root too', () => {
      const { state, actions, root, grid, cell, chromeButton, nav } = setupWithChrome();
      const shadow = intoShadowRoot(root);
      actions.setFocusedCell({ row: 5, column: 'b' });
      chromeButton.focus();
      for (const key of ['Enter', 'ArrowDown']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        chromeButton.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
      expect(state.focusedCell.get()).toEqual({ row: 5, column: 'b' });
      expect(state.selectedRows.get().size).toBe(0);

      // A click parks focus on a cell; the first cursor key takes it to the grid.
      cell.focus();
      keydown(cell, { key: 'ArrowDown' });
      expect(shadow.activeElement).toBe(grid);

      nav.destroy();
    });

    it('does not move the cursor from arrows pressed on chrome outside the grid', () => {
      const { state, actions, chromeButton, nav } = setupWithChrome();
      actions.setFocusedCell({ row: 5, column: 'b' });
      chromeButton.focus();

      keydown(chromeButton, { key: 'ArrowDown' });
      expect(state.focusedCell.get()).toEqual({ row: 5, column: 'b' });

      nav.destroy();
    });

    it('still handles undo/redo/copy from chrome outside the grid', () => {
      const { actions, chromeButton, nav } = setupWithChrome();
      const undo = vi.spyOn(actions, 'undo').mockResolvedValue(true);
      chromeButton.focus();

      keydown(chromeButton, { key: 'z', ctrlKey: true });
      expect(undo).toHaveBeenCalledTimes(1);

      nav.destroy();
    });

    it('reclaims focus onto the grid on the first cursor key after a click', () => {
      const { state, actions, grid, cell, nav } = setupWithChrome();
      actions.setFocusedCell({ row: 5, column: 'b' });

      // A click parks focus on the cell it hit. Focus is only reclaimed when
      // the user starts driving the cursor, so pointer interactions (and the
      // popovers they open on focusin/focusout) are left alone.
      cell.focus();
      expect(document.activeElement).toBe(cell);

      keydown(cell, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(grid);
      expect(state.focusedCell.get()).toEqual({ row: 6, column: 'b' });

      nav.destroy();
    });

    it('reclaims focus from a scroll container too, rather than going inert', () => {
      const { state, actions, grid, bodyScroll, nav } = setupWithChrome();
      actions.setFocusedCell({ row: 5, column: 'b' });
      bodyScroll.focus();

      // The scroll containers are tab stops so `scrollable-region-focusable`
      // passes; landing on one must not leave the keyboard dead.
      keydown(bodyScroll, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(grid);
      expect(state.focusedCell.get()).toEqual({ row: 6, column: 'b' });

      nav.destroy();
    });
  });

  // ---- Header row cursor, F2 controls mode ----

  describe('header row + controls mode', () => {
    function setupWithHeaders(rows = 100, columns: ColumnSchema[] = schema) {
      const state = createTableState();
      state.schema.set(columns);
      initializeColumnsFromSchema(state, columns);
      state.totalRows.set(rows);
      const actions = new StateActions(state, mockBridge);

      const root = document.createElement('div');
      document.body.appendChild(root);
      const grid = document.createElement('div');
      grid.setAttribute('tabindex', '0');
      root.appendChild(grid);
      const bodyScroll = document.createElement('div');

      const headers = columns.map(
        (col, i) => new ColumnHeader(col, state, actions, { cellId: `dt-t1-colheader-${i}` }),
      );
      for (const h of headers) grid.appendChild(h.getElement());

      const announce = vi.fn();
      const nav = new KeyboardNavigator({
        rootElement: root,
        gridElement: grid,
        bodyScroll,
        state,
        actions,
        getTableBody: () => makeStubBody(),
        getColumnHeaders: () => headers,
        announce,
      });

      const cleanup = (): void => {
        nav.destroy();
        for (const h of headers) h.destroy();
      };

      return { state, actions, root, grid, headers, nav, announce, cleanup };
    }

    it('ArrowUp from body row 0 lands on the header row', () => {
      const { state, actions, root, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: 0, column: 'b' });
      keydown(root, { key: 'ArrowUp' });
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });
      cleanup();
    });

    it('ArrowDown from the header row enters the body at the same column', () => {
      const { state, actions, root, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'ArrowDown' });
      expect(state.focusedCell.get()).toEqual({ row: 0, column: 'b' });
      cleanup();
    });

    it('ArrowUp on the header row stays on the header row', () => {
      const { state, actions, root, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'ArrowUp' });
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });
      cleanup();
    });

    it('Left/Right move between column headers; Home/End jump to the ends', () => {
      const { state, actions, root, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'a' });

      keydown(root, { key: 'ArrowRight' });
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });

      keydown(root, { key: 'End' });
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'c' });

      keydown(root, { key: 'Home' });
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'a' });

      cleanup();
    });

    it('with zero rows the cursor can only occupy the header row', () => {
      const { state, root, cleanup } = setupWithHeaders(0);
      keydown(root, { key: 'ArrowDown' });
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'a' });
      cleanup();
    });

    it('Enter on a header cursor toggles sort; Shift+Enter adds to multi-sort', () => {
      const { actions, root, cleanup } = setupWithHeaders();
      const toggleSort = vi.spyOn(actions, 'toggleSort');
      const addToSort = vi.spyOn(actions, 'addToSort');
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });

      keydown(root, { key: 'Enter' });
      expect(toggleSort).toHaveBeenCalledWith('b');

      keydown(root, { key: ' ', shiftKey: true });
      expect(addToSort).toHaveBeenCalledWith('b');

      cleanup();
    });

    it('Enter on a header cursor does not toggle row selection', () => {
      const { state, actions, root, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'Enter' });
      expect(state.selectedRows.get().size).toBe(0);
      cleanup();
    });

    it('F2 moves real focus to the header cell’s first control', () => {
      const { actions, root, headers, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });

      keydown(root, { key: 'F2' });

      const controls = headers[1]!.getControls();
      expect(controls.length).toBeGreaterThan(1);
      expect(document.activeElement).toBe(controls[0]);
      cleanup();
    });

    it('controls mode works in a shadow root', () => {
      const { state, actions, root, grid, headers, cleanup } = setupWithHeaders();
      const shadow = intoShadowRoot(root);
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      grid.focus();
      keydown(grid, { key: 'F2' });
      const controls = headers[1]!.getControls();
      expect(shadow.activeElement).toBe(controls[0]);

      keydown(controls[0]!, { key: 'ArrowRight' });
      expect(shadow.activeElement).toBe(controls[1]);
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });

      // The browser presses the button; the grid must not sort instead.
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      controls[1]!.dispatchEvent(enter);
      expect(enter.defaultPrevented).toBe(false);
      expect(state.sortColumns.get()).toEqual([]);

      keydown(controls[1]!, { key: 'Escape' });
      expect(shadow.activeElement).toBe(grid);
      cleanup();
    });

    it('F2 is a no-op in the body — body cells have no controls', () => {
      const { actions, root, grid, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: 3, column: 'b' });
      grid.focus();
      keydown(root, { key: 'F2' });
      expect(document.activeElement).toBe(grid);
      cleanup();
    });

    it('Left/Right cycle the header’s controls in controls mode, wrapping', () => {
      const { actions, root, headers, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'F2' });

      const controls = headers[1]!.getControls();
      keydown(document.activeElement!, { key: 'ArrowRight' });
      expect(document.activeElement).toBe(controls[1]);

      // Wrap backwards past the start.
      keydown(document.activeElement!, { key: 'ArrowLeft' });
      keydown(document.activeElement!, { key: 'ArrowLeft' });
      expect(document.activeElement).toBe(controls[controls.length - 1]);

      cleanup();
    });

    it('arrows in controls mode do not move the grid cursor', () => {
      const { state, actions, root, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'F2' });

      keydown(document.activeElement!, { key: 'ArrowRight' });
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });

      cleanup();
    });

    it('Escape leaves controls mode and returns focus to the grid', () => {
      const { state, actions, root, grid, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'F2' });
      expect(document.activeElement).not.toBe(grid);

      keydown(document.activeElement!, { key: 'Escape' });
      expect(document.activeElement).toBe(grid);
      // The cursor survives — Escape exits the mode, it does not clear focus.
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });

      cleanup();
    });

    it('Tab is not intercepted in controls mode', () => {
      const { actions, root, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'F2' });

      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);

      cleanup();
    });

    it('Up/Down leave controls mode and move the cursor', () => {
      const { state, actions, root, grid, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'F2' });

      // Without this the key falls through to the browser and scrolls the
      // nearest scrollable ancestor out from under the user.
      keydown(document.activeElement!, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(grid);
      expect(state.focusedCell.get()).toEqual({ row: 0, column: 'b' });

      cleanup();
    });

    it('undo still works in controls mode', () => {
      const { actions, root, cleanup } = setupWithHeaders();
      const undo = vi.spyOn(actions, 'undo').mockResolvedValue(true);
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'F2' });

      keydown(document.activeElement!, { key: 'z', ctrlKey: true });
      expect(undo).toHaveBeenCalledTimes(1);

      cleanup();
    });

    it('controls mode drops itself when focus leaves the header', () => {
      const { state, actions, root, grid, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      keydown(root, { key: 'F2' });

      // Simulate a Tab out of the grid.
      grid.focus();
      keydown(root, { key: 'ArrowRight' });
      expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'c' });

      cleanup();
    });

    // ---- Click-focus and F2 are the same state ----
    //
    // Controls mode is derived from document.activeElement rather than stored,
    // so a control that got focus from a click behaves exactly like one
    // reached with F2. Storing the mode is what let these three diverge.

    it('Space on a click-focused control does not sort the cursor’s column', () => {
      const { actions, headers, cleanup } = setupWithHeaders();
      const toggleSort = vi.spyOn(actions, 'toggleSort');

      // Cursor sits on 'b'…
      actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
      // …while a click has left real focus on a control of 'a'.
      const control = headers[0]!.getControls()[0]!;
      control.focus();

      keydown(control, { key: ' ' });

      expect(toggleSort).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(control);
      cleanup();
    });

    it('Enter on a click-focused control does not toggle row selection', () => {
      const { state, actions, headers, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: 4, column: 'b' });
      const control = headers[0]!.getControls()[0]!;
      control.focus();

      keydown(control, { key: 'Enter' });

      expect(state.selectedRows.get().size).toBe(0);
      expect(document.activeElement).toBe(control);
      cleanup();
    });

    it('Ctrl+Z from a control runs undo and leaves focus on the button', () => {
      // Falling through to the grid handler is what used to drop the user out
      // of controls mode on every undo — contradicting the intent of keeping
      // the shortcut table-wide in the first place.
      const { actions, headers, cleanup } = setupWithHeaders();
      const undo = vi.spyOn(actions, 'undo').mockResolvedValue(true);
      const control = headers[0]!.getControls()[0]!;
      control.focus();

      keydown(control, { key: 'z', ctrlKey: true });

      expect(undo).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(control);
      cleanup();
    });

    it('Escape from a click-focused control returns focus to the grid', () => {
      const { headers, grid, cleanup } = setupWithHeaders();
      const control = headers[0]!.getControls()[0]!;
      control.focus();

      keydown(control, { key: 'Escape' });

      expect(document.activeElement).toBe(grid);
      cleanup();
    });

    it('Escape still clears the cursor from chrome outside the grid', () => {
      // Escape is a "get me out of here" gesture and was table-wide before
      // the grid restructure. Gating it behind the cursor-key check silently
      // stopped it working from the filter bar and the hidden-columns gutter.
      const { state, actions, root, cleanup } = setupWithHeaders();
      actions.setFocusedCell({ row: 2, column: 'b' });

      const filterBar = document.createElement('div');
      const button = document.createElement('button');
      filterBar.appendChild(button);
      root.appendChild(filterBar);
      button.focus();

      keydown(button, { key: 'Escape' });

      expect(state.focusedCell.get()).toBeNull();
      cleanup();
    });

    // ---- Column layout mode (Shift+F2) ----
    //
    // Issue #87. Resize and reorder are the two per-column operations with no
    // focus stop, on purpose: a stop whose Enter does nothing is worse than no
    // stop. They live behind a modal gesture on the header cursor instead,
    // which costs no tab stop and makes nothing focusable.

    const a11y = defaultStrings.a11y;

    /** Enter layout mode with the cursor parked on `column`. */
    function enterLayout(
      harness: ReturnType<typeof setupWithHeaders>,
      column = 'b',
    ): ReturnType<typeof setupWithHeaders> {
      harness.actions.setFocusedCell({ row: HEADER_ROW_INDEX, column });
      keydown(harness.root, { key: 'F2', shiftKey: true });
      harness.announce.mockClear();
      return harness;
    }

    describe('column layout mode', () => {
      it('Shift+F2 on a header enters the mode and announces the key map', () => {
        const { actions, root, headers, announce, cleanup } = setupWithHeaders();
        actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });

        const event = new KeyboardEvent('keydown', {
          key: 'F2',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        });
        root.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(announce).toHaveBeenCalledWith(a11y.columnLayoutModeEntered('b'));
        expect(headers[1]!.getElement().classList.contains('dt-col-header--layout')).toBe(true);
        // …and only on the cursor's column.
        expect(headers[0]!.getElement().classList.contains('dt-col-header--layout')).toBe(false);
        cleanup();
      });

      it('Shift+F2 moves no DOM focus — the mode adds no focus stop', () => {
        // The whole point of a modal gesture over two more focus stops: real
        // focus never leaves `.dt-grid`, so the tab-stop census cannot move
        // and the resize separator never becomes a widget ARIA would then
        // require aria-valuenow/min/max on.
        const harness = setupWithHeaders();
        harness.grid.focus();
        enterLayout(harness);
        expect(document.activeElement).toBe(harness.grid);
        harness.cleanup();
      });

      it('bare F2 still enters controls mode', () => {
        const { actions, root, headers, cleanup } = setupWithHeaders();
        actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
        keydown(root, { key: 'F2' });
        expect(document.activeElement).toBe(headers[1]!.getControls()[0]);
        cleanup();
      });

      it('Left / Right resize by one step and announce the new width', () => {
        const { state, root, announce, cleanup } = enterLayout(setupWithHeaders());

        keydown(root, { key: 'ArrowRight' });
        expect(state.columnWidths.get().get('b')).toBe(166);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnWidthAnnouncement('b', 166));

        keydown(root, { key: 'ArrowLeft' });
        keydown(root, { key: 'ArrowLeft' });
        expect(state.columnWidths.get().get('b')).toBe(134);

        cleanup();
      });

      it('resize clamps at the minimum and says so', () => {
        const { state, root, announce, cleanup } = enterLayout(setupWithHeaders());
        // 150 → 50 is under 7 steps; 10 proves it stops rather than wrapping.
        for (let i = 0; i < 10; i++) keydown(root, { key: 'ArrowLeft' });
        expect(state.columnWidths.get().get('b')).toBe(50);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnWidthAtMinimum('b', 50));
        cleanup();
      });

      it('resize clamps at the maximum and says so', () => {
        const { state, root, announce, cleanup } = enterLayout(setupWithHeaders());
        for (let i = 0; i < 30; i++) keydown(root, { key: 'ArrowRight' });
        expect(state.columnWidths.get().get('b')).toBe(500);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnWidthAtMaximum('b', 500));
        cleanup();
      });

      it('Home / End jump to the width bounds', () => {
        const { state, root, announce, cleanup } = enterLayout(setupWithHeaders());

        keydown(root, { key: 'End' });
        expect(state.columnWidths.get().get('b')).toBe(500);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnWidthAtMaximum('b', 500));

        keydown(root, { key: 'Home' });
        expect(state.columnWidths.get().get('b')).toBe(50);

        cleanup();
      });

      it('Home / End do not move the cursor while the mode is open', () => {
        const { state, root, cleanup } = enterLayout(setupWithHeaders());
        keydown(root, { key: 'Home' });
        expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });
        cleanup();
      });

      it('Backspace resets the width to the default', () => {
        const { state, root, announce, cleanup } = enterLayout(setupWithHeaders());
        keydown(root, { key: 'End' });
        expect(state.columnWidths.get().has('b')).toBe(true);

        keydown(root, { key: 'Backspace' });
        // Reset means "no stored width", not "150 written down" — the same
        // thing double-clicking the resize handle does.
        expect(state.columnWidths.get().has('b')).toBe(false);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnWidthAnnouncement('b', 150));
        cleanup();
      });

      /** The schema with `b` a list column: 168 px until it is sized. */
      const withNestedB = (): ColumnSchema[] =>
        schema.map((c) =>
          c.name === 'b' ? { ...c, type: 'nested', originalType: 'VARCHAR[]' } : c,
        );

      it('Left / Right step a nested column from its 168 px default', () => {
        const { state, root, announce, cleanup } = enterLayout(
          setupWithHeaders(100, withNestedB()),
        );

        keydown(root, { key: 'ArrowLeft' });
        // 168 − 16. A step from 150 would take the 168 px column to 134 at once.
        expect(state.columnWidths.get().get('b')).toBe(152);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnWidthAnnouncement('b', 152));

        keydown(root, { key: 'ArrowRight' });
        keydown(root, { key: 'ArrowRight' });
        expect(state.columnWidths.get().get('b')).toBe(184);
        cleanup();
      });

      it('Backspace resets a nested column to its own 168 px default', () => {
        const { state, root, announce, cleanup } = enterLayout(
          setupWithHeaders(100, withNestedB()),
        );
        keydown(root, { key: 'End' });

        keydown(root, { key: 'Backspace' });

        expect(state.columnWidths.get().has('b')).toBe(false);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnWidthAnnouncement('b', 168));
        cleanup();
      });

      it('Shift+Right moves the column one position and announces where it landed', () => {
        const { state, root, announce, cleanup } = enterLayout(setupWithHeaders(), 'a');

        keydown(root, { key: 'ArrowRight', shiftKey: true });

        expect(state.visibleColumns.get()).toEqual(['b', 'a', 'c']);
        expect(state.columnOrder.get()).toEqual(['b', 'a', 'c']);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnMovedAnnouncement('a', 2, 3));
        // The cursor rides with the column, not with the position.
        expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'a' });
        cleanup();
      });

      it('Shift+Left at the first position is a no-op', () => {
        const { state, root, cleanup } = enterLayout(setupWithHeaders(), 'a');
        keydown(root, { key: 'ArrowLeft', shiftKey: true });
        expect(state.visibleColumns.get()).toEqual(['a', 'b', 'c']);
        cleanup();
      });

      it('Shift+End / Shift+Home move to the last and first positions', () => {
        const { state, root, cleanup } = enterLayout(setupWithHeaders(), 'a');

        keydown(root, { key: 'End', shiftKey: true });
        expect(state.visibleColumns.get()).toEqual(['b', 'c', 'a']);

        keydown(root, { key: 'Home', shiftKey: true });
        expect(state.visibleColumns.get()).toEqual(['a', 'b', 'c']);

        cleanup();
      });

      it('a pinned column refuses to move, the way the mouse path does', () => {
        const harness = setupWithHeaders();
        // Pinning moves the column to the head of the order as a side effect.
        harness.actions.toggleColumnPin('b');
        expect(harness.state.visibleColumns.get()).toEqual(['b', 'a', 'c']);

        const { state, root, announce, cleanup } = enterLayout(harness, 'b');
        keydown(root, { key: 'ArrowRight', shiftKey: true });

        expect(state.visibleColumns.get()).toEqual(['b', 'a', 'c']);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnMoveBlockedPinned('b'));
        cleanup();
      });

      it('an unpinned column cannot be moved into the pinned block', () => {
        const harness = setupWithHeaders();
        harness.actions.toggleColumnPin('a');
        expect(harness.state.pinnedColumns.get()).toEqual(['a']);

        const { state, root, cleanup } = enterLayout(harness, 'b');
        keydown(root, { key: 'Home', shiftKey: true });

        // Every sticky `left` offset assumes the pinned columns lead.
        expect(state.visibleColumns.get()).toEqual(['a', 'b', 'c']);
        cleanup();
      });

      it('Escape restores the entry width AND the entry position', () => {
        const { state, root, announce, cleanup } = enterLayout(setupWithHeaders(), 'a');

        keydown(root, { key: 'ArrowRight' });
        keydown(root, { key: 'ArrowRight', shiftKey: true });
        expect(state.columnWidths.get().get('a')).toBe(166);
        expect(state.visibleColumns.get()).toEqual(['b', 'a', 'c']);

        keydown(root, { key: 'Escape' });

        expect(state.columnWidths.get().has('a')).toBe(false);
        expect(state.visibleColumns.get()).toEqual(['a', 'b', 'c']);
        expect(state.columnOrder.get()).toEqual(['a', 'b', 'c']);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnLayoutCancelled('a'));
        cleanup();
      });

      it('Escape ends the mode without clearing the cursor', () => {
        const { state, root, headers, cleanup } = enterLayout(setupWithHeaders());
        keydown(root, { key: 'Escape' });

        expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'b' });
        expect(headers[1]!.getElement().classList.contains('dt-col-header--layout')).toBe(false);

        // …and the next Escape gets through to the cursor.
        keydown(root, { key: 'Escape' });
        expect(state.focusedCell.get()).toBeNull();
        cleanup();
      });

      it('Enter commits and leaves the mode', () => {
        const { state, root, headers, announce, cleanup } = enterLayout(setupWithHeaders());

        keydown(root, { key: 'ArrowRight' });
        keydown(root, { key: 'Enter' });

        expect(state.columnWidths.get().get('b')).toBe(166);
        expect(announce).toHaveBeenLastCalledWith(a11y.columnLayoutCommitted('b'));
        expect(headers[1]!.getElement().classList.contains('dt-col-header--layout')).toBe(false);

        // Out of the mode, Left is a cursor key again.
        keydown(root, { key: 'ArrowLeft' });
        expect(state.focusedCell.get()).toEqual({ row: HEADER_ROW_INDEX, column: 'a' });
        cleanup();
      });

      it('Shift+F2 again toggles the mode off', () => {
        const { root, headers, announce, cleanup } = enterLayout(setupWithHeaders());
        keydown(root, { key: 'F2', shiftKey: true });
        expect(announce).toHaveBeenLastCalledWith(a11y.columnLayoutCommitted('b'));
        expect(headers[1]!.getElement().classList.contains('dt-col-header--layout')).toBe(false);
        cleanup();
      });

      it('Tab is never intercepted', () => {
        const { root, cleanup } = enterLayout(setupWithHeaders());
        const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        root.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
        cleanup();
      });

      it('an unhandled key changes nothing and moves no focus', () => {
        const { state, root, grid, cleanup } = enterLayout(setupWithHeaders());
        const before = state.columnWidths.get();

        const event = new KeyboardEvent('keydown', { key: 'q', bubbles: true, cancelable: true });
        root.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        expect(state.columnWidths.get()).toBe(before);
        expect(state.visibleColumns.get()).toEqual(['a', 'b', 'c']);
        expect(document.activeElement).not.toBe(grid);
        cleanup();
      });

      it('Ctrl+Z still reaches undo from inside the mode', () => {
        const harness = enterLayout(setupWithHeaders());
        const undo = vi.spyOn(harness.actions, 'undo').mockResolvedValue(true);
        keydown(harness.root, { key: 'z', ctrlKey: true });
        expect(undo).toHaveBeenCalledTimes(1);
        harness.cleanup();
      });

      it('moving the cursor off the column commits the gesture', () => {
        const { state, root, headers, announce, cleanup } = enterLayout(setupWithHeaders());

        keydown(root, { key: 'ArrowDown' });

        expect(state.focusedCell.get()).toEqual({ row: 0, column: 'b' });
        expect(announce).toHaveBeenLastCalledWith(a11y.columnLayoutCommitted('b'));
        expect(headers[1]!.getElement().classList.contains('dt-col-header--layout')).toBe(false);

        // The width keys are inert again.
        keydown(root, { key: 'Home' });
        expect(state.columnWidths.get().has('b')).toBe(false);
        cleanup();
      });

      it('hiding the column out from under an open gesture drops the mode', () => {
        const { state, actions, root, cleanup } = enterLayout(setupWithHeaders());
        actions.hideColumn('b');

        keydown(root, { key: 'ArrowRight' });

        // The cursor's column is gone, so the arrow key is a plain cursor move.
        expect(state.columnWidths.get().has('b')).toBe(false);
        cleanup();
      });
    });
  });
});

describe('KeyboardNavigator — keys that act on the cursor bring it into view', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    __resetModalHostForTests();
  });

  /**
   * Three 150px columns in a 200px viewport: column `c` spans 300–450, so a
   * scroll of 250 puts it wholly in view at the right edge.
   */
  function setup() {
    const state = createTableState();
    state.schema.set(schema);
    initializeColumnsFromSchema(state, schema);
    state.totalRows.set(100);
    const actions = new StateActions(state, mockBridge);

    const root = document.createElement('div');
    document.body.appendChild(root);
    const grid = document.createElement('div');
    grid.setAttribute('tabindex', '0');
    root.appendChild(grid);
    const bodyScroll = document.createElement('div');
    Object.defineProperty(bodyScroll, 'clientWidth', { configurable: true, value: 200 });

    let headers: ColumnHeader[] = [];
    const renderHeaders = (): void => {
      for (const h of headers) h.destroy();
      headers = state.visibleColumns.get().map(
        (name, i) =>
          new ColumnHeader(
            schema.find((c) => c.name === name)!,
            state,
            actions,
            {
              cellId: `dt-t1-colheader-${i}`,
            },
          ),
      );
      for (const h of headers) grid.appendChild(h.getElement());
    };
    renderHeaders();
    // As TableContainer does: a new column order rebuilds the header row.
    const unsubscribe = state.visibleColumns.subscribe(renderHeaders);

    const body = makeStubBody();
    const nav = new KeyboardNavigator({
      rootElement: root,
      gridElement: grid,
      bodyScroll,
      state,
      actions,
      getTableBody: () => body,
      getColumnHeaders: () => headers,
    });
    grid.focus();

    const cleanup = (): void => {
      unsubscribe();
      nav.destroy();
      for (const h of headers) h.destroy();
    };
    return { state, root, grid, bodyScroll, body, getHeaders: () => headers, cleanup };
  }

  const twoFrames = (): Promise<void> =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

  it.each([
    ['F2', {}],
    ['Shift+F2', { shiftKey: true }],
  ] as const)('%s on a header scrolled out of view', (_label, modifiers) => {
    const { state, root, bodyScroll, cleanup } = setup();
    state.focusedCell.set({ row: HEADER_ROW_INDEX, column: 'c' });

    keydown(root, { key: 'F2', ...modifiers });

    expect(bodyScroll.scrollLeft).toBe(250);
    cleanup();
  });

  it('F2 that had to scroll focuses the control once the scroll has passed', async () => {
    const { state, root, grid, bodyScroll, getHeaders, cleanup } = setup();
    state.focusedCell.set({ row: HEADER_ROW_INDEX, column: 'c' });

    keydown(root, { key: 'F2' });
    expect(bodyScroll.scrollLeft).toBe(250);
    // Not yet: the scroll's events, which close a popover the control
    // opens on focus, are still to come.
    expect(document.activeElement).toBe(grid);
    await twoFrames();
    expect(document.activeElement).toBe(getHeaders()[2]!.getControls()[0]);
    cleanup();
  });

  it('Enter on a header scrolled out of view, and on a body cell out of view', () => {
    const { state, root, bodyScroll, body, cleanup } = setup();
    state.focusedCell.set({ row: HEADER_ROW_INDEX, column: 'c' });
    keydown(root, { key: 'Enter' });
    expect(state.sortColumns.get()).toEqual([{ column: 'c', direction: 'asc' }]);
    expect(bodyScroll.scrollLeft).toBe(250);

    // Ten rows fit; row 50 is well below them.
    bodyScroll.scrollLeft = 0;
    state.focusedCell.set({ row: 50, column: 'c' });
    keydown(root, { key: 'Enter' });
    expect(state.selectedRows.get().has(50)).toBe(true);
    expect(bodyScroll.scrollLeft).toBe(250);
    expect(body.getVirtualScroller().scrollToRow).toHaveBeenCalledWith(50, 'end');
    cleanup();
  });

  it('a column wider than the view shows its start, and stays put once it fills the view', () => {
    const { state, root, bodyScroll, cleanup } = setup();
    state.columnWidths.set(new Map([['b', 500]]));
    state.focusedCell.set({ row: HEADER_ROW_INDEX, column: 'b' });

    keydown(root, { key: 'Enter' });
    expect(bodyScroll.scrollLeft).toBe(150);
    // Filling the view from 150 to 350: another key must not flip it to
    // show the column's end instead.
    keydown(root, { key: 'Enter' });
    expect(bodyScroll.scrollLeft).toBe(150);
    bodyScroll.scrollLeft = 200;
    keydown(root, { key: 'Enter' });
    expect(bodyScroll.scrollLeft).toBe(200);
    cleanup();
  });

  it('Backspace in layout mode follows a column that grows back at the right edge', () => {
    const { state, root, bodyScroll, cleanup } = setup();
    // `c` is 50px, 300–350, at the right edge of a view from 150 to 350.
    state.columnWidths.set(new Map([['c', 50]]));
    bodyScroll.scrollLeft = 150;
    state.focusedCell.set({ row: HEADER_ROW_INDEX, column: 'c' });
    keydown(root, { key: 'F2', shiftKey: true });

    keydown(root, { key: 'Backspace' });
    expect(state.columnWidths.get().has('c')).toBe(false);
    expect(bodyScroll.scrollLeft).toBe(250);
    cleanup();
  });

  it('a layout-mode resize at the right edge, and Escape after a move', () => {
    const { state, root, bodyScroll, cleanup } = setup();
    bodyScroll.scrollLeft = 250;
    state.focusedCell.set({ row: HEADER_ROW_INDEX, column: 'c' });
    keydown(root, { key: 'F2', shiftKey: true });

    // 166px wide, `c` now ends at 466.
    keydown(root, { key: 'ArrowRight' });
    expect(bodyScroll.scrollLeft).toBe(266);
    keydown(root, { key: 'Escape' });

    // Move `b` to the end, look away, then cancel: `b` is back at 150–300.
    state.focusedCell.set({ row: HEADER_ROW_INDEX, column: 'b' });
    keydown(root, { key: 'F2', shiftKey: true });
    keydown(root, { key: 'End', shiftKey: true });
    expect(state.visibleColumns.get()).toEqual(['a', 'c', 'b']);
    bodyScroll.scrollLeft = 0;
    keydown(root, { key: 'Escape' });
    expect(state.visibleColumns.get()).toEqual(['a', 'b', 'c']);
    expect(bodyScroll.scrollLeft).toBe(100);
    cleanup();
  });
});

// ---- F2 on a body cell: the value inspector ----

describe('KeyboardNavigator — F2 opens the value inspector on a body cell', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    __resetModalHostForTests();
  });

  function setupInspector(
    openCellInspector: (cell: { row: number; column: string }) => boolean,
    scrollTop = 0,
  ) {
    const state = createTableState();
    state.schema.set(schema);
    initializeColumnsFromSchema(state, schema);
    state.totalRows.set(1000);
    const actions = new StateActions(state, mockBridge);

    const root = document.createElement('div');
    document.body.appendChild(root);
    const grid = document.createElement('div');
    grid.setAttribute('tabindex', '0');
    root.appendChild(grid);

    const headers = schema.map(
      (col, i) => new ColumnHeader(col, state, actions, { cellId: `dt-t1-colheader-${i}` }),
    );
    for (const h of headers) grid.appendChild(h.getElement());

    const scrollToRow = vi.fn();
    const vs = {
      getViewportHeight: () => 320,
      getRowHeight: () => 32,
      getScrollTop: () => scrollTop,
      getVirtualScrollTop: () => scrollTop,
      scrollToRow,
    };
    const body = { getVirtualScroller: () => vs } as unknown as TableBody;
    const open = vi.fn(openCellInspector);
    const nav = new KeyboardNavigator({
      rootElement: root,
      gridElement: grid,
      bodyScroll: document.createElement('div'),
      state,
      actions,
      getTableBody: () => body,
      getColumnHeaders: () => headers,
      openCellInspector: open,
    });
    const cleanup = (): void => {
      nav.destroy();
      for (const h of headers) h.destroy();
    };
    return { state, actions, root, grid, headers, open, scrollToRow, cleanup };
  }

  function press(el: Element, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key: 'F2',
      bubbles: true,
      cancelable: true,
      ...init,
    });
    el.dispatchEvent(event);
    return event;
  }

  it('opens it on the cursor’s cell, and claims the key', () => {
    const { actions, root, grid, open, cleanup } = setupInspector(() => true);
    actions.setFocusedCell({ row: 3, column: 'b' });
    grid.focus();
    const event = press(root);
    expect(open).toHaveBeenCalledWith({ row: 3, column: 'b' });
    expect(event.defaultPrevented).toBe(true);
    // No controls mode: focus stays where it was until the panel takes it.
    expect(document.activeElement).toBe(grid);
    cleanup();
  });

  it('leaves F2 alone on a cell with nothing to inspect', () => {
    const { actions, root, grid, open, scrollToRow, cleanup } = setupInspector(() => false);
    actions.setFocusedCell({ row: 3, column: 'a' });
    grid.focus();
    const event = press(root);
    // Asked once: the cell is in view, so there was nothing to scroll to and ask again.
    expect(open).toHaveBeenCalledTimes(1);
    expect(scrollToRow).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(grid);
    cleanup();
  });

  it('brings a cursor scrolled out of view back when the inspector opens on it', () => {
    // Rows 0–9 in view; the cursor at row 500, whose row may still be loading.
    const { actions, root, open, scrollToRow, cleanup } = setupInspector(() => true);
    actions.setFocusedCell({ row: 500, column: 'c' });
    const event = press(root);
    expect(open).toHaveBeenCalledTimes(1);
    expect(scrollToRow).toHaveBeenCalledTimes(1);
    expect(scrollToRow).toHaveBeenCalledWith(500, 'end');
    expect(event.defaultPrevented).toBe(true);
    cleanup();
  });

  it('leaves the view where it is on a cell out of view with nothing to inspect', () => {
    const { actions, root, open, scrollToRow, cleanup } = setupInspector(() => false);
    actions.setFocusedCell({ row: 500, column: 'a' });
    const event = press(root);
    expect(open).toHaveBeenCalledTimes(1);
    expect(scrollToRow).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    cleanup();
  });

  it('keeps header F2 for the header’s buttons', () => {
    const { actions, root, headers, open, cleanup } = setupInspector(() => true);
    actions.setFocusedCell({ row: HEADER_ROW_INDEX, column: 'b' });
    press(root);
    expect(open).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(headers[1]!.getControls()[0]);
    cleanup();
  });

  it('is plain F2 only: Shift, Ctrl, Meta and Alt with it are other keys', () => {
    const { actions, root, open, cleanup } = setupInspector(() => true);
    actions.setFocusedCell({ row: 3, column: 'b' });
    for (const modifier of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey'] as const) {
      press(root, { [modifier]: true });
    }
    expect(open).not.toHaveBeenCalled();
    cleanup();
  });

  it('does nothing while a panel or dialog is open', () => {
    const { actions, root, open, cleanup } = setupInspector(() => true);
    actions.setFocusedCell({ row: 3, column: 'b' });
    const panel = document.createElement('div');
    document.body.appendChild(panel);
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel });
    press(root);
    expect(open).not.toHaveBeenCalled();
    host.close();
    cleanup();
  });
});
