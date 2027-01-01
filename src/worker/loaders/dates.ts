/**
 * Dates in text: which columns DuckDB reads in an order of day, month and year
 * that is certain, and which the formats an app gives fit.
 */

import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { invalidOptionError, quoteIdentifier, sqlString } from './common';

/** The formats an app gives: `dateFormat` and `timestampFormat` of a source. */
export interface DateFormats {
  dateFormat?: string | undefined;
  timestampFormat?: string | undefined;
}

/** Leading rows read to rule out most of the columns a format does not fit. */
const FORMAT_SAMPLE_ROWS = 2048;

/**
 * A date that gives its year as two digits, as an RE2 pattern. DuckDB reads
 * one where four are due as a year of the first century: `15-03-24` among ISO
 * dates as 0015-03-24, `03/25/24` among `03/25/2024` as 0024-03-25.
 */
const SHORT_YEAR = '^\\s*\\d{1,2}\\D\\d{1,2}\\D\\d{1,2}(\\D|$)';

/** An offset from UTC other than zero after a time of day: `14:30:00+05:30`, `14:30-08`. */
const OFFSET = ':\\d{2}(\\.\\d+)?\\s*[-+][\\d:]*[1-9]';

async function firstRow(
  conn: AsyncDuckDBConnection,
  sql: string,
): Promise<Record<string, unknown> | undefined> {
  const result = await conn.query(sql);
  return result.toArray()[0]?.toJSON() as Record<string, unknown> | undefined;
}

/**
 * `format` with its day, month and year in each other order that dates come
 * in. None if it starts with a four-digit year, which the month follows.
 */
export function otherOrders(format: string): string[] {
  const own = (format.match(/%[dmyY]/g) ?? []).join('');
  if (own.startsWith('%Y')) return [];
  const orders = own.includes('%Y') ? ['%d%m%Y', '%m%d%Y'] : ['%d%m%y', '%m%d%y', '%y%m%d'];
  return orders
    .filter((order) => order !== own)
    .map((order) => {
      const parts = order.match(/%./g)!;
      let i = 0;
      return format.replace(/%[dmyY]/g, () => parts[i++]!);
    });
}

/** What is known of a column that DuckDB reads as dates or timestamps. */
export interface DatedColumn {
  name: string;
  type: string;
  /** The format it is read in; `null` for ISO forms, which a cast reads. */
  format: string | null;
}

/**
 * The columns whose dates DuckDB would load wrongly, or may: they are to stay
 * text.
 *
 * - The order of day, month and year is not certain: no row tells the format
 *   from the same one in another order, as `25/03/2024` does.
 * - A year has two digits where the format takes four.
 * - A timestamp without a zone has an offset, which the cast would drop.
 *
 * @param text - SQL for the source with every column as text.
 * @param sampled - Whether the formats come from some of the rows only, so
 *   that others may not fit them.
 */
export async function uncertainDates(
  conn: AsyncDuckDBConnection,
  text: string,
  columns: readonly DatedColumn[],
  sampled: boolean,
): Promise<Set<string>> {
  const uncertain = new Set<string>();
  for (const { name, format } of columns) {
    const others = format === null ? [] : otherOrders(format);
    if (format === null || others.length === 0) continue;
    const col = quoteIdentifier(name);
    const reads = (f: string): string => `try_strptime(${col}, ${sqlString(f)}) IS NOT NULL`;
    // Each stops at the first row it finds.
    const some = async (condition: string): Promise<boolean> =>
      (await conn.query(`SELECT 1 FROM ${text} WHERE ${condition} LIMIT 1`)).numRows > 0;
    const certain = await some(
      [reads(format), ...others.map((other) => `NOT ${reads(other)}`)].join(' AND '),
    );
    if (!certain || (sampled && (await some(`${col} IS NOT NULL AND NOT ${reads(format)}`)))) {
      uncertain.add(name);
    }
  }

  // A format that takes two digits for the year has read them as such.
  const rest = columns.filter((c) => !uncertain.has(c.name) && !c.format?.includes('%y'));
  if (rest.length === 0) return uncertain;
  const found = await firstRow(
    conn,
    `SELECT ${rest
      .map(({ name, type }, i) => {
        const col = quoteIdentifier(name);
        const patterns = type === 'TIMESTAMP' ? [SHORT_YEAR, OFFSET] : [SHORT_YEAR];
        const matches = patterns.map((p) => `regexp_matches(${col}, '${p}')`).join(' OR ');
        return `bool_or(${matches}) AS "${i}"`;
      })
      .join(', ')} FROM ${text}`,
  );
  rest.forEach(({ name }, i) => {
    if (found?.[String(i)] === true) uncertain.add(name);
  });
  return uncertain;
}

/** SQL that reads the text column `name` in `format`, as NULL where it does not fit. */
function inFormat(name: string, option: keyof DateFormats, format: string): string {
  const value = `try_strptime(${quoteIdentifier(name)}, ${sqlString(format)})`;
  return option === 'dateFormat' ? `CAST(${value} AS DATE)` : value;
}

/**
 * The columns that one of the app's formats fits, every value of them, and
 * the SQL that reads each. Blank values are missing and fit any format.
 *
 * DuckDB has options for both formats, but they work on the whole file: a CSV
 * read with a `dateformat` loads its ISO dates as timestamps, and JSON loads
 * them as text.
 *
 * @param text - SQL for the source with its dates as text.
 * @param names - The text columns of `text`.
 */
export async function columnsInFormats(
  conn: AsyncDuckDBConnection,
  text: string,
  names: readonly string[],
  formats: DateFormats,
): Promise<Map<string, string>> {
  let left = (['dateFormat', 'timestampFormat'] as const).flatMap((option) => {
    const format = formats[option];
    return format === undefined
      ? []
      : names.map((name) => ({ name, format, sql: inFormat(name, option, format) }));
  });
  for (const rows of [` LIMIT ${FORMAT_SAMPLE_ROWS}`, '']) {
    if (left.length === 0) break;
    const columns = [...new Set(left.map((c) => quoteIdentifier(c.name)))].join(', ');
    const counts = await firstRow(
      conn,
      `SELECT ${left
        .map(({ name, format, sql }, i) => {
          const filled = `trim(${quoteIdentifier(name)}) <> ''`;
          // `%Y` takes two digits too, as a year of the first century.
          const misread = format.includes('%Y')
            ? `${sql} IS NULL OR year(${sql}) < 100`
            : `${sql} IS NULL`;
          return `count(*) FILTER (WHERE ${filled}) AS "n${i}",
                  count(*) FILTER (WHERE ${filled} AND (${misread})) AS "lost${i}"`;
        })
        .join(', ')}
       FROM (SELECT ${columns} FROM ${text}${rows})`,
    );
    left = left.filter(
      (_, i) =>
        Number(counts?.[`lost${i}`]) === 0 && (rows !== '' || Number(counts?.[`n${i}`]) > 0),
    );
  }
  // Where both fit, the date format comes first.
  return new Map(left.reverse().map(({ name, sql }) => [name, sql]));
}

/**
 * Reject a format that DuckDB cannot read, with the option's name. The main
 * thread has checked the rest (`validateSourceOptions`).
 */
export async function checkDateFormats(
  conn: AsyncDuckDBConnection,
  source: 'csv' | 'json',
  formats: DateFormats,
): Promise<void> {
  for (const option of ['dateFormat', 'timestampFormat'] as const) {
    const format = formats[option];
    if (format === undefined) continue;
    try {
      await conn.query(`SELECT try_strptime('', ${sqlString(String(format))})`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw invalidOptionError(
        `${source}.${option}`,
        `DuckDB cannot read the ${option} ${JSON.stringify(format)}: ${reason}`,
      );
    }
  }
}
