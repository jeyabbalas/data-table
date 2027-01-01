# Events

Every observable thing a `DataTable` does — data loading, filter changes, sort
changes, errors, teardown — surfaces through a typed event bus. Subscribe with
`table.on()`; unsubscribe via the returned function or `table.off()`.

## You'll learn how to

- Subscribe to every event the library emits
- Tell the difference between `error`, `warning`, and `loadError`
- Order your app's reactions correctly against the lifecycle
- Clean up subscriptions on unmount

## Prerequisites

- Read: [API reference — Event catalog](../api-reference.md#event-catalog)
- Runnable example: [`examples/05-event-listeners`](../../examples/05-event-listeners/)

## Minimal example

```ts
const unsub = table.on('filterChange', ({ filters, filteredRowCount }) => {
  console.log(filters.length, 'filters,', filteredRowCount, 'rows match');
});

// Later:
unsub(); // or: table.off('filterChange', handler);
```

## Event catalog

Every event is strongly typed. The full map lives at
[`src/core/TableEvents.ts`](../../src/core/TableEvents.ts).

| Event             | Payload                                          | Fires when                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`           | `{ bridgeReady: true }`                          | Worker is initialized; the table can accept queries.                                                                                                                                                                                                                                                                                                                                                          |
| `loadStart`       | `{ source: string }`                             | `loadData()` begins. `source` is the URL or inline string, the `File`'s name, or `'in-memory'`.                                                                                                                                                                                                                                                                                                               |
| `loadProgress`    | `ProgressInfo`                                   | Load progress, one report per stage: `reading` (0%), `parsing` (25%), `indexing` (90%). See [Loading data — Progress](./loading-data.md#progress-reporting).                                                                                                                                                                                                                                                  |
| `loadComplete`    | `{ tableName, rowCount, schema }`                | Data is loaded and schema is known.                                                                                                                                                                                                                                                                                                                                                                           |
| `loadError`       | `{ error: Error }`                               | A load failed. `error` is always a `DataTableError` subclass.                                                                                                                                                                                                                                                                                                                                                 |
| `error`           | `{ error: DataTableError, source }`              | Any recoverable typed error — see [Errors](#errors-warnings-and-load-failures).                                                                                                                                                                                                                                                                                                                               |
| `warning`         | `{ code, message, details? }`                    | Non-fatal degradation (e.g., missing stylesheet, IndexedDB unavailable).                                                                                                                                                                                                                                                                                                                                      |
| `filterChange`    | `{ filters, filteredRowCount, totalRowCount }`   | Active filter list changes, or, with an annotated filter in force, the rows it keeps change with the annotations (same `filters`, new count). Fires once `filteredRowCount` is known, without waiting for the column charts to refetch. Not when the count fails: see [`error`](#error--any-recoverable-typed-error).                                                                                         |
| `sortChange`      | `{ sortColumns }`                                | Sort order changes.                                                                                                                                                                                                                                                                                                                                                                                           |
| `selectionChange` | `{ selectedRows: Set<number> }`                  | The selection is set: a click, `Enter`, `selectRow` / `selectAll` / `clearSelection`, or a load, which empties it. Not fired by filter or sort changes.                                                                                                                                                                                                                                                       |
| `columnChange`    | `{ visibleColumns, pinnedColumns, columnOrder }` | Column visibility, pin state, or order changes.                                                                                                                                                                                                                                                                                                                                                               |
| `derivedChange`   | `{ derivedColumns, kind, columnName? }`          | Derived-column list changed. `kind: 'added' \| 'removed' \| 'replaced' \| 'updated'`. `columnName` names the affected column (set on `'added'` / `'removed'` / `'replaced'`; not set when the whole list is replaced atomically). `'replaced'` fires for [`replaceDerivedColumn`](./derived-columns.md#replacing-a-derived-column-same-name--dependent-re-validation), `'updated'` for `updateDerivedColumn`. |
| `undoChange`      | `{ canUndo, canRedo }`                           | Undo/redo availability changes.                                                                                                                                                                                                                                                                                                                                                                               |
| `destroy`         | `{}`                                             | Emitted once, just before `destroy()` disposes signals.                                                                                                                                                                                                                                                                                                                                                       |

`on` returns an unsubscribe function; `off` works too and accepts the original
handler reference.

Each `loadStart` is followed by at most one `loadComplete` or `loadError`. A
load that a newer `loadData()` or `clearSession()` supersedes before it ends
fires neither; its promise resolves, or rejects if the load itself failed. A
load that your own `signal` aborts fires `loadError`, with the code
`LOAD_ABORTED`. `derivedChange` with `kind: 'updated'` and no `columnName` also
fires when an undo or redo, `resetToInitial()` or
`clearSession()` changes the derived columns all at once.

### Annotation events (separate channel)

Annotation mutations don't flow through the main event bus — they live on `table.annotations.on('change', handler)`. The payload is `{ kind: 'added' | 'updated' | 'removed' | 'cleared' | 'filterChanged'; ids: string[]; annotations?: Annotation[]; previous?: Annotation[] }`: `annotations` holds the affected annotations (as they were, for `removed` and `cleared`), and `previous`, for `updated`, each as it was before. Events fire synchronously, after the change, and only when something changed; `loadJSON(file, 'replace')` fires `cleared`, then `added`. Subscribe there for fine-grained reactions:

```ts
const off = table.annotations.on('change', ({ kind, ids, annotations }) => {
  if (kind === 'filterChanged') {
    // setSeverityFilter() flipped a flag; re-render whatever lists annotations.
  } else {
    // ids[] is the list of annotation IDs affected by this mutation,
    // annotations[] the annotations themselves, in the same order.
    console.log(kind, ids.length, annotations?.[0]?.message);
  }
});
```

Moving the cursor to an annotation, with `F8` or `actions.nextAnnotation`, fires no event of its own: `nextAnnotation` resolves to where it landed. Showing only the annotated rows (`actions.showAnnotatedRows`) is a filter change, and fires `filterChange`; so does the view refreshing in place, with the same filters and the new count, when a change to the annotations changes which rows it keeps.

See the [annotations guide](./annotations.md) for the full lifecycle.

## Lifecycle ordering

```
createDataTable()
  └── worker init
       └── ready
            └── (if `source` was passed)
                 loadStart
                 └── loadProgress* (0+)
                      └── columnChange, sortChange, filterChange (if a session is restored)
                           └── loadComplete | loadError

user actions
  └── action events (filterChange, sortChange, selectionChange, columnChange, derivedChange)
       └── undoChange (after every state mutation that captures an undo snapshot)

destroy()
  └── destroy
       └── (signals disposed, worker terminated if owned)
```

Subscribe to `ready` before you assume the worker is available — for anything
driven by `createDataTable({ source })`, `ready` fires _before_ `loadStart`.
Raw `table.bridge.query()` calls made before `ready` will throw
`ConfigurationError` with `code: 'BRIDGE_NOT_READY'`.

A load also resets the state the table had, so `columnChange`, `sortChange`,
`filterChange` and `undoChange` can fire between `loadStart` and
`loadComplete`, more than once when it restores a session. Restoring derived
columns fires no `derivedChange`: read `table.state.derivedColumns.get()` in
your `loadComplete` listener.

With `createDataTable({ source })`, the whole initial load, from `loadStart` to
`loadComplete` or `loadError`, happens before the returned promise settles, so
a listener added after `await createDataTable(...)` sees none of it; only
`ready`, and the [warnings](#warning--non-fatal-degradation) raised until
then, are replayed to late subscribers. To watch the initial load, create the
table without `source`, subscribe, then call
`loadData(source, { tableName, sourceFormat, sourceOptions })`, as
[`examples/02-load-from-url`](../../examples/02-load-from-url/) does.
`createDataTable`'s `tableName` and `sourceFormat` apply to `source` only.

## Errors, warnings, and load failures

Three event channels carry failure information, each with different semantics.

### `loadError` — one-shot load failure

Emitted when a call to `loadData()` fails (bad URL, parse error, unsupported
format), or when your own `signal` aborts it (`LOAD_ABORTED`). A failed load leaves the table empty: the rows, filters and columns
it showed before are gone. Call `loadData()` again, with the new source or the
old one, to fill it. Only a load refused for a bad `sourceOptions` value
(`LOAD_INVALID_OPTIONS`, `LOAD_INVALID_TIMEZONE`) keeps what the table showed.

```ts
table.on('loadError', ({ error }) => {
  showToast(`Could not load: ${error.message}`);
});
```

### `error` — any recoverable typed error

Fires for the typed errors of the running table: load failures (also
`loadError`), a query for the grid's rows or for their count that failed, a
DuckDB worker that failed, persistence write failures, visualization and
stats-panel failures, a download or a copy of the export dialog that failed,
exceptions in your own listeners. Use the `source` discriminator to route:

```ts
import { LoadError, QueryError } from '@jeyabbalas/data-table';

table.on('error', ({ error, source }) => {
  if (error instanceof LoadError) {
    // Also emitted as loadError; handle in one place, not both.
  } else if (source === 'persistence') {
    // IDB write failed — table still works, but session won't save.
    console.warn(error);
  } else if (error instanceof QueryError) {
    reportToSentry(error);
  }
});
```

`source` values: `'load' | 'query' | 'export' | 'persistence' |
'visualization' | 'stats-panel' | 'sql-validation' | 'derived-column' |
'listener' | 'unknown'`.

An `'export'` error is a download or a copy of the export dialog that failed,
which the dialog shows to the user by itself. It is a `QueryError` when the
rows could not be read, or an `ExportError`: `EXPORT_DATA_CHANGED`,
`CLIPBOARD_UNAVAILABLE`, or `EXPORT_FAILED` with the browser's error as its
`cause`. An export the user cancels is no error, and emits nothing.

Nothing emits `'sql-validation'` or `'derived-column'` today, nor an error for
an export of your own, so a listener does not hear of these failures. Your own
call reports them:

- An export helper (`exportFromState`, `copyRowsToClipboard`, …) rejects. A
  `Ctrl`/`Cmd` + `C` that could not copy the selected rows is announced as
  "Copy failed" and logged.
- `actions.addDerivedColumn`, `updateDerivedColumn` and
  `replaceDerivedColumn` resolve `{ success: false, error }`.
- `actions.validateSQLFilter` resolves `{ valid: false, error }`.

A query for the rows, or for the number of rows the filters keep, that fails
is an `error` with `source: 'query'`, mostly a `QueryError` coded
`QUERY_RUNTIME` with DuckDB's message. The grid tells the user by itself: it
says "Could not load the rows: …" over its body, with a Retry button, and the
live region says it too (`messages.errors`). Each failure is reported once:

- The two queries of one filter change fail for the same reason, and make one
  event. The charts that fail with them report theirs as
  `'visualization'` errors, one for each chart in view.
- The grid tries failed rows again by itself. Those tries report nothing; one
  that the user starts with Retry, and that fails, is reported again.
- When the count fails, **no `filterChange` fires** for those filters, as
  there is no count to give. `state.filteredRows` is 0 then, and
  `state.filters` holds the filters.

See [Troubleshooting §30](../troubleshooting.md#30-could-not-load-the-rows-over-the-grid-and-error-fetching-rows-in-the-console)
for what makes them fail.

A `'visualization'` error names its column in `error.details.column`, and,
when the chart reported it, the stage that failed in `error.details.stage`:
`'fetch'` for a built-in chart's query, `'filter'` for a custom chart's
`fetchData()` that threw during a filter update, or whatever a custom chart
reports itself. A `'stats-panel'` error names its column and `phase` the same
way.

A panel that loads on first use, whose chunk does not download (the network,
a CSP, a redeploy that removed the file), is reported as an `error` event
with `source: 'unknown'`: a `ConfigurationError` coded `CHUNK_LOAD_FAILED`,
the panel in `error.details.panel`, and the import's error as `error.cause`.
The live region says the panel could not be loaded, and the table keeps
working. The next open asks for the chunk again, but Chrome answers with the
same failure until the page reloads. The panels and dialogs are:

| `error.details.panel` | What did not open                                                 |
| --------------------- | ----------------------------------------------------------------- |
| `'sqlFilterModal'`    | The SQL filter dialog (the Expression button, or a filter's chip) |
| `'presetPanel'`       | The preset panel (the Presets button)                             |
| `'derivedModal'`      | The dialog that adds a derived column (the "+" button)            |
| `'derivedEditPanel'`  | The panel that edits a derived column                             |
| `'extractPanel'`      | The extract panel of a nested or JSON column                      |
| `'valueInspector'`    | The value inspector                                               |

A DuckDB worker that fails is reported once per table, as it happens: an
`error` event whose `error.code` is `WORKER_CRASHED`, with `source: 'query'`.
Every query after it fails the same way, so the table stops fetching rows and
drops the errors that follow from it: those of the charts, panels and loads
that fail after it, which carry the failure in their `cause` chain. A failed
load still rejects and fires `loadError`. The data is gone with the worker:
destroy the table and create it again, which starts a new one, whose own
failure would be reported in turn.

`loadError` is a strict subset of `error` — both fire for the same underlying
failure. Handle one or the other, not both, unless you specifically want
separate pathways.

### `warning` — non-fatal degradation

The library keeps running but in a reduced mode. Codes you'll see in
practice:

| Code                          | Meaning                                                                                                                                                                                                                                                                                  | What to do                                                                                                                |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `STYLESHEET_MISSING`          | `@jeyabbalas/data-table/styles` wasn't imported                                                                                                                                                                                                                                          | Import it                                                                                                                 |
| `PERSISTENCE_UNAVAILABLE`     | IndexedDB isn't usable (private browsing, blocked storage)                                                                                                                                                                                                                               | Inform the user; session won't persist                                                                                    |
| `PERSISTENCE_DATA_CHANGED`    | The data under this `tableName` is not the data its session was saved with. Vector columns and annotations of rows, which belong to the earlier rows, were [held back](./session-persistence.md#when-the-data-has-changed). `details`: `{ tableName, columns, annotations, copyError? }` | Tell the user what is missing and why. It comes back with the earlier data                                                |
| `DERIVED_COLUMN_NOT_RESTORED` | A reload, an undo or a redo could not rebuild a derived column, and went on without it. `details`: `{ column, reason, code }`                                                                                                                                                            | Tell the user which column is gone and why; keep its expression if it matters                                             |
| `FILTERS_DROPPED`             | Filters the table cannot run were dropped: by a session restore, a [preset](./filter-presets.md#filters-the-table-cannot-run), or a [change of a derived column](./derived-columns.md#raw-sql-filters-that-name-a-derived-column). `details`: `{ filters: { filter, reason }[] }`        | Tell the user: the table shows more rows than they may expect                                                             |
| `LOAD_ENCODING_GUESSED`       | A CSV or JSON file was not UTF-8, and its encoding was guessed. `details`: `{ tableName, encoding }`                                                                                                                                                                                     | Let the user check the text, and load again with [the encoding](./loading-data.md#text-in-other-encodings) if it is wrong |
| `LOAD_LINES_SKIPPED`          | Lines above the table in a CSV, such as a title, were left out. `details`: `{ tableName, lines }`                                                                                                                                                                                        | Show it, or set [`csv.skip`](./loading-data.md#uneven-csv-files) to the lines to skip, `0` for none                       |
| `LOAD_ROWS_PADDED`            | Some rows of a CSV have fewer fields than others; those missing are `null`. `details`: `{ tableName, rows }`                                                                                                                                                                             | Show it, as such a file is often cut short or misses a quote                                                              |

```ts
table.on('warning', ({ code, message }) => {
  if (code === 'STYLESHEET_MISSING') {
    console.warn('Forgot to import @jeyabbalas/data-table/styles?');
  } else if (code === 'PERSISTENCE_UNAVAILABLE') {
    showBanner("Your browser is blocking local storage — session won't be saved.");
  }
});
```

Some warnings are raised before `createDataTable()` resolves, when nothing can
listen yet: `STYLESHEET_MISSING`, `PERSISTENCE_UNAVAILABLE` and those of the
initial load. They are replayed, a microtask after it subscribes, to the
first `warning` listener, once. Subscribe to `warning` with one handler that
sees every code, right after `createDataTable()` resolves; a second listener
added later hears only what comes after.

A warning that nobody listens for goes to the console, as `console.warn`.
`DERIVED_COLUMN_NOT_RESTORED` is logged there either way.

## Handler cleanup

Always unsubscribe before you throw away your event-producing UI frame:

```ts
const subs = [
  table.on('filterChange', syncFilterBadge),
  table.on('sortChange', syncSortIcon),
  table.on('error', reportError),
];

// On unmount:
subs.forEach((unsub) => unsub());
await table.destroy();
```

`destroy()` disposes all remaining subscriptions as part of teardown, so
forgetting to call `unsub()` won't leak beyond the lifetime of the table —
but it will leak _during_ it, so prefer explicit cleanup.

### React

```tsx
useEffect(() => {
  const unsub = table.on('filterChange', ({ filteredRowCount }) => {
    setCount(filteredRowCount);
  });
  return unsub;
}, [table]);
```

### Vue 3

```ts
import { onBeforeUnmount } from 'vue';

const unsub = table.on('filterChange', onFilter);
onBeforeUnmount(unsub);
```

## Reading state without subscribing

Sometimes you need a one-off snapshot rather than an event:

```ts
const currentFilters = table.state.filters.get();
const filteredCount = table.state.filteredRows.get();
const visibleCols = table.state.visibleColumns.get();
```

Use events when you want to react to changes; use `state.*.get()` when you
just need the current value.

## Recipes

### Mirror filter state to a counter

```ts
const counter = document.getElementById('filtered-count')!;
counter.textContent = String(table.state.filteredRows.get());
table.on('filterChange', ({ filteredRowCount }) => {
  counter.textContent = filteredRowCount.toLocaleString();
});
```

### Wire undo/redo buttons

```ts
const undoBtn = document.getElementById('undo') as HTMLButtonElement;
const redoBtn = document.getElementById('redo') as HTMLButtonElement;

table.on('undoChange', ({ canUndo, canRedo }) => {
  undoBtn.disabled = !canUndo;
  redoBtn.disabled = !canRedo;
});

undoBtn.addEventListener('click', () => table.actions.undo());
redoBtn.addEventListener('click', () => table.actions.redo());
```

### Track a long load

```ts
table.on('loadStart', () => {
  progressEl.style.display = 'block';
});
table.on('loadProgress', ({ percent, stage }) => {
  progressEl.textContent = `${stage} ${Math.round(percent)}%`;
});
table.on('loadComplete', () => {
  progressEl.style.display = 'none';
});
table.on('loadError', () => {
  progressEl.style.display = 'none';
});
```

### Route errors to Sentry, but tolerate persistence failures

```ts
table.on('error', ({ error, source }) => {
  if (source === 'persistence') return; // silent degrade is fine
  Sentry.captureException(error, { tags: { source } });
});
```

## Gotchas

- **`on(event)` returns the unsubscribe.** Forgetting to store it leaks the handler until the table is destroyed.
- **Handler exceptions don't crash the library.** They surface as an `error` event with `source: 'listener'`. Don't subscribe to `error` inside an `error` handler (you'll loop).
- **`loadError` and `error` both fire for a load failure.** Choose one path.
- **`destroy` fires once.** After it, `table.isDestroyed()` is `true` and further API calls throw `DestroyedError`.
- **`selectionChange` does not fire when the filters or the sort change.** A selection is a set of 0-based positions in the filtered, sorted view, and a filter or sort change leaves it as it is: the same positions then name other rows, and positions past the new row count name none. If you show a selection count or act on the selected rows, listen to `filterChange` and `sortChange` as well, and clear or rebuild the selection there: `actions.clearSelection()`, or `actions.selectAll()` from a `filterChange` handler.
- **`undoChange` fires after an undo or redo**, with the new `canUndo` / `canRedo` values reflecting the post-operation history boundary.

## Related

- Loading data: [Loading data guide](./loading-data.md) for `loadStart` / `loadProgress` / `loadComplete` / `loadError` details
- Troubleshooting: [Warnings reference](../troubleshooting.md)
- API reference: [Event catalog](../api-reference.md#event-catalog)
- Source: `src/core/TableEvents.ts`, `src/core/EventEmitter.ts`
