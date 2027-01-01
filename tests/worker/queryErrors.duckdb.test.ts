/**
 * The message of a query that fails, on a real DuckDB.
 *
 * Queries run through duckdb-wasm's pending-query API (`conn.send`), which
 * hands a parser error over as raw JSON, where `conn.query` formats it:
 * `{"exception_type":"Parser","exception_message":"syntax error at …",…}`.
 * The dialogs, `addDerivedColumn`, `validateSQLFilter` and
 * `QueryError.message` all showed that text. The worker takes the message out
 * of it, in the form every other DuckDB error has.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { QueryError } from '@/core/errors';
import { StateActions } from '@/core/Actions';
import { createTableState } from '@/core/State';
import type { WorkerBridge } from '@/data/WorkerBridge';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: WorkerBridge;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn, harness.db);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

async function failure(sql: string): Promise<Error> {
  return bridge.query(sql).then(
    () => {
      throw new Error(`ran: ${sql}`);
    },
    (error: Error) => error,
  );
}

describe('the message of a failed query', () => {
  it('is DuckDB’s own words for a parser error, not JSON', async () => {
    const error = await failure('SELECT (1 +');
    expect(error).toBeInstanceOf(QueryError);
    expect(error.message).toBe('Parser Error: syntax error at end of input');
  });

  it('is left alone for every other error', async () => {
    expect((await failure('SELECT nope FROM range(1)')).message).toMatch(
      /^Binder Error: Referenced column "nope" not found/,
    );
    expect((await failure("SELECT CAST('x' AS INTEGER)")).message).toMatch(
      /^Conversion Error: Could not convert string 'x'/,
    );
  });

  it('is left alone when the SQL itself raised JSON', async () => {
    const json = '{"exception_type":"Parser","exception_message":"made up"}';
    expect((await failure(`SELECT error('${json}')`)).message).toContain(json);
  });

  it('reaches validateSQLFilter and addDerivedColumn as plain text', async () => {
    const actions = new StateActions(createTableState(), bridge);
    await actions.loadData('a,b\n1,2\n', { format: 'csv', tableName: 'messages' });

    const filter = await actions.validateSQLFilter('a > (');
    expect(filter.valid).toBe(false);
    expect(filter.error).toMatch(/syntax error at/);
    expect(filter.error).not.toMatch(/[{}]/);

    const added = await actions.addDerivedColumn({
      kind: 'expression',
      name: 'c',
      expression: 'a +',
    });
    expect(added.success).toBe(false);
    if (added.success) return;
    expect(added.error).toMatch(/syntax error at/);
    expect(added.error).not.toMatch(/[{}]/);
  });
});
