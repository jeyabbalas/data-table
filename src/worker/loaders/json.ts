/**
 * JSON data loader using DuckDB's native JSON parsing
 */

import { generateTableName } from '../../core/tableNames';
import { ROWID_COLUMN, type ColumnSchema } from '../../core/types';
import { mapDuckDBType } from '../../data/SchemaDetector';
import { getDatabase, getConnection } from '../duckdb';
import {
  describeSource,
  enhanceSchemaTypes,
  quoteIdentifier,
  wrapReservedColumnError,
  makeReservedColumnError,
  dropSourceFile,
  invalidOptionError,
  setSessionTimeZone,
  sourceFileName,
  sqlString,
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
 * Whether the types DuckDB finds in the first objects suit all of them, given
 * the `DESCRIBE` rows of both. A column of text takes any later value as it
 * stands, so it may stay text where every object would make it JSON, in which
 * strings have quotes around them.
 */
function suitsEveryRow(
  sampled: Record<string, unknown>[],
  everyRow: Record<string, unknown>[],
): boolean {
  return (
    sampled.length === everyRow.length &&
    sampled.every((column, i) => {
      const { column_name: name, column_type: type } = everyRow[i]!;
      return (
        column['column_name'] === name &&
        (column['column_type'] === type || (column['column_type'] === 'VARCHAR' && type === 'JSON'))
      );
    })
  );
}

/**
 * Options of `read_json` under which dates and timestamps stay text, inside
 * lists and objects too: no value fits these formats.
 */
const DATES_AS_TEXT = ["dateformat = '\\u0001'", "timestampformat = '\\u0001'"];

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

  const { bytes, warnings } = textBytes(data, 'json', options);

  // Detect format if not specified
  const format = options.format || (isNDJSON(bytes) ? 'ndjson' : 'array');

  // Register file with DuckDB's virtual filesystem
  const fileName = sourceFileName('json');
  await db.registerFileBuffer(fileName, bytes);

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

    const sample: string[] = [];
    if (options.sampleSize !== undefined) {
      const n = Number(options.sampleSize);
      if (!Number.isInteger(n) || (n <= 0 && n !== -1)) {
        throw invalidOptionError(
          'json.sampleSize',
          'JSON sampleSize must be a positive integer or -1',
        );
      }
      sample.push(`sample_size = ${n}`);
    }

    if (options.maxDepth) {
      const n = Number(options.maxDepth);
      if (!Number.isInteger(n) || n <= 0) {
        throw invalidOptionError('json.maxDepth', 'JSON maxDepth must be a positive integer');
      }
      jsonOptions.push(`maximum_depth = ${n}`);
    }

    // DuckDB types a column by the first 20,480 objects by itself, casts what
    // comes later to that type, and drops a key it has not seen. So look at
    // every object too, and if that changes a column, read them all before
    // typing any, which takes longer. The types are not handed on: with types
    // given, DuckDB drops the offset of `10:00:00+05:30`.
    const read = (more: readonly string[]): string =>
      `read_json_auto(${[sqlString(fileName), ...jsonOptions, ...more].join(', ')})`;
    let source = await describeSource(conn, read(sample));
    if (sample.length === 0) {
      const everyRow = await describeSource(conn, read(['sample_size = -1']));
      if (!suitsEveryRow(source.rows, everyRow.rows)) {
        sample.push('sample_size = -1');
        source = everyRow;
      }
    }

    // Inject a synthetic __rowid__ as the first column of a new table.
    // DuckDB silently aliases a duplicate column name in the projection
    // (producing __rowid___1) rather than throwing, so preflight with
    // DESCRIBE to reject sources that already have a __rowid__ column.
    // The wrapReservedColumnError catch below stays as defense-in-depth.
    if (source.rows.some((row) => String(row.column_name) === ROWID_COLUMN)) {
      throw makeReservedColumnError();
    }

    const tbl = quoteIdentifier(tableName);
    // Always cast __rowid__ to BIGINT — see the matching note in csv.ts for
    // the rationale (single typed-array shape on read, symmetry across
    // loaders), and for a source's "__RowID__".
    const create = (relation: string) =>
      conn.query(
        `CREATE OR REPLACE TABLE ${tbl} AS SELECT CAST(row_number() OVER () - 1 AS BIGINT) AS ${quoteIdentifier(ROWID_COLUMN)}, * FROM ${relation}`,
      );
    try {
      await create(source.relation);
    } catch (err) {
      // DuckDB can guess a type for a column of dates that it then cannot
      // read, as for a date followed by a timestamp. Read them as text.
      if (!source.rows.some((row) => /\b(DATE|TIME)/.test(String(row['column_type'])))) {
        throw wrapReservedColumnError(err);
      }
      try {
        await create((await describeSource(conn, read([...sample, ...DATES_AS_TEXT]))).relation);
      } catch {
        throw wrapReservedColumnError(err);
      }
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

    return { tableName, rowCount, columns, schema, warnings };
  } finally {
    // Clean up virtual file
    await dropSourceFile(db, fileName);
  }
}
