/**
 * The columns a SQL expression reads, told by its text.
 *
 * DuckDB itself would tell with `json_serialize_sql`, which needs the `json`
 * extension: a page that loads only CSV behind a strict policy may not have
 * it.
 */

import { columnNameKey } from '../core/columnNames';

/** What a name can start with. Beyond ASCII, DuckDB takes any character but a space. */
const LETTER = String.raw`(?:[A-Za-z_]|[^\s!-~])`;

/**
 * One token, as DuckDB's lexer splits SQL. Whitespace matches none of the
 * alternatives, and is passed over. In order: a line comment; the start of a
 * block comment, which can hold others; text, `E'…'` with its backslash
 * escapes, `$tag$…$tag$` and `'…'`, where a quote doubled inside reads as
 * the end of one text and the start of the next; a number; a quoted name; a
 * name; and any other character, `::` and `:=` whole.
 */
const TOKEN = new RegExp(
  [
    String.raw`--.*`,
    String.raw`(?<block>/\*)`,
    String.raw`(?<literal>[Ee]'[^'\\]*(?:\\[^][^'\\]*)*'|\$(?<tag>${LETTER}(?:\d|${LETTER})*)?\$[^]*?\$\k<tag>\$|'[^']*'|(?:\d[\d_]*\.?|\.\d)[\d_]*(?:[Ee][+-]?\d+)?)`,
    String.raw`"(?<quoted>[^"]*(?:""[^"]*)*)"`,
    String.raw`(?<word>${LETTER}(?:[\d$]|${LETTER})*)`,
    String.raw`(?<other>::|:=|\S)`,
  ].join('|'),
  'g',
);

/**
 * The words DuckDB reserves that an expression can hold. Without quotes,
 * they are never a column's name: the `END` of a `CASE` does not read a
 * column `end`.
 */
const RESERVED: ReadonlySet<string> = new Set(
  (
    'all and any array as asc both case cast collate desc distinct else end except false for from ' +
    'group having in intersect lambda lateral leading limit not null offset on or order qualify ' +
    'select some symmetric then to trailing true union using when where window with'
  ).split(' '),
);

interface Token {
  kind: 'literal' | 'quoted' | 'word' | 'other';
  /** A name's {@link columnNameKey}, or the token's text. */
  text: string;
}

function tokensOf(sql: string): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(sql); match; match = TOKEN.exec(sql)) {
    const { block, literal, quoted, word, other } = match.groups!;
    if (block !== undefined) {
      TOKEN.lastIndex = endOfBlockComment(sql, match.index);
    } else if (literal !== undefined) {
      tokens.push({ kind: 'literal', text: literal });
    } else if (quoted !== undefined) {
      tokens.push({ kind: 'quoted', text: columnNameKey(quoted.replace(/""/g, '"')) });
    } else if (word !== undefined) {
      tokens.push({ kind: 'word', text: columnNameKey(word) });
    } else if (other !== undefined) {
      tokens.push({ kind: 'other', text: other });
    }
  }
  return tokens;
}

/** Where the block comment that starts at `start` ends, past the ones inside it. */
function endOfBlockComment(sql: string, start: number): number {
  const edges = /\/\*|\*\//g;
  edges.lastIndex = start;
  let depth = 0;
  for (let edge = edges.exec(sql); edge; edge = edges.exec(sql)) {
    depth += edge[0] === '/*' ? 1 : -1;
    if (depth === 0) return edges.lastIndex;
  }
  return sql.length;
}

/**
 * The names of the columns `expression` may read, as {@link columnNameKey}s:
 * every name in it, quoted or not, but those whose place says that they are
 * no column's:
 *
 * - a function, `year(ts)`; an argument's name, `struct_pack(tier := 1)`;
 * - a field, `point.x`; a type, `ts::date`, `CAST(ts AS date)`,
 *   `date '2024-01-01'`;
 * - the part `extract(year FROM ts)` takes, the unit after a value,
 *   `INTERVAL 1 year`, and the `TIME` of `AT TIME ZONE`;
 * - a word DuckDB reserves, such as the `END` of a `CASE`.
 *
 * It leans to the safe side: a lambda's parameter, a list comprehension's
 * variable and a struct's unquoted key count as names read. What a
 * `COLUMNS('…')` or a `#1` reads is not found.
 *
 * @example
 * ```ts
 * columnReads('"Unit Price" * qty'); // Set { 'unit price', 'qty' }
 * columnReads('year(ts) - 2000'); // Set { 'ts' }
 * ```
 */
export function columnReads(expression: string): Set<string> {
  const reads = new Set<string>();
  const tokens = tokensOf(expression);
  tokens.forEach((token, i) => {
    if (token.kind !== 'quoted' && token.kind !== 'word') return;
    if (token.kind === 'word' && RESERVED.has(token.text)) return;
    const before = tokens[i - 1];
    const after = tokens[i + 1];
    if (after?.kind === 'literal') return;
    if (after?.kind === 'other' && (after.text === '(' || after.text === ':=')) return;
    if (after?.kind === 'word' && after.text === 'zone') return;
    if (before?.kind === 'literal') return;
    if (before?.kind === 'word' && before.text === 'as') return;
    if (before?.kind === 'other' && /^(?:\.|::|[)\]}])$/.test(before.text)) return;
    if (before?.text === '(' && after?.text === 'from' && tokens[i - 2]?.text === 'extract') return;
    reads.add(token.text);
  });
  return reads;
}
