# Architecture

A bird's-eye view of how `@jeyabbalas/data-table` fits together. The
library is a reactive-signal layer over a DuckDB-WASM worker. Every user
action — filter change, sort, derived column, export — flows through a
small number of coordinated components.

## You'll learn

- How the major components relate
- Where queries execute (hint: not on the main thread)
- How filter changes propagate to visualizations and the row count
- Why the mount container's height is a performance property, not a
  cosmetic one
- How scrolling stays exact past browser element-height limits
- How modals escape CSS containment via portals

Not a task-oriented guide. If you just want to use the library, skip to
the [guides index](../README.md#guides-task-oriented). Read this when you
want to understand _why_ the code is organized the way it is.

## 10-second summary

```
host app                                  main thread
─────────                                 ───────────────────────────────

createDataTable(options) ────► DataTable (facade)
                               │
                               ├─ TableState   (reactive signals)
                               │
                               ├─ StateActions (mutation layer, undo)
                               │
                               ├─ WorkerBridge ◄─── postMessage ───┐
                               │                                    │
                               ├─ TableContainer (DOM)              │
                               │   ├─ VirtualScroller               │
                               │   ├─ PanelManager                  │
                               │   ├─ FilterPanel / ColumnHeader    │ worker thread
                               │   └─ KeyboardNavigator             │ ──────────────
                               │                                    │
                               ├─ CrossfilterCoordinator            │ DuckDB-WASM
                               │                                    │  (SQL engine)
                               ├─ DerivedColumnManager ─────────────┘
                               │
                               ├─ ModalHost    (body portal)
                               ├─ AnnotationPopover           (singleton)
                               ├─ ColumnHeaderTooltipPopover  (singleton)
                               ├─ SessionStore (IndexedDB)
                               ├─ UndoManager  (snapshot history)
                               ├─ AnnotationStore             (overlay metadata)
                               ├─ StatsPanelCoordinator       (filter-broadcast to BaseStatsPanel instances)
                               └─ FilterPresetManager
```

SQL runs on the worker. The main thread runs signals, DOM, and message
routing.

## Reactive core: signals

Every piece of observable state is a `Signal<T>` or `Computed<T>` (from
[`src/core/Signal.ts`](../../src/core/Signal.ts)):

- `signal.get()` returns the current value
- `signal.set(next)` replaces it and notifies subscribers (shallow equality check)
- `signal.subscribe(fn)` registers a callback, returns an unsubscribe
- `computed(() => fn, [dep1, dep2])` derives a value that recomputes when any dep changes
- `batch(() => { … })` defers notifications until the outer batch ends — updates happen immediately (readable via `get()`), subscribers fire once with the final value after the batch

Signals are intentionally tiny — a mutable value, a Set of callbacks, a
shallow equality check. They're not reactive like Solid or MobX in the
sense of automatic dependency tracking; you explicitly list a computed's
dependencies. This keeps the reactivity model easy to reason about and
cheap to debug.

The signal primitives (`createSignal`, `computed`, `batch`) are
implementation details — not exported from the public surface. Consumers
interact with the state indirectly via `table.on(...)` events, by reading
signals through `table.state.<field>.get()` / `.subscribe()`, and by
writing via `table.actions.*`.

### Batching and shallow equality

`SignalImpl.set` compares with `!==`. Mutating a `Set`, `Map`, or array in
place and calling `.set(sameRef)` is a no-op — subscribers won't fire. The
library (and your code) must construct a new reference to notify:

```ts
state.selectedRows.set(new Set(state.selectedRows.get()).add(5));
```

`batch()` is useful when one logical change touches several signals. The
library uses it in `StateActions` around filter+sort updates and inside
undo/redo reconciliation.

## State: `TableState`

All table state lives on a single `TableState` object ([`src/core/State.ts:22-75`](../../src/core/State.ts)).
See the [state model](./state-model.md) for the field inventory. Briefly:

- **Data signals** — `tableName`, `schema`, `totalRows`, `derivedColumns`
- **Filter signals** — `filters`, `filteredRows`, `filtersByColumn` (computed)
- **Sort signal** — `sortColumns`
- **Column layout signals** — `visibleColumns`, `columnOrder`, `columnWidths` (Map), `pinnedColumns`, `hiddenColumnInfo`
- **Selection signal** — `selectedRows` (Set)
- **UI signals** — `hoveredRow`, `hoveredColumn`, `focusedCell`

The signals are the single source of truth. Every UI component subscribes
to what it needs and re-renders when notified.

Column geometry is derived from the column layout signals in one place,
`src/table/ColumnLayout.ts`. `getColumnLayout(state)` returns a cached,
read-only snapshot of each visible column's width and left edge, the sticky
offsets of the visible pinned columns, the scroll extent and the
`aria-colindex` numbering. The header, the body rows, the pinned divider and
keyboard scroll-into-view all read it rather than adding widths up
themselves.

## Mutations: `StateActions`

Direct signal writes are discouraged — the public API routes through
[`StateActions`](../../src/core/Actions.ts). Why:

1. **Undo snapshots.** Each method starts by calling `captureForUndo()` so every mutation pushes a snapshot onto the history stack.
2. **Cross-coordinated writes.** Some actions touch multiple signals; doing them outside a `batch` would fire multiple events.
3. **Derived-column reconciliation.** Async actions like `addDerivedColumn` need to talk to DuckDB and update the VIEW before the state changes become visible.

The guideline: **read through `state`, write through `actions`**.

## Worker bridge: `WorkerBridge`

DuckDB runs in a Web Worker. [`WorkerBridge`](../../src/data/WorkerBridge.ts)
is a thin Promise-based RPC wrapper:

- **Messages.** Every request gets a unique id; the bridge maintains a
  map of `pendingRequests`. The worker replies with the same id, which
  resolves the corresponding Promise.
- **Types.** `init`, `query`, `load`, `export`, `cancel`, `progress`.
- **Query cache.** SELECTs are cached by SQL text (LRU with configurable
  size/TTL). The cache is emptied when the table's state changes (via
  `attachCacheInvalidation`), by any statement of the app that is not a
  query, and by a load or a `dropTable()`. The library's own statements, such
  as those that build a derived column's VIEW, leave it as it is (an internal
  `QueryOptions` flag says whose they are). Individual queries can opt out
  or jump the queue through a `QueryOptions` third parameter on
  `query(sql, signal?, options?)`
  ([`src/data/WorkerBridge.ts`](../../src/data/WorkerBridge.ts)):
  `cache: false` bypasses the SQL-text cache — viewport row fetches use
  it, since their rows already live in `TableBody`'s row cache (see
  [Row fetching](#row-fetching)) — and
  `priority: 'high' | 'elevated' | 'normal'` picks its place in the worker
  queue.
- **Serial priority queue.** The worker runs one query at a time,
  drained from an explicit FIFO of three priorities — `'high'` for
  viewport row fetches, `'elevated'` for a read a user is waiting on
  (`getCellValue`, the value inspector, a filter change's row count), which
  goes ahead of every queued
  `'normal'` query but never of a row fetch, and `'normal'` for everything
  else
  ([`src/worker/dispatcher.ts:48-80`](../../src/worker/dispatcher.ts)).
  Serialization costs nothing real — SQL already executes serially
  inside DuckDB-WASM's single-threaded worker — and buys truthful
  cancel targeting, free cancellation of still-queued work, and
  priority.
- **Abort support.** Every async method takes an optional
  `AbortSignal`; aborts reject the pending Promise locally and send a
  `cancel` message to the worker. `cancel` bypasses the queue: a queued
  target is dequeued without DuckDB ever seeing it, and a running query
  is genuinely interrupted through the connection's pending-query path
  (`conn.send()` + `cancelSent()`). Running `load`/`export` work is not
  interruptible; for those, cancellation remains delivery suppression —
  late replies to aborted ids are dropped.
- **Lifecycle.** `initialize()` boots the worker and DuckDB; `terminate()`
  kills the worker and rejects all pending promises. See
  [CSP and offline guide](../guides/csp-and-offline.md) for construction
  customization.

The bridge is the _only_ place the main thread talks to DuckDB. Every
derived column, every visualization fetch, every export goes through it.

## Crossfilter: `CrossfilterCoordinator`

When a filter changes:

1. `state.filters` signal fires
2. `CrossfilterCoordinator` is subscribed; it receives the new filter list
3. The coordinator recomputes `filteredRowCount` by querying DuckDB with
   the updated WHERE clause, once any derived-column change that can drop
   or rebuild the relation has settled
4. Each visualization receives the updated filter set via its
   `updateFilters(filters)` method and re-renders itself, also once any
   such change has settled: a chart that saw several filter changes during
   one refetches once, with the filters then in force
5. The `filterChange` event fires on the event bus as soon as the count
   of step 3 has settled, without waiting for the refetches of step 4,
   which run alongside it. When the count fails, `filteredRows` is set to
   0 and an `error` event with `source: 'query'` fires instead

The coordinator does not batch quick filter changes: each one starts a
cycle, with a count query and chart refetches of its own, so ten changes
20 ms apart send ten count queries. A count that comes back after a newer
change is dropped, without a `filterChange`. A histogram brush adds its filter
when the pointer is released, not during the drag; an input of your own that
filters as the user types or drags should wait for a pause before it calls
`addFilter`.

Visualizations can _own_ a filter: `Histogram`'s brush selection is a
`range` filter on its column. When the user drags the brush, the viz
emits a filter through the `onFilterChange` callback; the coordinator
feeds it back into `state.filters`; the signal fires; all other viz
receive the update.

## Virtual scroller

The table body renders only visible rows. Given:

- `rowHeight` (default 32 px)
- `state.totalRows` / `state.filteredRows`
- the container's scroll position

The `VirtualScroller` computes `[firstVisibleRow, lastVisibleRow]` and
`TableBody` paints that range immediately — cached rows with content,
uncached rows as placeholders — while fetching whatever is missing from
DuckDB in block-aligned queries (see [Row fetching](#row-fetching)).
Rows are re-rendered as the user scrolls. Datasets too tall for a
browser to represent as a single element scroll through a compressed
spacer (see [Scroll-space compression](#scroll-space-compression)).

### The height chain

How _many_ rows that slice contains comes from a single measurement:
`clientHeight` on the internal scroll container `.dt-body-scroll`
([`src/table/VirtualScroller.ts:424`](../../src/table/VirtualScroller.ts)).
The rendered count is `⌈clientHeight / rowHeight⌉ + 2 × bufferRows`, with
`bufferRows` defaulting to 5
([`src/table/VirtualScroller.ts:440-448`, `:185`](../../src/table/VirtualScroller.ts))
— roughly 29 rows in a 600 px viewport at the default `rowHeight`.
`bufferRows` is not reachable through `createDataTable`; only a direct
`VirtualScroller` construction from `/advanced` can change it.

That `clientHeight` is whatever CSS hands the scroller, and the stylesheet
deliberately delegates the decision upward
([`src/styles/02-shell.css`](../../src/styles/02-shell.css)):

```
.dt-root         { height: 100% }                           /* :11-19   */
.dt-grid         { flex: 1; min-height: 0 }                 /* :33-38   */
.dt-body-scroll  { flex: 1; overflow: auto; min-height: 0 } /* :448-452 */
```

No link in that chain introduces a height of its own. `.dt-root` takes the
mount container's, `.dt-grid` takes what is left inside the root, and
`.dt-body-scroll` takes what is left inside the grid. The mount container
is the only place a concrete number can enter — and the library never
styles it, because it belongs to the host page. `container` is an
`HTMLElement` the host provides; the library only appends its own root
into it.

### Scroll-space compression

A spacer of `totalRows × rowHeight` px stops working at some point,
because browsers silently saturate element heights — Blink/WebKit at
≈33,554,431 px, Gecko at ≈17,895,697 px. Past the clamp, writing a
taller height changes nothing: at the default 32 px row height the
scrollbar would stop reaching rows past ~1,048,576 in Chrome and
~559,240 in Firefox. `setTotalRows()` therefore writes
`min(totalRows × rowHeight, 15,000,000)` px. The cap — the
module-private `DEFAULT_MAX_VIRTUAL_HEIGHT = 15_000_000`
([`src/table/VirtualScroller.ts:81`](../../src/table/VirtualScroller.ts))
— leaves margin under the tightest engine's clamp and stays below the
range where float32 arithmetic quantizes positions by a pixel or more.
Blink's clamp counts layout pixels, of which a CSS pixel has
`devicePixelRatio`, browser zoom included, so the cap is
`33,000,000 / devicePixelRatio` where that is less: from a ratio of 2.2,
a Retina screen at 110%
([`src/table/VirtualScroller.ts:569-572`](../../src/table/VirtualScroller.ts)).
`refresh()`, which a resize of the body calls, and a `matchMedia`
listener on the ratio fit the spacer to a new one.

Below the cap — up to 468,750 rows at the default 32 px — nothing
changes: the physical scroll position _is_ the virtual position, the
mapping is the identity, and `scrollHeight` is never read. Above it, the
scroller keeps one virtual anchor, `virtualScrollTop`, and updates it
once per scroll event with a dual-mode mapping
([`src/table/VirtualScroller.ts:372-401`](../../src/table/VirtualScroller.ts)):

```
delta     = scrollTop − lastScrollTop
maxScroll = scrollHeight − viewportHeight     // measured, not requested
maxVTop   = totalRows × rowHeight − viewportHeight
limit     = max(viewportHeight, maxScroll / (4 × viewportHeight))

if scrollTop ≤ 0:                   vTop = 0        // top reconciliation
else if scrollTop ≥ maxScroll − 1:  vTop = maxVTop  // bottom reconciliation
else if |delta| ≤ limit:            vTop = clamp(vTop + delta, 0, maxVTop)   // linear
else:                               vTop = (scrollTop / maxScroll) × maxVTop // proportional
```

Wheel ticks, trackpad momentum frames, and arrow/PageDown presses take
the _linear_ branch: rows move exactly as far as the user scrolled —
native feel at any dataset size. Scrollbar thumb drags, `Home`/`End`, and
programmatic jumps move farther than `limit` and take the _proportional_
branch. The limit is what tells the two apart. One pixel of the thumb's
track is worth at least `maxScroll / viewportHeight`, some 47,000 px in a
viewport 320 px tall, and a drag can move by a fraction of a CSS pixel on
a dense screen, hence the quarter. The events of a fast wheel, or of a
frame that took long, add up to a few thousand; with a limit of one
viewport height they were taken for a drag, and the view jumped hundreds
of rows. The proportional branch maps the
physical position across the full virtual range, dividing before
multiplying because `scrollTop × maxVTop` can exceed 2^53 at 50M+ rows.
The edge branches reconcile the two spaces exactly. The top one is
mandatory: without it, accumulated linear drift could strand the user
above row 0 with `scrollTop` already at 0, and no further scroll event
would ever fire to close the gap. The bottom one lands the last row
exactly flush with the viewport's bottom edge (the `− 1` tolerates
fractional `scrollTop` on hidpi screens). `maxScroll` derives from the
_measured_ `scrollHeight` at event time — falling back to the requested
height where measurement reports 0, as in jsdom — so should an engine
clamp the spacer below the cap all the same, the mapping self-corrects to
the extent that actually exists.

Both modes then derive the range from the virtual position —
`rawStart = ⌊vTop / rowHeight⌋`,
`rawEnd = ⌈(vTop + viewportHeight) / rowHeight⌉`, buffered and clamped —
and position the viewport container at
`offsetY = scrollTop − vTop + start × rowHeight`. That is what
`VisibleRange.offsetY` now means
([`src/table/VirtualScroller.ts:54-59`](../../src/table/VirtualScroller.ts)):
the physical Y offset at which the viewport container is positioned
inside the (possibly height-capped) content element, equal to
`start × rowHeight` whenever the dataset fits under the cap. The offset
is applied as an inline `style.top` rather than
`transform: translateY(…)`
([`src/table/VirtualScroller.ts:466-478`](../../src/table/VirtualScroller.ts)):
`top` resolves through layout, which is fixed-point and exact at these
magnitudes, while compositor transforms are float32, which quantizes by
more than a pixel above ~8.4M px.

Two operations touch the anchor directly. `scrollToRow()` computes its
target in virtual space and writes the anchor rather than inverting the
lossy proportional map, so any index lands exactly even above the cap
([`src/table/VirtualScroller.ts:649-688`](../../src/table/VirtualScroller.ts)).
The scrollbar goes to its proportional place, but leaves as much room to
an edge as the rows have, up to 1,000,000 px: a wheel moves rows and
scrollbar alike, and with less room the scrollbar would reach the edge
first and the edge branch skip the rows left. So `PageDown` to row 100 of
a million and a wheel back up passes every row.
`setTotalRows()` writes the newly capped height, then keeps the row at the
top of the view there, whichever side of the cap the old and the new
height are on — never proportionally re-deriving the position from
`scrollTop`, which would teleport a linearly-scrolled user
([`src/table/VirtualScroller.ts:501-566`](../../src/table/VirtualScroller.ts)).
`getVirtualScrollTop()` exposes the anchor: the virtual-space
counterpart of `getScrollTop()`, identical below the cap. When
`TableContainer` builds a new body, for a derived column or a load, it
hands that position to the new scroller, as `scrollTop` alone does not say
which rows are in view. While the table is hidden, and the browser
answers 0 for `scrollTop` and takes no writes, the scroller keeps the
position it had and applies it when the table shows. The cap itself
is configurable only as `maxVirtualHeight` on `VirtualScrollerOptions` —
like `bufferRows`, not reachable through `createDataTable`. It exists so
tests can exercise compression at human scale; raising it past Gecko's
clamp breaks Firefox.

One cosmetic trade-off is accepted: during sustained linear scrolling in
compressed mode the scrollbar thumb can drift from true proportion — the
rows on screen are exactly right, the thumb position only approximately.
Top and bottom reconciliation are exact, so the drift never turns into
unreachable rows.

### Row fetching

Scrolling never waits on data. Every range change paints immediately:
rows present in `TableBody`'s in-memory row cache render with content,
missing rows render as placeholders, and a placeholder is replaced whole
when its block arrives (a row whose cache entry was evicted or
invalidated demotes back to a placeholder — stale paint never persists).
Fetching is reconciliation that happens after the paint, never a
precondition for it; the full state machine is documented under "Fetch
state machine" in [`src/table/TableBody.ts`](../../src/table/TableBody.ts).

Fetches are quantized to aligned blocks of `fetchBlockSize` rows
(default 128, clamped to [16, 1024]) so overlapping scroll positions
dedupe onto the same query and an in-flight block is never re-issued.
The reconciler
([`ensureFetched` in `src/table/TableBody.ts`](../../src/table/TableBody.ts)) keeps
at most 2 block fetches in flight — the worker executes serially, so
that is one running query and one queued — each with its own
`AbortController`. Blocks that no longer intersect the viewport padded
by one block on each side are aborted mid-flight, and an epoch counter
bumped on every filter/sort/data change makes late results from a
previous state drop instead of landing in the cache. Aborted fetches
settle silently as cancellations. A fetch that fails, or comes back
short, is not issued again at once: the same fetch waits 250 ms, then
twice as long after each failure in a row, up to 8 s, while a fetch of
other columns or rows goes ahead, and a filter, sort or data change
starts afresh. No fetch starts while a derived-column change can drop
or rebuild the relation the rows come from, which every change but an
add can (an add swaps its VIEW in with one statement, keeping every
column); the reconciler runs again from the live range once it settles.
When nothing visible is missing or in
flight, one speculative block beyond the viewport in the current scroll
direction is prefetched (`prefetch`, default true) at `'normal'` worker
priority, so visible-block fetches (`'high'`) always jump ahead of it.

Fetched rows land in a cache of `rowCacheRows` rows (default 2048,
rounded up to whole blocks with a floor of 4 blocks). Over the cap,
whole blocks are evicted farthest-from-the-viewport-first, exempting
blocks that intersect the live viewport and the block just written
([`evictDistantBlocks` in `src/table/TableBody.ts`](../../src/table/TableBody.ts)).
Scroll SQL bypasses the bridge's SQL-text query cache (`cache: false` —
see [Worker bridge](#worker-bridge-workerbridge)): the row cache is
invalidated in lockstep with the epoch, and a second SQL-keyed copy with
its own TTL/LRU would be a second staleness domain.

The SQL itself has two shapes. With no filters and no user sort, a block
is fetched by a range predicate on the dense synthetic row id —
`WHERE "__rowid__" >= start AND "__rowid__" < end ORDER BY "__rowid__" ASC LIMIT n`
([`src/table/rowQuery.ts:113-118`](../../src/table/rowQuery.ts)) —
which DuckDB prunes via zonemaps, so a block fetch costs about the same
at any scroll depth, where `LIMIT/OFFSET` grows with the offset. Every
loader materializes `__rowid__` densely, and a runtime density valve
verifies each fast-path result: any violation permanently switches the
instance to OFFSET pagination with a single `console.warn` — slow but
correct, never wrong rows.

Sorted or filtered fetches page with `ORDER BY … LIMIT n OFFSET k` in two
phases
([`src/table/rowQuery.ts:147-161`](../../src/table/rowQuery.ts)). A
subquery sorts only the sort keys and `"__rowid__"` to find the block's
row ids, and the outer query reads the visible columns for those ids,
`WHERE "__rowid__" IN (…)`, and restores the order. Paging the full
projection in one query makes DuckDB's top-N hold `k + n` complete rows,
which ran a mid-table block of a sorted 5M-row, 40-column table out of
WASM memory. Both `ORDER BY`s end with `"__rowid__" ASC` as a
tiebreaker: DuckDB's `ORDER BY` is non-deterministic for ties, and two
block queries that permute ties differently would duplicate some rows
across block boundaries and drop others.

Both shapes select some columns as text
([`gridValueSQL`](../../src/data/valueSql.ts)): a nested column (LIST,
ARRAY, STRUCT, MAP, UNION, VARIANT) as DuckDB's text for its value, cut to
32 items and 1,000 graphemes so a block stays kilobytes, and formatted from
only the items that text can reach, so a long list inside a value costs no
more than a short one; BLOB, BIT, GEOMETRY and BIGNUM values, which Arrow
carries as bytes, INTERVAL, which it carries as numbers that do not hold it,
TIME_NS, which it carries in nanoseconds, TIME WITH TIME ZONE, which it
carries without its offset, and ENUM, whose values a raw read makes the
worker read twice (`executeQueryCancellable`, `src/worker/duckdb.ts`), as
their text too. Each keeps its column's name as its alias, so the outer
`ORDER BY` names the table (`"t"."col"`) to sort by the value rather than by
the text.

Unlike `bufferRows` and `maxVirtualHeight`, the pipeline knobs are
public: `fetchBlockSize`, `rowCacheRows`, and `prefetch` are accepted by
`createDataTable`.

### Why an unbounded container defeats virtualization

`setTotalRows()` writes an explicit
`height: min(rowCount × rowHeight, 15,000,000)` px onto the body content
element `.dt-body`
([`src/table/VirtualScroller.ts:516-526`](../../src/table/VirtualScroller.ts))
so the scrollbar reflects the whole dataset (see
[Scroll-space compression](#scroll-space-compression) for the cap). That
tall element is the content `.dt-body-scroll` is asked to hold, and
`overflow: auto` clips it only while the scroller itself is constrained
from above.

If the mount container is content-sized, it is not. `.dt-root`'s
`height: 100%` resolves against an auto-height parent and becomes
content-sized in turn, so sizing runs the other way: `.dt-body`'s capped
height propagates outward, `.dt-body-scroll` grows to fit it rather than
clipping it, and `clientHeight` ends up equal to the height of the
entire (possibly capped) content. The computed visible range then spans
everything the spacer can hold. At 1M rows and `rowHeight: 32` that
saturates at the cap — ~468,750 rows fetched block by block
([Row fetching](#row-fetching)) and one DOM row rendered per row
([`renderVisibleRows` in `src/table/TableBody.ts`](../../src/table/TableBody.ts)) behind a
15,000,000 px element.

Nothing errors and nothing warns. The scroller measured correctly; it was
handed the wrong viewport. The only height the library complains about is
zero: `calculateVisibleRange()` returns an empty range when `clientHeight`
is 0
([`src/table/VirtualScroller.ts:427-429`](../../src/table/VirtualScroller.ts)),
and the [`TableContainer`](../../src/table/TableContainer.ts) constructor
logs a one-shot `console.warn`.
An unbounded container has a perfectly good non-zero height, so it trips
neither check.

The consequence for the host page is that the mount container must have a
bounded height, and that is a performance requirement rather than a
styling preference — it is the only input that keeps the work each
scroll, filter, and sort does proportional to what the user can see (the
height cap merely saturates the damage; it does not make it usable). There is no `height` / `maxHeight` /
`autoHeight` option to substitute for it; `rowHeight` (default 32) and
`headerHeight` (default 120) are the only size knobs, and `headerHeight`
only subtracts from the viewport. See
[Sizing the container](../../README.md#sizing-the-container) for the two
layouts that produce a bounded height and the failure modes when neither
is used.

The visible range is recomputed on scroll, on state-change re-renders,
and whenever the body scroller resizes: `ColumnWindowController`'s
`ResizeObserver` on it works out the columns to mount, then has
`TableContainer` refresh the body's `VirtualScroller`. A container whose
height changes after mount, or one mounted hidden and shown later, gets
the rows its new height shows without a scroll.

### Fixed row heights

Fixed row heights are an assumption — content taller than `rowHeight`
will clip or overflow. That's the cost of virtualization; you opt out of
automatic layout in exchange for constant-time rendering regardless of
row count.

## Modal portals: `ModalHost`

Modals (export dialog, SQL filter editor, derived-column editor, the
CodeMirror autocomplete tooltip) render into `document.body` — not inside
the table's DOM. Why:

1. **Escape stacking contexts.** A table inside a CSS `transform` or
   `overflow: hidden` ancestor would clip modal content.
2. **Escape z-index battles.** Host apps often have their own modal
   layers; the library exposes `--dt-z-modal` so you can coordinate.
3. **Focus trap consistency.** Portalled modals capture focus on open and
   restore it on close.

`TableContainer` mounts each modal in `portalTarget` at every opening
(defaults to `document.body`, or the page's modal `<dialog>` around the
table). [`ModalHost`](../../src/core/ModalHost.ts) then copies the owning
table's `data-dt-color-scheme` attribute so portalled modals stay in
light/dark sync, and sets `role="dialog"` with a focus trap.

### One panel at a time: `PanelManager`

A table opens seven panels and dialogs: the filter panel, the extract
panel, the value inspector, the preset panel, the edit panel of a derived
column, and the dialogs for a new derived column and for a SQL filter.
[`PanelManager`](../../src/table/PanelManager.ts), owned by
`TableContainer`, holds the rules they share:

- One is open at a time. Opening one closes the others.
- A panel whose code loads on first use opens only if nothing else was
  asked for while it loaded.
- A render destroys the panels inside the table, since the header button or
  the cell they stand at may be gone. The next opening builds them anew. The
  two dialogs lie over the page and outlive a render; a new schema closes
  them.
- The value inspector also closes when the filters, the sort, the selection
  or the cursor move on, as it shows one cell of the view.

How a panel is built, and what it opens on, is in its opener in
`TableContainer`. A new panel needs a name and a place in `PanelManager`,
and an opener.

## Derived columns: DuckDB VIEW reconciliation

Adding a derived column creates a DuckDB VIEW combining the base table
with the derived columns (expressions SQL'd inline, vectors stored in
helper tables). `state.tableName` flips from the base table to the VIEW
so every subsequent query — filters, visualizations, exports —
transparently routes through the combined view.

[`DerivedColumnManager`](../../src/derived/DerivedColumnManager.ts) owns
the VIEW lifecycle. Each mutation (add / update / remove) drops and
recreates the VIEW; undo/redo must reconcile the VIEW _before_ applying
the snapshot signals (otherwise `visibleColumns` could reference a column
the VIEW hasn't been rebuilt with yet).

See the [derived columns guide](../guides/derived-columns.md) for user-
facing behavior.

## Persistence: `SessionStore` + `AutoSave`

[`SessionStore`](../../src/persistence/SessionStore.ts) is a thin
IndexedDB wrapper. [`AutoSave`](../../src/persistence/AutoSave.ts)
subscribes to the relevant state signals and debounces writes to the
store.

Snapshots are keyed by `tableName` and JSON-serializable. Dates are
wrapped via `{ __date__: ISO8601 }` round-tripping. The schema version is
`4` as of this writing; older versions are upgraded transparently, newer
versions are rejected.

See the [session persistence guide](../guides/session-persistence.md).

## Undo/redo: `UndoManager`

[`UndoManager`](../../src/core/UndoManager.ts) is a pair of stacks (`undo`
and `redo`). `captureSnapshot(state)` grabs every persistable field into a
plain object; `applySnapshot(state, snap)` writes them back in one batch.

Every `StateActions` method calls `captureForUndo()` at its top to push
the pre-mutation state. `actions.undo()` pops the undo stack, pushes the
current state onto the redo stack, and applies the popped snapshot.

Derived-column changes add a wrinkle: the VIEW must be rebuilt before the
snapshot's `visibleColumns` apply. `undo()` and `redo()` are `async`
specifically to await that reconciliation.

Derived-column changes, `undo()`, `redo()`, `resetToInitial()`,
`loadData()` and `clearSession()` take turns: they run one at a time, in call
order, and each
reads and validates the state in its own turn, after the one before has
written its changes. Two changes running together would share the
`DerivedColumnManager`'s column list and the VIEW. An undo called while an
add runs therefore waits for the add, which by then has pushed its undo
entry, and undoes it. A derived-column change pushes its undo entry once its
DuckDB work has succeeded, just before its state update, so an edit made
meanwhile keeps its own entry. So does one made while an undo, a redo or a
reset waits for DuckDB, such as a filter added meanwhile: the step then
writes only what it changes, the edits are made to the state it leaves
(`rebaseSnapshot`), and their entries come after it. As after any edit,
there is then nothing to redo. An edit made while a load runs has no entry:
it would hold the data being replaced. `loadData()` and `clearSession()`
turn away the changes asked for before them: they were meant for the data
being replaced. An undo, redo or reset asked for during a load is refused,
since it would act on the session the load restores.

A download is the one thing a turn does not wait for. `loadData()`,
`clearSession()` and `destroy()` abort that of an earlier load as they are
called, not in their turn, which a stalled download would hold back. That
load then ends without data, and the next turn starts. Work in DuckDB is
never aborted: a load the worker has begun ends first, and nothing but its
own turn could drop the table it makes.

## Annotation overlay (`AnnotationStore`)

[`AnnotationStore`](../../src/annotations/AnnotationStore.ts) holds
app-authored overlay metadata — row, column, and cell annotations with a
fixed three-level severity (`error` / `warning` / `info`). It is a
sibling of `TableState` rather than a field on it, for two reasons:

1. **No undo/redo.** Annotations come from app-side validators
   (JSON-Schema, quality-control rules), not from user view edits. A
   bulk-load of 10 000 annotations should not inflate the undo stack
   with 10 000 entries.
2. **Independent change channel.** The store emits its own
   `change` event — `kind: 'added' | 'updated' | 'removed' | 'cleared'
| 'filterChanged'`, plus the affected `ids[]` and, when someone listens,
   the affected annotations themselves (and, for `updated`, each as it was).

Internally the store keeps each annotation as one entry in an
insertion-ordered `Map` by id, and indexes it by its scope: row-scope by
`rowId`, column-scope by column, cell-scope by column and then `rowId`. A
lookup costs what it returns, never a pass over the store: `getByCell(rowId,
column)` is the exact intersection — the row's row-scope, the column's
column-scope and that cell's own annotations — sorted by severity →
`createdAt` → insertion order, so the popover shows the most relevant entry
first. `remove` is O(1), `clear('all')` swaps in empty indexes, and a
million annotations take about 258 bytes each.

The grid hears the store through **one** subscription per table, the
`AnnotationOverlay` that `TableContainer` builds before the session's
`AutoSave` and app code can subscribe, so their listeners see the DOM already
up to date. Each change goes to the body, to the headers of the columns it
touched, and to the popover. Rendering asks the store for O(1) summaries — per
row, per column (cached per store revision), per cell — and writes only the
classes and counts that differ, so a scroll step costs the same at a million
annotations as at none, and a change far from the view touches no DOM.

Annotations persist with the session but apart from it: `SessionStore` keeps
them in a second IndexedDB database, `dt-annotations`, as a head and chunks,
written only when they change, and before the session record that names
them, so a reload restores the last annotations that landed (see
[Session persistence](../guides/session-persistence.md#annotations-in-a-database-of-their-own)).
A single shared
[`AnnotationPopover`](../../src/table/AnnotationPopover.ts) instance is
reused across hover targets — created lazily, anchored on demand, capped at
five annotations per section, refreshed in place on a change, and
dismissed on `Escape` / blur / scroll / click outside. The
[`ColumnHeaderTooltipPopover`](../../src/table/ColumnHeaderTooltipPopover.ts)
is constructed and torn down alongside it but anchors on the
column-name span and uses a higher z-index so both can be visible
together.

`setSeverityFilter` is a view concern, not a data concern — it flips
flags that the rendering layer reads, but the underlying data is
unchanged. `getAll` / `getByRow` / `getByColumn` / `getByCell` always
return the full set; clearing a severity in the filter only changes
what gets painted (or popped), and which severities `F8` visits.

Two features read the annotations through DuckDB, by a temporary table of a
table's annotated rows (`__dt_annot_<base table>__`, `AnnotatedRowsTable`,
a lazy chunk): the `annotated` filter, whose rows are
`"__rowid__" IN (SELECT "__rowid__" FROM …)`, and annotation navigation
(`AnnotationNavigator`, another lazy chunk), which finds the next annotated
row of a sorted or filtered view. The table is built only when one of them
reads it and rebuilt whole, in one statement, when the annotations change.
Until it lands, an `actions.addReadGate` gate holds the grid's fetches, the
row count, the charts and the stats panels, as a derived-column change does,
so no query reads a table that does not exist yet. Navigation tries the
cheap answers first — the cursor's row, the rows the grid holds, a binary
search when the view is neither filtered nor sorted — before it queries.

## Stats panel coordination (`StatsPanelCoordinator`)

[`StatsPanelCoordinator`](../../src/visualizations/StatsPanelCoordinator.ts)
is a sibling of [`CrossfilterCoordinator`](#crossfilter-crossfiltercoordinator)
that broadcasts filter changes to every registered
[`BaseStatsPanel`](../../src/visualizations/BaseStatsPanel.ts). It is a
sibling rather than a hook on `CrossfilterCoordinator` for one decisive
reason: a stats panel can exist for a column that has no visualization
(e.g. `uuid` columns, which are never visualized). Parenting panel
broadcasts to visualization broadcasts would silently skip those columns
on every filter change.

The coordinator stamps a monotonically-increasing `filterSequence` on
every broadcast, captured per-panel before the `await panel.updateFilters(filters)`
call lands. If a fresh filter change arrives while an in-flight broadcast
is still fanning out, the stale call short-circuits before applying —
without this guard the base-class default's last-write-wins on
`this.options.filters` could land filter set F1's data on a panel after
filter set F2's broadcast had already completed. The same race-guard
pattern lives on `CrossfilterCoordinator`; the two coordinators stay in
sync deliberately. The rationale is captured in
[the JSDoc of `StatsPanelCoordinator.filterSequence`](../../src/visualizations/StatsPanelCoordinator.ts).
Given the table's actions, as the facade gives them, a broadcast also
waits out a derived-column change that can drop or rebuild the relation,
as chart refetches and the filtered-row count do, and then goes once to
the panels still registered, with the filters in force then.

Fan-out is bounded — `DEFAULT_PANEL_CONCURRENCY = 4` — sized
independently of the visualization fan-out cap because a panel may issue
its _own_ DuckDB queries (mean+stddev, top-value, custom aggregates) and
flooding the single-threaded worker on a 200-column table is the
dominant failure mode. Per-panel rejections are swallowed at the
coordinator boundary so one panel's failure does not cascade across
columns; surfacing the error is the panel's responsibility (route
through `options.onError(err, { source: 'stats-panel', column, phase })`).

## Event bus: `EventEmitter`

[`EventEmitter`](../../src/core/EventEmitter.ts) is a tiny typed
pub/sub. The facade wraps it so subscribers call `table.on(event,
handler)` instead of poking at the signal layer directly.

The event bus is a convenience over the signals — consumers of the facade
don't need to know which signal holds which state. Power users can use
both: subscribe to `table.on('filterChange')` for callbacks, or
`table.state.filters.subscribe()` for fine-grained reactive updates.

See the [events guide](../guides/events.md).

## Data flow — end-to-end example

User drags a histogram brush:

1. `Histogram.handleMouseMove` / `handleMouseUp` on the visualization
2. Brush emits a `range` filter via `onFilterChange` callback (→ `CrossfilterCoordinator`)
3. Coordinator calls `state.filters.set(updatedList)`
4. Subscribers fire:
   - `CrossfilterCoordinator` itself → runs a `SELECT COUNT(*)` with the new WHERE clause, after any derived-column change that can break reads has settled → sets `filteredRows`
   - Every visualization's `updateFilters(newFilters)` → re-runs its fetch query with the new WHERE, after any such change has settled → re-renders
   - `AutoSave` → debounce → save snapshot to IDB
   - `filterChange` event, once that count has set `filteredRows` (not waiting for the charts) → notifies the facade → runs host-app handlers
   - `UndoManager` (via `captureForUndo()` _before_ the set) → records undoable snapshot

Every step is either a signal notification (main thread, synchronous) or a
DuckDB query (worker thread, Promise). No global state, no hidden
singletons — just signals and a bridge.

## Where to go from here

- **Using the library** — start at [Quick start](../../README.md#quick-start)
- **State deep-dive** — [State model](./state-model.md)
- **Worker / WASM customization** — [CSP and offline](../guides/csp-and-offline.md)
- **Per-subsystem guides** — [filters](../guides/filters.md), [derived columns](../guides/derived-columns.md), [visualizations](../guides/visualizations.md), [events](../guides/events.md)
