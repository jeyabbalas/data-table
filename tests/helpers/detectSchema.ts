/**
 * The schema of a table that a test made with SQL of its own.
 *
 * In the library, a load returns the schema and the worker reads it
 * (`src/worker/loaders/`), so nothing there asks DuckDB for one later.
 */
import type { ColumnSchema } from '@/core/types';
import { mapDuckDBType } from '@/data/SchemaDetector';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { quoteIdentifier } from '@/filters/FilterSQL';

/** A row of DuckDB's `DESCRIBE`: the columns read here. */
interface DescribeRow {
  column_name: string;
  column_type: string;
  /** `'YES'` or `'NO'`. */
  null: string;
}

/** The columns of `tableName`, as DuckDB describes them. */
export async function detectSchema(
  tableName: string,
  bridge: WorkerBridge,
): Promise<ColumnSchema[]> {
  const rows = await bridge.query<DescribeRow>(`DESCRIBE ${quoteIdentifier(tableName)}`);
  return rows.map((row) => ({
    name: row.column_name,
    type: mapDuckDBType(row.column_type),
    nullable: row.null === 'YES',
    originalType: row.column_type,
  }));
}
