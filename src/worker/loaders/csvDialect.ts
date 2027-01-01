/**
 * How a CSV file is read: what is between its fields, where its rows start,
 * and the type of each column.
 *
 * DuckDB finds these itself when it reads a file, from the first 20,480 rows,
 * and casts a later value to the type they have: `0.4` in a column of whole
 * numbers loads as 0. So the loader has DuckDB look at every row first, and
 * hands it the answer.
 */

import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { quoteIdentifier, sqlString } from './common';

/** How one file is read, as `sniff_csv` finds it. */
export interface CSVDialect {
  delimiter: string;
  /** `''` for none, as in `escape` and `comment`. */
  quote: string;
  escape: string;
  comment: string;
  /** Written out, as in `\r\n` with two backslashes: what `new_line` takes. */
  newLine: string;
  /** Lines above the header, or above the first row without one. */
  skip: number;
  header: boolean;
  /** In the order of the file, with the names it gives them. */
  columns: { name: string; type: string }[];
  /** The one form of dates, and the one of timestamps, that DuckDB reads in a file. */
  dateFormat: string | null;
  timestampFormat: string | null;
}

/**
 * Have DuckDB find out how to read a file.
 *
 * @param options - Options of `read_csv`, as SQL, for what the app has said,
 *   and how many rows to look at.
 * @returns `null` when DuckDB finds no way to read it.
 */
export async function sniffCSV(
  conn: AsyncDuckDBConnection,
  fileName: string,
  options: readonly string[],
): Promise<CSVDialect | null> {
  let row: Record<string, unknown> | undefined;
  try {
    // Each name comes with a dot before it: Arrow's text decoder drops a
    // byte-order mark at the start of a text, and the file's own name has it.
    const result = await conn.query(
      `SELECT "Delimiter", "Quote", "Escape", "Comment", "NewLineDelimiter", "SkipRows", "HasHeader",
              "DateFormat", "TimestampFormat",
              list_transform("Columns", lambda c: '.' || struct_extract(c, 'name')) AS names,
              list_transform("Columns", lambda c: struct_extract(c, 'type')) AS types
       FROM sniff_csv(${[sqlString(fileName), ...options].join(', ')})`,
    );
    row = result.toArray()[0]?.toJSON() as Record<string, unknown> | undefined;
  } catch {
    return null;
  }
  if (!row) return null;
  // No character is written as the text `(empty)`.
  const character = (value: unknown): string => (value === '(empty)' ? '' : String(value));
  const text = (value: unknown): string | null => (value === null ? null : String(value));
  const types = Array.from(row['types'] as Iterable<unknown>, String);
  return {
    delimiter: character(row['Delimiter']),
    quote: character(row['Quote']),
    escape: character(row['Escape']),
    comment: character(row['Comment']),
    newLine: String(row['NewLineDelimiter']),
    skip: Number(row['SkipRows']),
    header: Boolean(row['HasHeader']),
    columns: Array.from(row['names'] as Iterable<unknown>, (name, i) => ({
      name: String(name).slice(1),
      type: types[i]!,
    })),
    dateFormat: text(row['DateFormat']),
    timestampFormat: text(row['TimestampFormat']),
  };
}

/**
 * The option that names a format, unless it is the ISO one. Without it
 * DuckDB casts, which reads the same dates and two forms more: `2024/03/15`,
 * and the `infinity` of PostgreSQL, which a format turns into 1900-01-01.
 */
function formatOption(name: 'dateformat' | 'timestampformat', format: string | null): string[] {
  return format === null || format.startsWith('%Y-%m-%d') ? [] : [`${name} = ${sqlString(format)}`];
}

/**
 * SQL that reads a file as `dialect` says, without another look at its rows.
 *
 * @param options - Options of `read_csv` that `dialect` does not hold.
 */
export function readCSV(
  fileName: string,
  dialect: CSVDialect,
  options: readonly string[] = [],
): string {
  const { columns } = dialect;
  return `read_csv(${[
    sqlString(fileName),
    'auto_detect = false',
    `delim = ${sqlString(dialect.delimiter)}`,
    `quote = ${sqlString(dialect.quote)}`,
    `escape = ${sqlString(dialect.escape)}`,
    `comment = ${sqlString(dialect.comment)}`,
    `new_line = ${sqlString(dialect.newLine)}`,
    `skip = ${dialect.skip}`,
    `header = ${dialect.header}`,
    `columns = {${columns.map((c) => `${sqlString(c.name)}: ${sqlString(c.type)}`).join(', ')}}`,
    ...formatOption('dateformat', dialect.dateFormat),
    ...formatOption('timestampformat', dialect.timestampFormat),
    ...options,
  ].join(', ')})`;
}

/** An offset from UTC other than zero after a time of day: `14:30:00+05:30`, `14:30-08`. */
const OFFSET = ':\\d{2}(\\.\\d+)?\\s*[-+][\\d:]*[1-9]';

/**
 * Make text of the columns whose dates DuckDB would change as it reads them.
 *
 * It picks a type by the first 2,048 rows and then asks of the others only
 * that they cast to it, and a cast to TIMESTAMP drops a UTC offset. As text,
 * the column converts after the load, if all of it does without a loss.
 *
 * @param options - Options of `read_csv` that `dialect` does not hold.
 */
export async function settleDates(
  conn: AsyncDuckDBConnection,
  fileName: string,
  dialect: CSVDialect,
  options: readonly string[],
): Promise<CSVDialect> {
  const text = readCSV(
    fileName,
    { ...dialect, columns: dialect.columns.map(({ name }) => ({ name, type: 'VARCHAR' })) },
    options,
  );
  const stamps = dialect.columns.filter((c) => c.type === 'TIMESTAMP');
  if (stamps.length === 0) return dialect;
  const found = await conn.query(
    `SELECT ${stamps
      .map((c, i) => `bool_or(regexp_matches(${quoteIdentifier(c.name)}, '${OFFSET}')) AS "${i}"`)
      .join(', ')} FROM ${text}`,
  );
  const zoned = found.toArray()[0]?.toJSON() as Record<string, unknown> | undefined;
  const changed = new Set(stamps.filter((_, i) => zoned?.[String(i)] === true));
  return {
    ...dialect,
    columns: dialect.columns.map((c) => (changed.has(c) ? { ...c, type: 'VARCHAR' } : c)),
  };
}

/**
 * SQL that reads a file the way DuckDB does by itself: for its error, once
 * {@link sniffCSV} found no way to read the file.
 *
 * Types and lines are DuckDB's to find again, from a sample. A row past the
 * sample that does not fit then fails the load, and the error names its line.
 * One within the sample gives an error about the whole file. So such a file
 * is read past a smaller sample, and the error of that is thrown if it names
 * a line.
 */
export async function readCSVUnaided(
  conn: AsyncDuckDBConnection,
  fileName: string,
  options: readonly string[],
): Promise<string> {
  const read = (more: readonly string[]): string =>
    `read_csv_auto(${[sqlString(fileName), ...options, ...more].join(', ')})`;
  try {
    await conn.query(`DESCRIBE SELECT * FROM ${read([])}`);
  } catch (err) {
    if (!options.some((option) => option.startsWith('sample_size'))) {
      try {
        await conn.query(`SELECT count(*) FROM ${read(['sample_size = 2048'])}`);
      } catch (closer) {
        if (closer instanceof Error && /\bLine: \d/.test(closer.message)) throw closer;
      }
    }
    throw err;
  }
  return read([]);
}
