/**
 * Public CodeMirror extension factories for embedding SQL editors in host
 * apps that live *outside* the data table (e.g., a custom filter-preset
 * composer or a derived-column expression builder mounted elsewhere).
 *
 * `createSqlExtensions(context, options?)` returns a ready-to-use
 * CodeMirror `Extension[]` carrying the PostgreSQL grammar, schema- and
 * DuckDB-aware autocomplete, and (optionally) the library's theme. Drop it
 * into any `EditorState.create({ extensions })` alongside whatever other
 * extensions the host wants (custom keymaps, gutters, sizing).
 *
 * `buildCompletionContext(columns, options?)` is a tiny shape-normalizer
 * that turns any column-like array (a `ColumnSchema[]` from the library, an
 * ad-hoc `[{name, type}, …]`, etc.) into a `CompletionContext` accepted by
 * `createSqlExtensions` and by `CodeMirrorExpressionEditor`.
 *
 * @example
 * import { EditorState } from '@codemirror/state';
 * import { EditorView } from '@codemirror/view';
 * import {
 *   createSqlExtensions,
 *   buildCompletionContext,
 * } from '@jeyabbalas/data-table/advanced';
 *
 * const ctx = buildCompletionContext([
 *   { name: 'price', type: 'DOUBLE' },
 *   { name: 'qty', type: 'BIGINT' },
 * ]);
 * const view = new EditorView({
 *   state: EditorState.create({ extensions: createSqlExtensions(ctx) }),
 *   parent: document.querySelector('#editor')!,
 * });
 */

import {
  insertCompletionText,
  pickedCompletion,
  type Completion,
  type CompletionContext as CMCompletionContext,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete';
import { keywordCompletionSource, PostgreSQL } from '@codemirror/lang-sql';
import { syntaxTree } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { CompletionContext } from '../derived/types';
import { columnNameSql } from './columnNameSql';
import { DUCKDB_FUNCTION_DETAILS, type DuckDBFunctionInfo } from './duckdbFunctionDetails';
import { dataTableTheme, dataTableHighlighting } from './theme';

/** Options accepted by `createSqlExtensions`. */
export interface SqlExtensionOptions {
  /**
   * Include `dataTableTheme` and `dataTableHighlighting` in the returned
   * extension array. Defaults to `true`. Set to `false` if the host already
   * applies its own theme or wants to add the theme separately (e.g.,
   * outside a `Compartment` so it survives reconfiguration).
   */
  includeTheme?: boolean;
  /**
   * Override the function list surfaced via autocomplete. Three behaviors:
   *
   * - **`undefined` (default)** — fall back to `context.functions`, then to the
   *   built-in `DUCKDB_FUNCTION_DETAILS`.
   * - **`[]` (empty array)** — disable function autocomplete entirely; only
   *   column completions are surfaced. Note: this does NOT fall through, since
   *   `??` only treats `null`/`undefined` as missing.
   * - **non-empty array** — replace the function list. A `DuckDBFunctionInfo[]`
   *   populates `detail` (category chip) and `info` (description tooltip) on
   *   each completion option; a `string[]` populates `label` only.
   */
  functions?: readonly DuckDBFunctionInfo[] | readonly string[];
  /**
   * Format SQL keyword completions as uppercase. Defaults to `true`,
   * matching DuckDB's preferred style and the bundled
   * `CodeMirrorExpressionEditor`.
   */
  upperCaseKeywords?: boolean;
}

/**
 * Build a `CompletionContext` from any column-like array.
 *
 * Accepts inputs as terse as `[{name: 'foo'}]` or as full as
 * `ColumnSchema[]`. When both `originalType` and `type` are present
 * `originalType` wins (matches the data-table's internal behavior). Unknown
 * types fall back to an empty string. `isDerived` defaults to `false`.
 *
 * **System columns:** nothing filters the synthetic `__rowid__` out, neither
 * this function nor `actions.getCompletionContext()`, so with the columns of
 * a table it appears in the autocomplete dropdown. An expression can use
 * it, as in `hash(__rowid__)`. To leave it out, drop the column named
 * `'__rowid__'` from what you pass on, here or in the `context` you give
 * `createSqlExtensions`.
 *
 * @param columns - Source columns. Extra fields are ignored.
 * @param options - Optional `functions` array forwarded to `CompletionContext.functions`.
 * @returns A `CompletionContext` ready to pass to `createSqlExtensions` or
 *          `CodeMirrorExpressionEditor`.
 */
export function buildCompletionContext(
  columns: readonly {
    name: string;
    type?: string | null;
    originalType?: string | null;
    isDerived?: boolean | null;
  }[],
  options: { functions?: readonly string[] } = {},
): CompletionContext {
  const result: CompletionContext = {
    columns: columns.map((c) => ({
      name: c.name,
      type: c.originalType ?? c.type ?? '',
      isDerived: c.isDerived === true,
    })),
  };
  if (options.functions !== undefined) {
    result.functions = [...options.functions];
  }
  return result;
}

/**
 * Build the CodeMirror extensions that make any editor SQL-, schema-, and
 * DuckDB-aware. The returned array can be combined with any other
 * extensions the host wants (e.g., `keymap.of(...)`, `placeholder(...)`,
 * `EditorView.theme(...)`).
 *
 * The completion list shows each column by its plain name, and writes it in
 * double quotes where DuckDB needs them: `Order Total` and `order`, but not
 * `price`. After an opening `"` it offers the columns alone, and writes the
 * closing one too. It offers nothing after a number; a column whose name
 * starts with a digit is offered after a `"`.
 *
 * Wrapping the result in a `Compartment` lets the host reconfigure
 * completions on schema change — see `CodeMirrorExpressionEditor` for the
 * canonical pattern.
 *
 * @param context - Columns and (optionally) a function name list.
 * @param options - Theming, keyword case, and function-source overrides.
 * @returns Plain CodeMirror `Extension` array suitable for
 *          `EditorState.create({ extensions })` or `Compartment.of(...)`.
 */
export function createSqlExtensions(
  context: CompletionContext,
  options: SqlExtensionOptions = {},
): Extension[] {
  const includeTheme = options.includeTheme !== false;
  const upperCaseKeywords = options.upperCaseKeywords !== false;

  // Precedence: options.functions ▶ context.functions ▶ built-in details.
  const funcList: readonly DuckDBFunctionInfo[] | readonly string[] =
    options.functions ?? context.functions ?? DUCKDB_FUNCTION_DETAILS;

  const extensions: Extension[] = [
    // What lang-sql's own `sql()` returns, with its keywords behind a guard.
    PostgreSQL.language,
    PostgreSQL.language.data.of({
      autocomplete: keywordsAtWords(keywordCompletionSource(PostgreSQL, upperCaseKeywords)),
    }),
    // Attach our autocomplete source via the dialect's language-data facet.
    // Hosts that also wire up `autocompletion()` (the UI) will see the
    // dropdown work; without that UI extension the source is harmless.
    PostgreSQL.language.data.of({
      autocomplete: columnsAndFunctions(context.columns, functionsToCompletions(funcList)),
    }),
  ];

  if (includeTheme) {
    extensions.push(dataTableTheme, dataTableHighlighting);
  }

  return extensions;
}

/** The letters, digits and `_` before the cursor, of any script. */
const WORD = /[\p{L}\p{M}\p{N}_]+/u;
/** The same word a few keys later, for which the list at hand still holds. */
const SAME_WORD = /^(?:[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*)?$/u;

/** Whether the cursor is at the end of a number: `64`, `1.`, `1e5`. */
function atNumber({ state, pos }: CMCompletionContext, word: { text: string } | null): boolean {
  return word
    ? /^\p{N}/u.test(word.text)
    : syntaxTree(state).resolveInner(pos, -1).name === 'Number';
}

/**
 * lang-sql's keywords, where a word starts. Its source knows the letters
 * a to z and digits alone: it offers `BASE64` for the `64` of `price > 64`,
 * which the next `Enter` then writes, and `ERROR` at the end of `größer`.
 */
function keywordsAtWords(source: CompletionSource): CompletionSource {
  return (cmCtx) => {
    const word = cmCtx.matchBefore(WORD);
    if (atNumber(cmCtx, word)) return null;
    // It reads a list, and so answers at once.
    const result = source(cmCtx) as CompletionResult | null;
    return result && word && result.from > word.from ? null : result;
  };
}

/** The columns and the functions, each written as DuckDB reads it. */
function columnsAndFunctions(
  columns: CompletionContext['columns'],
  functions: readonly Completion[],
): CompletionSource {
  const named: Completion[] = columns.map((c) => ({
    label: c.name,
    type: 'variable',
    detail: c.type,
    boost: 0,
  }));
  const inText = [...named, ...functions];
  const inQuotes = named.map((c) => ({ ...c, apply: closeQuotedName }));
  const inSql = [
    ...named.map((c) => {
      const apply = columnNameSql(c.label);
      return apply === c.label ? c : { ...c, apply };
    }),
    ...functions,
  ];

  return (cmCtx: CMCompletionContext): CompletionResult | null => {
    const { state, pos, explicit } = cmCtx;
    const node = syntaxTree(state).resolveInner(pos, -1);

    if (
      node.name === 'QuotedIdentifier' &&
      !isClosedBefore(state.sliceDoc(node.from, node.to), pos - node.from)
    ) {
      // `"a""b` is two nodes, and what the second one holds is no name.
      const from = node.from + 1;
      if ((pos === from && !explicit) || state.sliceDoc(node.from - 1, node.from) === '"')
        return null;
      return { from, options: inQuotes, validFor: /^[^"]*$/ };
    }

    const word = cmCtx.matchBefore(WORD);
    if ((!word && !explicit) || atNumber(cmCtx, word)) return null;
    // A string or a comment is text, and a name is written there as it is.
    const isText = /^(?:String|LineComment|BlockComment)$/.test(node.name);
    return {
      from: word?.from ?? pos,
      options: isText ? inText : inSql,
      validFor: SAME_WORD,
    };
  };
}

/** Whether the quoted name `text` ends before its character `at`. */
function isClosedBefore(text: string, at: number): boolean {
  return at > 1 && at === text.length && text.endsWith('"');
}

/** Write a column's name over the quote that was typed and what follows it. */
function closeQuotedName(view: EditorView, completion: Completion, from: number, to: number): void {
  const { state } = view;
  const name = columnNameSql(completion.label);
  // An editor that closes brackets has written the closing quote already.
  const end = state.sliceDoc(to, to + 1) === '"' ? to + 1 : to;
  view.dispatch({
    ...insertCompletionText(state, name.startsWith('"') ? name : `"${name}"`, from - 1, end),
    annotations: pickedCompletion.of(completion),
  });
}

function functionsToCompletions(
  list: readonly DuckDBFunctionInfo[] | readonly string[],
): Completion[] {
  if (list.length === 0) return [];
  // Detect shape from the first element. Mixed arrays are not supported —
  // callers either pass strings or rich objects, not both.
  if (typeof list[0] === 'string') {
    return (list as readonly string[]).map((name) => ({
      label: name,
      type: 'function',
      boost: -1,
    }));
  }
  return (list as readonly DuckDBFunctionInfo[]).map((f) => ({
    label: f.name,
    type: 'function',
    detail: f.category,
    info: f.description,
    boost: -1,
  }));
}
