/**
 * Mount a small table where a host app might: in the page itself, in a
 * `<div role="dialog">` as most dialog libraries build one, in a native
 * `<dialog>`, modal or not, or in an open shadow root.
 *
 * The table has 60 rows and four columns: `id` 0…59, `grp` `g0`…`g4`, `val`
 * twice the id, and `point`, a STRUCT, for the panels a nested column has.
 */

import { expect, type Page } from '@playwright/test';

export type Place = 'page' | 'role dialog' | 'modal dialog' | 'open dialog' | 'shadow root';

export interface MountInOptions {
  /** Header charts. Default `false`. */
  visualizations?: boolean;
  /**
   * Pass `portalTarget`: the table's own container, as the guides say to for
   * a shadow root. Default: only there.
   */
  portalTarget?: boolean;
  /** `createDataTable`'s own `presets` option, without a manager. */
  presets?: boolean | { allowRawSQL?: boolean };
}

/** What {@link mountIn} leaves on `window`. */
export type HostWindow = {
  __dt: import('../../../src/index').DataTable;
  /** The document, or the shadow root that holds the table. */
  __root: Document | ShadowRoot;
};

/** Id of the element around the table: the dialog, or the shadow root's host. */
export const BOX_ID = 'dt-host-box';

export async function mountIn(
  page: Page,
  place: Place,
  options: MountInOptions = {},
): Promise<void> {
  await page.goto('./');
  await page.evaluate(
    async (o) => {
      const mod = (await import(
        /* @vite-ignore */ '/data-table/src/index.ts'
      )) as typeof import('../../../src/index');
      const native = o.place === 'modal dialog' || o.place === 'open dialog';
      const box = document.createElement(native ? 'dialog' : 'div');
      box.id = o.boxId;
      box.style.cssText =
        'position: fixed; left: 0; top: 0; width: 1100px; height: 500px; max-width: none;' +
        ' z-index: 1; background: white; margin: 0; padding: 0; border: 0;';
      if (o.place === 'role dialog') {
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-label', 'Preview');
      }
      document.body.appendChild(box);
      if (box instanceof HTMLDialogElement) {
        if (o.place === 'modal dialog') box.showModal();
        else box.show();
      }

      const container = document.createElement('div');
      container.style.cssText = 'height: 460px;';
      const root = o.place === 'shadow root' ? box.attachShadow({ mode: 'open' }) : null;
      if (root) {
        for (const sheet of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
          root.appendChild(sheet.cloneNode(true));
        }
      }
      (root ?? box).appendChild(container);

      const table = await mod.createDataTable({
        container,
        persistence: false,
        visualizations: o.visualizations,
        ...((o.portalTarget ?? root !== null) ? { portalTarget: container } : {}),
        ...(o.presets !== undefined ? { presets: o.presets } : {}),
      });
      const w = window as unknown as HostWindow;
      w.__dt = table;
      w.__root = root ?? document;
      const rows = Array.from({ length: 60 }, (_, i) => ({
        id: i,
        grp: `g${i % 5}`,
        val: i * 2,
        point: { x: i / 2, y: -i },
      }));
      await table.loadData(new TextEncoder().encode(JSON.stringify(rows)).buffer as ArrayBuffer, {
        sourceFormat: 'json',
      });
    },
    {
      place,
      boxId: BOX_ID,
      visualizations: options.visualizations ?? false,
      portalTarget: options.portalTarget,
      presets: options.presets,
    },
  );
  await expect(
    page.locator(`#${BOX_ID} .dt-body .dt-row:not([data-placeholder])`).first(),
  ).toBeVisible();
}

/** What the keys act on: focus, the cursor, and what they changed. */
export interface HostTableState {
  /** The focused button's label, or the focused element's first class. */
  focus: string;
  /** `row/column`, `-1` for the header row. */
  cursor: string | null;
  selected: number[];
  sort: string[];
  pinned: string[];
  filters: number;
  /** Hidden columns, `__rowid__` left out. */
  hidden: string[];
}

export async function hostTableState(page: Page): Promise<HostTableState> {
  return page.evaluate(() => {
    const { __dt: table, __root: root } = window as unknown as HostWindow;
    const { state } = table;
    const active = root.activeElement;
    const cursor = state.focusedCell.get();
    const visible = state.visibleColumns.get();
    return {
      focus:
        (active?.tagName === 'BUTTON' ? active.getAttribute('aria-label') : null) ??
        active?.classList[0] ??
        'nothing',
      cursor: cursor ? `${cursor.row}/${cursor.column}` : null,
      selected: [...state.selectedRows.get()],
      sort: state.sortColumns.get().map((s) => `${s.column} ${s.direction}`),
      pinned: state.pinnedColumns.get(),
      filters: state.filters.get().length,
      hidden: state.columnOrder.get().filter((c) => c !== '__rowid__' && !visible.includes(c)),
    };
  });
}

/** Put the keyboard on the grid with its cursor at `row` (`-1`: the header) and `column`. */
export async function focusGridAt(page: Page, row: number, column: string): Promise<void> {
  await page.evaluate(
    ({ row, column }) => {
      const { __dt: table, __root: root } = window as unknown as HostWindow;
      root.querySelector<HTMLElement>('.dt-grid')!.focus();
      table.actions.setFocusedCell({ row, column });
    },
    { row, column },
  );
}

/** Whether the element around the table, a native dialog, is open. */
export async function hostDialogIsOpen(page: Page): Promise<boolean> {
  return page.evaluate((id) => (document.getElementById(id) as HTMLDialogElement).open, BOX_ID);
}
