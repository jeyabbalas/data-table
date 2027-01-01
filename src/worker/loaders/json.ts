/**
 * JSON data loader using DuckDB's native JSON parsing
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
import { checkDateFormats, columnsInFormats, readAs } from './dates';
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
const DATES_AS_TEXT = ["dateformat = '\u0001'", "timestampformat = '\u0001'"];

/**
 * A date in a form DuckDB guesses at, as an RE2 pattern for a value's JSON:
 * `03-04-2024` or `15-03-24`, with or without a time. The order of its parts
 * is never certain, as DuckDB reads each value in the first order that fits
 * it: April 3, and March 25 for the `03-25-2024` beside it.
 */
const GUESSED_DATE = '"\\s*\\d{1,2}-\\d{1,2}-\\d+[ :\\dAPM]*"([,}\\]]|$)';

/**
 * Whether a file may hold a {@link GUESSED_DATE}: a quick look at the bytes,
 * which spares nearly every file the query that finds its column.
 */
function mayGuessDates(bytes: Uint8Array): boolean {
  const digit = (i: number): boolean => bytes[i]! >= 0x30 && bytes[i]! <= 0x39;
  for (let dash = bytes.indexOf(0x2d); dash !== -1; dash = bytes.indexOf(0x2d, dash + 1)) {
    // One or two digits after a quote or a space,
    if (!digit(dash - 1)) continue;
    const before = bytes[digit(dash - 2) ? dash - 3 : dash - 2];
    if (before !== 0x22 && before !== 0x20) continue;
    // and one or two more before another dash and a digit.
    if (!digit(dash + 1)) continue;
    const second = digit(dash + 2) ? dash + 3 : dash + 2;
    if (bytes[second] === 0x2d && digit(second + 1)) return true;
  }
  return false;
}

/** The columns of `text`, out of those named, that hold a {@link GUESSED_DATE}. */
async function guessedDates(
  conn: AsyncDuckDBConnection,
  text: string,
  names: readonly string[],
): Promise<string[]> {
  const result = await conn.query(
    `SELECT ${names
      .map(
        (name, i) =>
          `bool_or(regexp_matches(CAST(to_json(${quoteIdentifier(name)}) AS VARCHAR), '${GUESSED_DATE}')) AS "${i}"`,
      )
      .join(', ')} FROM ${text}`,
  );
  const found = result.toArray()[0]?.toJSON() as Record<string, unknown> | undefined;
  return names.filter((_, i) => found?.[String(i)] === true);
}

/**
 * SQL for a read of a file, with the columns in `replaced` taken from a
 * second read of it: by the SQL given for each, and row by row, as every read
 * lists the rows in the order of the file.
 */
function withColumnsOf(
  source: string,
  second: string,
  replaced: ReadonlyMap<string, string>,
): string {
  if (replaced.size === 0) return source;
  const names = Array.from(replaced.keys(), quoteIdentifier);
  const columns = Array.from(replaced, ([name, sql]) => `${sql} AS ${quoteIdentifier(name)}`);
  return `(SELECT a.* REPLACE (${names.map((name) => `b.${name} AS ${name}`).join(', ')})
    FROM ${source} a POSITIONAL JOIN (SELECT ${columns.join(', ')} FROM ${second}) b)`;
}

/**
 * SQL that reads some keys of a file's objects as the text the file has, each
 * under the name of its column.
 *
 * @param keys - The keys, by these names.
 */
function keysAsText(fileName: string, layout: string, keys: ReadonlyMap<string, string>): string {
  const columns = Array.from(keys.values(), (key) => `${sqlString(key)}: 'VARCHAR'`);
  const named = Array.from(
    keys,
    ([name, key]) => `${quoteIdentifier(key)} AS ${quoteIdentifier(name)}`,
  );
  return `(SELECT ${named.join(', ')}
    FROM read_json(${sqlString(fileName)}, ${layout}, columns = {${columns.join(', ')}}))`;
}

/**
 * Reject a type for a column that DuckDB has renamed: a key that differs from
 * another one in letter case only, as `ID` beside `id`, is its column `ID_1`.
 * By that name, {@link keysAsText} finds no key and reads NULLs.
 *
 * @param names - The columns the app gave types, out of `all`.
 */
async function rejectRenamedKeys(
  conn: AsyncDuckDBConnection,
  text: string,
  asWritten: string,
  names: readonly string[],
  all: readonly string[],
): Promise<void> {
  const known = new Set(all.map((name) => name.toLowerCase()));
  for (const name of names) {
    const base = /^(.+)_\d+$/s.exec(name)?.[1];
    if (base === undefined || !known.has(base.toLowerCase())) continue;
    const col = quoteIdentifier(name);
    const result = await conn.query(
      `SELECT count(a.${col}) > 0 AND count(b.${col}) = 0 AS renamed
       FROM ${text} a POSITIONAL JOIN ${asWritten} b`,
    );
    if (result.toArray()[0]?.toJSON()['renamed'] === true) {
      throw invalidOptionError(
        'json.types',
        `"${name}" is a key of the file that differs from "${base}" in letter case only, and was renamed: its type cannot be set`,
      );
    }
  }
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

  const { bytes, warnings } = textBytes(data, 'json', options);

  // Detect format if not specified
  const format = options.format || (isNDJSON(bytes) ? 'ndjson' : 'array');

  // Before DuckDB takes the bytes over.
  const mayGuess = mayGuessDates(bytes);

  // Register file with DuckDB's virtual filesystem
  const fileName = sourceFileName('json');
  await db.registerFileBuffer(fileName, bytes);

  try {
    const layout = format === 'ndjson' ? "format = 'newline_delimited'" : "format = 'array'";
    const jsonOptions: string[] = [layout, 'auto_detect = true'];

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

    await checkDateFormats(conn, 'json', options);
    const types = givenTypes('json', options.types);

    // DuckDB types a column by the first 20,480 objects by itself, casts what
    // comes later to that type, and fails on a key it has not seen. So look at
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
    const names = source.rows.map((row) => String(row['column_name']));
    checkColumnsInFile('json.types', 'Columns of json.types', names, [...types.keys()]);

    // Read again with the dates as text: the columns that hold one whose order
    // is not certain, and those that a format of the app's fits.
    const free = source.rows.filter((row) => !types.has(String(row['column_name'])));
    const ofType = (pattern: RegExp): string[] =>
      free
        .filter((row) => pattern.test(String(row['column_type'])))
        .map((row) => String(row['column_name']));
    const dated = ofType(/\b(DATE|TIME)/);
    const text = source.bare(read([...sample, ...DATES_AS_TEXT]));
    const replaced = new Map<string, string>();
    if (mayGuess && dated.length > 0) {
      for (const name of await guessedDates(conn, text, dated)) {
        replaced.set(name, quoteIdentifier(name));
      }
    }
    const strings = ofType(/^(VARCHAR|DATE|TIMESTAMP.*)$/);
    for (const [name, sql] of await columnsInFormats(conn, text, strings, options)) {
      replaced.set(name, sql);
    }

    // And once more as the file has them, the columns the app gave a type: a
    // cast comes too late for an id that is a DOUBLE by then.
    const keys = new Map(
      Array.from(types.keys(), (name) => [name, source.inFile[names.indexOf(name)]!]),
    );
    const asWritten = keysAsText(fileName, layout, keys);
    await rejectRenamedKeys(conn, text, asWritten, [...types.keys()], names);
    const typed = new Map(
      Array.from(types, ([name, type]) => [name, readAs(name, type, options, 'json')]),
    );
    const settled = (relation: string): string =>
      withColumnsOf(withColumnsOf(relation, text, replaced), asWritten, typed);

    const create = (relation: string) =>
      conn.query(
        `CREATE OR REPLACE TABLE ${tbl} AS SELECT CAST(row_number() OVER () - 1 AS BIGINT) AS ${quoteIdentifier(ROWID_COLUMN)}, * FROM ${relation}`,
      );
    try {
      await create(settled(source.relation));
    } catch (err) {
      // DuckDB can guess a type for a column of dates that it then cannot
      // read, as for a date followed by a timestamp. Read them as text.
      if (dated.length === 0) throw wrapReservedColumnError(err);
      try {
        await create(settled(text));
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
