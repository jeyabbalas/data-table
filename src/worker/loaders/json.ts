/**
 * JSON data loader using DuckDB's native JSON parsing
 */

import { generateTableName } from '../../core/tableNames';
import { ROWID_COLUMN, type ColumnSchema } from '../../core/types';
import { mapDuckDBType } from '../../data/SchemaDetector';
import { getDatabase, getConnection } from '../duckdb';
import {
  enhanceSchemaTypes,
  quoteIdentifier,
  wrapReservedColumnError,
  makeReservedColumnError,
  dropSourceFile,
  invalidOptionError,
  setSessionTimeZone,
  sourceFileName,
  type LoaderContext,
} from './common';
import { textBytes } from './textSource';
import type { LoadResult, JSONLoadOptions } from './types';

/**
 * Whether `bytes` hold NDJSON (newline-delimited JSON): one object per line,
 * not wrapped in an array. Told by how they start, as a JSON array cannot
 * start with `{`. Some lines may be `null`, the first one too.
 */
function isNDJSON(bytes: Uint8Array): boolean {
  let start = 0;
  while ([0x20, 0x09, 0x0a, 0x0d].includes(bytes[start] ?? -1)) start++;
  const head = new TextDecoder().decode(bytes.subarray(start, start + 6));
  return /^(\{|null\r?\n)/.test(head);
}

/**
 * Load JSON data into a DuckDB table
 *
 * Supports:
 * - Array of objects: [{"a": 1}, {"a": 2}]
 * - Newline-delimited JSON (NDJSON): {"a": 1}\n{"a": 2}
 *
 * @param data - JSON content as string or ArrayBuffer
 * @param options - JSON loading options
 * @param context - Optional explicit { db, conn }; see {@link loadCSV} for
 *   the rationale. Production callers (worker.ts) omit it.
 * @returns LoadResult with table name, row count, and columns
 */
export async function loadJSON(
  data: string | ArrayBuffer,
  options: JSONLoadOptions = {},
  context?: LoaderContext,
): Promise<LoadResult> {
  const db = context?.db ?? getDatabase();
  const conn = context?.conn ?? getConnection();
  const tableName = options.tableName || generateTableName('json_table');

  // DuckDB's session time zone, UTC unless given; see SourceOptions.timezone.
  await setSessionTimeZone(conn, options.timezone);

  const content = textBytes(data);

  // Detect format if not specified
  const format = options.format || (isNDJSON(content) ? 'ndjson' : 'array');

  // Register file with DuckDB's virtual filesystem
  const fileName = sourceFileName('json');
  await db.registerFileBuffer(fileName, content);

  try {
    // Build read_json options
    const jsonOptions: string[] = [];

    // Set format based on detection or user specification
    if (format === 'ndjson') {
      jsonOptions.push("format = 'newline_delimited'");
    } else {
      jsonOptions.push("format = 'array'");
    }

    // Enable auto-detection of types
    jsonOptions.push('auto_detect = true');

    if (options.sampleSize !== undefined) {
      const n = Number(options.sampleSize);
      if (!Number.isInteger(n) || (n <= 0 && n !== -1)) {
        throw invalidOptionError(
          'json.sampleSize',
          'JSON sampleSize must be a positive integer or -1',
        );
      }
      jsonOptions.push(`sample_size = ${n}`);
    }

    if (options.maxDepth) {
      const n = Number(options.maxDepth);
      if (!Number.isInteger(n) || n <= 0) {
        throw invalidOptionError('json.maxDepth', 'JSON maxDepth must be a positive integer');
      }
      jsonOptions.push(`maximum_depth = ${n}`);
    }

    // Inject a synthetic __rowid__ as the first column of a new table.
    // DuckDB silently aliases a duplicate column name in the projection
    // (producing __rowid___1) rather than throwing, so preflight with
    // DESCRIBE to reject sources that already have a __rowid__ column.
    // The wrapReservedColumnError catch below stays as defense-in-depth.
    const optionsStr = `, ${jsonOptions.join(', ')}`;
    const probeResult = await conn.query(
      `DESCRIBE SELECT * FROM read_json_auto('${fileName}'${optionsStr})`,
    );
    const probeColumns = probeResult.toArray().map((row) => String(row.toJSON().column_name));
    if (probeColumns.includes(ROWID_COLUMN)) {
      throw makeReservedColumnError();
    }

    const tbl = quoteIdentifier(tableName);
    // Always cast __rowid__ to BIGINT — see the matching note in csv.ts for
    // the rationale (single typed-array shape on read, symmetry across
    // loaders). The reserved-name guard above is case-sensitive.
    const createSql = `CREATE OR REPLACE TABLE ${tbl} AS SELECT CAST(row_number() OVER () - 1 AS BIGINT) AS ${quoteIdentifier(ROWID_COLUMN)}, * FROM read_json_auto('${fileName}'${optionsStr})`;
    try {
      await conn.query(createSql);
    } catch (err) {
      throw wrapReservedColumnError(err);
    }

    // Get row count
    const countResult = await conn.query(`SELECT COUNT(*) as count FROM ${tbl}`);
    const rowCount = Number(countResult.toArray()[0]?.toJSON().count || 0);

    // Get full schema info from DESCRIBE
    const describeResult = await conn.query(`DESCRIBE ${tbl}`);
    let describeRows = describeResult.toArray().map((row) => row.toJSON());

    // Enhance schema by detecting and converting string columns to appropriate types
    // This detects ISO timestamps in VARCHAR columns and converts them to TIMESTAMP
    describeRows = await enhanceSchemaTypes(conn, tableName, describeRows);

    const columns = describeRows.map((row) => String(row.column_name));
    const schema = describeRows.map((row) => {
      const name = String(row.column_name);
      const entry: ColumnSchema = {
        name,
        type: mapDuckDBType(String(row.column_type)),
        nullable: row.null === 'YES',
        originalType: String(row.column_type),
      };
      if (name === ROWID_COLUMN) entry.system = true;
      return entry;
    });

    return { tableName, rowCount, columns, schema };
  } finally {
    // Clean up virtual file
    await dropSourceFile(db, fileName);
  }
}
