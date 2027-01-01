/**
 * How a source is read, per format, and the check those options get before
 * a load starts.
 */

import { LoadError } from '../core/errors';
import { ROWID_COLUMN } from '../core/types';
import { columnType, columnTypeMessage } from './columnTypes';

/** How a CSV source is read. DuckDB detects whatever is left out. */
export interface CSVSourceOptions {
  /**
   * The character between fields: one character (one UTF-16 code unit),
   * not a line break or NUL. Default: detected.
   */
  delimiter?: string | undefined;
  /** Whether the first row holds the column names. Default: detected. */
  header?: boolean | undefined;
  /**
   * Rows DuckDB reads to detect the dialect and the column types. Default:
   * every row, as with `-1`. Fewer load a large file faster, but a later
   * value is then converted to the type they gave, `0.4` among whole numbers
   * to 0, or fails the load if it does not convert.
   */
  sampleSize?: number | undefined;
  /**
   * Lines to skip at the start of the file, before the header; 0 for none.
   * Default: detected, with a `LOAD_LINES_SKIPPED` warning for lines left out
   * that are neither blank nor a `#` comment.
   */
  skip?: number | undefined;
  /**
   * Field values read as NULL. They replace DuckDB's default, under which
   * only an empty field is NULL: include `''` to keep that. None may hold a
   * NUL character.
   */
  nullValues?: readonly string[] | undefined;
  /**
   * DuckDB types of columns, by the names they have in the table, for those
   * that a guess reads wrongly: `{ sex: 'VARCHAR', iccid: 'VARCHAR' }` for a
   * column of `F`, which loads as false, and ids of 20 digits, which load as
   * DOUBLE. One of VARCHAR, BOOLEAN, TINYINT, SMALLINT, INTEGER, BIGINT,
   * HUGEINT, their unsigned forms (UTINYINT, …), FLOAT, DOUBLE, DECIMAL(p, s),
   * DATE, TIME, TIMESTAMP and TIMESTAMPTZ. The other columns are typed as
   * without it. Dates and timestamps are read in ISO form, or in `dateFormat`
   * and `timestampFormat`. A value that does not convert fails the load. A
   * name the file lacks rejects it with `LOAD_INVALID_OPTIONS`, listing the
   * names in `details.missing`, and the table keeps the data it had.
   */
  types?: Readonly<Record<string, string>> | undefined;
  /**
   * The form of the dates in the file, such as `'%m/%d/%Y'`, in the format
   * specifiers of DuckDB's `strptime`. Every column whose values all fit it
   * loads as DATE. Without it, dates such as `03/04/2024` load as DATE only
   * if some row tells their day from their month, `03/25/2024`, and as text
   * otherwise. ISO dates, `2024-03-04`, need no format.
   */
  dateFormat?: string | undefined;
  /**
   * The form of the timestamps in the file, such as `'%m/%d/%Y %I:%M %p'`,
   * as `dateFormat`. They load as TIMESTAMP, or as TIMESTAMPTZ if the format
   * reads their offset (`%z`) or zone (`%Z`).
   */
  timestampFormat?: string | undefined;
  /**
   * The encoding the file is in, by any name `TextDecoder` knows, such as
   * `'windows-1252'`, `'shift_jis'` or `'utf-16le'`. A byte-order mark in
   * the file comes before it, and text passed as a string has none. Default:
   * UTF-8 if the file reads as that, else the charset its server names, else
   * Windows-1252, with a `LOAD_ENCODING_GUESSED` warning.
   */
  encoding?: string | undefined;
}

/** How a JSON source is read. DuckDB detects whatever is left out. */
export interface JSONSourceOptions {
  /**
   * `'array'` for one JSON array of objects, `'ndjson'` for one object per
   * line. Default: `'ndjson'` for text that starts with `{`, else `'array'`.
   */
  format?: 'array' | 'ndjson' | undefined;
  /**
   * Objects DuckDB reads to detect the column types. Default: every one, as
   * with `-1`. Fewer load a large file faster, but a later value is then
   * converted to the type they gave, `0.4` among whole numbers to 0. One that
   * does not convert, or a key that they lack, fails the load.
   */
  sampleSize?: number | undefined;
  /**
   * How many levels of nested objects get types of their own. Values nested
   * deeper load as JSON text. Default: no limit.
   */
  maxDepth?: number | undefined;
  /**
   * DuckDB types of columns, by the names they have in the table, for those
   * that a guess reads wrongly: `{ iccid: 'VARCHAR' }` for ids of 20 digits
   * and more, which load as DOUBLE. One of VARCHAR, BOOLEAN, TINYINT,
   * SMALLINT, INTEGER, BIGINT, HUGEINT, their unsigned forms (UTINYINT, …),
   * FLOAT, DOUBLE, DECIMAL(p, s), DATE, TIME, TIMESTAMP and TIMESTAMPTZ. The
   * other columns are typed as without it. A list or an object read as
   * VARCHAR is its JSON. Dates and timestamps are read in ISO form, or in
   * `dateFormat` and `timestampFormat`. A value that does not convert fails
   * the load. A name the file lacks rejects it with `LOAD_INVALID_OPTIONS`,
   * listing the names in `details.missing`, and the table keeps the data it
   * had.
   */
  types?: Readonly<Record<string, string>> | undefined;
  /**
   * The form of the dates in the file, such as `'%m/%d/%Y'`, in the format
   * specifiers of DuckDB's `strptime`. Every column of strings that all fit
   * it loads as DATE. Without it, only ISO dates do, `2024-03-04`. Dates in
   * lists and objects stay text.
   */
  dateFormat?: string | undefined;
  /**
   * The form of the timestamps in the file, such as `'%m/%d/%Y %I:%M %p'`,
   * as `dateFormat`. They load as TIMESTAMP, or as TIMESTAMPTZ if the format
   * reads their offset (`%z`) or zone (`%Z`).
   */
  timestampFormat?: string | undefined;
  /**
   * The encoding the file is in, by any name `TextDecoder` knows, such as
   * `'windows-1252'`, `'shift_jis'` or `'utf-16le'`. A byte-order mark in
   * the file comes before it, and text passed as a string has none. Default:
   * UTF-8 if the file reads as that, else the charset its server names, else
   * Windows-1252, with a `LOAD_ENCODING_GUESSED` warning.
   */
  encoding?: string | undefined;
}

/** How a Parquet source is read. */
export interface ParquetSourceOptions {
  /**
   * The columns to load, by their names in the file (case-sensitive), in
   * this order. Default: every column. The others are never read, and the
   * memory check before the load counts only these. Leave out
   * `__rowid__`: the table adds that column itself. A name the file lacks
   * rejects the load with `LOAD_INVALID_OPTIONS`, listing the names in
   * `details.missing`, and the table keeps the data it had.
   */
  columns?: readonly string[] | undefined;
}

/**
 * How a source is read: passed as `sourceOptions` to `createDataTable()`,
 * `table.loadData()` and `actions.loadData()`, and spread into
 * `WorkerBridge.loadData()`'s options. A load reads the entry for its
 * source's format and ignores the others, so one object can go with sources
 * of any format. Every entry is checked before the load starts: a value of
 * the wrong type or out of range, or an unknown key, rejects the load with a
 * `LoadError` whose code is `LOAD_INVALID_OPTIONS` (or
 * `LOAD_INVALID_TIMEZONE`), and `details.option` names it. The table keeps
 * the data it had, as it does when DuckDB does not know the time zone or a
 * date format, or the file lacks one of the `types` or `columns`.
 */
export interface SourceOptions {
  /**
   * The time zone DuckDB works in, as an IANA name such as
   * `'America/New_York'`. SQL on TIMESTAMPTZ values uses it: date parts,
   * truncation, and casts to DATE or text, as in derived columns, SQL
   * filters and the bins of a date histogram. And in the text columns the
   * loader converts to dates and times, timestamps that carry this zone's
   * own offset load as TIMESTAMP, the local time as written, where other
   * offsets make the column TIMESTAMPTZ. Cells show TIMESTAMPTZ values in
   * UTC either way. It is a setting of the worker's DuckDB connection, so it
   * holds for every table on one `WorkerBridge`, and every load sets it: to
   * UTC unless given. Default: `'UTC'`. A name DuckDB does not know rejects
   * the load with `LOAD_INVALID_TIMEZONE`, and the table keeps the data it
   * had.
   */
  timezone?: string | undefined;
  /** Read by a CSV load. */
  csv?: CSVSourceOptions | undefined;
  /** Read by a JSON load. */
  json?: JSONSourceOptions | undefined;
  /** Read by a Parquet load. */
  parquet?: ParquetSourceOptions | undefined;
}

/**
 * Something the app may want to know about a load that succeeded. A table
 * emits each as a `warning` event.
 */
export interface LoadWarning {
  /**
   * - `'LOAD_ENCODING_GUESSED'`: `details.encoding` names the encoding used.
   * - `'LOAD_LINES_SKIPPED'`: `details.lines` counts the lines above the table
   *   in a CSV that were left out.
   * - `'LOAD_ROWS_PADDED'`: `details.rows` counts the rows of a CSV that have
   *   fewer fields than others, and NULL for the missing ones.
   */
  code: string;
  message: string;
  details: Record<string, unknown>;
}

/** What a time zone name may hold; it is spliced into `SET TimeZone`. */
export const TIMEZONE_PATTERN = /^[A-Za-z0-9_/+-]+$/;

const KEYS = {
  sourceOptions: ['timezone', 'csv', 'json', 'parquet'],
  csv: [
    'delimiter',
    'header',
    'sampleSize',
    'skip',
    'nullValues',
    'types',
    'dateFormat',
    'timestampFormat',
    'encoding',
  ],
  json: ['format', 'sampleSize', 'maxDepth', 'types', 'dateFormat', 'timestampFormat', 'encoding'],
  parquet: ['columns'],
} as const;

function invalid(option: string, message: string, value: unknown): LoadError {
  return new LoadError(`Invalid load option ${option}: ${message}`, {
    code: 'LOAD_INVALID_OPTIONS',
    details: { option, value },
  });
}

/**
 * The object at `path` (`''` for the options themselves), with only the keys
 * `known` allows.
 */
function checkObject(
  value: unknown,
  path: string,
  known: readonly string[],
): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(path || 'sourceOptions', 'expected an object', value);
  }
  const entries = value as Record<string, unknown>;
  for (const key of Object.keys(entries)) {
    if (!known.includes(key)) {
      const option = path ? `${path}.${key}` : key;
      throw invalid(option, `unknown option; expected one of ${known.join(', ')}`, entries[key]);
    }
  }
  return entries;
}

/** A positive whole number, or -1 for "every row" where `allowAll`. */
function checkCount(
  value: unknown,
  option: string,
  { min, allowAll = false }: { min: number; allowAll?: boolean },
): void {
  if (value === undefined) return;
  const ok =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    (value >= min || (allowAll && value === -1));
  if (!ok) {
    const expected = min === 0 ? 'a whole number, 0 or more' : 'a whole number, 1 or more';
    throw invalid(option, allowAll ? `expected ${expected}, or -1` : `expected ${expected}`, value);
  }
}

function checkEncoding(value: unknown, option: string): void {
  if (value === undefined) return;
  try {
    if (typeof value === 'string') {
      new TextDecoder(value);
      return;
    }
  } catch {
    // No such encoding.
  }
  throw invalid(option, "expected an encoding TextDecoder knows, such as 'windows-1252'", value);
}

function checkTypes(value: unknown, option: string): void {
  if (value === undefined) return;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(
      option,
      "expected an object of types by column, such as { id: 'VARCHAR' }",
      value,
    );
  }
  for (const [name, type] of Object.entries(value)) {
    if (!columnType(type)) throw invalid(option, columnTypeMessage(name, type), value);
  }
}

/** Whether DuckDB can read the format is left to the worker. */
function checkDateFormats(options: Record<string, unknown>, source: 'csv' | 'json'): void {
  for (const key of ['dateFormat', 'timestampFormat']) {
    const value = options[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !value.includes('%') || value.includes('\0')) {
      throw invalid(`${source}.${key}`, "expected a format such as '%m/%d/%Y'", value);
    }
  }
  const time = /%-?[HIMSfgnpzZcX]/.exec(String(options['dateFormat'] ?? ''))?.[0];
  if (time) {
    throw invalid(
      `${source}.dateFormat`,
      `${time} reads a time of day, which a date does not have; use timestampFormat`,
      options['dateFormat'],
    );
  }
}

function checkStrings(value: unknown, option: string, { unique }: { unique: boolean }): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length === 0) {
    throw invalid(option, 'expected a non-empty array of strings', value);
  }
  for (const item of value) {
    if (typeof item !== 'string') {
      throw invalid(option, 'expected a non-empty array of strings', value);
    }
  }
  if (unique && new Set(value).size !== value.length) {
    throw invalid(option, 'a name appears more than once', value);
  }
}

/**
 * Check `options` before a load starts, so that a mistake rejects at once,
 * with the option named, rather than after the source is read or as a
 * DuckDB error. Whether DuckDB knows a well-formed time zone name is left to
 * the worker, which rejects an unknown one with `LOAD_INVALID_TIMEZONE`.
 *
 * @throws LoadError - `LOAD_INVALID_OPTIONS`, or `LOAD_INVALID_TIMEZONE` for
 *   a time zone that is not a name. `details.option` names the option.
 */
export function validateSourceOptions(options: unknown): void {
  const top = checkObject(options, '', KEYS.sourceOptions);
  if (!top) return;

  const { timezone } = top;
  if (
    timezone !== undefined &&
    (typeof timezone !== 'string' || !TIMEZONE_PATTERN.test(timezone))
  ) {
    throw new LoadError(`Invalid timezone: ${String(timezone)}`, {
      code: 'LOAD_INVALID_TIMEZONE',
      details: { option: 'timezone', timezone },
    });
  }

  const csv = checkObject(top['csv'], 'csv', KEYS.csv);
  if (csv) {
    const { delimiter, header } = csv;
    if (
      delimiter !== undefined &&
      (typeof delimiter !== 'string' || delimiter.length !== 1 || /[\n\r\0]/.test(delimiter))
    ) {
      throw invalid(
        'csv.delimiter',
        'expected a single character, not a line break or NUL',
        delimiter,
      );
    }
    if (header !== undefined && typeof header !== 'boolean') {
      throw invalid('csv.header', 'expected true or false', header);
    }
    checkCount(csv['sampleSize'], 'csv.sampleSize', { min: 1, allowAll: true });
    checkCount(csv['skip'], 'csv.skip', { min: 0 });
    checkEncoding(csv['encoding'], 'csv.encoding');
    checkDateFormats(csv, 'csv');
    checkTypes(csv['types'], 'csv.types');
    checkStrings(csv['nullValues'], 'csv.nullValues', { unique: false });
    if ((csv['nullValues'] as string[] | undefined)?.some((v) => v.includes('\0'))) {
      throw invalid('csv.nullValues', 'a value holds a NUL character', csv['nullValues']);
    }
  }

  const json = checkObject(top['json'], 'json', KEYS.json);
  if (json) {
    const { format } = json;
    if (format !== undefined && format !== 'array' && format !== 'ndjson') {
      throw invalid('json.format', "expected 'array' or 'ndjson'", format);
    }
    checkCount(json['sampleSize'], 'json.sampleSize', { min: 1, allowAll: true });
    checkCount(json['maxDepth'], 'json.maxDepth', { min: 1 });
    checkEncoding(json['encoding'], 'json.encoding');
    checkDateFormats(json, 'json');
    checkTypes(json['types'], 'json.types');
  }

  const parquet = checkObject(top['parquet'], 'parquet', KEYS.parquet);
  if (parquet) {
    checkStrings(parquet['columns'], 'parquet.columns', { unique: true });
    if ((parquet['columns'] as string[] | undefined)?.includes(ROWID_COLUMN)) {
      throw invalid(
        'parquet.columns',
        `leave out ${ROWID_COLUMN}: the table adds that column itself`,
        parquet['columns'],
      );
    }
  }
}

/**
 * Whether a load failed for its source options: a value
 * {@link validateSourceOptions} turns away, a time zone or date format DuckDB
 * does not know, or `types` or Parquet `columns` the file lacks. The worker
 * rejects these before it creates or replaces a table, so the table keeps the
 * data it had.
 */
export function rejectsSourceOptions(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === 'LOAD_INVALID_OPTIONS' || code === 'LOAD_INVALID_TIMEZONE';
}
