/**
 * @vitest-environment jsdom
 *
 * Where the grid is scrolled to once a load has ended. A load kept the old
 * `scrollTop`, and an emptied table its old height: a new file opened part of
 * the way down or at its end, and the "Load data" message stood far above the
 * view of a table that still scrolled.
 *
 * jsdom lays nothing out, so the scroll container is given a height, and
 * nothing here clamps; `tests/browser/scroll-position.spec.ts` runs the same
 * in Chromium.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoadError } from '@/core/errors';
import type { ColumnSchema, Filter } from '@/core/types';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { createDataTable, type DataTable } from '@/index';
import { serializeFilter, type SessionStore } from '@/persistence/SessionStore';
import type { SessionSnapshot } from '@/persistence/types';

const ROW_HEIGHT = 32;
const VIEWPORT_HEIGHT = 320;
const SCHEMA: ColumnSchema[] = ['a', 'b', 'c'].map((name) => ({
  name,
  type: 'float',
  nullable: false,
  originalType: 'DOUBLE',
}));

let loadData: ReturnType<typeof vi.fn>;
let table: DataTable;
/** The session the store hands back for any table, if any. */
let session: SessionSnapshot | null;

beforeEach(async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('dt-body-scroll') ? VIEWPORT_HEIGHT : 0;
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // jsdom gives a frame a time from another clock than `performance.now()`,
  // by which the scroll to the top after a filter change would not move.
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 5),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));

  session = null;
  loadData = vi.fn();
  const container = document.createElement('div');
  document.body.appendChild(container);
  table = await createDataTable({
    container,
    bridge: {
      initialize: vi.fn().mockResolvedValue(undefined),
      query: vi.fn().mockResolvedValue([]),
      loadData,
      clearQueryCache: vi.fn(),
      dropTable: vi.fn().mockResolvedValue(undefined),
      terminate: vi.fn(),
      isInitialized: () => true,
    } as unknown as WorkerBridge,
    persistence: {
      sessionStore: {
        open: () => Promise.resolve(),
        load: () => Promise.resolve(session),
        save: () => Promise.resolve(),
        delete: () => Promise.resolve(),
      } as unknown as SessionStore,
    },
    presets: false,
    visualizations: false,
  });
});

afterEach(async () => {
  await table.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

/** Load `rows` rows as `tableName`. */
function load(tableName: string, rows: number): Promise<void> {
  loadData.mockResolvedValueOnce({
    tableName,
    rowCount: rows,
    columns: SCHEMA.map((c) => c.name),
    schema: SCHEMA.map((c) => ({ ...c })),
  });
  return table.loadData('a,b,c\n1,2,3\n', { tableName, sourceFormat: 'csv' });
}

function fail(tableName: string, code: 'PARSE_FAILED' | 'LOAD_INVALID_OPTIONS'): Promise<void> {
  loadData.mockRejectedValueOnce(new LoadError('No', { code }));
  return table.loadData('a,b,c\n1,2,3\n', { tableName, sourceFormat: 'csv' }).catch(() => {});
}

const bodyScroll = () => document.querySelector<HTMLElement>('.dt-body-scroll')!;
const body = () => document.querySelector<HTMLElement>('.dt-body')!;
const scroller = () => table.container.getTableBody()!.getVirtualScroller();
const topRow = () => scroller().getVirtualScrollTop() / ROW_HEIGHT;
/** Long enough for a scroll to the top to have set off. */
const moment = () => new Promise((resolve) => setTimeout(resolve, 60));

describe('where a load opens', () => {
  beforeEach(async () => {
    await load('trips', 1_000);
    scroller().scrollToRow(500);
    bodyScroll().scrollLeft = 120;
    expect(topRow()).toBe(500);
  });

  it('at the first row, for data under another name', async () => {
    await load('other', 1_000);
    expect(topRow()).toBe(0);
    expect(bodyScroll().scrollLeft).toBe(0);
  });

  it('at the row that was at the top, for new data under the same name', async () => {
    await load('trips', 2_000);
    expect(topRow()).toBe(500);
    // DuckDB tells no letter case apart in a table name.
    await load('Trips', 2_000);
    expect(topRow()).toBe(500);
    expect(bodyScroll().scrollLeft).toBe(0);
  });

  it.each<[string, Filter[]]>([
    ['no filters', []],
    ['a filter', [{ type: 'range', column: 'a', min: 0, max: 9, maxInclusive: true }]],
  ])('at that row too when the saved session comes back with %s', async (_, filters) => {
    session = {
      version: 1,
      tableName: 'trips',
      filters: filters.map(serializeFilter),
      sortColumns: [{ column: 'b', direction: 'asc' }],
      visibleColumns: ['a', 'b', 'c'],
      columnOrder: ['a', 'b', 'c'],
      columnWidths: {},
      pinnedColumns: [],
      hiddenColumnInfo: {},
    } as unknown as SessionSnapshot;
    await load('trips', 1_000);
    await moment();
    expect(table.state.sortColumns.get()).toEqual(session.sortColumns);
    expect(table.state.filters.get()).toEqual(filters);
    expect(topRow()).toBe(500);

    // A filter the user sets does scroll to the top.
    table.actions.addFilter({ type: 'null', column: 'b' });
    await moment();
    expect(topRow()).toBeLessThan(500);
  });

  it('at the last rows, when the new data under that name is shorter', async () => {
    await load('trips', 300);
    expect(topRow()).toBe(300 - VIEWPORT_HEIGHT / ROW_HEIGHT);
  });

  it('where it was, once a load turned away for its options puts the table back', async () => {
    await fail('other', 'LOAD_INVALID_OPTIONS');
    expect(table.state.tableName.get()).toBe('trips');
    expect(topRow()).toBe(500);
    // The filters put back with it are no filter change, which scrolls to
    // the top over the next frames.
    await moment();
    expect(topRow()).toBe(500);
    expect(bodyScroll().scrollLeft).toBe(120);
  });

  it('at that row too when a load in between has failed', async () => {
    await fail('trips', 'PARSE_FAILED');
    await load('trips', 1_000);
    expect(topRow()).toBe(500);
  });

  it('at the first row after the table was cleared', async () => {
    await table.clearSession();
    await load('trips', 1_000);
    expect(topRow()).toBe(0);
  });

  it.each([
    ['cleared', () => table.clearSession()],
    ['a load has failed', () => fail('trips', 'PARSE_FAILED')],
  ])('nothing is left to scroll once %s', async (_, empty) => {
    expect(body().style.height).toBe(`${1_000 * ROW_HEIGHT}px`);
    await empty();
    expect(document.querySelector('.dt-placeholder')).not.toBeNull();
    expect(body().style.height).toBe('');
    expect(bodyScroll().scrollTop).toBe(0);
    expect(bodyScroll().scrollLeft).toBe(0);
  });
});

it('keeps the row at the top when a derived column is added', async () => {
  await load('trips', 1_000);
  scroller().scrollToRow(500);
  const before = table.container.getTableBody();
  table.state.schema.set([...table.state.schema.get()]);
  expect(table.container.getTableBody()).not.toBe(before);
  expect(topRow()).toBe(500);
});
