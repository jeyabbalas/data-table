/**
 * CSV data loader using DuckDB's native CSV parsing
 */

import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { generateTableName } from '../../core/tableNames';
import { ROWID_COLUMN, type ColumnSchema } from '../../core/types';
import { mapDuckDBType } from '../../data/SchemaDetector';
import { getDatabase, getConnection } from '../duckdb';
import {
  checkColumnsInFile,
  describeSource,
  enhanceSchemaTypes,
  givenTypes,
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
import {
  datedColumns,
  dialectWarnings,
  findDialect,
  headLines,
  readCSV,
  readCSVAsText,
  readCSVUnaided,
  unifyLineEnds,
  type CSVDialect,
} from './csvDialect';
import {
  checkDateFormats,
  columnsInFormats,
  isTemporalType,
  readAs,
  uncertainDates,
  type DateFormats,
} from './dates';
import { textBytes } from './textSource';
import type { LoadResult, CSVLoadOptions } from './types';

/**
 * SQL that reads a file as `dialect` says, with two exceptions. A column the
 * app gave a type is read as that. And of the others, a column that the app's
 * formats fit is read in them, and one whose dates are not certain stays text.
 *
 * @param types - The app's types, by the names the table will have.
 * @param nullValues - The `nullstr` option, if the app gave one.
 * @param sampled - Whether `dialect` comes from some of the rows only.
 */
async function readTypedCSV(
  conn: AsyncDuckDBConnection,
  fileName: string,
  dialect: CSVDialect,
  nullValues: readonly string[],
  types: ReadonlyMap<string, string>,
  formats: DateFormats,
  sampled: boolean,
): Promise<string> {
  const text = readCSVAsText(fileName, dialect, nullValues);
  const given = new Map<string, string>();
  if (types.size > 0) {
    const { rows } = await describeSource(conn, text);
    const names = rows.map((row) => String(row['column_name']));
    checkColumnsInFile('csv.types', 'Columns of csv.types', names, [...types.keys()]);
    dialect.columns.forEach((c, i) => {
      const type = types.get(names[i]!);
      if (type) given.set(c.name, type);
    });
  }

  const free = dialect.columns.map((c) => c.name).filter((name) => !given.has(name));
  const converted = await columnsInFormats(conn, text, free, formats);
  // A column of dates whose order is certain needs no format with its type.
  const dated = datedColumns(dialect).filter(
    (c) => !converted.has(c.name) && (given.get(c.name) ?? c.type) === c.type,
  );
  const uncertain = await uncertainDates(conn, text, dated, sampled);
  const columns = dialect.columns.map((c) => {
    const type = given.get(c.name);
    if (type && !isTemporalType(type)) return { ...c, type };
    if (type && (type !== c.type || uncertain.has(c.name))) {
      converted.set(c.name, readAs(c.name, type, formats, 'csv'));
    }
    return converted.has(c.name) || uncertain.has(c.name) ? { ...c, type: 'VARCHAR' } : c;
  });
  const source = readCSV(fileName, { ...dialect, columns }, nullValues);
  if (converted.size === 0) return source;
  const replaced = Array.from(converted, ([name, sql]) => `${sql} AS ${quoteIdentifier(name)}`);
  return `(SELECT * REPLACE (${replaced.join(', ')}) FROM ${source})`;
}

/**
 * Load CSV data into a DuckDB table
 *
 * @param data - CSV content as string or ArrayBuffer
 * @param options - CSV loading options
 * @param context - Optional explicit { db, conn } to use instead of the
 *   module-level singletons in `./duckdb.ts`. When omitted, falls back to
 *   `getDatabase()` / `getConnection()`. Internal seam for tests that drive
 *   loaders against a Node-built DuckDB without going through the worker
 *   IPC; production callers (worker.ts) omit it.
 * @returns LoadResult with table name, row count, and columns
 */
export async function loadCSV(
  data: string | ArrayBuffer,
  options: CSVLoadOptions = {},
  context?: LoaderContext,
): Promise<LoadResult> {
  const db = context?.db ?? getDatabase();
  const conn = context?.conn ?? getConnection();
  const tableName = options.tableName || generateTableName('table');

  // DuckDB's session time zone, UTC unless given; see SourceOptions.timezone.
  await setSessionTimeZone(conn, options.timezone);

  const { bytes, warnings } = textBytes(data, 'csv', options);

  // Before DuckDB takes the bytes over.
  const lines = headLines(bytes);

  // Register file with DuckDB's virtual filesystem
  const fileName = sourceFileName('csv');
  await db.registerFileBuffer(fileName, bytes);

  try {
    // What the app says of the file, as options of read_csv.
    const csvOptions: string[] = [];
    // Without a sample size, or with -1, the types follow from every row.
    const sample: string[] = [];

    if (options.delimiter) {
      if (options.delimiter.length !== 1 || /[\n\r\0]/.test(options.delimiter)) {
        throw invalidOptionError(
          'csv.delimiter',
          'CSV delimiter must be a single character, not a line break or NUL',
        );
      }
      csvOptions.push(`delim = ${sqlString(options.delimiter)}`);
    }

    if (options.header !== undefined) {
      csvOptions.push(`header = ${Boolean(options.header)}`);
    }

    if (options.sampleSize !== undefined) {
      const n = Number(options.sampleSize);
      if (!Number.isInteger(n) || (n <= 0 && n !== -1)) {
        throw invalidOptionError(
          'csv.sampleSize',
          'CSV sampleSize must be a positive integer or -1',
        );
      }
      if (n !== -1) sample.push(`sample_size = ${n}`);
    }

    const skip = options.skip === undefined ? undefined : Number(options.skip);
    if (skip !== undefined && (!Number.isInteger(skip) || skip < 0)) {
      throw invalidOptionError('csv.skip', 'CSV skip must be a non-negative integer');
    }

    const nullValues: string[] = [];
    if (options.nullValues !== undefined) {
      const values: readonly unknown[] = Array.isArray(options.nullValues)
        ? options.nullValues
        : [];
      if (values.length === 0 || values.some((v) => typeof v !== 'string' || v.includes('\0'))) {
        throw invalidOptionError(
          'csv.nullValues',
          'CSV nullValues must be a non-empty array of strings without NUL characters',
        );
      }
      nullValues.push(`nullstr = [${values.map((v) => sqlString(v as string)).join(', ')}]`);
      csvOptions.push(...nullValues);
    }

    await checkDateFormats(conn, 'csv', options);
    const types = givenTypes('csv', options.types);

    const find = () =>
      findDialect(
        { db, conn },
        fileName,
        [...csvOptions, ...(sample.length > 0 ? sample : ['sample_size = -1'])],
        skip,
        lines,
      );
    const dialect = (await find()) ?? ((await unifyLineEnds(db, fileName)) ? await find() : null);
    const relation = dialect
      ? await readTypedCSV(conn, fileName, dialect, nullValues, types, options, sample.length > 0)
      : await readCSVUnaided(conn, fileName, [
          ...csvOptions,
          ...(skip === undefined ? [] : [`skip = ${skip}`]),
          ...sample,
        ]);

    // Inject a synthetic __rowid__ as the first column of a new table.
    // DuckDB silently aliases a duplicate column name in the projection
    // (producing __rowid___1) rather than throwing, so preflight with
    // DESCRIBE to reject sources that already have a __rowid__ column.
    // The wrapReservedColumnError catch below stays as defense-in-depth
    // in case future DuckDB versions throw instead of aliasing.
    const source = await describeSource(conn, relation);
    if (source.rows.some((row) => String(row.column_name) === ROWID_COLUMN)) {
      throw makeReservedColumnError();
    }

    if (dialect) {
      warnings.push(...(await dialectWarnings(conn, fileName, dialect, lines, skip !== undefined)));
    }

    const tbl = quoteIdentifier(tableName);
    // Always cast __rowid__ to BIGINT, regardless of row count. The original
    // plan called for a conditional INTEGER/BIGINT cast based on row count,
    // but the unconditional BIGINT keeps loaders symmetrical and lets every
    // getColumnValues consumer rely on a single typed-array shape
    // (BigInt64Array) for the rowid column. The reserved-name guard above
    // takes that one spelling only: DuckDB ignores letter case, so a source's
    // "__RowID__" collides and loads as "__RowID___1".
    const createSql = `CREATE OR REPLACE TABLE ${tbl} AS SELECT CAST(row_number() OVER () - 1 AS BIGINT) AS ${quoteIdentifier(ROWID_COLUMN)}, * FROM ${source.relation}`;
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
    describeRows = await enhanceSchemaTypes(conn, tableName, describeRows, types);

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

/**
 * Drop a table from DuckDB
 *
 * @param tableName - Name of the table to drop
 * @param context - Optional explicit { conn }; see {@link loadCSV} for rationale.
 */
export async function dropTable(tableName: string, context?: LoaderContext): Promise<void> {
  const conn = context?.conn ?? getConnection();
  await conn.query(`DROP TABLE IF EXISTS ${quoteIdentifier(tableName)}`);
}
