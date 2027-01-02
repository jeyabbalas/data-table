import { quoteIdentifier } from '../filters/FilterSQL';

/** What a word of SQL is made of: letters of any script, digits and `_`. */
const PLAIN_NAME = /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u;

/**
 * The words DuckDB does not read as a column unless they are quoted: each
 * `reserved` keyword of `duckdb_keywords()`, and the `type_function` ones
 * that fail as a column. Its other keywords (`year`, `name`, `type`, …) are
 * fine without quotes.
 */
export const RESERVED_WORDS: ReadonlySet<string> = new Set(
  (
    'all analyse analyze and anti any array as asc asof asymmetric at authorization binary both ' +
    'by case cast check collate collation column concurrently constraint create cross default ' +
    'deferrable desc describe distinct do else end except false fetch for foreign freeze from ' +
    'full glob group having ilike in initially inner intersect into is isnull join lambda ' +
    'lateral leading left like limit natural not notnull null offset on only or order outer ' +
    'overlaps pivot pivot_longer pivot_wider placing positional primary qualify references ' +
    'returning right select semi show similar some summarize symmetric table tablesample then to ' +
    'trailing true union unique unpack unpivot using variadic verbose when where window with'
  ).split(' '),
);

/**
 * A column's name as a user would type it in an expression: quoted only
 * when DuckDB would not read it as the column otherwise. DuckDB ignores
 * letter case, so `Price` needs no quotes, and `Order` does.
 *
 * A name that no SQL can write (empty, or with a NUL) comes back as it is.
 */
export function columnNameSql(name: string): string {
  if (PLAIN_NAME.test(name) && !RESERVED_WORDS.has(name.toLowerCase())) return name;
  return name === '' || name.includes('\0') ? name : quoteIdentifier(name);
}
