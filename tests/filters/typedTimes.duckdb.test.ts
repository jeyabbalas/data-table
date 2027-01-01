/**
 * @vitest-environment jsdom
 *
 * Times typed in the filter panel of a TIMESTAMP WITH TIME ZONE column, whose
 * cells show UTC, against real DuckDB-WASM in a session of another zone.
 * DuckDB reads a time without a zone in the session's, so noon as the cell
 * shows it was noon in Tokyo, nine hours before.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { createTableState } from '@/core/State';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { FilterPanel } from '@/filters/FilterPanel';
import { filtersToWhereClause } from '@/filters/FilterSQL';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: WorkerBridge;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn);
  await harness.conn.query(`SET TimeZone = 'Asia/Tokyo'`);
  // Every hour of April 14 to 16, in UTC, as the cells show them.
  await harness.conn.query(`CREATE TABLE t AS
    SELECT TIMESTAMPTZ '2023-04-14 00:00:00+00' + to_hours(CAST(i AS INTEGER)) AS z,
           TIMESTAMP '2023-04-14 00:00:00' + to_hours(CAST(i AS INTEGER)) AS plain
    FROM range(72) r(i)`);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

/** Choose `mode` in the panel of `column`, type the times, apply, and list the rows kept, in UTC. */
async function kept(column: 'z' | 'plain', mode: string, ...times: string[]): Promise<string[]> {
  const state = createTableState();
  const originalType = column === 'z' ? 'TIMESTAMP WITH TIME ZONE' : 'TIMESTAMP';
  state.schema.set([{ name: column, type: 'timestamp', nullable: true, originalType }]);
  const actions = new StateActions(state, {
    query: vi.fn().mockResolvedValue([]),
    clearQueryCache: vi.fn(),
  } as never);
  const panel = new FilterPanel(state, actions);
  document.body.replaceChildren(panel.getElement());
  panel.open(column, document.createElement('button'));
  const select = panel.getElement().querySelector('select')!;
  select.value = mode;
  select.dispatchEvent(new Event('change'));
  const boxes = panel.getElement().querySelectorAll<HTMLInputElement>('input[type^="datetime"]');
  times.forEach((time, i) => (boxes[i]!.value = time));
  panel.getElement().querySelector<HTMLButtonElement>('.dt-filter-field-apply')!.click();
  const where = filtersToWhereClause(state.filters.get());
  panel.destroy();
  const rows = await bridge.query<{ ms: number }>(
    `SELECT EXTRACT(EPOCH FROM ${column}) * 1000 AS ms FROM t WHERE ${where} ORDER BY 1`,
  );
  return rows.map(({ ms }) => new Date(ms).toISOString().slice(5, 16));
}

describe.each(['z', 'plain'] as const)('times typed for the column %s are UTC', (column) => {
  it('equal to', async () => {
    expect(await kept(column, 'eq', '2023-04-15T12:00')).toEqual(['04-15T12:00']);
  });

  it('between', async () => {
    expect(await kept(column, 'between', '2023-04-15T10:00', '2023-04-15T12:30')).toEqual([
      '04-15T10:00',
      '04-15T11:00',
      '04-15T12:00',
    ]);
  });

  it('before, and on or after', async () => {
    expect(await kept(column, 'before', '2023-04-14T01:00:00.500')).toEqual([
      '04-14T00:00',
      '04-14T01:00',
    ]);
    expect(await kept(column, 'on-or-after', '2023-04-16T22:00')).toEqual([
      '04-16T22:00',
      '04-16T23:00',
    ]);
  });
});
