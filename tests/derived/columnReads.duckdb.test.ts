/**
 * Which columns an expression reads, told by its text (`columnReads`), held
 * against real DuckDB: an expression reads `tier` when it binds on a table
 * that has the column and not on one that lacks it.
 *
 * The derived columns' order, their cycle check and the protection of a
 * column others read all rest on this. It was a search of the text for each
 * name: `year(ts)` read a column `year`, and `größe * 2` no column at all.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { columnReads } from '@/derived/columnReads';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;

/** What every table of the tests has, beside the column in question. */
const OTHERS = `'x' AS s, TIMESTAMP '2020-01-02' AS ts, 2 AS n, [1, 2] AS l, {'tier': 42, 'a': 1} AS st`;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn, harness.db);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

async function binds(expression: string, column: string | null): Promise<boolean> {
  const own = column === null ? '' : `, 5 AS "${column.replace(/"/g, '""')}"`;
  try {
    await bridge.query(`SELECT (${expression}) AS v FROM (SELECT ${OTHERS}${own}) LIMIT 0`);
    return true;
  } catch {
    return false;
  }
}

/** Whether DuckDB reads `column` in `expression`. Throws for one it cannot bind at all. */
async function duckdbReads(expression: string, column: string): Promise<boolean> {
  if (!(await binds(expression, column))) throw new Error(`DuckDB refuses ${expression}`);
  return !(await binds(expression, null));
}

describe('columnReads, against DuckDB', () => {
  it.each([
    // Read, quoted or not, in any case of the ASCII letters.
    ['tier', 'tier * 2'],
    ['tier', '"tier" * 2'],
    ['tier', 'TIER + 1'],
    ['Net Total', '"net total" * 2'],
    ['a"b', '"a""b" + 1'],
    ['größe', 'größe * 2'],
    ['größe', 'GRößE * 2'],
    ['年齢', '年齢 + 1'],
    ['a$b', 'a$b + 1'],
    ['tier', 'tier\u00a0+ 1'],
    ['tier', 'n+tier::DOUBLE'],
    ['tier', 'l[1:tier]'],
    ['tier', 'tier.abs()'],
    ['tier', 'n IN (tier)'],
    ['tier', 'INTERVAL (tier) year'],
    ['tier', '{tier: tier}'],
    ['tier', 'MAP {tier: 1}'],
    ['tier', '1e3+tier'],
    ['tier', 'CASE WHEN n > 1 THEN tier ELSE 0 END'],
    ['tier', '(SELECT max(u) + tier FROM unnest(l) AS q(u))'],
    // Past what looks like the end of a string or a comment, and is not.
    ['tier', String.raw`CASE WHEN s LIKE 'C:\' THEN tier ELSE 0 END`],
    ['tier', String.raw`CASE WHEN s = E'it\'s' THEN tier ELSE 0 END`],
    ['tier', `CASE WHEN s = 'it''s' THEN tier ELSE 0 END`],
    ['tier', '1 /* a /* b */ c */ + tier'],
    ['tier', '1 -- one\n + tier'],
    ['tier', '$$it is$$ || tier'],
    ['tier', '$q$ $$ $q$ || tier'],
    // Not read: a function, a type, a unit, a field, text, a comment, a keyword.
    ['year', 'year(ts)'],
    ['year', 'year (ts)'],
    ['year', 'year/* of */(ts)'],
    ['year', '"year"(ts)'],
    ['year', 'EXTRACT(year FROM ts)'],
    ['year', `ts + INTERVAL 1 year`],
    ['year', `ts + INTERVAL '1' year`],
    ['year', `ts + INTERVAL (n) year`],
    ['time', `ts AT TIME ZONE 'UTC'`],
    ['time', 'ts::timestamp with time zone'],
    ['date', 'ts::date'],
    ['date', 'CAST(ts AS date)'],
    ['date', `date '2020-01-01'`],
    ['tier', 'st.tier'],
    ['tier', 'st . "tier"'],
    ['tier', 'struct_pack(tier := 1)'],
    ['tier', `'tier'`],
    ['tier', `'it''s tier'`],
    ['tier', String.raw`E'\'tier'`],
    ['tier', '$$tier$$'],
    ['tier', '$q$ $$tier$$ $q$'],
    ['tier', '1 /* tier */'],
    ['tier', '1 /* a /* b */ tier */'],
    ['tier', '1 -- tier\n + 1'],
    ['end', 'CASE WHEN n > 1 THEN 1 ELSE 0 END'],
  ])('%s in %s', async (column, expression) => {
    const key = column.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
    expect(columnReads(expression).has(key)).toBe(await duckdbReads(expression, column));
  });

  // The safe side: a name that only looks like a column holds a deletion or
  // a rename back, with a message that says which column reads it.
  it.each([
    ['a lambda parameter', 'list_transform(l, lambda tier: tier + 1)'],
    ['a comprehension variable', '[tier for tier in l]'],
    ['a struct key', '{tier: 1}'],
  ])('counts %s, which DuckDB does not', async (_, expression) => {
    expect(await duckdbReads(expression, 'tier')).toBe(false);
    expect(columnReads(expression).has('tier')).toBe(true);
  });

  it('passes over only words DuckDB reserves', async () => {
    const rows = await bridge.query<{ word: string }>(
      `SELECT keyword_name AS word FROM duckdb_keywords() WHERE keyword_category = 'reserved'`,
    );
    const reserved = new Set(rows.map((row) => row.word));
    expect(reserved.size).toBeGreaterThan(50);
    // Quoted, each is a name like any other.
    for (const word of reserved) expect(columnReads(`"${word}"`)).toEqual(new Set([word]));
    // Every other keyword may name a column, unquoted.
    const others = await bridge.query<{ word: string }>(
      `SELECT keyword_name AS word FROM duckdb_keywords() WHERE keyword_category = 'unreserved'`,
    );
    for (const { word } of others) expect(columnReads(word)).toEqual(new Set([word]));
  });
});
