/**
 * @vitest-environment jsdom
 *
 * The filter panel's regex, against real DuckDB: it takes exactly the
 * patterns DuckDB takes, whatever JavaScript makes of them, so that a filter
 * it applies never fails the table's queries.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { createTableState } from '@/core/State';
import type { ColumnSchema } from '@/core/types';
import { FilterPanelField } from '@/filters/FilterPanelField';
import { filtersToWhereClause } from '@/filters/FilterSQL';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

const COLUMN: ColumnSchema = {
  name: 'name',
  type: 'string',
  nullable: true,
  originalType: 'VARCHAR',
};

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  // Adding a filter empties the query cache, which this bridge does not have.
  bridge = Object.assign(makeNodeBridge(harness.conn), { clearQueryCache: () => undefined });
  await harness.conn.query(
    `CREATE TABLE regexes AS SELECT unnest(['Smith', 'smith', 'O''Brien', 'a.b', 'été', NULL]) AS name`,
  );
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

/** Apply `pattern` in the panel: what the box says of it, and how many rows the filter keeps. */
async function apply(pattern: string): Promise<{ message: string; rows: number | null }> {
  const state = createTableState();
  state.tableName.set('regexes');
  const field = new FilterPanelField(COLUMN, state, new StateActions(state, bridge));
  document.body.append(field.getElement());
  const input = field.getElement().querySelector<HTMLInputElement>('input[type="text"]')!;
  field.getElement().querySelector('select')!.value = 'regex';
  input.value = pattern;
  field.applyFilter();
  await vi.waitFor(() => {
    expect(input.validationMessage !== '' || state.filters.get().length > 0).toBe(true);
  });
  const message = input.validationMessage;
  const filters = state.filters.get();
  field.destroy();
  if (filters.length === 0) return { message, rows: null };
  // The query the grid runs: it must not fail.
  const [row] = await bridge.query<{ n: number }>(
    `SELECT count(*) AS n FROM regexes WHERE ${filtersToWhereClause(filters)}`,
  );
  return { message, rows: Number(row!.n) };
}

describe('the regex of the filter panel', () => {
  it.each([
    ['^s', 1],
    ["O'B", 1],
    // JavaScript refuses these.
    ['(?i)smith', 2],
    ['(?P<first>S)mith', 1],
    ['\\Asmith\\z', 1],
    ['(?s:a.b)', 1],
    // JavaScript reads these as something else.
    ['^[[:upper:]]', 2],
    ['^\\p{Lu}', 2],
    ['\\Qa.b\\E', 1],
  ])('takes %s, as DuckDB does', async (pattern, rows) => {
    expect(await apply(pattern)).toEqual({ message: '', rows });
  });

  it.each([
    ['Smith(', 'Invalid regular expression: missing ): Smith('],
    ['*', 'Invalid regular expression: no argument for repetition operator: *'],
    // JavaScript takes these.
    ['\\u0053', 'Invalid regular expression: invalid escape sequence: \\u'],
    ['a{2000}', 'Invalid regular expression: invalid repetition size: {2000}'],
    ['[^]', 'Invalid regular expression: missing ]: [^]'],
    ['(?<first>S)', 'Invalid regular expression: invalid perl operator: (?<'],
    ['S(?=m)', 'Lookahead, lookbehind, and backreferences are not supported'],
    ['S(?!x)', 'Lookahead, lookbehind, and backreferences are not supported'],
    ['(?<=S)m', 'Lookahead, lookbehind, and backreferences are not supported'],
    ['(?<!x)m', 'Lookahead, lookbehind, and backreferences are not supported'],
    ['(S)\\1', 'Lookahead, lookbehind, and backreferences are not supported'],
  ])('refuses %s, as DuckDB does, and says why', async (pattern, message) => {
    expect(await apply(pattern)).toEqual({ message, rows: null });
  });
});
