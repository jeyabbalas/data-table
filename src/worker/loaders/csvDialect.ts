/**
 * How a CSV file is read: what is between its fields, where its rows start,
 * and the type of each column.
 *
 * DuckDB finds these itself when it reads a file, from the first 20,480 rows,
 * and casts a later value to the type they have: `0.4` in a column of whole
 * numbers loads as 0. So the loader has DuckDB look at every row first, and
 * hands it the answer.
 */

import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { LoadWarning } from '../../data/sourceOptions';
import { dropSourceFile, quoteIdentifier, sqlString, type LoaderContext } from './common';
import type { DatedColumn } from './dates';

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
  /** Whether rows shorter than the others are filled with NULLs. */
  padded: boolean;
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
    padded: options.includes(PADDING),
  };
}

/** The option of `read_csv` that fills short rows. */
const PADDING = 'null_padding = true';

/**
 * Options to look with for a dialect that fills short rows. DuckDB would take
 * `#` for the start of a comment, and leave out the rows that start with it.
 */
const PADDED_LOOK = [PADDING, "comment = ''"];

/** The most lines above a table that are taken for titles when its rows are uneven. */
const TITLE_LINES = 20;

/** How much of a file {@link headLines} takes. */
const HEAD_BYTES = 1 << 20;

/** The first lines of a file, as far as they say how its rows are laid out. */
export function headLines(bytes: Uint8Array): string[] {
  return new TextDecoder().decode(bytes.subarray(0, HEAD_BYTES)).split(/\r\n|\n|\r/);
}

/** How many fields a line has, going by `dialect`. */
function fieldCount(line: string, { delimiter, quote }: CSVDialect): number {
  const quoted = quote === "'" ? /'[^']*('|$)/g : /"[^"]*("|$)/g;
  return line.replace(quoted, '').split(delimiter).length;
}

/** The rows that `lines` hold: a line break inside quotes ends none. */
function records(lines: readonly string[], { quote }: CSVDialect): string[] {
  if (quote === '') return [...lines];
  const rows: string[] = [];
  let open = false;
  for (const line of lines) {
    if (open) rows[rows.length - 1] += `\n${line}`;
    else rows.push(line);
    if (line.split(quote).length % 2 === 0) open = !open;
  }
  return rows;
}

/** How many fields most rows have, how many rows these are, and out of how many. */
function usualFields(
  lines: readonly string[],
  dialect: CSVDialect,
): { fields: number; count: number; of: number } {
  const counts = new Map<number, number>();
  const rows = records(lines, dialect).filter((row) => row.trim() !== '');
  for (const row of rows) {
    const fields = fieldCount(row, dialect);
    counts.set(fields, (counts.get(fields) ?? 0) + 1);
  }
  const [fields, count] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0]);
  return { fields, count, of: rows.length };
}

/** Whether a line above the table is neither blank nor a `#` comment. */
function saysSomething(line: string): boolean {
  return line.trim() !== '' && !line.startsWith('#');
}

/** Where line `n` of a file starts, counting from 0. */
function lineStart(bytes: Uint8Array, n: number): number {
  let i = 0;
  for (let line = 0; line < n && i < bytes.length; i++) {
    if (bytes[i] === 0x0a || (bytes[i] === 0x0d && bytes[i + 1] !== 0x0a)) line++;
  }
  return i;
}

/**
 * {@link sniffCSV} with short rows filled up, from line `skip` on.
 *
 * Told to skip lines, DuckDB finds no table whose first rows are the short
 * ones, so it gets a copy of the file without these lines.
 */
async function sniffPadded(
  { db, conn }: Required<LoaderContext>,
  fileName: string,
  options: readonly string[],
  skip: number,
): Promise<CSVDialect | null> {
  if (skip === 0) return sniffCSV(conn, fileName, [...options, ...PADDED_LOOK]);
  const rest = `${fileName}.rest`;
  try {
    const bytes = await db.copyFileToBuffer(fileName);
    await db.registerFileBuffer(rest, bytes.subarray(lineStart(bytes, skip)));
    const dialect = await sniffCSV(conn, rest, [...options, ...PADDED_LOOK]);
    return dialect && { ...dialect, skip: dialect.skip + skip };
  } catch {
    // No room for the copy.
    return null;
  } finally {
    await dropSourceFile(db, rest);
  }
}

/**
 * Find out how to read a file whose rows may differ in length.
 *
 * {@link sniffCSV} alone drops the rows above a longer one, as if they were
 * titles, and puts a file with one short row into a single text column, or
 * finds no way to read it. Then it looks again with the short rows filled up,
 * and that answer is taken where the file bears it out.
 *
 * @param options - What the app says of the file, as options of `read_csv`.
 * @param skip - How many lines the app has the loader skip, if it says.
 * @param lines - The file's {@link headLines}.
 */
export async function findDialect(
  context: Required<LoaderContext>,
  fileName: string,
  options: readonly string[],
  skip: number | undefined,
  lines: readonly string[],
): Promise<CSVDialect | null> {
  const plain = await sniffCSV(
    context.conn,
    fileName,
    skip === undefined ? options : [...options, `skip = ${skip}`],
  );
  const dropped =
    plain && skip === undefined ? lines.slice(0, plain.skip).filter(saysSomething) : [];
  const oneText = plain?.columns.length === 1 && plain.columns[0]!.type === 'VARCHAR';
  if (plain && !oneText && dropped.length === 0) return plain;

  let padded = await sniffPadded(context, fileName, options, skip ?? 0);
  if (padded && skip === undefined) {
    // With padding, DuckDB takes a title for a short row, and the header for
    // the next. The table starts with the first line of several fields, and
    // with one that starts with `#` only if it has as many as a row.
    const dialect = padded;
    const usual = usualFields(lines, dialect).fields;
    const first = lines.findIndex((line) => {
      const fields = fieldCount(line, dialect);
      return (
        fields > 1 && (saysSomething(line) || fields === usual || fields === dialect.columns.length)
      );
    });
    if (first > dialect.skip && first <= TITLE_LINES) {
      padded = await sniffPadded(context, fileName, options, first);
      // Where the table starts was told by this delimiter.
      if (padded?.delimiter !== dialect.delimiter) return plain;
    }
  }
  if (!padded || padded.columns.length < 2) return plain;
  if (!plain) return padded;

  const isTyped = (c: { type: string }): boolean => c.type !== 'VARCHAR';
  if (oneText) {
    // A table, or one column of values with commas in some? In a table, most
    // rows have the same number of fields. Lines above them could be the name
    // and first values of the one column: they are titles if the table has a
    // header, a column that is not text, and more such rows than there are
    // lines above.
    const { fields, count, of } = usualFields(lines.slice(padded.skip), padded);
    const titles = lines.slice(0, padded.skip).filter(saysSomething).length;
    const isTable =
      fields > 1 &&
      count * 2 >= of &&
      (titles === 0 || (padded.header && count > titles && padded.columns.some(isTyped)));
    return isTable ? padded : plain;
  }

  // Short rows above longer ones, or a header, or a block of names and values
  // above a table? A header alone that is short names no column for certain:
  // R writes one without a name for the first. And a block turns the columns
  // of numbers below it into text. Where all is text, only its length tells.
  const above = dropped.filter((line) => fieldCount(line, plain) > 1).length;
  const rowsLost = plain.columns.some(isTyped)
    ? above > 1 && !plain.columns.some((c, i) => isTyped(c) && !isTyped(padded.columns[i] ?? c))
    : above > TITLE_LINES;
  return rowsLost ? padded : plain;
}

/**
 * Give a file that mixes Windows and Unix line ends the Unix ones throughout,
 * as no option has DuckDB read both. The file is in memory twice meanwhile.
 *
 * @returns Whether the file had both.
 */
export async function unifyLineEnds(db: AsyncDuckDB, fileName: string): Promise<boolean> {
  const bytes = await db.copyFileToBuffer(fileName);
  let length = 0;
  let windows = false;
  let unix = false;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!;
    if (byte === 0x0d && bytes[i + 1] === 0x0a) {
      windows = true;
      continue;
    }
    if (byte === 0x0a && bytes[i - 1] !== 0x0d) unix = true;
    bytes[length++] = byte;
  }
  if (!windows || !unix) return false;
  await db.dropFile(fileName);
  await db.registerFileBuffer(fileName, bytes.subarray(0, length));
  return true;
}

/**
 * What the app may want to know about a file read as `dialect` says: lines
 * left out that it did not ask to skip, and rows that were filled.
 */
export async function dialectWarnings(
  conn: AsyncDuckDBConnection,
  fileName: string,
  dialect: CSVDialect,
  lines: readonly string[],
  skipGiven: boolean,
): Promise<LoadWarning[]> {
  const warnings: LoadWarning[] = [];
  const { skip, columns, padded } = dialect;
  if (!skipGiven && lines.slice(0, skip).some(saysSomething)) {
    warnings.push({
      code: 'LOAD_LINES_SKIPPED',
      message:
        `Left out the first ${skip === 1 ? 'line' : `${skip} lines`} of the CSV, which ${skip === 1 ? 'does' : 'do'} not fit the rows below. ` +
        'Say how many lines to skip with sourceOptions.csv.skip, 0 for none.',
      details: { lines: skip },
    });
  }
  if (padded) {
    // Read so that no field is NULL for what it holds, a missing one is.
    const text = readCSVAsText(fileName, dialect, ["nullstr = '\u0001'"]);
    const last = quoteIdentifier(columns[columns.length - 1]!.name);
    const result = await conn.query(
      `SELECT count(*)::DOUBLE AS n FROM ${text} WHERE ${last} IS NULL`,
    );
    const rows = Number(result.toArray()[0]?.toJSON()['n'] ?? 0);
    if (rows > 0) {
      warnings.push({
        code: 'LOAD_ROWS_PADDED',
        message: `${rows === 1 ? 'One row of the CSV has' : `${rows} rows of the CSV have`} fewer fields than others. The fields missing at the end are null.`,
        details: { rows },
      });
    }
  }
  return warnings;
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
    // Read in parallel, a padded file must not have line breaks in quotes.
    ...(dialect.padded ? [PADDING, 'parallel = false'] : []),
    ...options,
  ].join(', ')})`;
}

/** SQL that reads a file as `dialect` says, with every column as text. */
export function readCSVAsText(
  fileName: string,
  dialect: CSVDialect,
  options: readonly string[],
): string {
  const columns = dialect.columns.map(({ name }) => ({ name, type: 'VARCHAR' }));
  return readCSV(fileName, { ...dialect, columns }, options);
}

/**
 * The columns that `dialect` reads as dates or timestamps, and the format of
 * each.
 */
export function datedColumns(dialect: CSVDialect): DatedColumn[] {
  const formats: Record<string, string | null> = {
    DATE: dialect.dateFormat,
    TIMESTAMP: dialect.timestampFormat,
    'TIMESTAMP WITH TIME ZONE': null,
  };
  return dialect.columns.flatMap(({ name, type }) =>
    type in formats ? [{ name, type, format: formats[type]! }] : [],
  );
}

/**
 * SQL that reads a file the way DuckDB does by itself: for its error, once
 * {@link findDialect} found no way to read the file.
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
