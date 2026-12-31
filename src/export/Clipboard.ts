/**
 * Clipboard - Standalone clipboard utilities for copying table data
 *
 * Provides low-level clipboard access and a high-level function for
 * copying selected rows as TSV (tab-separated values), the standard
 * clipboard format for spreadsheet paste.
 */

import { ExportError } from '../core/errors';
import type { TableState } from '../core/State';
import type { WorkerBridge } from '../data/WorkerBridge';
import { escapeCSVField, exportToCSV } from './CSVExport';
import { resolveColumns, type ExportContext } from './ExportQuery';

/**
 * Copy a string to the clipboard.
 *
 * @param data   - The string to copy
 * @param format - `'text'` for plain text, `'html'` for rich HTML with plain-text fallback
 *
 * **Browser size limits.** This function does not pre-check `data.length`.
 * `navigator.clipboard.writeText` typically caps payloads at ~10 MB
 * (Chromium) or smaller (Safari, Firefox); `ClipboardItem` HTML payloads
 * can be even smaller. The browser rejects oversized payloads with a
 * `DOMException` (often `NotAllowedError` or `DataError`), which is then the
 * `cause` of the error. Consumers exporting large datasets should size-check
 * upstream — for example, cap `copyRowsToClipboard` at the visible
 * selection rather than the full dataset.
 *
 * **HTML format.** When `format === 'html'`, the plain-text fallback is
 * computed by stripping `<...>` tags via regex. This is intentional and
 * lossy — embedded `<script>`/`<style>` content is removed wholesale, but
 * the trade-off keeps the function dependency-free.
 *
 * **Insecure contexts.** `navigator.clipboard` is only available on HTTPS
 * (and `http://localhost`). On `http://` outside localhost, this function
 * rejects.
 *
 * @throws ExportError - Code `CLIPBOARD_UNAVAILABLE`. When the browser
 *   refused the write, with the browser's message, and its error as `cause`;
 *   without a `cause` when the page has no clipboard.
 */
export async function copyToClipboard(data: string, format: 'text' | 'html'): Promise<void> {
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (!clipboard) {
    throw new ExportError(
      'This page has no clipboard: browsers give it to pages served over HTTPS or from localhost',
      { code: 'CLIPBOARD_UNAVAILABLE' },
    );
  }
  try {
    if (format === 'html') {
      const htmlBlob = new Blob([data], { type: 'text/html' });
      // Strip HTML tags to produce a plain-text fallback
      const plainText = data.replace(/<[^>]*>/g, '');
      const textBlob = new Blob([plainText], { type: 'text/plain' });
      await clipboard.write([
        new ClipboardItem({
          'text/html': htmlBlob,
          'text/plain': textBlob,
        }),
      ]);
    } else {
      await clipboard.writeText(data);
    }
  } catch (error) {
    throw new ExportError(error instanceof Error ? error.message : String(error), {
      code: 'CLIPBOARD_UNAVAILABLE',
      cause: error,
    });
  }
}

/** How many copies {@link writeWhenRead} has started: the last is the one that counts. */
let copiesStarted = 0;

/**
 * Write text that is still being read. Safari up to 26.4 allows a clipboard
 * write only while the click or key press that asked is being handled, and
 * Firefox and newer Safaris for about five seconds after it: a write after
 * the read's await fails with `NotAllowedError`. A `ClipboardItem` given the
 * promise starts the write now, and takes the text when it comes. Without
 * `ClipboardItem`, or when that write fails (an engine that takes no
 * promise in one), the text is written once it is read; a read that failed
 * fails the copy with its own reason, and leaves the clipboard as it is.
 *
 * Call it before the first `await` of the click or key press.
 *
 * A copy still being read gives way to a newer one, and resolves without
 * writing: Firefox and Safari cancel its write when the newer one starts,
 * and to write it again would cancel the newer one in turn.
 *
 * @internal
 */
export function writeWhenRead(text: Promise<string>): Promise<void> {
  const copy = ++copiesStarted;
  const overtaken = (): boolean => copy !== copiesStarted;
  const once = (): Promise<void> =>
    text.then((value) => (overtaken() ? undefined : copyToClipboard(value, 'text')));
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (typeof ClipboardItem !== 'function' || typeof clipboard?.write !== 'function') return once();
  const blob = text.then((value) => {
    if (overtaken()) throw new Error('A newer copy has started');
    return new Blob([value], { type: 'text/plain' });
  });
  // Seen here: a read that failed is told by `once`, never left unhandled.
  blob.catch(() => undefined);
  let written: Promise<void>;
  try {
    written = clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
  } catch (err) {
    written = Promise.reject(err);
  }
  return written.then(() => undefined, once);
}

/** Thrown inside a copy that has no row to write, so that it writes nothing. */
class NothingToCopy extends Error {}

/**
 * Copy specific rows from the table to the clipboard as TSV.
 *
 * TSV (tab-separated values) is the standard clipboard format understood
 * by Excel, Google Sheets, and other spreadsheet applications. The output
 * includes a header row and the visible columns (`state.visibleColumns`)
 * in the order the grid shows them: a hidden column is left out, and
 * `__rowid__` is copied when the app has shown it. With nothing to copy (no
 * visible column the schema has, or no row of the view among `rows`), it
 * writes nothing, and the clipboard keeps what it holds.
 * Cells are written as {@link exportToCSV} writes them, so a nested value
 * (LIST, STRUCT, MAP, …) is standard JSON: `["a","b"]`, `{"x":1.25}`.
 * A DATE or TIMESTAMP is written in the form spreadsheets read, a space
 * between date and time (`2024-01-02 03:04:05`); a TIMESTAMP WITH TIME
 * ZONE keeps its `Z`, which some spreadsheets show as text.
 *
 * Call it while a click or a key press is being handled, before any `await`:
 * Safari up to 26.4 takes no later write, and other browsers stop taking one
 * after a few seconds. The time DuckDB needs to read the rows does not count.
 * A call made before an earlier one has finished takes its place: the
 * earlier one resolves without writing.
 *
 * @param rows   - 0-based row indices (into the sorted/filtered view) to
 *   copy; an index past the view's last row copies nothing
 * @param state  - Reactive table state (signals are read, not mutated)
 * @param bridge - WorkerBridge for querying DuckDB
 * @throws ExportError - `NO_TABLE_LOADED`, or `CLIPBOARD_UNAVAILABLE` as
 *   {@link copyToClipboard} throws it
 */
export async function copyRowsToClipboard(
  rows: number[],
  state: TableState,
  bridge: WorkerBridge,
): Promise<void> {
  if (rows.length === 0) return;

  const tableName = state.tableName.get();
  if (!tableName) {
    throw new ExportError('No table loaded', { code: 'NO_TABLE_LOADED' });
  }

  const context: ExportContext = {
    bridge,
    filters: state.filters.get(),
    sortColumns: state.sortColumns.get(),
    selectedRows: new Set(rows),
    columnOrder: state.columnOrder.get(),
    schema: state.schema.get(),
  };

  // What the grid shows, of the columns the schema has: between a schema
  // write and the `visibleColumns` write after it (a derived rename, a
  // restore), a visible name can be one the schema no longer has. An
  // explicit list keeps the system columns that `'all'` leaves out.
  const columns = resolveColumns([...new Set(state.visibleColumns.get())], context);
  if (columns.length === 0) return;

  // Not awaited: the write has to start first (see `writeWhenRead`).
  const rowsRead = exportToCSV(
    tableName,
    {
      scope: 'selected',
      columns,
      includeHeaders: true,
      delimiter: '\t',
      nullValue: '',
    },
    context,
  ).then((tsv) => {
    // The header alone, as `exportToCSV` writes it: no row of the view among
    // `rows`, which a filter change can leave a selection with.
    if (tsv === columns.map((name) => escapeCSVField(name, '\t')).join('\t')) {
      throw new NothingToCopy();
    }
    return tsv;
  });

  try {
    await writeWhenRead(rowsRead);
  } catch (error) {
    if (!(error instanceof NothingToCopy)) throw error;
  }
}
