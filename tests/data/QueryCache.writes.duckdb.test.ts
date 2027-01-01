/**
 * What the query cache may hand out after the data changed.
 *
 * `bridge.query()` answered a `SELECT` from its cache for up to 30 seconds
 * after an app had changed the table on the same bridge. Any statement that
 * is not a query empties it now, and so do a load and `dropTable`. What the
 * library reads from its own tables can go stale by nothing else, so that is
 * kept for half an hour, where it was kept for 30 seconds.
 *
 * A real `WorkerBridge` over real DuckDB.
 */
// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkerBridge } from '@/data/WorkerBridge';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { duckdbWorkerBridge } from '../helpers/duckdbWorkerBridge';

let harness: NodeDuckDBHarness;
let bridge: WorkerBridge;
let sent: string[];

beforeAll(async () => {
  harness = await createNodeDuckDB();
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

beforeEach(async () => {
  ({ bridge, sent } = await duckdbWorkerBridge(harness));
  await bridge.query('CREATE OR REPLACE TABLE a AS SELECT 1 AS x');
});

afterEach(() => {
  vi.useRealTimers();
  bridge.terminate();
});

const READ = 'SELECT x FROM a ORDER BY x';
const read = async (): Promise<number[]> =>
  (await bridge.query<{ x: number }>(READ)).map((r) => r.x);

describe('a statement of the app', () => {
  it.each([
    ['an UPDATE', 'UPDATE a SET x = 2', [2]],
    ['an INSERT', 'INSERT INTO a VALUES (5)', [1, 5]],
    ['a CREATE OR REPLACE TABLE', 'CREATE OR REPLACE TABLE a AS SELECT 3 AS x', [3]],
    ['a comment before it', '-- fix it\nUPDATE a SET x = 2', [2]],
    ['a CTE before it', 'WITH y AS (SELECT 7 AS x) INSERT INTO a SELECT x FROM y', [1, 7]],
    ['a SELECT before it in one text', 'SELECT 1; UPDATE a SET x = 2', [2]],
    ['a prepared one', 'PREPARE p AS UPDATE a SET x = 2; EXECUTE p', [2]],
  ])('%s is seen by the next read', async (_what, sql, after) => {
    expect(await read()).toEqual([1]);
    await bridge.query(sql);
    expect(await read()).toEqual(after);
  });

  it('runs each time, also when its text starts as a SELECT', async () => {
    const both = "SELECT ';' AS semicolon; INSERT INTO a VALUES (5)";
    await bridge.query(both);
    await bridge.query(both);
    expect(await read()).toEqual([1, 5, 5]);
  });

  it('is seen by a read sent before it has ended', async () => {
    expect(await read()).toEqual([1]);
    const write = bridge.query('UPDATE a SET x = 2');
    expect(await read()).toEqual([2]);
    await write;
    expect(await read()).toEqual([2]);
  });

  it('is seen when it fails, having changed rows first', async () => {
    expect(await read()).toEqual([1]);
    await expect(
      bridge.query('INSERT INTO a VALUES (5); INSERT INTO nowhere VALUES (1)'),
    ).rejects.toThrow('nowhere');
    expect(await read()).toEqual([1, 5]);
  });

  it('leaves what a SELECT with a semicolon in its text or at its end has cached', async () => {
    for (const sql of [
      'SELECT \';x\' AS "a;b" -- one; two\n FROM a',
      'SELECT x FROM a; ',
      'SELECT x /* ; */ FROM a; -- done',
    ]) {
      sent.length = 0;
      await bridge.query(sql);
      await bridge.query(sql);
      expect(sent).toEqual([sql]);
    }
  });
});

describe('a query that is not cached itself', () => {
  it.each([
    'WITH y AS (SELECT x FROM a) SELECT * FROM y',
    'FROM a',
    'DESCRIBE a',
    'SUMMARIZE a',
    'EXPLAIN SELECT x FROM a',
    'VALUES (1)',
  ])('leaves what is cached: %s', async (sql) => {
    await read();
    await bridge.query(sql);
    sent.length = 0;
    expect(await read()).toEqual([1]);
    expect(sent).toEqual([]);
  });

  it('does not when it runs a statement that changes rows', async () => {
    await read();
    await bridge.query('EXPLAIN ANALYZE UPDATE a SET x = 2');
    expect(await read()).toEqual([2]);
  });
});

describe('a table that goes', () => {
  it('is gone for a read after dropTable()', async () => {
    expect(await read()).toEqual([1]);
    await bridge.dropTable('a');
    await expect(read()).rejects.toThrow('does not exist');
  });

  it('is read anew after bridge.loadData() replaced it', async () => {
    expect(await read()).toEqual([1]);
    await bridge.loadData('x\n30\n40\n', { format: 'csv', tableName: 'a' });
    expect(await read()).toEqual([30, 40]);
  });
});

describe('what comes back', () => {
  it('is an array of the caller’s own, over the same rows', async () => {
    await bridge.query('INSERT INTO a VALUES (5)');
    const first = await bridge.query<{ x: number }>(READ);
    first.reverse().pop();
    const second = await bridge.query<{ x: number }>(READ);
    expect(second).toEqual([{ x: 1 }, { x: 5 }]);
    second.length = 0;
    expect(await read()).toEqual([1, 5]);
  });

  it('is nothing with a signal aborted before the call, cached or not', async () => {
    await read();
    const aborted = expect.objectContaining({ code: 'QUERY_ABORTED' }) as unknown;
    await expect(bridge.query(READ, AbortSignal.abort())).rejects.toEqual(aborted);
    await expect(bridge.query('SELECT 9', AbortSignal.abort())).rejects.toEqual(aborted);
  });
});

describe('how long it is kept', () => {
  const MINUTE = 60_000;
  const own = { own: true } as const;

  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));

  it('is 30 seconds for an app’s read, and half an hour for one of the library’s', async () => {
    const mine = 'SELECT COUNT(*) AS n FROM a';
    await read();
    await bridge.query(mine, undefined, own);
    sent.length = 0;

    vi.setSystemTime(Date.now() + 29_000);
    await read();
    expect(sent).toEqual([]);
    vi.setSystemTime(Date.now() + 2_000);
    await read();
    expect(sent).toEqual([READ]);

    sent.length = 0;
    vi.setSystemTime(Date.now() + 29 * MINUTE);
    await bridge.query(mine, undefined, own);
    expect(sent).toEqual([]);
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    await bridge.query(mine, undefined, own);
    expect(sent).toEqual([mine]);
  });

  it('is what the app says, for both', async () => {
    bridge.terminate();
    ({ bridge, sent } = await duckdbWorkerBridge(harness, { cache: { ttlMs: 5 * MINUTE } }));
    await read();
    await bridge.query('SELECT 1', undefined, own);
    sent.length = 0;
    vi.setSystemTime(Date.now() + 4 * MINUTE);
    await read();
    await bridge.query('SELECT 1', undefined, own);
    expect(sent).toEqual([]);
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    await read();
    await bridge.query('SELECT 1', undefined, own);
    expect(sent).toEqual([READ, 'SELECT 1']);
  });

  it('is the default, with the default number of results, for a setting given as undefined', async () => {
    bridge.terminate();
    ({ bridge, sent } = await duckdbWorkerBridge(harness, {
      cache: { ttlMs: undefined, maxEntries: undefined } as never,
    }));
    await read();
    for (let i = 0; i < 99; i++) await bridge.query(`SELECT ${i}`);
    sent.length = 0;
    await read();
    expect(sent).toEqual([]);
    await bridge.query('SELECT 99');
    await bridge.query('SELECT 100');
    sent.length = 0;
    await bridge.query('SELECT 0');
    expect(sent).toEqual(['SELECT 0']);
    vi.setSystemTime(Date.now() + 31_000);
    await read();
    expect(sent).toEqual(['SELECT 0', READ]);
  });

  it('does not end with a statement the library sends about its own tables', async () => {
    await read();
    await bridge.query('CREATE OR REPLACE TABLE helper AS SELECT 1 AS y', undefined, own);
    sent.length = 0;
    await read();
    expect(sent).toEqual([]);
  });
});
