/**
 * @vitest-environment jsdom
 *
 * `visualizations: false`, through `createDataTable` and `loadData` against
 * real DuckDB: no chart is made, and everything else a header and the grid
 * say is as with charts on. The filtered row count follows an edit of the
 * column a filter reads, the headers' row counts follow the filters, and the
 * custom stats panels are built.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createDataTable,
  quoteIdentifier,
  StatsPanelRegistry,
  type CreateDataTableOptions,
  type DataTable,
} from '@/index';
import type { ColumnSchema, Filter } from '@/core/types';
import type { WorkerBridge } from '@/data/WorkerBridge';
import type { ColumnStatsData } from '@/statistics/ColumnStatsTypes';
import { BaseStatsPanel, type StatsPanelOptions } from '@/visualizations/BaseStatsPanel';
import { createNodeDuckDB, type NodeDuckDBHarness } from './helpers/duckdbNode';
import { makeNodeBridge } from './helpers/nodeBridge';

const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

/** 2,000 rows: id 0…1999, grp g0…g9. */
const CSV = ['id,grp', ...Array.from({ length: 2000 }, (_, i) => `${i},g${i % 10}`)].join('\n');

let harness: NodeDuckDBHarness;
let loads = 0;
const queries: string[] = [];
const tables: DataTable[] = [];

beforeAll(async () => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 500,
  });
  harness = await createNodeDuckDB();
}, 30_000);

afterAll(async () => {
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  }
  await harness.cleanup();
});

afterEach(async () => {
  for (const table of tables.splice(0)) await table.destroy();
  document.body.innerHTML = '';
});

async function mount(options: Partial<CreateDataTableOptions> = {}): Promise<DataTable> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const base = makeNodeBridge(harness.conn, harness.db);
  const bridge = {
    ...base,
    query: (sql: string, ...rest: unknown[]) => {
      queries.push(sql);
      return (base.query as (...args: unknown[]) => Promise<unknown>)(sql, ...rest);
    },
    initialize: async () => {},
    isInitialized: () => true,
    clearQueryCache: () => {},
    terminate: () => {},
    dropTable: async (name: string) => {
      await harness.conn.query(`DROP TABLE IF EXISTS ${quoteIdentifier(name)}`);
    },
  } as unknown as WorkerBridge;
  const table = await createDataTable({
    container,
    bridge,
    visualizations: false,
    persistence: false,
    presets: false,
    ...options,
  });
  tables.push(table);
  await table.loadData(new Blob([CSV]), {
    sourceFormat: 'csv',
    tableName: `charts_off_${++loads}`,
  });
  return table;
}

const slotElement = (table: DataTable, column: string): Element | null =>
  table.container
    .getElement()
    .querySelector(`.dt-col-header[data-column="${column}"] .dt-col-stats`);

const slot = (table: DataTable, column: string): string | null | undefined =>
  slotElement(table, column)?.textContent;

describe('visualizations: false', () => {
  it('writes the count as plain text, with no element more for each column', async () => {
    const table = await mount();
    expect(slot(table, 'id')).toBe('2,000 rows');
    expect(slotElement(table, 'id')!.childElementCount).toBe(0);

    table.actions.addFilter({ type: 'point', column: 'grp', value: 'g4' });
    await vi.waitFor(() => expect(slot(table, 'id')).toBe('200 / 2,000 rows'));
    expect(slotElement(table, 'id')!.childElementCount).toBe(0);
  });

  it.each([
    ['more', 'id', 5, 'id // 100', 500],
    ['fewer', 'id // 100', 500, 'id', 5],
  ])(
    'counts the rows again when an edited derived column lets %s through its filter',
    async (_, before, rowsBefore, after, rowsAfter) => {
      const table = await mount();
      const column = { kind: 'expression', name: 'x' } as const;
      const added = await table.actions.addDerivedColumn({ ...column, expression: before });
      expect(added.success).toBe(true);
      table.actions.addFilter({ type: 'range', column: 'x', min: 0, max: 5 });
      await vi.waitFor(() => expect(table.state.filteredRows.get()).toBe(rowsBefore));

      const edited = await table.actions.replaceDerivedColumn('x', {
        ...column,
        expression: after,
      });
      expect(edited.success).toBe(true);
      await vi.waitFor(() => expect(table.state.filteredRows.get()).toBe(rowsAfter));
      expect(slot(table, 'id')).toBe(`${rowsAfter} / 2,000 rows`);
    },
  );

  it("follows the filters in every header's row count, and makes no chart", async () => {
    const table = await mount();
    expect(slot(table, 'id')).toBe('2,000 rows');
    expect(slot(table, 'grp')).toBe('2,000 rows');

    queries.length = 0;
    table.actions.addFilter({ type: 'point', column: 'grp', value: 'g4' });
    await vi.waitFor(() => expect(slot(table, 'id')).toBe('200 / 2,000 rows'));
    expect(slot(table, 'grp')).toBe('200 / 2,000 rows');

    // A column shown under the filter says it too.
    table.actions.hideColumn('grp');
    await vi.waitFor(() => expect(slot(table, 'grp')).toBeUndefined());
    table.actions.showColumn('grp');
    await vi.waitFor(() => expect(slot(table, 'grp')).toBe('200 / 2,000 rows'));

    table.actions.clearFilters();
    await vi.waitFor(() => expect(slot(table, 'id')).toBe('2,000 rows'));
    expect(slot(table, 'grp')).toBe('2,000 rows');

    expect(table.container.getElement().querySelector('.dt-col-viz canvas')).toBeNull();
    // The rows and their count, and nothing for a chart.
    expect(queries.filter((sql) => /GROUP BY|quantile|\bbin/i.test(sql))).toEqual([]);
  });

  it('builds the custom stats panels, tells them of filters, and takes them down', async () => {
    const log: string[] = [];
    class LoggingPanel extends BaseStatsPanel {
      constructor(container: HTMLElement, column: ColumnSchema, options: StatsPanelOptions) {
        super(container, column, options);
        log.push(`construct ${column.name} (${options.filters.length} filters)`);
        container.textContent = `panel of ${column.name}`;
      }
      update(stats: ColumnStatsData | null): void {
        log.push(`update ${this.column.name} ${stats === null ? 'null' : stats.kind}`);
      }
      override async updateFilters(filters: Filter[]): Promise<void> {
        await super.updateFilters(filters);
        log.push(`updateFilters ${this.column.name} (${filters.length} filters)`);
      }
      override destroy(): void {
        log.push(`destroy ${this.column.name}`);
        super.destroy();
      }
    }
    const statsPanelRegistry = new StatsPanelRegistry();
    statsPanelRegistry.register({
      name: 'logging',
      isApplicable: (type) => type === 'integer',
      constructor: LoggingPanel,
      priority: 10,
    });

    const table = await mount({ statsPanelRegistry });
    expect(log).toEqual([
      'construct id (0 filters)',
      'update id null',
      'updateFilters id (0 filters)',
    ]);
    expect(slot(table, 'id')).toBe('panel of id');

    log.length = 0;
    table.actions.addFilter({ type: 'point', column: 'grp', value: 'g4' });
    await vi.waitFor(() => expect(slot(table, 'grp')).toBe('200 / 2,000 rows'));
    expect(log).toEqual(['updateFilters id (1 filters)']);
    // The panel owns its slot: no row count is written over it.
    expect(slot(table, 'id')).toBe('panel of id');

    // A panel queries the relation it was built with, so a new one is built.
    log.length = 0;
    const column = { kind: 'expression', name: 'x' } as const;
    const added = await table.actions.addDerivedColumn({ ...column, expression: 'id + 1' });
    expect(added.success).toBe(true);
    await vi.waitFor(() => expect(slot(table, 'x')).toBe('panel of x'));
    expect(log).toContain('destroy id');
    expect(log).toContain('construct id (1 filters)');
    expect(slot(table, 'grp')).toBe('200 / 2,000 rows');

    log.length = 0;
    table.actions.hideColumn('id');
    await vi.waitFor(() => expect(log).toEqual(['destroy id']));
    table.actions.showColumn('id');
    await vi.waitFor(() => expect(slot(table, 'id')).toBe('panel of id'));
    log.length = 0;
    await table.destroy();
    tables.length = 0;
    expect(log.sort()).toEqual(['destroy id', 'destroy x']);
  });

  it('builds the panels again after a derived-column change that failed', async () => {
    const built: string[] = [];
    class Panel extends BaseStatsPanel {
      constructor(container: HTMLElement, column: ColumnSchema, options: StatsPanelOptions) {
        super(container, column, options);
        built.push(column.name);
        container.textContent = 'panel';
      }
      update(): void {}
    }
    const statsPanelRegistry = new StatsPanelRegistry();
    statsPanelRegistry.register({
      name: 'panel',
      isApplicable: () => true,
      constructor: Panel,
      priority: 10,
    });
    const table = await mount({ statsPanelRegistry });
    table.actions.hideColumn('grp');
    await vi.waitFor(() => expect(slot(table, 'grp')).toBeUndefined());
    built.length = 0;

    // Shown while the change runs, the column has to wait for its panel.
    const change = table.actions.addDerivedColumn({
      kind: 'expression',
      name: 'x',
      expression: 'no_such_column + 1',
    });
    table.actions.showColumn('grp');
    expect((await change).success).toBe(false);
    await vi.waitFor(() => expect(slot(table, 'grp')).toBe('panel'));
    expect(built).toEqual(['grp']);
  });
});
