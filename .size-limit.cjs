/* eslint-disable */
/**
 * Bundle-size budgets per dist/ entry.
 *
 * Sizes are reported in **brotli-compressed** form (size-limit's default,
 * matching what browsers receive over HTTPS).
 *
 * Caps key off measured size + ~5 % headroom (matches size-limit's default
 * regression threshold) so unintended growth surfaces in CI.
 *
 * Chunk filenames are content-hashed by Vite (e.g. `VisualizationRegistry-*`,
 * `SQLFilterModal-*`), so we glob. The root entry imports the
 * `VisualizationRegistry-*` chunk, so every page loads it; the ones called
 * lazy are behind a dynamic `import()`, such as those of the panels in
 * `src/table/TableContainer.ts`. The worker is not a chunk of the page's: the
 * browser loads it by its address when a table starts.
 *
 * CJS bundles were dropped in 0.4.0 (see `.changeset/fix-worker-url-and-cjs-drop.md`)
 * — the library is browser-only and the worker is itself an ES module that a CJS
 * wrapper cannot load. Only ESM + CSS are measured now.
 *
 * Current baseline (brotli, re-measured on 2027-01-01, under Vite 8.3.8,
 * whose rolldown, like rolldown 1.0.1 before it, inlines the shared
 * ModalHost code into each modal consumer):
 *   root entry · ESM               12.19 kB   →  12.8 kB cap (5.0 %)
 *   advanced entry · ESM            2.08 kB   →   2.25 kB cap (8.2 %)
 *   stylesheet                      9.26 kB   →   9.45 kB cap (2.1 %)
 *   worker script                  55.64 kB   →  58 kB   cap (4.2 %)
 *   shared chunk                  132.40 kB   → 135 kB   cap (2.0 %)
 *   lazy SQLFilterModal chunk       2.36 kB   →   2.5 kB cap (5.9 %)
 *   lazy DerivedColumnModal         3.71 kB   →   3.9 kB cap (5.1 %)
 *   lazy DerivedColumnEditPanel     3.08 kB   →   3.25 kB cap (5.5 %)
 *   lazy FilterPresetPanel          2.97 kB   →   3.1 kB cap (4.4 %)
 *   lazy CodeMirror editor          6.67 kB   →   7.0 kB cap (4.9 %)
 *   lazy extractExpression chunk    2.79 kB   →   2.95 kB cap (5.7 %)
 *   lazy ValueInspector chunk       8.42 kB   →   8.9 kB cap (5.7 %)
 *   lazy ExtractColumnPanel chunk   4.97 kB   →   5.3 kB cap (6.6 %)
 *   lazy TreeView chunk             2.80 kB   →   2.85 kB cap (1.8 %)
 *   lazy AnnotationNavigator chunk  4.80 kB   →   5.0 kB cap (4.2 %)
 *   lazy AnnotatedRowsTable chunk   2.73 kB   →   2.85 kB cap (4.4 %)
 *
 * The two derived-column chunks were last measured once their panels
 * showed the errors the stylesheet had hidden, with the name and values
 * fields labelled and described by them: DerivedColumnModal went from
 * 3.63 to 3.77 kB and DerivedColumnEditPanel from 3.04 to 3.15 kB, and
 * their caps from 3.8 and 3.1 kB. Since the three dialogs with a SQL editor
 * share what Validate does (`ExpressionCheck`), which is in the CodeMirror
 * chunk, they measure 3.71 and 3.08 kB, and SQLFilterModal 2.36 kB, from
 * 2.55: their caps moved down from 3.95, 3.3 and 2.6 kB.
 *
 * CodeMirror editor chunk history. It measured 5.26 kB, with a cap of
 * 5.5 kB, until what Validate does moved here from the three dialogs, at
 * 5.85 kB. Completion that writes a column's name as DuckDB reads it (the
 * words DuckDB keeps for itself, a name after an opening quote, nothing
 * after a number) took it to 6.67 kB, and the cap to 7.0 kB. It loads with
 * the first SQL editor; `vite.config.ts` gives it its name.
 *
 * Root entry history. It measured 7.68 kB until the column charts became
 * lazy; `LazyVizController` took it to 8.80 kB. The controller is only
 * reachable from `createDataTable`, so it lands in the root entry, and
 * `visualizations: false` pays for it too. The shared chunk
 * the root entry imports is loaded up front as well, so moving the
 * controller there would not change what a page downloads. Keeping charts
 * and custom stats panels through column changes, and building panels only
 * for the columns near the view, took it from 9.00 to 9.38 kB, and the cap
 * from 9.3 to 9.8 kB. The fixes after that took it to 9.68 kB. Rejecting
 * pending worker requests when the worker fails, instead of leaving them
 * waiting, and reporting that failure once from the table, took it to
 * 10.17 kB, and the cap to 10.7 kB. Showing a chart whose fetch failed as
 * failed (its stats slot's text, the error's column on a copy of the error,
 * the table-wide count kept current for a chart without stats) added 0.29 kB.
 * Merged with the other fixes of that round (load options passed to the
 * worker and `loadProgress` emitted, derived-column changes run one at a
 * time, a failed initial load torn down, loads that report the tables they
 * replace), it measured 10.85 kB, and the cap moved to 11.4 kB. The
 * nested-type work left it at 10.93 kB, and the 0.9.0 "nice to have" fixes
 * at 11.05 kB. Resolving self-hosted bundle URLs, with errors naming the
 * option, and the default worker's typed failures (RT-07) took it from
 * 11.05 to 11.53 kB, and the cap to 12.1 kB. Annotations at scale (the
 * navigation option, the wiring of the annotated-rows table and the
 * annotations' own persistence) took it to 11.84 kB. It stood at 11.90 kB
 * when a write of the app's through the bridge began to empty the query
 * cache, and to be told to the derived columns before it runs: 12.18 kB, and
 * the cap 12.8 kB.
 *
 * Advanced entry history. Removing the deprecated `VisualizationFactory`
 * took it from 2.50 to 2.32 kB, and the cap from 2.6 to 2.45 kB. The rest of
 * the 0.9.0 "nice to have" fixes took it to 2.15 kB, mostly #189's interval
 * stats reusing the interval chart's query (2.37 to 2.12 kB), and the cap to
 * 2.25 kB.
 *
 * Shared chunk history. The `VisualizationRegistry-*` chunk holds most of the
 * table: header, body, keyboard navigation, and the export dialog, which
 * `src/DataTable.ts` imports like the rest. Until 2026-12-30 its budget was
 * called "lazy ExportDialog chunk". It measured 69.91 kB until the column-geometry
 * work (the one column layout, the pinned-column fixes, the measured
 * scrollbar gutter) took it to 74.03 kB. The column window, which renders
 * and fetches only the columns near the view, took it to 77.47 kB, and the
 * header work after it to 78.21 kB: columns held while a drag or a panel
 * uses them, header controls built and taken down with their column, and a
 * header row and body updated in place on a column change instead of
 * rebuilt. The cap moved from 78 to 82 kB then. The same work took the stylesheet
 * from 18.66 to 19.45 kB, mostly in comments (see below), and its cap from
 * 19.6 to 20.4 kB. The fixes after the column work took the chunk to
 * 81.35 kB (drops hit-tested against the layout, the header's scroll echo,
 * the viewport height, the dialogs' focus) and its cap to 85 kB, and the
 * stylesheet to 20.51 kB (narrow headers' clipped controls, the SQL filter
 * modal's Remove section, the failed chart's line) and its cap to 21.5 kB.
 * Measured again under Vite 8.2.0 / rolldown 1.2.1, the chunk was 81.61 kB
 * before nested columns. Their type parser, bounded cell text and exact
 * text filters took it to 84.28 kB, and their header label and summary
 * chart to 87.80 kB, and the cap to 92 kB. Reading cell and column values
 * exactly, nested ones as JSON, took it to 91.28 kB, and the cap to 96 kB.
 * The `codeSplitting` group in `vite.config.ts` (see the ValueInspector
 * chunk below) took it to 94.04 kB, and "extract field → column" from the
 * UI (the header's extract button, the panels' wiring) to 94.98 kB, and the
 * cap to 100 kB. The fixes after it (F2 on a row still loading, the value
 * inspector's focus) left it at 95.22 kB, and the review fixes, among them
 * the bounded formatting of nested cells, the derived-column checks, the
 * exact reads' paging and the panels' waiting opens, at 97.67 kB. The 0.9.0
 * "nice to have" fixes (RT-16 – RT-21: dates and times exported as ISO text,
 * NaN and infinity left out of charts, sub-second intervals, TIME WITH TIME
 * ZONE charts, extreme dates and more) took it to 100.88 kB, and the cap to
 * 104 kB. Measured again at 0.10.0, it was 101.98 kB. Annotations at a
 * million took it to 103.63 kB with the store's per-scope indexes, and to
 * 105.65 kB with the grid reading them a scope at a time and writing only
 * what changed, one store subscription for the whole grid, and the popover
 * capped and refreshed in place. Annotation navigation added 1.22 kB: the
 * keys, the actions that load its chunk, its live-region strings and the
 * body's reads of the rows it holds. The annotated-rows filter added 1.22 kB
 * more: the filter in the SQL, the chips, presets and restores, the read
 * gate on the relation, and the gate that holds the filter's reads until
 * the `AnnotatedRowsTable-*` chunk below is in. Keeping a session's
 * annotations in a database of their own, written only when they change and
 * in chunks, took it to 110.39 kB, and the cap to 114 kB. The review fixes
 * that followed (the cursor following its row as an annotated view
 * refreshes in place, a refresh only when the rows the filter keeps
 * change, a write order and a per-table queue under which no failure loses
 * annotations that had landed, a load's annotations cleared in its turn)
 * took it to 113.43 kB, and the cap to 117 kB. The fixes of a third review
 * (the cursor following its row out of view and out of the row cache, a
 * closing session store finishing what it was asked) left it at 114.33 kB,
 * and those of a fourth (a navigation waiting for the view's new count,
 * the cursor's row kept or learned through a change of the view, one
 * queue of a table's operations for every session store), with those of a
 * fifth, at 114.89 kB. Reading, storing and showing values as they are left
 * it at 115.11 kB. The lexer that tells the columns an expression reads,
 * derived columns rebuilt in the order they read each other and reported
 * when they cannot be, the types of an edited column's readers, and the
 * merge that keeps the edits made while an undo, a redo or a reset runs
 * took it to 117.20 kB, and the cap to 120 kB. What a load, a reload and a
 * saved session need since left it at 119.17 kB. A filter panel that shows
 * the filter in force, whichever part of the table made it, and keeps it
 * over incomplete input, with long ids kept digit for digit from the panel
 * to DuckDB, took it to 120.20 kB, and the cap to 123 kB. The work on large
 * tables left it at 121.52 kB, and one way of loading the panels that load on
 * demand, with a failed load reported, at 121.58 kB. It stood at 122.54 kB
 * when an import began to refuse presets that hold raw SQL, a regex filter
 * to be read by DuckDB before it is applied, and a restored sort's direction
 * to be checked: 123.11 kB, and the cap 126 kB. It stood at 124.06 kB when
 * the grid began to say why its rows could not be loaded, and filters that
 * cannot run to be found and dropped: 125.96 kB, and the cap 130 kB. It stood
 * at 129.23 kB when an undo began to keep the stored vector columns, those
 * to be joined by position with a VIEW of their own for the grid's blocks,
 * and many columns to be hidden in one call: 130.38 kB, and the cap 135 kB.
 *
 * FilterPresetPanel chunk history. Saying which presets an import refused,
 * and why, which presets hold raw SQL, and that a name is taken took it from
 * 2.68 to 2.97 kB, and the cap from 2.7 to 3.1 kB.
 *
 * Worker history. No budget measured it until 2026-12-30, at 50.33 kB: the
 * library's half that runs beside DuckDB, with DuckDB-WASM's JavaScript built
 * in. An update of `@duckdb/duckdb-wasm` moves it. `dist/worker.js` is the
 * same script under a fixed name, so one budget covers both. Reading text in
 * other encodings took it to 51.49 kB. Column types from every row, dates
 * read only in an order that is certain or given, rows of different lengths,
 * and the types an app gives took it to 55.57 kB, and the cap from 52.9 to
 * 58 kB.
 *
 * AnnotatedRowsTable chunk history. New with the annotated-rows filter, at
 * 2.25 kB: the DuckDB table of a table's annotated rows, kept current with
 * the annotation store, loaded the first time an annotated filter comes into
 * force or something reads that table (navigation, a filtered export,
 * `getColumnValues`). A sync that compares the new rows with the ones the
 * table holds, refreshing the view only when the rows the filter keeps
 * change, that drops only the cached results that read the table, and that
 * is not retried while it keeps failing took it to 2.73 kB, and the cap
 * from 2.35 to 2.85 kB.
 *
 * extractExpression chunk history. New with `actions.addNestedFieldColumn`,
 * at 2.79 kB: the SQL that reads one part of a nested or JSON column, loaded
 * the first time a column is extracted.
 *
 * ValueInspector chunk history. New with the value inspector (F2, a double
 * click or the inspect icon on a nested or JSON cell), at 10.59 kB: the
 * panel, the tree view and the value-tree model, which pairs a value's JSON
 * with its DuckDB type. The JSON parser, the type parser and the cell read
 * it uses are shared with the table. Opening it also loads the
 * `extractExpression-*` chunk, for its "add as column" rules. With the
 * type parser shared by two lazy chunks and the table, rolldown would move
 * it, with `FilterSQL`, `errors` and `types`, into a chunk of their own that
 * the root entry imports (3.94 kB, which no budget here measured), and a
 * page would load 1.07 kB more: the `codeSplitting` group in
 * `vite.config.ts` keeps them in the shared chunk.
 *
 * ExtractColumnPanel chunk history. New with "extract field → column" from
 * the UI (the extract button on a nested or JSON column's header), at
 * 5.12 kB: the panel and its JSON path parser. It loads the
 * `extractExpression-*` chunk too, and shares the tree view with the
 * ValueInspector chunk, so rolldown moved `TreeView` out of that chunk into
 * a `TreeView-*` chunk the two load, measured here at 2.71 kB (cap
 * 2.85 kB): the ValueInspector chunk measured 8.51 kB with it gone, and its
 * cap moved from 11.2 to 8.9 kB. A page that opens both panels loads the
 * tree once. The review fixes dropped the tree's unused API and moved the two
 * panels' element and close-icon helpers into it, and took the copies the
 * inspector kept of shared rules out: TreeView 2.79 kB, ValueInspector
 * 8.45 kB and ExtractColumnPanel 4.95 kB.
 *
 * AnnotationNavigator chunk history. New with annotation navigation
 * (`F8` / `Shift+F8`, `Alt+↓` / `Alt+↑`, `actions.nextAnnotation`,
 * `previousAnnotation` and `revealRow`), at 4.31 kB: the search for the next
 * annotated row (the rows the grid holds, a binary search, the SQL that
 * compares rows key by key as the grid's `ORDER BY` does), the landing and
 * its announcements, loaded the first time navigation runs. What stays in
 * the shared chunk is the keys, the actions that load it and the strings.
 * Searching from the cursor's row as an annotated view refreshes in place
 * (waiting for the refresh, the gap a row left behind, positions counted
 * rather than reckoned) took it to 4.47 kB, and the cap from 4.5 to 4.7 kB.
 * Locating the cursor's row for a refresh, and searching from the row that
 * left a gap, took it to 4.60 kB; from then on, an annotated view that
 * looks for the cursor's row beyond the rows the grid holds loads it too.
 * Learning the cursor's row after a change of the view, and counting a
 * gap's place from the nearest row the grid holds, took it to 4.80 kB, and
 * the cap from 4.7 to 5.0 kB.
 *
 * ModalHost no longer ships as a separate chunk: rolldown, since 1.0.1,
 * inlines the shared ModalHost helpers into each modal consumer. The
 * per-modal caps above already cover the added bytes.
 *
 * Stylesheet history. The line above previously read 16.94 kB; that figure was
 * never measured — the real size at that commit was 17.11 kB, so the gate had
 * ~0.7 kB less headroom than it advertised. The accessibility follow-up to
 * issue #84 then took it 17.11 → 18.66 kB: darker contrast tokens, the
 * roving-tabindex toolbars, and clipping the two scrollable regions that had
 * no focusable content.
 *
 * Essentially all of that 1.55 kB was *comment prose*, not rules: until
 * 2026-12-30 `buildStylesPlugin` in `vite.config.ts` concatenated
 * `src/styles/*.css` verbatim, so every explanatory comment shipped to users.
 *
 * Nested columns took it from 20.51 to 20.54 kB (the header's type label),
 * and the value inspector's panel and tree to 21.81 kB, and the cap from
 * 21.5 to 22.9 kB. The extract panel took it to 22.57 kB, and the cap to
 * 23.7 kB. The 0.9.0 "nice to have" fixes took it to 22.87 kB, and it stood
 * at 23.64 kB when the build began to leave the comments and the spare
 * whitespace out (`scripts/strip-css.mjs`): 9.00 kB, and the cap 9.45 kB.
 * From then on this budget measures CSS, and a comment costs nothing.
 *
 * Phase-9 baseline pre-refactor (kept for diff context):
 *   root entry · ESM        7.33 kB   →   7.7 kB cap
 *   advanced entry · ESM    2.36 kB   →   2.5 kB cap
 *   lazy chunk · ESM       77.43 kB   →  81 kB   cap (modal classes now split out)
 */
module.exports = [
  {
    name: 'root entry · ESM (dist/data-table.js)',
    path: 'dist/data-table.js',
    limit: '12.8 kB',
  },
  {
    name: 'advanced entry · ESM (dist/advanced.js)',
    path: 'dist/advanced.js',
    limit: '2.25 kB',
  },
  {
    name: 'stylesheet (dist/data-table.css)',
    path: 'dist/data-table.css',
    limit: '9.45 kB',
  },
  {
    name: 'worker script (dist/assets/worker-*.js)',
    path: 'dist/assets/worker-*.js',
    limit: '58 kB',
  },
  {
    name: 'shared chunk, loaded with the root entry · ESM',
    path: 'dist/VisualizationRegistry-*.js',
    limit: '135 kB',
  },
  {
    name: 'lazy SQLFilterModal chunk · ESM',
    path: 'dist/SQLFilterModal-*.js',
    limit: '2.5 kB',
  },
  {
    name: 'lazy DerivedColumnModal chunk · ESM',
    path: 'dist/DerivedColumnModal-*.js',
    limit: '3.9 kB',
  },
  {
    name: 'lazy DerivedColumnEditPanel chunk · ESM',
    path: 'dist/DerivedColumnEditPanel-*.js',
    limit: '3.25 kB',
  },
  {
    name: 'lazy FilterPresetPanel chunk · ESM',
    path: 'dist/FilterPresetPanel-*.js',
    limit: '3.1 kB',
  },
  {
    name: 'lazy CodeMirror editor chunk · ESM',
    path: 'dist/CodeMirrorExpressionEditor-*.js',
    limit: '7 kB',
  },
  {
    name: 'lazy extractExpression chunk · ESM',
    path: 'dist/extractExpression-*.js',
    limit: '2.95 kB',
  },
  {
    name: 'lazy ValueInspector chunk · ESM',
    path: 'dist/ValueInspector-*.js',
    limit: '8.9 kB',
  },
  {
    name: 'lazy ExtractColumnPanel chunk · ESM',
    path: 'dist/ExtractColumnPanel-*.js',
    limit: '5.3 kB',
  },
  {
    name: 'lazy TreeView chunk · ESM',
    path: 'dist/TreeView-*.js',
    limit: '2.85 kB',
  },
  {
    name: 'lazy AnnotationNavigator chunk · ESM',
    path: 'dist/AnnotationNavigator-*.js',
    limit: '5.0 kB',
  },
  {
    name: 'lazy AnnotatedRowsTable chunk · ESM',
    path: 'dist/AnnotatedRowsTable-*.js',
    limit: '2.85 kB',
  },
];
