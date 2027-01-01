/**
 * TableContainer - Main container component for the data table.
 *
 * Manages the overall DOM structure including:
 * - Header row container (for column headers)
 * - Body container (for data rows with virtual scrolling)
 * - Resize observer for responsive behavior
 *
 * Most consumers never touch this directly — `createDataTable()` composes it.
 * Reach into `/advanced` for this class only when you need to embed the core
 * table inside a custom shell without the filter bar / modal host.
 *
 * @example
 * import { TableContainer } from '@jeyabbalas/data-table/advanced';
 *
 * const container = new TableContainer(rootEl, state, actions, bridge, {
 *   rowHeight: 28,
 *   headerHeight: 96,
 * });
 * // later:
 * container.destroy();
 *
 * @see ColumnHeader
 * @see VirtualScroller
 * @see TableBody
 * @see CellRenderer
 * @see ColumnReorder
 * @see HiddenColumnsGutter
 * @see KeyboardNavigator
 */

import type { AnnotatedRowsSource } from '../annotations/annotatedRowsSource';
import type { AnnotatedRowsTable } from '../annotations/AnnotatedRowsTable';
import type { AnnotationNavigator } from '../annotations/AnnotationNavigator';
import type { AnnotationStore } from '../annotations/AnnotationStore';
import type { NestedFieldColumnOptions, StateActions } from '../core/Actions';
import { ConfigurationError, DataTableError, QueryError } from '../core/errors';
import { resolveInstanceId } from '../core/instanceId';
import { isAnyModalOpen } from '../core/ModalHost';
import { mountOver, portalTargetFor } from '../core/portal';
import { asQueryError } from '../core/queryFailure';
import { effectiveRowCount, type TableState } from '../core/State';
import { type Strings, defaultStrings } from '../core/Strings';
import { sameTableName } from '../core/tableNames';
import type { ColumnSchema, Filter, SortColumn } from '../core/types';
import type { WorkerBridge } from '../data/WorkerBridge';
import type { ColorScheme } from '../DataTable';
import { AddColumnButton } from '../derived/AddColumnButton';
import type { DerivedColumnEditPanel } from '../derived/DerivedColumnEditPanel';
import type { DerivedColumnModal } from '../derived/DerivedColumnModal';
import type { ExpressionEditorFactory } from '../derived/ExpressionEditorTypes';
import { FilterBar } from '../filters/FilterBar';
import { FilterPanel } from '../filters/FilterPanel';
import type { FilterPresetPanel } from '../filters/FilterPresetPanel';
import type { FilterPresetManager } from '../filters/FilterPresets';
import type { SQLFilterModal } from '../filters/SQLFilterModal';
import { columnTypeLabel } from '../nested/typeOutline';
import { AnnotationOverlay } from './AnnotationOverlay';
import type { AnnotationPopover } from './AnnotationPopover';
import { ColumnHeader } from './ColumnHeader';
import type { ColumnHeaderTooltipPopover } from './ColumnHeaderTooltipPopover';
import { type ColumnLayout, getColumnLayout } from './ColumnLayout';
import { ColumnReorder } from './ColumnReorder';
import { ColumnWindowController } from './ColumnWindowController';
import type { ExtractColumnPanel } from './ExtractColumnPanel';
import { HiddenColumnsGutter } from './HiddenColumnsGutter';
import { HEADER_ROW_INDEX, KeyboardNavigator } from './KeyboardNavigator';
import { RowsFailureNotice } from './RowsFailureNotice';
import { TableBody } from './TableBody';
import type { ValueInspector } from './ValueInspector';

/**
 * Options for configuring the TableContainer
 */
export interface TableContainerOptions {
  /** Fixed row height in pixels (default: 32) */
  rowHeight?: number | undefined;
  /** Fixed header height in pixels (default: 120 for visualizations) */
  headerHeight?: number | undefined;
  /** CSS class prefix (default: 'dt') */
  classPrefix?: string | undefined;
  /**
   * Unique per-instance identifier mixed into modal and grid-cell element IDs
   * so two tables on the same page don't collide on `aria-labelledby` /
   * `aria-activedescendant` targets. Auto-generated if omitted, and a random
   * suffix is appended even when supplied — see `resolveInstanceId`.
   */
  instanceId?: string | undefined;
  /** Show filter bar between header and body (default: true) */
  showFilterBar?: boolean | undefined;
  /** Called when a filter is removed via filter chip, for clearing visualization state */
  onFilterRemove?: ((column: string) => void) | undefined;
  /** Custom expression editor factory for derived column panel/modal */
  editorFactory?: ExpressionEditorFactory | undefined;
  /** Show "+" add column button at right edge (default: true) */
  showAddColumnButton?: boolean | undefined;
  /**
   * Show the f(x) edit icon on every derived-column header (default: true).
   * Independent of `showAddColumnButton` so `/advanced` callers can mix and
   * match. The facade ties both to the public `derivedColumns` option.
   */
  showDerivedColumnEditIcon?: boolean | undefined;
  /**
   * "Extract field → column" (default: true): the extract button on every
   * nested and JSON column header, whose panel adds a column that reads a
   * part of that column, and the value inspector's "add as column" buttons,
   * row "+" and Ctrl/Cmd+Enter. Both add through
   * `actions.addNestedFieldColumn`, which works either way. Like
   * `showAddColumnButton`, the facade ties it to the public `derivedColumns`
   * option.
   */
  extractColumns?: boolean | undefined;
  /** Show "Expression" filter button in filter bar for SQL WHERE conditions (default: true) */
  showExpressionFilter?: boolean | undefined;
  /** FilterPresetManager instance — enables the Presets button and preset panel */
  presetManager?: FilterPresetManager | undefined;
  /**
   * Let the preset panel's Import button take presets that hold raw SQL
   * (default: false). The facade ties it to `presets: { allowRawSQL }`, whose
   * description says what such a preset can do.
   */
  allowRawSQLPresets?: boolean | undefined;
  /**
   * Where to mount fixed-position modals (derived column editor, SQL filter
   * modal). Defaults to the page's modal `<dialog>` around the table if there
   * is one, or else `document.body`. Pass your app's modal root container
   * to keep the library's modals inside your stacking/portal hierarchy instead
   * of at the top of the document.
   */
  portalTarget?: HTMLElement | undefined;
  /**
   * Initial light/dark theme. `'auto'` (default) follows the OS
   * `prefers-color-scheme`; `'light'` / `'dark'` force the theme by writing
   * `data-dt-color-scheme` onto the root element.
   */
  colorScheme?: ColorScheme | undefined;
  /** Resolved i18n strings. Defaults to English. */
  messages?: Strings | undefined;
  /**
   * Shared annotation store. When provided, `TableBody` and every
   * `ColumnHeader` render its annotations inline (tint + popover), and the
   * container hears its changes, once for the whole grid, to keep them up
   * to date without a `render()`.
   */
  annotations?: AnnotationStore | undefined;
  /**
   * Shared popover singleton used by `TableBody` and `ColumnHeader` to
   * display intersecting annotations on hover / focus. Owned by
   * `createDataTable`; destroyed alongside the container.
   */
  annotationPopover?: AnnotationPopover | undefined;
  /**
   * Shared popover singleton used by `ColumnHeader` to display the app-set
   * column-header tooltip on hover / focus of the column-name span. Owned
   * by `createDataTable`; destroyed alongside the container.
   */
  columnHeaderTooltipPopover?: ColumnHeaderTooltipPopover | undefined;
  /**
   * Rows fetched per scroll block, forwarded to `TableBody`. Default: 128.
   * Clamped to [16, 1024]. See {@link TableBodyOptions.fetchBlockSize}.
   */
  fetchBlockSize?: number | undefined;
  /**
   * Maximum rows kept in the body's row cache, forwarded to `TableBody`.
   * Default: 2048, rounded up to whole blocks (floor 4 blocks). See
   * {@link TableBodyOptions.rowCacheRows}.
   */
  rowCacheRows?: number | undefined;
  /**
   * Speculative one-block-ahead prefetch while scrolling, forwarded to
   * `TableBody`. Default: true. See {@link TableBodyOptions.prefetch}.
   */
  prefetch?: boolean | undefined;
  /**
   * Called with a failure nothing else hears of: a panel that loads on
   * first use whose chunk did not download; the chunk that keeps an
   * annotated filter's table of annotated rows; or the annotation
   * navigator's, for a navigation the keys started (one the actions start
   * rejects with it). The error is a `ConfigurationError` with code
   * `CHUNK_LOAD_FAILED`, `details.panel` (`'derivedEditPanel'`,
   * `'derivedModal'`, `'sqlFilterModal'`, `'presetPanel'`,
   * `'valueInspector'`, `'extractPanel'`, `'annotatedRows'` or
   * `'annotationNavigator'`) and the import's error as `cause`; for a
   * panel, the live region says it too. `createDataTable` emits it as the
   * table's `error` event. A search the keys started that fails otherwise
   * comes here too.
   */
  onError?: ((error: DataTableError) => void) | undefined;
  /**
   * Called when a query for the grid's rows failed, once for each, not for
   * the tries that follow on their own. The grid shows the reason with a
   * Retry button, and the live region says it. `createDataTable` emits it as
   * the table's `error` event, with `source: 'query'`.
   */
  onRowsError?: ((error: DataTableError) => void) | undefined;
  /**
   * Called when the user asks for the rows again after a query failed, before
   * the grid fetches them. `recount` is true when it was the count that
   * failed (see `filterCycleSettled`): the grid then has no rows to ask for
   * until it is in.
   */
  onRowsRetry?: ((recount: boolean) => void) | undefined;
  /**
   * `F8` / `Shift+F8` and `Alt+↓` / `Alt+↑` go to the next and previous
   * annotation (default: true). `actions.nextAnnotation`,
   * `actions.previousAnnotation` and `actions.revealRow` work either way. A
   * failure of a search the keys start is reported through `onError`. The
   * facade passes its own `annotationNavigation` option.
   */
  annotationNavigation?: boolean | undefined;
  /**
   * Called when the annotated rows an annotated filter in force keeps
   * changed with the annotations, once the body is fetching its rows again
   * in place: for the row count, charts and stats panels to follow. Returns
   * a promise that settles once the row count is in: the cursor goes back
   * to its row once the rows and the count are.
   *
   * @internal
   */
  onAnnotatedRowsChange?: (() => Promise<void> | void) | undefined;
  /**
   * Called with the error a sync of the DuckDB table of annotated rows
   * failed with.
   *
   * @internal
   */
  onAnnotatedRowsError?: ((error: DataTableError) => void) | undefined;
}

/**
 * The source of annotated rows of a table built without an annotation store,
 * which has no rows for navigation to search.
 */
const NO_ANNOTATED_ROWS: AnnotatedRowsSource = {
  ensureFresh: () =>
    Promise.reject(new QueryError('No annotations to search', { code: 'NO_TABLE' })),
};

/** A cell of the grid: a row's position in the view, and a column. */
type GridCell = { readonly row: number; readonly column: string };

/** Where the view was in a table being replaced; see `TableContainer.replacedView`. */
interface ReplacedView {
  readonly tableName: string;
  readonly schema: readonly ColumnSchema[] | null;
  /** In the row space of `VirtualScroller.getVirtualScrollTop`. */
  readonly top: number;
  readonly left: number;
}

/**
 * An in-place refresh of the rows an annotated filter keeps (see
 * `TableContainer.refreshAnnotatedView`): the cursor it found (`origin`),
 * and the cursor now, which the new row count may have moved up to the
 * last row meanwhile; the `__rowid__` of the row the cursor follows, `null`
 * when there is none to follow; and what aborts its query for that row's
 * place in the view.
 */
interface AnnotatedRefresh {
  readonly origin: GridCell | null;
  cursor: GridCell | null;
  readonly rowId: number | null;
  readonly controller: AbortController;
}

/**
 * The cursor after an in-place refresh took its row out of the view: see
 * `TableContainer.cursorGap`.
 */
interface CursorGap {
  readonly cell: GridCell;
  readonly rowId: number;
  readonly pos: number;
}

/** What the rows of the view, and their order, are made of. */
interface ViewParts {
  readonly filters: readonly Filter[];
  readonly sort: readonly SortColumn[];
  readonly tableName: string | null;
  readonly schema: readonly ColumnSchema[];
}

const viewParts = (state: TableState): ViewParts => ({
  filters: state.filters.get(),
  sort: state.sortColumns.get(),
  tableName: state.tableName.get(),
  schema: state.schema.get(),
});

const sameView = (a: ViewParts, b: ViewParts): boolean =>
  a.filters === b.filters &&
  a.sort === b.sort &&
  a.tableName === b.tableName &&
  a.schema === b.schema;

/**
 * Whether the view `now` has the rows of the view `was`, in the same order,
 * provably: the same filters and sort over the same data, under another
 * relation or schema, as when a derived column is added, edited or
 * removed, neither naming a derived column, whose values may have changed.
 * A raw SQL filter can name any column. The sort is compared key by key: a
 * derived column's removal sets it anew, with the same keys when none named
 * the column.
 */
function keepsRows(was: ViewParts, now: ViewParts): boolean {
  const sameSort =
    was.sort.length === now.sort.length &&
    was.sort.every(
      (key, i) => key.column === now.sort[i]!.column && key.direction === now.sort[i]!.direction,
    );
  if (was.filters !== now.filters || !sameSort || !was.tableName || !now.tableName) return false;
  const derived = new Set(
    [...was.schema, ...now.schema].filter((c) => c.isDerived).map((c) => c.name),
  );
  return (
    !now.filters.some((f) => f.type === 'raw-sql' || derived.has(f.column)) &&
    !now.sort.some((s) => derived.has(s.column))
  );
}

/** The panels and modals the table opens, one at a time, named as their fields are. */
type PanelName =
  | 'filterPanel'
  | 'derivedEditPanel'
  | 'derivedModal'
  | 'sqlFilterModal'
  | 'presetPanel'
  | 'valueInspector'
  | 'extractPanel';

/** What `TableContainer.extractColumn` resolves to. */
type ExtractResult = { success: boolean; name?: string; error?: string };

/** An "extract field → column" add still running (see `TableContainer.extractColumn`). */
interface RunningExtract {
  readonly promise: Promise<ExtractResult>;
  /** The panel waiting on it; `null` for an add asked for from code. */
  asker: 'valueInspector' | 'extractPanel' | null;
  /** The panel that asked has closed since, by the user's doing. */
  abandoned: boolean;
}

/**
 * The panel asked for last (see `TableContainer.makeWayFor`). A panel whose
 * chunk is still loading opens only while its request is still this one.
 */
interface PanelRequest {
  readonly panel: PanelName;
  /**
   * The value inspector's: the cell asked for, which follows its row through
   * an in-place refresh of the annotated rows.
   */
  cell?: GridCell | undefined;
  /** The value inspector's: whether focus was in the table when it was asked for. */
  readonly focusInTable?: boolean | undefined;
}

/**
 * Resize callback type
 */
export type ResizeCallback = (dimensions: { width: number; height: number }) => void;

/**
 * TableContainer manages the DOM structure and lifecycle for the data table.
 *
 * @example
 * ```typescript
 * const container = document.getElementById('my-table');
 * const state = createTableState();
 * const table = new TableContainer(container, state);
 *
 * // Later, clean up
 * table.destroy();
 * ```
 */
export class TableContainer {
  private element: HTMLElement;
  private gridElement: HTMLElement;
  private headerArea: HTMLElement;
  private headerScroll: HTMLElement;
  private scrollbarGutter: HTMLElement;
  private headerRow: HTMLElement;
  private bodyScroll: HTMLElement;
  private bodyContainer: HTMLElement;
  private resizeObserver: ResizeObserver;
  private unsubscribes: (() => void)[] = [];
  private destroyed = false;
  private resizeCallbacks = new Set<ResizeCallback>();
  private currentDimensions: { width: number; height: number } = { width: 0, height: 0 };
  private columnHeaders: ColumnHeader[] = [];
  // The same headers by column, and the row element that holds them. Both
  // outlive a render: a header is rebuilt only when its column's schema entry
  // changes (see reconcileColumnHeaders).
  private headersByColumn = new Map<string, ColumnHeader>();
  private headerRowElement: HTMLElement | null = null;
  private tableBody: TableBody | null = null;
  // The schema and table name the body was built for. A render with the same
  // ones keeps it: its rows are keyed by column, and it reads a column shown
  // on its own.
  private bodySchema: readonly ColumnSchema[] | null = null;
  private bodyTableName: string | null = null;
  /**
   * Where the view was in the table a load is replacing, kept while the grid
   * is empty for it. Data that arrives under the same table name opens there:
   * an app that loads its table anew every minute must not send its readers
   * back to the first row.
   */
  private replacedView: ReplacedView | null = null;
  // Tracks the surviving TableBody's `initialize()` so the public
  // `loadDataImpl` can await first paint before resolving. Each `render()`
  // reassigns this; state setters fan out synchronously, so by the time
  // `await actions.loadData(...)` returns, this holds the last body's
  // promise. See `whenBodyReady()` and the comment at the call site below.
  private currentBodyInit: Promise<void> = Promise.resolve();
  private columnReorder: ColumnReorder | null = null;
  private filterBar: FilterBar | null = null;
  private filterPanel: FilterPanel | null = null;
  private derivedEditPanel: DerivedColumnEditPanel | null = null;
  private derivedModal: DerivedColumnModal | null = null;
  private sqlFilterModal: SQLFilterModal | null = null;
  private presetPanel: FilterPresetPanel | null = null;
  // The value inspector, a lazy chunk: built on the first open, and rebuilt
  // after a render, which tears it down with the other panels.
  private valueInspector: ValueInspector | null = null;
  private valueInspectorModule: Promise<{ ValueInspector: typeof ValueInspector }> | null = null;
  // A cell F2 asked to inspect while its row was loading: the inspector
  // opens on it once the row renders, unless the user has gone elsewhere
  // (see openPendingInspect).
  private pendingInspect: { row: number; column: string } | null = null;
  // The panel asked for last, while it may still be waiting on its chunk.
  // A newer request replaces it; the cursor leaving the inspector's cell,
  // and a new filter, sort, selection or table, drop the inspector's.
  private panelRequest: PanelRequest | null = null;
  // The "extract field → column" adds still running, by what they add: an
  // identical request gets the same one.
  private extracts = new Map<string, RunningExtract>();
  // Set while the table itself closes the panels, not the user: a render
  // tearing them down, or the relation changing under them, as adding a
  // derived column renames it to its VIEW (see closeForTable).
  private closingForTable = false;
  // The header's extract panel, a lazy chunk too, built and torn down the same way.
  private extractPanel: ExtractColumnPanel | null = null;
  private extractPanelModule: Promise<{ ExtractColumnPanel: typeof ExtractColumnPanel }> | null =
    null;
  private addColumnButton: AddColumnButton | null = null;
  private wrapperElement: HTMLElement | null = null;
  private hiddenColumnsGutter: HiddenColumnsGutter | null = null;

  // FLIP animation: saved column positions before pin/unpin reorder
  private savedColumnPositions: Map<string, DOMRect> | null = null;

  // The visible columns as of the last render, in order: for the restore
  // highlight, and for where the cursor goes when its column disappears
  private previousVisibleOrder: readonly string[] = [];

  // Continuous demarcation line for pinned column boundary
  private pinnedDemarcation: HTMLElement | null = null;

  // Keyboard navigation / shortcuts
  private keyboardNavigator: KeyboardNavigator | null = null;

  // Annotation navigation, a lazy chunk: built the first time
  // `actions.nextAnnotation`, `previousAnnotation` or `revealRow` runs, or
  // the first time the annotated view looks for the cursor's row beyond the
  // rows the body holds (see followCursorRow and learnCursorRow); and the
  // promise of it while its chunk loads.
  private annotationNavigator: AnnotationNavigator | Promise<AnnotationNavigator> | null = null;
  // The filters whose cycle `createDataTable` last said had settled (their
  // row count is in state), and the navigations waiting for the filters in
  // state to settle. `null` until it says so, and outside it: nothing waits.
  private settledFilters: readonly Filter[] | null = null;
  private filterCycleWaiters: (() => void)[] = [];
  // The DuckDB table of annotated rows an annotated filter reads, kept
  // current with the annotation store: a lazy chunk, loaded the first time
  // an annotated filter of this table comes into force or a reader asks for
  // the table. What reads it goes through the source, which loads it.
  private annotatedRows: AnnotatedRowsTable | null = null;
  private annotatedRowsLoad: Promise<AnnotatedRowsTable> | null = null;
  private annotatedRowsSource: AnnotatedRowsSource | null = null;
  // Its chunk did not load: the reads it held go ahead, until the filters
  // change and it is asked for again
  private annotatedRowsFailed = false;
  // The in-place refresh of the rows an annotated filter keeps, until it
  // settles or a newer one starts: the cursor it found, and that cursor's
  // row, which the cursor follows once the rows are back. See
  // refreshAnnotatedView.
  private annotatedRefresh: AnnotatedRefresh | null = null;
  // Moves with each in-place refresh: a position navigation saw before one
  // may hold another row after it.
  private annotatedViewVersion = 0;
  // Settles once the latest in-place refresh has: its rows, its count, and
  // the cursor back on its row.
  private annotatedViewSettled: Promise<void> = Promise.resolve();
  // The cursor, after an in-place refresh took its row out of the view: the
  // row that left, by `__rowid__`, and the gap it left, `pos` rows into the
  // view, where the cursor is (on the last row, when the gap is past it).
  // Navigation searches from the gap. It holds while the cursor is that very
  // cell, until a change of the view.
  private cursorGap: CursorGap | null = null;
  // The row the cursor is on, by `__rowid__`: noted when the cursor is put
  // there, or, the row still loading then, once it renders. An in-place
  // refresh follows that row when the body no longer holds it, as after the
  // user scrolled far from the cursor. For `cell`, the cursor it was noted
  // for, only. A change of the view that may have put another row there
  // forgets it, and learns the row there now: from the body, or, the user
  // having scrolled far from the cursor, by a query (see learnCursorRow).
  private cursorRow: { readonly cell: GridCell; rowId: number | null } | null = null;
  // Aborts that query, once the row it learns is noted otherwise.
  private cursorRowQuery: AbortController | null = null;
  // Set while the table moves the cursor itself, to follow its row through
  // an in-place refresh: a navigation waiting for that refresh goes on.
  private followingRow = false;

  // True while `.dt-grid` carries the ARIA grid semantics. Flipped by
  // `applyGridSemantics()` from render(); read by the aria-rowcount /
  // aria-colcount / aria-activedescendant writers so they never annotate a
  // roleless element (`aria-label` on a bare generic is aria-prohibited-attr,
  // and the counts are meaningless without the role).
  private gridSemanticsActive = false;

  // Every sideways scroll of the header and body, and the sync between them
  private readonly columnWindow: ColumnWindowController;

  // The grid's one subscriber to the annotation store, when there is one:
  // the body and the headers it builds leave their annotations to it.
  private readonly annotationOverlay: AnnotationOverlay | null;

  // ARIA live region for screen reader announcements
  private liveRegion: HTMLElement | null = null;
  private readonly rowsFailureNotice: RowsFailureNotice;
  // What keeps the rows in view from showing: the body's last fetch of them,
  // or the count of the rows the filters keep.
  private rowsFailure: unknown = null;
  private countFailure: unknown = null;
  private failureNoticePending = false;
  private announceRegion: HTMLElement | null = null;
  private pendingLiveUpdate = false;

  // Resolved options with defaults applied. `instanceId` is narrowed past
  // `Required<>`, which keeps the explicit `| undefined` written on the option:
  // the constructor always overwrites it with `resolveInstanceId`, so every
  // reader — id builders, `getInstanceId` — gets a `string`.
  private readonly resolvedOptions: Required<TableContainerOptions> & { instanceId: string };
  private readonly messages: Strings;

  constructor(
    private container: HTMLElement,
    private state: TableState,
    private actions?: StateActions,
    private bridge?: WorkerBridge,
    options: TableContainerOptions = {},
  ) {
    // Apply defaults
    this.resolvedOptions = {
      rowHeight: 32,
      headerHeight: 120,
      classPrefix: 'dt',
      showFilterBar: true,
      onFilterRemove: undefined as unknown as (column: string) => void,
      editorFactory: undefined as unknown as ExpressionEditorFactory,
      showAddColumnButton: true,
      showDerivedColumnEditIcon: true,
      extractColumns: true,
      showExpressionFilter: true,
      presetManager: undefined as unknown as FilterPresetManager,
      allowRawSQLPresets: false,
      portalTarget: undefined as unknown as HTMLElement,
      colorScheme: 'auto',
      messages: defaultStrings,
      annotations: undefined as unknown as AnnotationStore,
      annotationPopover: undefined as unknown as AnnotationPopover,
      columnHeaderTooltipPopover: undefined as unknown as ColumnHeaderTooltipPopover,
      // Fetch-pipeline knobs: TableBody owns the real defaults/clamping;
      // undefined here means "let the body decide".
      fetchBlockSize: undefined as unknown as number,
      rowCacheRows: undefined as unknown as number,
      prefetch: undefined as unknown as boolean,
      onError: undefined as unknown as (error: DataTableError) => void,
      onRowsError: undefined as unknown as (error: DataTableError) => void,
      onRowsRetry: undefined as unknown as (recount: boolean) => void,
      annotationNavigation: true,
      onAnnotatedRowsChange: undefined as unknown as () => void,
      onAnnotatedRowsError: undefined as unknown as (error: DataTableError) => void,
      ...options,
      // Always qualified, never taken verbatim: a caller-supplied `instanceId`
      // reused across two tables would mint identical cell ids and leave both
      // grids publishing an ambiguous `aria-activedescendant`. After the spread
      // deliberately — this is the only value the field can ever hold, which is
      // what lets everything downstream read it back as a plain `string`.
      instanceId: resolveInstanceId(options.instanceId),
    };
    // Spread above writes `undefined` over the defaults if the caller passed
    // `messages: undefined` / `colorScheme: undefined` explicitly. Restore.
    this.resolvedOptions.messages ??= defaultStrings;
    this.resolvedOptions.colorScheme ??= 'auto';
    // Same hazard, and `createDataTable` walks straight into it: it forwards
    // `rowHeight: opts.rowHeight` / `headerHeight: opts.headerHeight`
    // verbatim, so omitting either from the public options spreads an
    // explicit `undefined` over the default here. Both are interpolated into
    // CSS lengths — `${headerHeight}px` on the header's min-height, and the
    // `--dt-row-height` token — where `undefined` yields the invalid
    // "undefinedpx" and the declaration is dropped on the floor.
    this.resolvedOptions.rowHeight ??= 32;
    this.resolvedOptions.headerHeight ??= 120;
    this.messages = this.resolvedOptions.messages;

    // Create DOM structure
    this.element = this.createRootElement();
    this.gridElement = this.createGridElement();
    this.headerArea = this.createHeaderArea();
    this.headerScroll = this.createHeaderScroll();
    this.scrollbarGutter = this.createScrollbarGutter();
    this.headerRow = this.createHeaderRow();
    this.bodyScroll = this.createBodyScroll();
    this.bodyContainer = this.createBodyContainer();

    // Assemble structure:
    // root > [filterBar] > [rowsFailure] > grid > headerArea > (headerScroll > headerRow) + scrollbarGutter
    //                                           > bodyScroll > bodyContainer
    //      > liveRegion > [hiddenGutter]
    //
    // The filter bar, live region and hidden-columns gutter sit OUTSIDE
    // `.dt-grid`: `role="grid"` may only own `row` / `rowgroup` children, and
    // a toolbar or status sibling inside it fails `aria-required-children`.
    // That constraint is the whole reason the grid is its own element rather
    // than `.dt-root` — see createGridElement().
    this.headerScroll.appendChild(this.headerRow);
    this.headerArea.appendChild(this.headerScroll);
    this.headerArea.appendChild(this.scrollbarGutter);
    this.bodyScroll.appendChild(this.bodyContainer);
    this.gridElement.appendChild(this.headerArea);
    this.gridElement.appendChild(this.bodyScroll);

    // Create filter bar above the grid
    if (this.resolvedOptions.showFilterBar && this.actions) {
      this.filterBar = new FilterBar(this.state, this.actions, {
        classPrefix: this.resolvedOptions.classPrefix,
        onFilterRemove: this.resolvedOptions.onFilterRemove,
        alwaysShow:
          this.resolvedOptions.showExpressionFilter !== false ||
          !!this.resolvedOptions.presetManager,
        onAddSQLFilter:
          this.resolvedOptions.showExpressionFilter !== false
            ? () => void this.openSQLFilterModal()
            : undefined,
        onRawSQLEdit:
          this.resolvedOptions.showExpressionFilter !== false
            ? (id: string) => void this.openSQLFilterModalForEdit(id)
            : undefined,
        onPresetsClick: this.resolvedOptions.presetManager
          ? () => void this.handlePresetsClick()
          : undefined,
        messages: this.messages,
      });
      this.element.appendChild(this.filterBar.getElement());
    }

    this.element.appendChild(this.gridElement);
    this.rowsFailureNotice = new RowsFailureNotice(
      this.gridElement,
      this.headerArea,
      this.resolvedOptions.classPrefix ?? 'dt',
      this.messages,
      () => this.retryRows(),
    );

    // Create aria-live region for screen reader announcements
    this.liveRegion = document.createElement('div');
    this.liveRegion.setAttribute('role', 'status');
    this.liveRegion.setAttribute('aria-live', 'polite');
    this.liveRegion.setAttribute('aria-atomic', 'true');
    this.liveRegion.className = `${this.resolvedOptions.classPrefix}-sr-only`;
    this.element.appendChild(this.liveRegion);

    // A second region, for transient announcements. It has to be its own node:
    // updateLiveRegion() takes no arguments and rebuilds the whole sentence
    // from filter and sort state, so a message written into that node would be
    // clobbered by the next rAF flush.
    this.announceRegion = document.createElement('div');
    this.announceRegion.setAttribute('role', 'status');
    this.announceRegion.setAttribute('aria-live', 'polite');
    this.announceRegion.setAttribute('aria-atomic', 'true');
    // Second class so the two regions are distinguishable from a test or a
    // consumer's own tooling; `-sr-only` is what actually hides it.
    this.announceRegion.className = `${this.resolvedOptions.classPrefix}-sr-only ${this.resolvedOptions.classPrefix}-announce`;
    this.element.appendChild(this.announceRegion);

    // Create hidden columns gutter after body
    if (this.actions) {
      this.hiddenColumnsGutter = new HiddenColumnsGutter(this.state, this.actions, {
        classPrefix: this.resolvedOptions.classPrefix,
        messages: this.messages,
      });
      this.element.appendChild(this.hiddenColumnsGutter.getElement());
    }

    // Create add column button in a flex wrapper alongside the table
    if (this.resolvedOptions.showAddColumnButton !== false && this.actions) {
      this.addColumnButton = new AddColumnButton({
        classPrefix: this.resolvedOptions.classPrefix,
        onClick: () => void this.handleAddColumnClick(),
        messages: this.messages,
      });

      this.wrapperElement = document.createElement('div');
      this.wrapperElement.className = `${this.resolvedOptions.classPrefix}-table-wrapper`;
      // Mirror the color-scheme attribute onto the wrapper so the add-column
      // button (a sibling of `.dt-root`) inherits the attribute-scoped vars.
      this.applyColorSchemeAttribute(this.wrapperElement, this.resolvedOptions.colorScheme);
      this.wrapperElement.appendChild(this.element);
      this.wrapperElement.appendChild(this.addColumnButton.getElement());
      this.container.appendChild(this.wrapperElement);
    } else {
      this.container.appendChild(this.element);
    }

    // Virtual scrolling measures the mount container's height to decide how
    // many rows to render. If the container is 0-tall at mount, no rows will
    // appear until it grows — a common footgun when the library is dropped
    // into a non-flex parent or a grid cell without a height chain.
    if (this.container.getBoundingClientRect().height === 0) {
      console.warn(
        '[@jeyabbalas/data-table] Mount container has height 0 at initialization. ' +
          'No rows will render until the container has a computed height. ' +
          'Typical fix: make it a flex/grid child with `flex: 1; min-height: 0` ' +
          '(see examples/01-minimal) or set an explicit height.',
      );
    }

    // Before anything that scrolls, and before the state subscriptions below:
    // it subscribes to the column state too, and has to have its column set
    // current before `render()` and the body use it
    this.columnWindow = new ColumnWindowController({
      state: this.state,
      rootElement: this.element,
      headerArea: this.headerArea,
      headerScroll: this.headerScroll,
      scrollbarGutter: this.scrollbarGutter,
      bodyScroll: this.bodyScroll,
      gridElement: this.gridElement,
      // The row range is read from the body's height, which changes with the
      // container's and with what sits above the body, such as a filter bar
      // that wraps. Nothing else re-reads it until the next scroll.
      onBodyResize: () => this.tableBody?.getVirtualScroller().refresh(),
    });

    // Before anything else hears the annotation store, so the grid is up to
    // date when the session's auto-save and app code hear of a change.
    const annotations = this.resolvedOptions.annotations;
    this.annotationOverlay = annotations
      ? new AnnotationOverlay({
          store: annotations,
          getBody: () => this.tableBody,
          getHeader: (column) => this.headersByColumn.get(column),
          getHeaders: () => this.columnHeaders,
          popover: this.resolvedOptions.annotationPopover,
        })
      : null;

    // Set up resize observer
    this.resizeObserver = this.setupResizeObserver();

    // Subscribe to state changes
    this.subscribeToState();

    // Create column reorder handler
    if (this.actions) {
      this.columnReorder = new ColumnReorder(
        this.headerRow,
        (newOrder, movedColumn) => this.applyReorderFromDrag(newOrder, movedColumn),
        {
          classPrefix: this.resolvedOptions.classPrefix,
          getPinnedColumns: () => this.state.pinnedColumns.get(),
          holdColumn: (column) => this.columnWindow.hold(column),
          getLayout: () => getColumnLayout(this.state),
        },
      );
    }

    // Install keyboard navigation + shortcuts. The listener stays on
    // `.dt-root` so keydowns bubbling out of the grid, the filter bar and the
    // hidden-columns gutter all reach it; `.dt-grid` is where focus lives.
    if (this.actions) {
      this.keyboardNavigator = new KeyboardNavigator({
        rootElement: this.element,
        gridElement: this.gridElement,
        bodyScroll: this.bodyScroll,
        state: this.state,
        actions: this.actions,
        getTableBody: () => this.tableBody,
        getColumnHeaders: () => this.columnHeaders,
        revealColumn: (column) => this.columnWindow.revealColumn(column),
        revealControl: (control) => this.columnWindow.revealHeaderElement(control),
        openCellInspector: (cell) => this.openValueInspector(cell) || this.inspectOnceLoaded(cell),
        getBridge: () => this.bridge,
        announce: (message) => this.announce(message),
        messages: this.messages,
        navigateAnnotations:
          this.resolvedOptions.annotationNavigation !== false
            ? (direction) => this.navigateAnnotations(direction)
            : undefined,
      });
    }
    if (this.actions && this.bridge) {
      this.actions.setAnnotationNavigation(() => this.loadAnnotationNavigator());
    }

    // The DuckDB table of annotated rows, which an annotated filter keeps
    // rows by, in a chunk of its own. Until the chunk is in, the reads an
    // annotated filter of this table makes wait, as nothing has built its
    // table, and asking for them starts the load; the table then holds them
    // itself until its first sync lands.
    if (actions && this.bridge && this.resolvedOptions.annotations) {
      const load = (): void => void this.loadAnnotatedRows().catch(() => undefined);
      this.unsubscribes.push(
        actions.addReadGate({
          isOpen: () => {
            if (!this.awaitsAnnotatedRows()) return true;
            load();
            return false;
          },
        }),
        this.state.filters.subscribe(() => {
          this.annotatedRowsFailed = false;
          if (this.awaitsAnnotatedRows()) load();
        }),
      );
      // A change of the view ends an in-place refresh running, and what
      // was known of the cursor: the row it is on, and the gap it stands
      // at. Not when the view provably keeps its rows in their order, as
      // for a derived column added that nothing filters or sorts by: the
      // cursor's place still names its row, and a refresh running still
      // follows its row, in the body built for the new relation if one is.
      let seen = viewParts(this.state);
      const viewChanged = (): void => {
        const was = seen;
        seen = viewParts(this.state);
        // Each part it is made of says so, after a batch that set several.
        if (sameView(was, seen) || keepsRows(was, seen)) return;
        this.annotatedRefresh?.controller.abort();
        this.annotatedRefresh = null;
        this.cursorGap = null;
        this.noteCursorRow(this.state.focusedCell.get(), null);
        void this.learnCursorRow();
      };
      this.unsubscribes.push(
        this.state.filters.subscribe(viewChanged),
        this.state.sortColumns.subscribe(viewChanged),
        this.state.tableName.subscribe(viewChanged),
        this.state.schema.subscribe(viewChanged),
        // The table's own moves note the row they follow themselves.
        this.state.focusedCell.subscribe((cell) => {
          if (!this.followingRow) this.noteCursorRow(cell);
        }),
      );
      this.annotatedRowsSource = {
        ensureFresh: (signal) => this.loadAnnotatedRows().then((rows) => rows.ensureFresh(signal)),
      };
      actions.setAnnotatedRowsSource(this.annotatedRowsSource);
    }

    // Initial render
    this.render();
  }

  /**
   * Whether an annotated filter of this table's base table is in force
   * while the chunk that builds its table of annotated rows is not in.
   */
  private awaitsAnnotatedRows(): boolean {
    if (this.annotatedRows || this.annotatedRowsFailed || this.destroyed) return false;
    const base = this.state.baseTableName.get() ?? this.state.tableName.get();
    return this.state.filters.get().some((f) => f.type === 'annotated' && f.table === base);
  }

  /**
   * The DuckDB table of annotated rows, built once its chunk is in. Once
   * annotations change the rows an annotated filter keeps, it has the view
   * refreshed in place (see {@link refreshAnnotatedView}). A load that
   * fails is not kept, so the next need asks for the chunk again; the
   * failure is reported, and the reads it held go ahead.
   */
  private loadAnnotatedRows(): Promise<AnnotatedRowsTable> {
    const loading = (this.annotatedRowsLoad ??= import('../annotations/AnnotatedRowsTable').then(
      ({ AnnotatedRowsTable }) => {
        if (this.destroyed) throw new QueryError('Operation aborted', { code: 'QUERY_ABORTED' });
        this.annotatedRows ??= new AnnotatedRowsTable({
          state: this.state,
          actions: this.actions!,
          bridge: this.bridge!,
          store: this.resolvedOptions.annotations!,
          onRefresh: () => this.refreshAnnotatedView(),
          onError: (error) => this.resolvedOptions.onAnnotatedRowsError?.(error),
        });
        // Its own gate holds the reads from here on.
        this.actions?.readGateOpened();
        return this.annotatedRows;
      },
      (cause: unknown) => {
        if (this.annotatedRowsLoad === loading) this.annotatedRowsLoad = null;
        const error = new ConfigurationError(
          `The annotatedRows chunk did not load: ${cause instanceof Error ? cause.message : String(cause)}`,
          { code: 'CHUNK_LOAD_FAILED', cause, details: { panel: 'annotatedRows' } },
        );
        if (!this.destroyed) {
          this.annotatedRowsFailed = true;
          this.resolvedOptions.onError?.(error);
          this.actions?.readGateOpened();
        }
        throw error;
      },
    ));
    return loading;
  }

  /**
   * Refresh the view in place, as a sync that changed the rows an annotated
   * filter keeps asks: the body fetches the rows in view again, keeping the
   * scroll position, and the facade counts them again.
   *
   * The cursor follows its row, which is noted now: at a gap a refresh left
   * (see `cursorGap`), the row that left it; the row the body holds at the
   * cursor, or, the user having scrolled far from it, the one noted when
   * the cursor was put there, or learned since the view changed (see
   * `cursorRow`); or the row a refresh still running follows, whose rows
   * are not back. Once the rows in view are back, a cursor whose row is
   * among them goes to it at once, before a key can act from the row now in
   * its place. Else, once the count is in, one query says where the row
   * stands: off the rows held, or past the view's old end, the cursor goes
   * to it; gone from the view, the cursor goes to the gap it left, where
   * the first row after it is now (or, past the last row, to the last), and
   * navigation searches from that gap. Nothing scrolls. Nothing follows if
   * the cursor moved meanwhile, a newer refresh started or the view changed
   * in a way that may move rows, nor when the cursor's row is not known:
   * the cursor stays where it is, and the row there is learned for the next
   * refresh. A change that moves none, as a derived column added that
   * nothing filters or sorts by, lets the follow go on, in the body built
   * for it.
   */
  private refreshAnnotatedView(): void {
    const body = this.tableBody;
    this.annotatedViewVersion++;
    const running = this.annotatedRefresh;
    running?.controller.abort();
    const cursor = this.state.focusedCell.get();
    const carried = running !== null && running.cursor === cursor;
    let rowId: number | null = null;
    if (cursor && cursor.row >= 0) {
      rowId = carried
        ? running.rowId
        : (this.cursorGapAt(cursor)?.rowId ??
          body?.cachedRowId(cursor.row) ??
          (this.cursorRow?.cell === cursor ? this.cursorRow.rowId : null));
    }
    const refresh: AnnotatedRefresh = {
      origin: carried ? running.origin : cursor,
      cursor,
      rowId,
      controller: new AbortController(),
    };
    this.annotatedRefresh = refresh;
    body?.refresh();
    const recounted = this.resolvedOptions.onAnnotatedRowsChange?.();
    // Settled once the cursor is placed and the count is in, both of which
    // a navigation reads, though the cursor may be placed before the count.
    // The count settles however its cycle ends: superseded, failed, or the
    // table destroyed.
    const settled = (): void => undefined;
    this.annotatedViewSettled = Promise.all([
      this.followCursorRow(refresh, recounted),
      recounted,
    ]).then(settled, settled);
  }

  /**
   * The cursor following its row through the in-place refresh `refresh`;
   * see {@link refreshAnnotatedView}. Never rejects: a query that fails
   * leaves the cursor where it is.
   */
  private async followCursorRow(
    refresh: AnnotatedRefresh,
    recounted: Promise<void> | void,
  ): Promise<void> {
    try {
      // The rows in view back: those the body fetches again, or, a body
      // built meanwhile for a relation that keeps the view's rows (see
      // `viewChanged` in the constructor), those it fetches first.
      await this.whenBodyReady();
      if (!this.isFollowing(refresh)) return;
      // Among the rows fetched, it is below the old row count and the new:
      // the count cannot move the cursor from it, so it need not be waited for.
      const held = this.tableBody!.cachedPositionOf(refresh.rowId!);
      if (held !== null) {
        this.placeCursor(refresh, held, null);
        return;
      }
      await recounted;
      if (!this.isFollowing(refresh)) return;
      const navigator = await this.loadAnnotationNavigator();
      if (!this.isFollowing(refresh)) return;
      const { before, shown } = await navigator.locate(refresh.rowId!, refresh.controller.signal);
      if (!this.isFollowing(refresh)) return;
      const last = effectiveRowCount(this.state) - 1;
      if (shown) this.placeCursor(refresh, before, null);
      else if (last >= 0) this.placeCursor(refresh, Math.min(before, last), before);
    } catch {
      // Aborted by a newer refresh or a change of the view, or failed: the
      // cursor stays where it is.
    } finally {
      if (this.annotatedRefresh === refresh) {
        // Not placed: which row the cursor is on is not known, until it is
        // learned (see learnCursorRow).
        this.annotatedRefresh = null;
        const cursor = this.state.focusedCell.get();
        if (this.cursorGapAt(cursor)) this.cursorGap = null;
        if (cursor === refresh.cursor) {
          this.noteCursorRow(cursor, null);
          void this.learnCursorRow();
        }
      }
    }
  }

  /**
   * Whether `refresh` has a cursor to follow still: no newer refresh
   * started, nor a change of the view that may have moved rows (see
   * `viewChanged` in the constructor), the cursor not moved meanwhile, its
   * row known, and a body to follow it in.
   */
  private isFollowing(refresh: AnnotatedRefresh): boolean {
    return (
      !this.destroyed &&
      this.annotatedRefresh === refresh &&
      refresh.cursor !== null &&
      refresh.rowId !== null &&
      this.tableBody !== null &&
      this.state.focusedCell.get() === refresh.cursor
    );
  }

  /**
   * End `refresh` with the cursor at `row`, in its column: its row's new
   * position, or, given `gap`, the row having left the view, where the gap
   * it left is (`gap` rows into the view; on the last row when the gap is
   * past it). The table's own move, which a navigation waiting for the
   * refresh does not take for the user's. What waits on the cursor's cell,
   * or shows it, follows the row: an open of the value inspector asked for
   * there, and the inspector itself. At a gap, the open is dropped, and the
   * inspector stays on the value it shows.
   */
  private placeCursor(refresh: AnnotatedRefresh, row: number, gap: number | null): void {
    this.annotatedRefresh = null;
    const cursor = refresh.cursor!;
    if (row !== cursor.row) {
      this.followingRow = true;
      try {
        this.actions?.setFocusedCell({ row, column: cursor.column });
      } finally {
        this.followingRow = false;
      }
    }
    const placed = this.state.focusedCell.get();
    this.cursorGap =
      gap !== null && placed ? { cell: placed, rowId: refresh.rowId!, pos: gap } : null;
    // On its row; at a gap, on the row after it, once that renders.
    this.noteCursorRow(placed, gap === null ? refresh.rowId : null);

    const from = refresh.origin ?? cursor;
    const at = (cell: GridCell | null | undefined): boolean =>
      cell != null && cell.row === from.row && cell.column === from.column;
    const to = gap === null ? row : null;
    if (at(this.pendingInspect)) {
      this.pendingInspect = to === null ? null : { row: to, column: from.column };
    }
    const request = this.panelRequest;
    if (request?.panel === 'valueInspector' && at(request.cell)) {
      if (to === null) this.panelRequest = null;
      else request.cell = { row: to, column: from.column };
    }
    const shown = this.valueInspector?.getShown();
    if (to !== null && shown && shown.row === from.row) this.valueInspector!.moveTo(to);
  }

  /**
   * Note the row `cell`, the cursor, is on (see `cursorRow`): `rowId` when
   * given, else the row the body holds there, if it does yet; one still
   * loading is noted once it renders.
   */
  private noteCursorRow(
    cell: GridCell | null,
    rowId: number | null = cell ? (this.tableBody?.cachedRowId(cell.row) ?? null) : null,
  ): void {
    this.cursorRowQuery?.abort();
    this.cursorRowQuery = null;
    this.cursorRow = cell && cell.row >= 0 ? { cell, rowId } : null;
  }

  /** After a render: a cursor row still loading when it was noted, once it is there. */
  private fillCursorRow(): void {
    const noted = this.cursorRow;
    if (!noted || noted.rowId !== null || noted.cell !== this.state.focusedCell.get()) return;
    noted.rowId = this.tableBody?.cachedRowId(noted.cell.row) ?? null;
  }

  /**
   * Under an annotated filter, learn the row the cursor is on, which the
   * table has just forgotten (see `cursorRow`), so that the next in-place
   * refresh can follow it: once the rows in view are back, the body's row
   * there, or, the user having scrolled far from the cursor, one query for
   * it. The row is noted only while the cursor is still there and the row
   * not noted otherwise, and when no in-place refresh changed the view
   * while the query ran. Never rejects: a query that fails leaves the row
   * unknown, and the cursor where it is at the next refresh.
   */
  private async learnCursorRow(): Promise<void> {
    const noted = this.cursorRow;
    if (!noted || !this.state.filters.get().some((f) => f.type === 'annotated')) return;
    const controller = new AbortController();
    this.cursorRowQuery = controller;
    const learning = (): boolean =>
      !controller.signal.aborted &&
      this.cursorRow === noted &&
      noted.rowId === null &&
      this.state.focusedCell.get() === noted.cell;
    try {
      await this.whenBodyReady();
      if (!learning()) return;
      noted.rowId = this.tableBody?.cachedRowId(noted.cell.row) ?? null;
      if (noted.rowId !== null) return;
      const navigator = await this.loadAnnotationNavigator();
      if (!learning()) return;
      const version = this.annotatedViewVersion;
      const rowId = await navigator.rowIdAt(noted.cell.row, controller.signal);
      if (learning() && this.annotatedViewVersion === version) noted.rowId = rowId;
    } catch {
      // Aborted, or failed: the row stays unknown.
    } finally {
      if (this.cursorRowQuery === controller) this.cursorRowQuery = null;
    }
  }

  /** The gap `cell` stands at, while it is the cursor an in-place refresh left there; see `cursorGap`. */
  private cursorGapAt(cell: GridCell | null): CursorGap | null {
    const gap = this.cursorGap;
    return gap && cell && gap.cell === cell ? gap : null;
  }

  /**
   * Resolves once the in-place refreshes of the rows an annotated filter
   * keeps have settled: the rows in view fetched again, their count in, and
   * the cursor back on its row. At once when none is running. Navigation
   * waits for it, so that the positions it reads are the view's.
   *
   * @internal
   */
  async whenAnnotatedViewSettled(): Promise<void> {
    let settling: Promise<void>;
    do {
      settling = this.annotatedViewSettled;
      await settling;
    } while (settling !== this.annotatedViewSettled && !this.destroyed);
  }

  // =========================================
  // DOM Creation Methods
  // =========================================

  /**
   * Create the root container element.
   *
   * Deliberately roleless: it hosts the grid *and* its sibling chrome (the
   * toolbar filter bar, the status live region, the toolbar hidden-columns
   * gutter), which no table/grid role may own. A bare `generic` element also
   * may not carry `aria-label` (`aria-prohibited-attr`), so the accessible
   * name lives on `.dt-grid` instead. `getElement()` still returns this
   * element, so the public surface is unchanged.
   */
  private createRootElement(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.resolvedOptions.classPrefix}-root`;
    this.applyColorSchemeAttribute(el, this.resolvedOptions.colorScheme ?? 'auto');
    this.applySizingCustomProperties(el);
    return el;
  }

  /**
   * Publish `rowHeight` / `headerHeight` as the `--dt-row-height` and
   * `--dt-header-height` custom properties on `.dt-root`.
   *
   * The stylesheet derives real geometry from `--dt-row-height`: `.dt-row`'s
   * height, and the `line-height` that re-centres text in any cell using
   * `align-self: stretch` (`.dt-cell--focused`, `.dt-cell--derived`, and every
   * annotation-tinted cell — see `05-data-grid.css` and `03-columns.css`).
   * Those cells opt out of the row's `align-items: center`, so their
   * `line-height` is the only thing centring them and it has to equal the row
   * height the scroller actually uses. Writing the option here is what keeps
   * the two in step; without it a non-default `rowHeight` left the token at
   * its 32px stylesheet default and those cells rendered off-centre.
   *
   * Set as an inline declaration, so the option wins over a stylesheet
   * override of the same token. That precedence is deliberate: the row height
   * is also the virtual scroller's scroll arithmetic
   * ({@link VirtualScroller.setTotalRows}), which cannot see a CSS value —
   * letting CSS move the row height alone would desync the scroller instead,
   * including dynamically via a media query the scroller never observes.
   * Host pages change these through the options, and the tokens follow.
   */
  private applySizingCustomProperties(el: HTMLElement): void {
    el.style.setProperty('--dt-row-height', `${this.resolvedOptions.rowHeight}px`);
    el.style.setProperty('--dt-header-height', `${this.resolvedOptions.headerHeight}px`);
  }

  /**
   * Create the ARIA grid element — the keyboard cursor's tab stop.
   *
   * `role="grid"` (not `table`) because `aria-activedescendant` is not an
   * allowed attribute on `role="table"`. The role and its `aria-*` companions
   * are attached lazily by {@link applyGridSemantics} once a schema and table
   * name exist: an empty shell showing "Load data to see the table" owns no
   * rows, and `role="grid"` without a `row` / `rowgroup` child is an
   * `aria-required-children` violation.
   */
  private createGridElement(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.resolvedOptions.classPrefix}-grid`;
    return el;
  }

  /**
   * Write (or clear) the `data-dt-color-scheme` attribute for a given scheme.
   * `'auto'` removes the attribute so CSS `prefers-color-scheme` governs;
   * `'light'` / `'dark'` set it to force the theme regardless of OS preference.
   */
  private applyColorSchemeAttribute(el: HTMLElement, scheme: ColorScheme): void {
    if (scheme === 'auto') {
      el.removeAttribute('data-dt-color-scheme');
    } else {
      el.setAttribute('data-dt-color-scheme', scheme);
    }
  }

  /**
   * Apply the color-scheme attribute to `.dt-root` and, when present, the
   * flex wrapper that hosts the add-column button as a sibling. The wrapper
   * copy exists so the `+` button inherits the attribute-scoped CSS
   * variables — without it the sibling stays on the light defaults.
   */
  private applyColorSchemeToTargets(scheme: ColorScheme): void {
    this.applyColorSchemeAttribute(this.element, scheme);
    if (this.wrapperElement) {
      this.applyColorSchemeAttribute(this.wrapperElement, scheme);
    }
  }

  /**
   * Switch the light/dark theme for this container at runtime. Updates the
   * `data-dt-color-scheme` attribute on the root element; open body-portalled
   * modals observe the attribute via MutationObserver (installed by ModalHost
   * when they were opened) and re-sync automatically.
   */
  setColorScheme(scheme: ColorScheme): void {
    if (this.destroyed) return;
    this.resolvedOptions.colorScheme = scheme;
    this.applyColorSchemeToTargets(scheme);
  }

  /** Returns the currently-applied color scheme. */
  getColorScheme(): ColorScheme {
    return this.resolvedOptions.colorScheme ?? 'auto';
  }

  /**
   * Create the header area container (holds header scroll + scrollbar gutter)
   */
  private createHeaderArea(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.resolvedOptions.classPrefix}-header-area`;
    return el;
  }

  /**
   * Create the header scroll container (hidden scrollbar, synced with body).
   *
   * {@link applyGridSemantics} gives it `role="rowgroup"` and `tabindex="0"`
   * once there is data. The tab stop is required by WCAG 2.1.1 /
   * `scrollable-region-focusable`: the element scrolls horizontally and every
   * control inside it is `tabindex="-1"`, so without one the region has no
   * keyboard route in. `tabindex="-1"` does *not* satisfy the rule — it asks
   * whether the element is in the tab order, not whether it can take focus.
   * The rowgroup role is equally load-bearing: a focusable roleless div
   * directly under `role="grid"` fails `aria-required-children`.
   */
  private createHeaderScroll(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.resolvedOptions.classPrefix}-header-scroll`;
    return el;
  }

  /**
   * Create the scrollbar gutter (aligns with body's vertical scrollbar)
   */
  private createScrollbarGutter(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.resolvedOptions.classPrefix}-scrollbar-gutter`;
    return el;
  }

  /**
   * Create the header row container
   */
  private createHeaderRow(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.resolvedOptions.classPrefix}-header`;
    // No role: `role="rowgroup"` lives on the scroll container one level up
    // (see createHeaderScroll). A plain div is transparent to ARIA, so the
    // tree still reads grid > rowgroup > row > columnheader.
    el.style.minHeight = `${this.resolvedOptions.headerHeight}px`;
    return el;
  }

  /**
   * Create the body scroll container (handles both horizontal and vertical
   * scrolling). Gains `role="rowgroup"` and `tabindex="0"` once data exists —
   * see {@link createHeaderScroll} for why both.
   */
  private createBodyScroll(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.resolvedOptions.classPrefix}-body-scroll`;
    return el;
  }

  /**
   * Create the body container for data rows. Roleless for the same reason as
   * the header row container — the rowgroup is `.dt-body-scroll`.
   */
  private createBodyContainer(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.resolvedOptions.classPrefix}-body`;
    return el;
  }

  // =========================================
  // Resize Handling
  // =========================================

  /**
   * Set up ResizeObserver to track container size changes
   */
  private setupResizeObserver(): ResizeObserver {
    const observer = new ResizeObserver((entries) => {
      this.handleResize(entries);
    });

    observer.observe(this.element);
    return observer;
  }

  /**
   * Handle resize events
   */
  private handleResize(entries: ResizeObserverEntry[]): void {
    if (this.destroyed) return;

    for (const entry of entries) {
      const { width, height } = entry.contentRect;

      // Only notify if dimensions actually changed
      if (width !== this.currentDimensions.width || height !== this.currentDimensions.height) {
        this.currentDimensions = { width, height };

        // Notify all resize callbacks
        for (const callback of this.resizeCallbacks) {
          callback(this.currentDimensions);
        }
      }
    }
  }

  /**
   * Subscribe to resize events
   *
   * @param callback - Function to call when container resizes
   * @returns Unsubscribe function
   */
  onResize(callback: ResizeCallback): () => void {
    this.resizeCallbacks.add(callback);

    // Immediately call with current dimensions
    if (this.currentDimensions.width > 0 || this.currentDimensions.height > 0) {
      callback(this.currentDimensions);
    }

    return () => {
      this.resizeCallbacks.delete(callback);
    };
  }

  // =========================================
  // ARIA Live Region
  // =========================================

  /**
   * Schedule a live region update, coalescing rapid-fire signal changes
   * into a single announcement per animation frame.
   */
  private scheduleLiveRegionUpdate(): void {
    if (this.pendingLiveUpdate) return;
    this.pendingLiveUpdate = true;
    requestAnimationFrame(() => {
      this.pendingLiveUpdate = false;
      if (!this.destroyed) {
        this.updateLiveRegion();
      }
    });
  }

  /**
   * Update the aria-live region text to announce current table state.
   */
  private updateLiveRegion(): void {
    if (!this.liveRegion) return;

    const filters = this.state.filters.get();
    const totalRows = this.state.totalRows.get();
    const filteredRows = this.state.filteredRows.get();
    const sortColumns = this.state.sortColumns.get();

    const parts: string[] = [];

    const a = this.messages.a11y;
    if (filters.length > 0) {
      parts.push(a.filtersActive(filters.length, filteredRows, totalRows));
    } else {
      parts.push(a.noFilters(totalRows));
    }

    if (sortColumns.length > 0) {
      const sortDescriptions = sortColumns.map(
        (s) => `${s.column} ${s.direction === 'asc' ? a.ascending : a.descending}`,
      );
      parts.push(a.sortedBy(sortDescriptions));
    }

    this.liveRegion.textContent = parts.join(', ');
  }

  /**
   * Commit a drag-to-reorder and announce where the column landed.
   *
   * A drop is silent to a screen reader otherwise — the column order is
   * conveyed entirely by DOM position and `aria-colindex`, neither of which
   * announces on change.
   */
  private applyReorderFromDrag(newOrder: string[], movedColumn: string): void {
    if (!this.actions) return;
    this.actions.setColumnOrder(newOrder);
    const visible = this.state.visibleColumns.get();
    const position = visible.indexOf(movedColumn);
    if (position === -1) return;
    this.announce(
      this.messages.a11y.columnMovedAnnouncement(movedColumn, position + 1, visible.length),
    );
  }

  /**
   * Speak a transient message through the table's second polite live region.
   *
   * For state changes a screen-reader user would otherwise have no way to
   * observe: a new column width, a column's new position, the entry and exit
   * of column layout mode. Distinct from the standing filter / sort / row-count
   * region, which is rebuilt wholesale from state on every flush and would
   * overwrite anything written into it.
   *
   * Repeating the same text re-announces it — a second identical message
   * (two resize steps that both land on the maximum, say) is blanked for a
   * frame first, because assistive tech ignores a live region whose text has
   * not changed.
   *
   * @example
   * ```typescript
   * container.announce('Price 220 pixels wide');
   * ```
   */
  announce(message: string): void {
    if (this.destroyed || !this.announceRegion) return;
    const region = this.announceRegion;
    if (region.textContent === message) {
      region.textContent = '';
      requestAnimationFrame(() => {
        if (!this.destroyed) region.textContent = message;
      });
      return;
    }
    region.textContent = message;
  }

  // =========================================
  // Rows that could not be loaded
  // =========================================

  /**
   * Bring the notice over the body in line with what failed, once the call
   * stack is done: a count that fails takes the body's rows, and with them
   * the body's own failure, away a moment before it is known itself.
   */
  private scheduleFailureNotice(): void {
    if (this.failureNoticePending) return;
    this.failureNoticePending = true;
    queueMicrotask(() => {
      this.failureNoticePending = false;
      if (this.destroyed) return;
      const error = this.countFailure ?? this.rowsFailure;
      if (error === null) {
        this.rowsFailureNotice.hide();
        return;
      }
      // Nothing answers once the worker has failed, until the table is made anew.
      const canRetry = (error as { code?: unknown }).code !== 'WORKER_CRASHED';
      const shown = this.rowsFailureNotice.show(error, canRetry);
      if (shown !== null) this.announce(shown);
    });
  }

  /** The count first: a grid of no rows asks for none. */
  private retryRows(): void {
    const recount = this.countFailure !== null;
    this.countFailure = null;
    this.scheduleFailureNotice();
    this.resolvedOptions.onRowsRetry?.(recount);
    this.tableBody?.retryFailed();
  }

  // =========================================
  // ARIA grid semantics + activedescendant
  // =========================================

  /**
   * Attach or detach the ARIA grid semantics on `.dt-grid`.
   *
   * Grid semantics only make sense once a schema and table name exist: the
   * empty shell renders a "Load data" placeholder, and `role="grid"` owning a
   * non-row child is an `aria-required-children` violation. Detaching is
   * therefore not cosmetic — it is what keeps an unloaded table clean.
   *
   * `tabindex="0"` rides along with the role so an inert shell contributes no
   * tab stop.
   */
  private applyGridSemantics(active: boolean): void {
    if (active === this.gridSemanticsActive) return;
    this.gridSemanticsActive = active;
    const grid = this.gridElement;
    if (active) {
      grid.setAttribute('role', 'grid');
      grid.setAttribute('aria-label', this.messages.a11y.gridLabel);
      grid.setAttribute('tabindex', '0');
      // Rows answer to ctrl-click (`toggle`) and shift-click (`range`), so the
      // selection is genuinely multiple. Without this, `aria-selected="false"`
      // on the rows announces a single-select grid.
      grid.setAttribute('aria-multiselectable', 'true');
      for (const scroller of [this.headerScroll, this.bodyScroll]) {
        scroller.setAttribute('role', 'rowgroup');
        scroller.setAttribute('tabindex', '0');
      }
    } else {
      grid.removeAttribute('role');
      grid.removeAttribute('aria-label');
      grid.removeAttribute('tabindex');
      grid.removeAttribute('aria-multiselectable');
      grid.removeAttribute('aria-rowcount');
      grid.removeAttribute('aria-colcount');
      grid.removeAttribute('aria-activedescendant');
      for (const scroller of [this.headerScroll, this.bodyScroll]) {
        scroller.removeAttribute('role');
        scroller.removeAttribute('tabindex');
      }
    }
  }

  /**
   * Refresh `aria-rowcount` / `aria-colcount` on `.dt-grid`.
   *
   * Row count is the *rendered* row count plus 1, because under `role="grid"`
   * the column-header row is row 1 — body row `n` reports
   * `aria-rowindex="n + 2"` to match. Under an active filter the body renders
   * `filteredRows` rows, so counting `totalRows` here would have a screen
   * reader announce "row 3 of 5,001" on a five-row result.
   */
  private updateGridCounts(): void {
    if (!this.gridSemanticsActive) return;
    const rows =
      this.state.filters.get().length > 0
        ? this.state.filteredRows.get()
        : this.state.totalRows.get();
    this.gridElement.setAttribute('aria-rowcount', String(rows + 1));
    this.gridElement.setAttribute('aria-colcount', String(this.state.schema.get().length));
  }

  /**
   * Point `aria-activedescendant` at the element the cursor currently sits on,
   * or drop the attribute when there is no cursor.
   *
   * The id must resolve to a live element — a dangling IDREF is an
   * `aria-valid-attr-value` failure — so a cursor on a body row that
   * virtualization has not materialized (or has recycled away) clears the
   * attribute rather than pointing into nothing. That is why TableBody calls
   * back here after every row render, not just on cursor moves.
   */
  private syncActiveDescendant(): void {
    if (this.destroyed) return;
    if (!this.gridSemanticsActive) return;

    const focused = this.state.focusedCell.get();
    let targetId: string | null = null;

    if (focused) {
      if (focused.row === HEADER_ROW_INDEX) {
        const header = this.columnHeaders.find((h) => h.getColumn().name === focused.column);
        targetId = header?.getElement().id || null;
      } else {
        const colIndex = this.state.visibleColumns.get().indexOf(focused.column);
        if (colIndex >= 0) {
          targetId = this.buildCellId(focused.row, colIndex);
        }
      }
    }

    // A cell still waiting for its value counts as missing, like a row not
    // yet rendered: naming it would announce an empty cell, and the id would
    // not change when the value arrives, so it would never be announced.
    const target = targetId ? this.resolveInGrid(targetId) : null;
    const pendingClass = `${this.resolvedOptions.classPrefix}-cell--pending`;
    const resolved = target && !target.classList.contains(pendingClass) ? targetId : null;

    // Write only on change: this runs from TableBody's per-frame render
    // callback, and a no-op attribute write still produces a mutation record
    // for anything observing the grid.
    const current = this.gridElement.getAttribute('aria-activedescendant');
    if (resolved === current) return;
    if (resolved) {
      this.gridElement.setAttribute('aria-activedescendant', resolved);
    } else {
      this.gridElement.removeAttribute('aria-activedescendant');
    }
  }

  /**
   * Look up an id and confirm it lands inside this grid.
   *
   * Resolves against the grid's own root node rather than `document` so the
   * lookup keeps working when the table is mounted in a shadow root or in a
   * detached subtree, and the `contains` check keeps a same-id element
   * belonging to another table on the page from being adopted as this grid's
   * active descendant.
   */
  private resolveInGrid(id: string): HTMLElement | null {
    const root = this.gridElement.getRootNode();
    const found = 'getElementById' in root ? (root as Document).getElementById(id) : null;
    if (found && this.gridElement.contains(found)) return found;
    // Either the tree has no `getElementById` (detached subtree), or the
    // document-wide hit belongs to another table — two instances share an id
    // space whenever a caller supplies the same `instanceId` twice. Fall back
    // to a scoped query, which only costs a subtree scan in that rare case.
    return this.gridElement.querySelector<HTMLElement>(`[id="${id}"]`);
  }

  /**
   * The focused element as this table's own root node sees it.
   *
   * Resolves against `getRootNode()` rather than `document` for the same reason
   * {@link resolveInGrid} does: under a shadow root `document.activeElement`
   * reports the *host*, which would make every focus check inside the table
   * read as "focus is elsewhere". Returns `null` when the tree has no notion of
   * a focused element (a detached subtree).
   */
  private activeElementInRoot(): Element | null {
    const root = this.element.getRootNode();
    return 'activeElement' in root ? (root as Document | ShadowRoot).activeElement : null;
  }

  /** Stable DOM id for a body cell — mirrors `TableBody`'s id scheme. */
  private buildCellId(row: number, colIndex: number): string {
    return `${this.resolvedOptions.classPrefix}-${this.resolvedOptions.instanceId}-cell-${row}-${colIndex}`;
  }

  /** Stable DOM id for a column-header cell. */
  private buildHeaderCellId(colIndex: number): string {
    return `${this.resolvedOptions.classPrefix}-${this.resolvedOptions.instanceId}-colheader-${colIndex}`;
  }

  // =========================================
  // State Subscriptions
  // =========================================

  /**
   * Subscribe to relevant state changes
   */
  private subscribeToState(): void {
    // Headers have their controls while their column is mounted. The
    // controller publishes only changes.
    this.unsubscribes.push(
      this.columnWindow.mountedColumns.subscribe((columns) => {
        if (this.destroyed) return;
        const mounted = new Set(columns);
        const focused = this.activeElementInRoot();
        for (const header of this.columnHeaders) {
          const keep = mounted.has(header.getColumn().name);
          // Never out from under DOM focus. The controller keeps the column
          // holding focus mounted, so this is one on its way out of the
          // table (hidden with its own hide button), and `render()`, which
          // runs next, has to find focus on it to put it back on the grid.
          if (!keep && focused && header.getElement().contains(focused)) continue;
          header.setControlsMounted(keep);
        }
      }),
    );

    // Subscribe to schema changes to update header structure
    const unsubSchema = this.state.schema.subscribe(() => {
      if (!this.destroyed) {
        // Close modals that live on document.body — render() won't reach them
        if (this.derivedModal) {
          this.derivedModal.close();
        }
        if (this.sqlFilterModal?.getIsOpen()) {
          this.sqlFilterModal.close();
        }
        this.render();
      }
    });
    this.unsubscribes.push(unsubSchema);

    // `render()` decides whether the grid carries its ARIA semantics from
    // schema + tableName, but only schema and visibleColumns trigger it. A
    // caller that sets the table name last would otherwise leave the grid
    // roleless and untabbable. Re-render only when the verdict actually
    // flips, so the normal load path (tableName, then schema) still renders
    // exactly once per signal.
    const unsubTableName = this.state.tableName.subscribe(() => {
      if (this.destroyed) return;
      const hasData = this.state.schema.get().length > 0 && !!this.state.tableName.get();
      if (hasData !== this.gridSemanticsActive) this.render();
    });
    this.unsubscribes.push(unsubTableName);

    // Subscribe to visible columns changes
    const unsubVisible = this.state.visibleColumns.subscribe(() => {
      if (!this.destroyed) {
        this.render();
      }
    });
    this.unsubscribes.push(unsubVisible);

    // Subscribe to column widths for sizing updates
    // NOTE: We call updateColumnWidths() instead of render() to avoid
    // destroying ColumnHeaders mid-drag (which would kill the resize operation)
    const unsubWidths = this.state.columnWidths.subscribe(() => {
      if (!this.destroyed) {
        this.updateColumnWidths();
      }
    });
    this.unsubscribes.push(unsubWidths);

    // Subscribe to sort columns for sort indicator updates
    // (ColumnHeaders subscribe individually, but this ensures render is called)
    const unsubSort = this.state.sortColumns.subscribe(() => {
      if (!this.destroyed) {
        // Individual column headers will update their own sort indicators
        // No need to full re-render here
      }
    });
    this.unsubscribes.push(unsubSort);

    // Subscribe to pinned columns for sticky positioning updates
    // This fires before visibleColumns (which triggers render()),
    // so we capture header positions here for FLIP animation.
    const unsubPinned = this.state.pinnedColumns.subscribe(() => {
      if (!this.destroyed) {
        // Capture current header positions for FLIP animation: of the
        // headers with their controls, which are the ones in or near view.
        // Animating a thousand headers nobody can see costs a thousand
        // layout reads and transitions.
        if (this.columnHeaders.length > 0) {
          const positions = new Map<string, DOMRect>();
          for (const header of this.columnHeaders) {
            if (!header.hasControls()) continue;
            positions.set(header.getColumn().name, header.getElement().getBoundingClientRect());
          }
          this.savedColumnPositions = positions;
          // For the render the same change causes, which runs in this task.
          // Loading data writes `pinnedColumns` after the columns, once that
          // render has run, and positions left over from then slid every
          // header in from where it was at load on the first column change
          // after a scroll.
          queueMicrotask(() => {
            if (this.savedColumnPositions === positions) this.savedColumnPositions = null;
          });
        }
        this.updatePinnedColumnStyles();
      }
    });
    this.unsubscribes.push(unsubPinned);

    // Update aria-rowcount when total rows change
    const unsubAriaRows = this.state.totalRows.subscribe(() => {
      if (!this.destroyed) {
        this.updateGridCounts();
      }
    });
    this.unsubscribes.push(unsubAriaRows);

    // Update aria-colcount when schema changes
    const unsubAriaCols = this.state.schema.subscribe(() => {
      if (!this.destroyed) {
        this.updateGridCounts();
      }
    });
    this.unsubscribes.push(unsubAriaCols);

    // Keep aria-activedescendant pointed at the cursor. The companion
    // callback from TableBody (onRowsRendered) covers the case where the
    // cursor stays put but virtualization materializes or recycles its row.
    const unsubActiveDescendant = this.state.focusedCell.subscribe(() => {
      if (!this.destroyed) {
        this.syncActiveDescendant();
        this.updateHeaderCursorStyles();
      }
    });
    this.unsubscribes.push(unsubActiveDescendant);

    // A count that failed was of other filters, or of another table.
    const dropCountFailure = (): void => {
      if (this.countFailure === null) return;
      this.countFailure = null;
      this.scheduleFailureNotice();
    };
    this.unsubscribes.push(
      this.state.filters.subscribe(dropCountFailure),
      this.state.tableName.subscribe(dropCountFailure),
    );

    // Update live region on filter/sort/filteredRows changes
    const unsubLiveFilters = this.state.filters.subscribe(() => {
      if (!this.destroyed) {
        this.scheduleLiveRegionUpdate();
        this.updateGridCounts();
      }
    });
    this.unsubscribes.push(unsubLiveFilters);

    const unsubLiveFilteredRows = this.state.filteredRows.subscribe(() => {
      if (!this.destroyed) {
        this.scheduleLiveRegionUpdate();
        this.updateGridCounts();
      }
    });
    this.unsubscribes.push(unsubLiveFilteredRows);

    const unsubLiveSort = this.state.sortColumns.subscribe(() => {
      if (!this.destroyed) this.scheduleLiveRegionUpdate();
    });
    this.unsubscribes.push(unsubLiveSort);

    // The value inspector shows one value of one row, titled with the row's
    // position. A new filter, sort or relation moves or replaces that row,
    // and the cursor or the selection moving elsewhere is the user going on
    // to another cell (a press on the inspected cell itself is not an
    // outside click, so this is what closes the panel for a click on it).
    // Each also drops an open still waiting: the chunk loading, or F2's row.
    const closeInspector = (): void => {
      this.pendingInspect = null;
      if (this.panelRequest?.panel === 'valueInspector') this.panelRequest = null;
      if (!this.destroyed) this.valueInspector?.close();
    };
    this.unsubscribes.push(
      this.state.filters.subscribe(closeInspector),
      this.state.sortColumns.subscribe(closeInspector),
      this.state.tableName.subscribe(() => this.closeForTable(closeInspector)),
      this.state.selectedRows.subscribe(closeInspector),
      this.state.focusedCell.subscribe((cell) => {
        // The table's own move, following the cursor's row through an
        // in-place refresh: what waits on the cell, or shows it, follows the
        // row too (see placeCursor).
        if (this.followingRow) return;
        const elsewhere = (at: { row: number; column: string }): boolean =>
          cell?.row !== at.row || cell.column !== at.column;
        const pending = this.pendingInspect;
        if (pending && elsewhere(pending)) this.pendingInspect = null;
        const asked = this.panelRequest?.cell;
        if (asked && elsewhere(asked)) this.panelRequest = null;
        const shown = this.valueInspector?.getShown();
        if (shown && elsewhere(shown)) closeInspector();
      }),
    );

    // Clamp focused cell when row count shrinks. A header cursor
    // (row === HEADER_ROW_INDEX) is exempt — the header row exists
    // independently of how many data rows survive the filter.
    const unsubFocusClamp = this.state.filteredRows.subscribe(() => {
      if (this.destroyed) return;
      const focusedCell = this.state.focusedCell.get();
      if (!focusedCell) return;
      if (focusedCell.row === HEADER_ROW_INDEX) return;
      const rowCount =
        this.state.filters.get().length > 0
          ? this.state.filteredRows.get()
          : this.state.totalRows.get();
      if (focusedCell.row >= rowCount) {
        // The cursor an in-place refresh of the annotated rows follows: the
        // refresh still puts it where its row is, or at the gap its row left.
        const following = this.annotatedRefresh;
        const refresh =
          following?.cursor === focusedCell && following.rowId !== null ? following : null;
        this.followingRow = refresh !== null;
        try {
          if (rowCount === 0) {
            this.actions?.clearFocusedCell();
          } else {
            this.actions?.setFocusedCell({
              row: rowCount - 1,
              column: focusedCell.column,
            });
          }
        } finally {
          this.followingRow = false;
        }
        if (refresh) refresh.cursor = this.state.focusedCell.get();
      }
    });
    this.unsubscribes.push(unsubFocusClamp);
  }

  // =========================================
  // Public API
  // =========================================

  /**
   * Destroy all existing column headers
   */
  private destroyColumnHeaders(): void {
    for (const header of this.columnHeaders) {
      header.destroy();
    }
    this.columnHeaders = [];
    this.headersByColumn.clear();
    this.headerRowElement?.remove();
    this.headerRowElement = null;
  }

  /** Destroy the table body, and empty what it rendered into. */
  private destroyTableBody(): void {
    this.tableBody?.destroy();
    this.tableBody = null;
    this.bodySchema = null;
    this.bodyTableName = null;
    this.bodyContainer.innerHTML = '';
    this.rowsFailure = null;
    this.scheduleFailureNotice();
  }

  /**
   * Bring the header row up to date with the visible columns, keeping every
   * header whose column is still shown.
   *
   * A column change used to destroy and rebuild every header. At 1,000
   * columns that cost more than a frame for a single hide or move, and it
   * destroyed whatever the headers held: DOM focus on a button, a chart, a
   * stats panel. Now a header is built for a column shown or added and
   * rebuilt for a column whose schema entry changed (a derived column
   * edited, new data), and the others keep theirs. Their ids and
   * `aria-colindex` follow their new places.
   */
  private reconcileColumnHeaders(
    schema: readonly ColumnSchema[],
    visibleColumns: readonly string[],
    layout: ColumnLayout,
    actions: StateActions,
  ): void {
    const byName = new Map(schema.map((column) => [column.name, column]));
    const mounted = new Set(this.columnWindow.mountedColumns.get());
    const headers: ColumnHeader[] = [];
    const byColumn = new Map<string, ColumnHeader>();
    for (const colName of visibleColumns) {
      const colSchema = byName.get(colName);
      // A name listed twice gets one header. The column actions list each
      // column once; `setColumnOrder` drops a repeat.
      if (!colSchema || byColumn.has(colName)) continue;
      // aria-colindex is a position in the *presented* table, and ARIA
      // requires the values to ascend in DOM order within a row — a MUST,
      // not a SHOULD. The layout numbers columns through `columnOrder`,
      // hidden ones included, which `visibleColumns` is a subsequence of.
      // Deriving from `schema` instead reported 3, 1, 2 after a reorder.
      const cellId = this.buildHeaderCellId(headers.length);
      const colIndex = layout.ariaColIndex(colName);
      let header = this.headersByColumn.get(colName);
      if (header && header.getColumn() === colSchema) {
        header.setPosition(cellId, colIndex);
      } else {
        header = new ColumnHeader(colSchema, this.state, actions, {
          cellId,
          classPrefix: this.resolvedOptions.classPrefix,
          onFilterClick: (column, buttonEl) => this.handleFilterClick(column, buttonEl),
          onDerivedIconClick: (column, buttonEl) =>
            void this.handleDerivedIconClick(column, buttonEl),
          onExtractClick:
            this.resolvedOptions.extractColumns !== false
              ? (column, buttonEl) => void this.handleExtractClick(column, buttonEl)
              : undefined,
          colIndex,
          messages: this.messages,
          showDerivedEditIcon: this.resolvedOptions.showDerivedColumnEditIcon !== false,
          annotations: this.resolvedOptions.annotations,
          annotationSync: this.annotationOverlay ? 'owner' : undefined,
          annotationPopover: this.resolvedOptions.annotationPopover,
          columnHeaderTooltipPopover: this.resolvedOptions.columnHeaderTooltipPopover,
          announce: (message) => this.announce(message),
          holdColumn: (column) => this.columnWindow.hold(column),
          controls: mounted.has(colName),
        });
        header.getElement().style.width = `${layout.widthOf(colName)}px`;
      }
      headers.push(header);
      byColumn.set(colName, header);
    }
    for (const [colName, header] of this.headersByColumn) {
      if (byColumn.get(colName) !== header) header.destroy();
    }
    this.columnHeaders = headers;
    this.headersByColumn = byColumn;

    // Only mount the row once it actually owns column headers. A childless
    // `role="row"` is a critical `aria-required-children` violation, and an
    // empty visible set is reachable both permanently (`setColumnOrder([])`,
    // `stripDerivedColumnRefs` — neither guards the way `hideColumn` does)
    // and transiently, whenever `schema` and `visibleColumns` land as
    // separate signal writes and the schema write renders first.
    if (headers.length === 0) {
      this.headerRowElement?.remove();
      return;
    }
    if (!this.headerRowElement) {
      const row = document.createElement('div');
      row.className = `${this.resolvedOptions.classPrefix}-header-row`;
      row.setAttribute('role', 'row');
      // Row 1 of the grid — body rows start at 2 (see updateGridCounts).
      row.setAttribute('aria-rowindex', '1');
      this.headerRowElement = row;
    }
    const row = this.headerRowElement;
    if (row.parentNode !== this.headerRow) this.headerRow.appendChild(row);
    this.orderHeaderRow(
      row,
      headers.map((header) => header.getElement()),
    );
  }

  /**
   * Put the header elements in `row` in the order given, working out from one
   * that stays where it is: the header holding focus, or else one already
   * after the header it follows now, or else the first one in the row. A
   * header already beside its neighbour is not touched, so a hide moves
   * none, and a move of one column moves that one. The one holding focus
   * never moves: moving an element blurs it. The same as body rows do with
   * their cells.
   */
  private orderHeaderRow(row: HTMLElement, elements: HTMLElement[]): void {
    const focused = this.activeElementInRoot();
    let anchor = focused ? elements.findIndex((el) => el.contains(focused)) : -1;
    // Not the first header in the row: when a column moves to the front,
    // that is the column that moved, and every header it passed would move
    // around it.
    if (anchor < 0) {
      anchor = elements.findIndex(
        (el, i) => i > 0 && el.parentNode === row && el.previousSibling === elements[i - 1],
      );
    }
    if (anchor < 0) anchor = elements.findIndex((el) => el.parentNode === row);
    if (anchor < 0) {
      row.append(...elements);
      return;
    }
    if (elements[anchor]!.parentNode !== row) row.appendChild(elements[anchor]!);
    for (let i = anchor - 1; i >= 0; i--) {
      if (elements[i]!.nextSibling !== elements[i + 1])
        row.insertBefore(elements[i]!, elements[i + 1]!);
    }
    for (let i = anchor + 1; i < elements.length; i++) {
      const previous = elements[i - 1]!;
      if (previous.nextSibling !== elements[i])
        row.insertBefore(elements[i]!, previous.nextSibling);
    }
  }

  /**
   * Update column widths without re-rendering
   *
   * This is called when columnWidths state changes. We update styles in-place
   * rather than calling render() to avoid destroying ColumnHeaders mid-drag
   * (which would kill any active resize operation).
   */
  private updateColumnWidths(): void {
    const layout = getColumnLayout(this.state);

    // Update header widths
    for (const header of this.columnHeaders) {
      header.getElement().style.width = `${layout.widthOf(header.getColumn().name)}px`;
    }

    // A pinned column's width is part of every later pinned column's offset,
    // and of where the divider sits.
    this.updatePinnedColumnStyles();
  }

  /**
   * Update sticky positioning for pinned columns (freeze pane effect)
   *
   * Applies position:sticky and the offsets from the column layout to the
   * pinned column headers, and places the divider. Called after render and
   * when pinned/width state changes. Body cells are `TableBody`'s: it styles
   * each row it renders, and restyles its rows when the pinned set or a width
   * changes.
   */
  private updatePinnedColumnStyles(): void {
    const layout = getColumnLayout(this.state);
    const prefix = this.resolvedOptions.classPrefix;

    const baseZ =
      layout.pinnedCount > 0
        ? Number(getComputedStyle(this.element).getPropertyValue('--dt-z-pinned-col').trim()) || 20
        : 20;

    // Apply to header elements
    for (const header of this.columnHeaders) {
      const el = header.getElement();
      const placement = layout.pinnedPlacement(header.getColumn().name);

      if (placement) {
        el.style.position = 'sticky';
        el.style.left = `${placement.left}px`;
        el.style.zIndex = String(baseZ + placement.zOffset);
        el.classList.add(`${prefix}-col-header--pinned`);
      } else if (el.classList.contains(`${prefix}-col-header--pinned`)) {
        // Only a header that was pinned carries sticky styles to clear. This
        // runs on every resize step, over every header.
        el.style.position = '';
        el.style.left = '';
        el.style.zIndex = '';
        el.classList.remove(`${prefix}-col-header--pinned`);
      }
    }

    // Manage the continuous demarcation line overlay. Only visible pinned
    // columns count: with every pinned column hidden there is no pinned block.
    if (layout.pinnedCount > 0) {
      if (!this.pinnedDemarcation) {
        this.pinnedDemarcation = document.createElement('div');
        this.pinnedDemarcation.className = `${prefix}-pinned-demarcation`;
        this.element.appendChild(this.pinnedDemarcation);
      }
      this.pinnedDemarcation.style.left = `${layout.pinnedWidth}px`;
      this.pinnedDemarcation.style.display = '';
    } else if (this.pinnedDemarcation) {
      this.pinnedDemarcation.style.display = 'none';
    }
  }

  /**
   * Render the table container
   *
   * Creates ColumnHeader components for each visible column and renders
   * placeholder content for the body (to be implemented in Task 3.4).
   */
  render(): void {
    if (this.destroyed) return;

    const previousOrder = this.previousVisibleOrder;
    const prevVisible = new Set(previousOrder);

    // Save the body's scroll position before re-rendering; the header follows
    // it sideways, and the rows' scroller says how far down it is
    let savedLeft = this.columnWindow.savePosition();

    // Remember the *specific* element focus sits on before render destroys DOM
    // elements. Hiding a column with its own hide button destroys its header
    // and the focused button with it, dropping focus to document.body — the
    // rAF below puts it back on the grid. Tracking the element rather than a
    // boolean is what distinguishes that from "the user tabbed away while we
    // were rendering", which must not be reeled back in.
    const focusedBefore = this.activeElementInRoot();
    const focusedInTable =
      focusedBefore instanceof HTMLElement && this.element.contains(focusedBefore)
        ? focusedBefore
        : null;

    const schema = this.state.schema.get();
    const visibleColumns = this.state.visibleColumns.get();
    const tableName = this.state.tableName.get();
    const layout = getColumnLayout(this.state);

    // Attach / detach the ARIA grid semantics, then refresh its dimensions.
    this.applyGridSemantics(schema.length > 0 && !!tableName);
    this.updateGridCounts();

    // Destroy filter panel (will be recreated lazily on next filter click)
    if (this.filterPanel) {
      this.filterPanel.destroy();
      this.filterPanel = null;
    }

    // Destroy preset panel (will be recreated lazily on next presets click)
    if (this.presetPanel) {
      this.presetPanel.destroy();
      this.presetPanel = null;
    }

    // Destroy derived edit panel (will be recreated lazily on next f(x) click)
    if (this.derivedEditPanel) {
      this.derivedEditPanel.destroy();
      this.derivedEditPanel = null;
    }

    // Destroy the value inspector (recreated on the next open). Focus goes
    // back to the grid.
    this.closeForTable(() => {
      this.valueInspector?.destroy();
      this.valueInspector = null;
    });
    this.pendingInspect = null;

    // Destroy the extract panel (recreated on the next extract click). Focus
    // goes back to its button; `extractColumn` takes it on from there.
    this.closeForTable(() => {
      this.extractPanel?.destroy();
      this.extractPanel = null;
    });

    if (schema.length === 0 || !tableName) {
      // No data loaded - show placeholder
      this.destroyColumnHeaders();
      this.headerRow.innerHTML = '';
      if (this.tableBody) {
        const replaced = this.actions?.getReplacedTable() ?? null;
        this.replacedView = replaced
          ? {
              tableName: replaced,
              schema: this.bodySchema,
              top: this.tableBody.getVirtualScroller().getVirtualScrollTop(),
              left: savedLeft,
            }
          : null;
      }
      this.destroyTableBody();
      // Nothing is left to scroll
      this.bodyContainer.style.height = '';
      this.bodyScroll.scrollTop = 0;
      savedLeft = 0;
      const placeholder = document.createElement('div');
      placeholder.className = `${this.resolvedOptions.classPrefix}-placeholder`;
      placeholder.textContent = 'Load data to see the table';
      this.bodyContainer.appendChild(placeholder);
    } else {
      if (this.actions) {
        this.reconcileColumnHeaders(schema, visibleColumns, layout, this.actions);
      } else {
        // Fallback if no actions provided - show simple placeholders, rebuilt
        // on every render
        this.headerRow.innerHTML = '';
        const headerRowEl = document.createElement('div');
        headerRowEl.className = `${this.resolvedOptions.classPrefix}-header-row`;
        headerRowEl.setAttribute('role', 'row');
        headerRowEl.setAttribute('aria-rowindex', '1');
        for (const colName of visibleColumns) {
          const colSchema = schema.find((s) => s.name === colName);
          if (colSchema) {
            const colEl = document.createElement('div');
            colEl.className = `${this.resolvedOptions.classPrefix}-col-header`;
            // `role="row"` requires cell-ish children; without this the
            // no-actions shell would fail aria-required-children.
            colEl.setAttribute('role', 'columnheader');
            colEl.style.padding = '0.5rem';

            colEl.style.width = `${layout.widthOf(colName)}px`;

            // Build the placeholder header via DOM nodes so a hostile column
            // name (e.g. from an attacker-controlled CSV header) cannot inject
            // markup. Reachable via /advanced when TableContainer is mounted
            // without `actions`.
            const nameEl = document.createElement('strong');
            nameEl.textContent = colSchema.name;
            const typeEl = document.createElement('small');
            typeEl.textContent = columnTypeLabel(colSchema);
            colEl.replaceChildren(nameEl, document.createElement('br'), typeEl);
            headerRowEl.appendChild(colEl);
          }
        }
        // A childless `role="row"` fails aria-required-children.
        if (headerRowEl.childElementCount > 0) {
          this.headerRow.appendChild(headerRowEl);
        }
      }

      // Mark new headers for column reorder, whose handler is on the row
      this.columnReorder?.refresh();

      // Create or keep the TableBody
      if (this.bridge && this.actions) {
        if (this.tableBody && this.bodySchema === schema && this.bodyTableName === tableName) {
          // Kept: it follows the column change itself. The scroll width
          // follows the new columns here, as it does for a new body.
          this.tableBody.getVirtualScroller().setContentWidth(layout.totalWidth);
        } else {
          // A body built anew for a change to the same data keeps its rows in
          // view. New data opens at its first row, unless it replaces a table
          // of its own name; sideways, the columns are new. The same schema
          // object is a load turned away, which put its table back.
          let top = this.tableBody?.getVirtualScroller().getVirtualScrollTop() ?? 0;
          const replaced = this.replacedView;
          this.replacedView = null;
          if (
            !this.tableBody &&
            replaced &&
            sameTableName(replaced.tableName, this.state.baseTableName.get() ?? tableName)
          ) {
            top = replaced.top;
            if (replaced.schema === schema) savedLeft = replaced.left;
          }
          this.destroyTableBody();

          // Create new table body
          this.tableBody = new TableBody(
            this.bodyContainer,
            this.state,
            this.bridge,
            this.actions,
            {
              rowHeight: this.resolvedOptions.rowHeight,
              classPrefix: this.resolvedOptions.classPrefix,
              instanceId: this.resolvedOptions.instanceId,
              scrollContainer: this.bodyScroll,
              mountedColumns: this.columnWindow.mountedColumns,
              // headerHeight no longer needed - body scroll only contains body
              annotations: this.resolvedOptions.annotations,
              annotationSync: this.annotationOverlay ? 'owner' : undefined,
              annotationPopover: this.resolvedOptions.annotationPopover,
              messages: this.messages,
              fetchBlockSize: this.resolvedOptions.fetchBlockSize,
              rowCacheRows: this.resolvedOptions.rowCacheRows,
              prefetch: this.resolvedOptions.prefetch,
              initialVirtualScrollTop: top,
              onRowsRendered: () => {
                this.syncActiveDescendant();
                this.openPendingInspect();
                this.fillCursorRow();
              },
              // Where the body parks real DOM focus when it is about to detach the
              // row holding it. Passed explicitly rather than rediscovered with
              // `closest('.dt-grid')` so the dependency is visible at the wiring.
              gridElement: this.gridElement,
              onInspectCell: (cell) => void this.openValueInspector(cell),
              onFetchError: (error) => this.resolvedOptions.onRowsError?.(asQueryError(error)),
              onFailureInView: (error) => {
                this.rowsFailure = error;
                this.scheduleFailureNotice();
              },
            },
          );
          this.bodySchema = schema;
          this.bodyTableName = tableName;

          // Eagerly set content width so scrollWidth is correct for auto-scroll.
          // initialize() sets this later via async DuckDB fetch, but scrollToEnd()
          // may fire before that completes.
          this.tableBody.getVirtualScroller().setContentWidth(layout.totalWidth);

          // Initialize table body asynchronously, but track the promise so
          // `whenBodyReady()` can resolve only after the surviving body's
          // first SELECT settles. The `.catch` swallows so a transient init
          // error never rejects the public `await createDataTable(...)` /
          // `await table.loadData(...)` promise — current behavior is to log
          // and continue, which we preserve.
          this.currentBodyInit = this.tableBody.initialize().catch((error) => {
            console.error('Error initializing table body:', error);
          });
        }
      } else {
        // Fallback: show row count if no bridge/actions. Wrapped in a
        // row/gridcell pair because `.dt-body-scroll` is the body rowgroup
        // once grid semantics are on, and a rowgroup may only own rows.
        this.bodyContainer.innerHTML = '';
        const placeholderRow = document.createElement('div');
        // Its own class, not `.dt-row`: that would impose the 32px row
        // height, the row border and the pointer cursor on a centred block
        // of placeholder text. Only the role is needed here.
        placeholderRow.className = `${this.resolvedOptions.classPrefix}-placeholder-row`;
        placeholderRow.setAttribute('role', 'row');
        const bodyPlaceholder = document.createElement('div');
        bodyPlaceholder.className = `${this.resolvedOptions.classPrefix}-body-placeholder`;
        bodyPlaceholder.setAttribute('role', 'gridcell');
        bodyPlaceholder.textContent = `${this.state.totalRows.get().toLocaleString()} rows`;
        placeholderRow.appendChild(bodyPlaceholder);
        this.bodyContainer.appendChild(placeholderRow);
      }
    }

    // Apply pinned column styles after headers are created
    this.updatePinnedColumnStyles();

    // FLIP animation: if we have saved positions from a pin/unpin, animate columns
    if (this.savedColumnPositions) {
      const firstPositions = this.savedColumnPositions;
      this.savedColumnPositions = null;

      requestAnimationFrame(() => {
        if (this.destroyed) return;

        for (const header of this.columnHeaders) {
          const col = header.getColumn().name;
          const first = firstPositions.get(col);
          if (!first) continue;

          const last = header.getElement().getBoundingClientRect();
          const deltaX = first.left - last.left;
          if (Math.abs(deltaX) < 1) continue;

          const el = header.getElement();
          // Invert: snap to old position
          el.style.transform = `translateX(${deltaX}px)`;
          // Play: animate to new position in next frame
          requestAnimationFrame(() => {
            el.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)';
            el.style.transform = '';
            el.addEventListener('transitionend', function handler() {
              el.style.transition = '';
              el.removeEventListener('transitionend', handler);
            });
          });
        }
      });
    }

    // Highlight newly restored columns
    if (prevVisible.size > 0) {
      const prefix = this.resolvedOptions.classPrefix;
      for (const header of this.columnHeaders) {
        const col = header.getColumn().name;
        if (!prevVisible.has(col)) {
          const el = header.getElement();
          el.classList.add(`${prefix}-col-header--restored`);
          el.addEventListener('animationend', function handler() {
            el.classList.remove(`${prefix}-col-header--restored`);
            el.removeEventListener('animationend', handler);
          });
        }
      }
    }
    this.previousVisibleOrder = visibleColumns;

    // Put the sideways position back now: a body built anew empties the body
    // scroller, which clamps it to 0 as soon as anything reads layout, and
    // the new body has its full size again by here.
    this.columnWindow.restorePosition(savedLeft);

    // The cursor's column may be gone, or its header rebuilt or given a new
    // id. Re-point it (to the column in its place if its column disappeared)
    // before anything reads aria-activedescendant. After the scroll restore:
    // where the cursor goes can depend on what is in view.
    this.reconcileCursorColumn(visibleColumns, previousOrder);
    this.syncActiveDescendant();
    this.updateHeaderCursorStyles();

    requestAnimationFrame(() => {
      if (!this.destroyed) {
        // Restore focus only when this render is what destroyed it: the element
        // focus was on is gone from the table AND focus fell to nothing (body,
        // or null under a shadow root). Anything else — most importantly a Tab
        // that landed outside the table between the render and this frame —
        // is the user's own move and must be left alone; yanking focus back is
        // no better than trapping it. Guarded on `gridSemanticsActive` because
        // `.dt-grid` only carries `tabindex` while it does, so `.focus()` on an
        // unloaded shell is a silent no-op that would leave focus on <body>.
        const activeNow = this.activeElementInRoot();
        const focusFellAway = activeNow === null || activeNow === this.element.ownerDocument.body;
        if (
          focusedInTable &&
          this.gridSemanticsActive &&
          !this.element.contains(focusedInTable) &&
          focusFellAway
        ) {
          this.gridElement.focus({ preventScroll: true });
        }
      }
    });
  }

  /**
   * Keep the cursor on a column that still exists. Hiding or removing the
   * cursor's column would otherwise leave `aria-activedescendant` pointing at
   * a destroyed header and the header ring painted on nothing.
   *
   * The cursor goes to the column in the lost one's place (see
   * {@link columnInPlaceOf}). It used to go to the first column, which sent a
   * keyboard user who hid a column far to the right back to the start of the
   * table, with the view still where it was.
   */
  private reconcileCursorColumn(
    visibleColumns: readonly string[],
    previousOrder: readonly string[],
  ): void {
    const focused = this.state.focusedCell.get();
    if (!focused || visibleColumns.includes(focused.column)) return;
    if (visibleColumns.length === 0) {
      this.actions?.clearFocusedCell();
      return;
    }
    this.actions?.setFocusedCell({
      row: focused.row,
      column: this.columnInPlaceOf(focused.column, previousOrder, visibleColumns),
    });
  }

  /**
   * The column now shown where `lost` was, in `previous`, the last render's
   * visible order:
   *
   * - a column the last render did not have, standing at the lost one's
   *   index: the same column renamed, or its replacement;
   * - for a pinned column, another pinned one after it, else before it; with
   *   none left, the first column at the left of the view. The pinned block
   *   is always in view, and the column after it in order need not be;
   * - otherwise the first column still shown after it, else the last before
   *   it;
   * - the first column, when `lost` was not shown at all.
   */
  private columnInPlaceOf(
    lost: string,
    previous: readonly string[],
    shown: readonly string[],
  ): string {
    const at = previous.indexOf(lost);
    if (at < 0) return shown[0]!;
    const inPlace = shown[at];
    if (inPlace !== undefined && !previous.includes(inPlace)) return inPlace;

    const visible = new Set(shown);
    const nearest = (keep: (column: string) => boolean): string | undefined => {
      for (let i = at + 1; i < previous.length; i++) {
        if (visible.has(previous[i]!) && keep(previous[i]!)) return previous[i]!;
      }
      for (let i = at - 1; i >= 0; i--) {
        if (visible.has(previous[i]!) && keep(previous[i]!)) return previous[i]!;
      }
      return undefined;
    };

    // `hideColumn` leaves a hidden column in `pinnedColumns`.
    const pinned = new Set(this.state.pinnedColumns.get());
    if (pinned.has(lost)) {
      const column = nearest((c) => pinned.has(c)) ?? this.columnWindow.firstUnpinnedColumnInView();
      if (column) return column;
    }
    return nearest(() => true) ?? shown[0]!;
  }

  /**
   * Paint the cursor ring on the column header the cursor sits on, mirroring
   * `.dt-cell--focused` in the body. Body-cell painting stays in TableBody,
   * which owns the recycled row elements.
   */
  private updateHeaderCursorStyles(): void {
    const focused = this.state.focusedCell.get();
    const cursorColumn = focused && focused.row === HEADER_ROW_INDEX ? focused.column : null;
    const focusClass = `${this.resolvedOptions.classPrefix}-col-header--focused`;
    for (const header of this.columnHeaders) {
      header.getElement().classList.toggle(focusClass, header.getColumn().name === cursorColumn);
    }
  }

  /**
   * An `onOpenChange` for a panel anchored on a header button: hold the
   * column the panel is open for, and let it go when it closes. Closing gives
   * focus back to the button that opened the panel, which has to be there.
   */
  private holdWhileOpen(): (column: string | null) => void {
    let release: (() => void) | null = null;
    return (column) => {
      release?.();
      release = column === null ? null : this.columnWindow.hold(column);
    };
  }

  /**
   * Make way for `panel`, one panel at a time: close every other panel and
   * modal, and drop what was waiting to open, an inspector F2 asked for on
   * a row still loading and a panel whose chunk is still loading. Every
   * opener calls it first. Returns the opener's request: one whose chunk
   * has to load first opens only if it is still the request asked for
   * last.
   */
  private makeWayFor(
    panel: PanelName,
    inspect?: Pick<PanelRequest, 'cell' | 'focusInTable'>,
  ): PanelRequest {
    this.pendingInspect = null;
    const request: PanelRequest = { panel, ...inspect };
    this.panelRequest = request;
    const panels: [PanelName, { close(): void } | null][] = [
      ['filterPanel', this.filterPanel],
      ['derivedEditPanel', this.derivedEditPanel],
      ['derivedModal', this.derivedModal],
      ['sqlFilterModal', this.sqlFilterModal],
      ['presetPanel', this.presetPanel],
      ['valueInspector', this.valueInspector],
      ['extractPanel', this.extractPanel],
    ];
    for (const [name, other] of panels) if (name !== panel) other?.close();
    return request;
  }

  /**
   * A panel's chunk did not download: say so in the live region, and hand
   * the error to the `onError` option, which `createDataTable` emits as the
   * table's `error` event. F2 or the click asked for the panel and nothing
   * else would tell of it.
   */
  private panelLoadFailed(panel: PanelName, cause: unknown): void {
    this.announce(this.messages.values.panelLoadFailed);
    this.resolvedOptions.onError?.(
      new ConfigurationError(
        `The ${panel} chunk did not load: ${cause instanceof Error ? cause.message : String(cause)}`,
        { code: 'CHUNK_LOAD_FAILED', cause, details: { panel } },
      ),
    );
  }

  /**
   * Load the chunk of the panel `request` asked for. `null` when the panel
   * must not open: the table is gone, another panel was asked for while the
   * chunk loaded, or it did not load, which is said and reported (see
   * {@link panelLoadFailed}) unless the user had already gone on.
   *
   * A load that failed (the network, a CSP, a deploy that removed the chunk)
   * is not kept, so the next open asks for the chunk again. That fetches it
   * again only where the browser lets it: Chrome keeps a failed module fetch
   * for the life of the page, and answers every later import of it with the
   * same error until a reload.
   */
  private async loadPanel<T>(request: PanelRequest, load: () => Promise<T>): Promise<T | null> {
    let loaded: T | null = null;
    let failure: { cause: unknown } | null = null;
    try {
      loaded = await load();
    } catch (cause) {
      failure = { cause };
    }
    if (this.destroyed || this.panelRequest !== request) return null;
    this.panelRequest = null;
    if (failure) this.panelLoadFailed(request.panel, failure.cause);
    return loaded;
  }

  /**
   * Handle filter button click from a column header.
   * Creates the FilterPanel lazily and toggles it for the clicked column.
   */
  private handleFilterClick(column: string, anchorElement: HTMLElement): void {
    if (!this.actions) return;
    this.makeWayFor('filterPanel');

    // Create panel lazily on first click
    if (!this.filterPanel) {
      this.filterPanel = new FilterPanel(this.state, this.actions, {
        classPrefix: this.resolvedOptions.classPrefix,
        instanceId: this.resolvedOptions.instanceId,
        colorSchemeSource: this.element,
        messages: this.messages,
        onOpenChange: this.holdWhileOpen(),
      });
      this.element.appendChild(this.filterPanel.getElement());
    }

    this.filterPanel.toggle(column, anchorElement);
  }

  /**
   * Handle derived column icon click from a column header.
   * Dynamic-imports + lazily constructs the DerivedColumnEditPanel on first
   * click, then toggles it. The dynamic import keeps `CodeMirrorExpressionEditor`
   * (and its `@codemirror/*` peer deps) out of the consumer's static graph so
   * tables with `derivedColumns: false` ship without the editor chunk.
   * Nothing opens when the column's header has gone while the chunk loaded.
   */
  private async handleDerivedIconClick(
    columnName: string,
    anchorElement: HTMLElement,
  ): Promise<void> {
    if (!this.actions) return;
    const request = this.makeWayFor('derivedEditPanel');

    if (!this.derivedEditPanel) {
      const loaded = await this.loadPanel(
        request,
        () => import('../derived/DerivedColumnEditPanel'),
      );
      if (!loaded || !anchorElement.isConnected) return;
      this.derivedEditPanel = new loaded.DerivedColumnEditPanel(this.state, this.actions, {
        classPrefix: this.resolvedOptions.classPrefix,
        instanceId: this.resolvedOptions.instanceId,
        editorFactory: this.resolvedOptions.editorFactory,
        colorSchemeSource: this.element,
        messages: this.messages,
        onOpenChange: this.holdWhileOpen(),
      });
      this.element.appendChild(this.derivedEditPanel.getElement());
    }

    this.derivedEditPanel.toggle(columnName, anchorElement);
  }

  /**
   * Handle "+" add column button click.
   * Dynamic-imports + opens the DerivedColumnModal for creating a new derived
   * column. Chunk-splits CodeMirror out of the consumer's main bundle.
   */
  private async handleAddColumnClick(): Promise<void> {
    if (!this.actions) return;
    const request = this.makeWayFor('derivedModal');

    if (!this.derivedModal) {
      const loaded = await this.loadPanel(request, () => import('../derived/DerivedColumnModal'));
      if (!loaded) return;
      this.derivedModal = new loaded.DerivedColumnModal(this.state, this.actions, {
        classPrefix: this.resolvedOptions.classPrefix,
        instanceId: this.resolvedOptions.instanceId,
        editorFactory: this.resolvedOptions.editorFactory,
        onCreated: () => this.columnWindow.scrollToEnd(),
        colorSchemeSource: this.element,
        messages: this.messages,
      });
    }

    // Mount in the configured portal target (defaults to <body>). Fixed-
    // position modals need a root that isn't inside a transformed/filtered
    // ancestor so they can cover the viewport without stacking-context surprises.
    this.mountOverPage(this.derivedModal.getElement());
    this.derivedModal.open();
  }

  /**
   * Dynamic-import + lazy-construct the SQL filter modal. Shared by
   * `openSQLFilterModal` (create mode) and `openSQLFilterModalForEdit` so
   * both call sites hit a single chunk boundary. `null` when the modal must
   * not open (see `loadPanel`).
   */
  private async ensureSqlFilterModal(request: PanelRequest): Promise<SQLFilterModal | null> {
    if (!this.actions) return null;
    if (this.sqlFilterModal) {
      this.mountOverPage(this.sqlFilterModal.getElement());
      return this.sqlFilterModal;
    }
    const loaded = await this.loadPanel(request, () => import('../filters/SQLFilterModal'));
    if (!loaded) return null;
    this.sqlFilterModal = new loaded.SQLFilterModal(this.state, this.actions, {
      classPrefix: this.resolvedOptions.classPrefix,
      instanceId: this.resolvedOptions.instanceId,
      editorFactory: this.resolvedOptions.editorFactory,
      colorSchemeSource: this.element,
      messages: this.messages,
    });
    this.mountOverPage(this.sqlFilterModal.getElement());
    return this.sqlFilterModal;
  }

  /**
   * Open the SQL filter modal in create mode.
   */
  private async openSQLFilterModal(): Promise<void> {
    if (!this.actions) return;
    const request = this.makeWayFor('sqlFilterModal');

    const modal = await this.ensureSqlFilterModal(request);
    if (this.destroyed || !modal) return;
    modal.open();
  }

  /**
   * Open the SQL filter modal in edit mode for the given filter id.
   */
  private async openSQLFilterModalForEdit(filterId: string): Promise<void> {
    if (!this.actions) return;
    const request = this.makeWayFor('sqlFilterModal');

    const modal = await this.ensureSqlFilterModal(request);
    if (this.destroyed || !modal) return;
    // Focus goes back to the filter bar's Expression button: updating or
    // removing the filter rebuilds its chip, and a chip label takes no focus.
    const expressionBtn = this.filterBar
      ?.getElement()
      .querySelector<HTMLElement>(`.${this.resolvedOptions.classPrefix}-filter-expression-btn`);
    modal.openForEdit(filterId, expressionBtn ?? undefined);
  }

  /**
   * Handle "Presets" button click from filter bar.
   * Dynamic-imports the FilterPresetPanel on first click (FilterPresetPanel
   * does not pull CodeMirror today, but the lazy boundary stays symmetric
   * with the other modal handlers).
   */
  private async handlePresetsClick(): Promise<void> {
    if (!this.actions || !this.resolvedOptions.presetManager) return;
    const request = this.makeWayFor('presetPanel');

    if (!this.presetPanel) {
      const loaded = await this.loadPanel(request, () => import('../filters/FilterPresetPanel'));
      if (!loaded) return;
      this.presetPanel = new loaded.FilterPresetPanel(
        this.resolvedOptions.presetManager,
        this.state,
        this.actions,
        {
          classPrefix: this.resolvedOptions.classPrefix,
          instanceId: this.resolvedOptions.instanceId,
          colorSchemeSource: this.element,
          messages: this.messages,
          allowRawSQL: this.resolvedOptions.allowRawSQLPresets,
        },
      );
      this.element.appendChild(this.presetPanel.getElement());
    }

    // Find the presets button as anchor for positioning
    const presetsBtn = this.filterBar
      ?.getElement()
      .querySelector(`.${this.resolvedOptions.classPrefix}-filter-presets-btn`) as HTMLElement;

    if (presetsBtn) {
      this.presetPanel.toggle(presetsBtn);
    }
  }

  /**
   * Open the value inspector on a body cell: the whole of a nested (LIST,
   * ARRAY, STRUCT, MAP, UNION, VARIANT) or JSON value as a keyboard tree, in
   * a panel beside the cell. What `F2` on the cursor, a double click and the
   * cell's inspect icon do. Closes the other panels; Escape closes it, and
   * focus goes back to the grid with the cursor where it was.
   *
   * The panel is a lazy chunk: it opens a microtask later, after the cursor
   * keys have scrolled the cell into view, and the first time after the
   * chunk loads. What happens meanwhile is the user going on, and the open
   * waiting for it is dropped: a newer one, another panel opening, the
   * cursor moving off the cell, a new filter, sort, selection or table, and,
   * when focus was in the table, focus leaving it. Called from code, the
   * cursor need not be on the cell, but moving it in the same task drops
   * the open, as it closes the panel once open. A chunk that fails to load
   * is announced and reported through the `onError` option.
   *
   * @param cell - The cell, by row (0-based, in the table as sorted and
   *   filtered) and column name.
   * @returns whether there is a value to inspect there: `false` for a column
   *   that is not nested or JSON, a NULL, a row not loaded or not rendered.
   *   `true` still opens nothing when the open is dropped before the chunk
   *   is there.
   *
   * @example
   * ```typescript
   * container.openValueInspector({ row: 12, column: 'tags' });
   * ```
   */
  openValueInspector(cell: { row: number; column: string }): boolean {
    if (this.destroyed || !this.bridge || !this.actions) return false;
    if (!this.tableBody?.getInspectTarget(cell.row, cell.column)) return false;
    const request = this.makeWayFor('valueInspector', {
      cell: { row: cell.row, column: cell.column },
      focusInTable: this.focusInTable(),
    });
    void this.showValueInspector(request);
    return true;
  }

  /**
   * F2 on a nested or JSON cell whose row is still loading, as after a jump
   * to the end of a large table or a scroll far past the row cache: keep the
   * request, and open the inspector once the row renders with a value there
   * (see {@link openPendingInspect}). Moving the cursor, another panel
   * opening, a filter, a sort or a selection drops it. `false` when there is
   * nothing to wait for: a column that is not nested or JSON, or a NULL.
   */
  private inspectOnceLoaded(cell: { row: number; column: string }): boolean {
    if (this.destroyed || this.tableBody?.inspectState(cell.row, cell.column) !== 'loading') {
      return false;
    }
    this.pendingInspect = { row: cell.row, column: cell.column };
    return true;
  }

  /**
   * After the body renders rows: open the inspector F2 asked for on a row
   * that was loading, once the row is there with a value. Only while the
   * user is still where F2 left them: the cursor on that cell, focus on the
   * grid or in its body, and no panel or dialog open, this table's or any
   * other. A row that turns out to hold NULL drops the request, and so does
   * the row leaving the rows rendered: the user has scrolled elsewhere, and
   * the panel must not open on it whenever it comes back into view.
   */
  private openPendingInspect(): void {
    const pending = this.pendingInspect;
    const body = this.tableBody;
    if (!pending || !body || this.destroyed) return;
    const { start, end } = body.getVisibleRange();
    const rendered = pending.row >= start && pending.row < end;
    const state = rendered ? body.inspectState(pending.row, pending.column) : 'none';
    if (state === 'loading') return;
    this.pendingInspect = null;
    const cursor = this.state.focusedCell.get();
    const active = this.activeElementInRoot();
    if (
      state === 'ready' &&
      cursor?.row === pending.row &&
      cursor.column === pending.column &&
      (active === this.gridElement || (active !== null && this.bodyScroll.contains(active))) &&
      !isAnyModalOpen()
    ) {
      this.openValueInspector(pending);
    }
  }

  /** Whether DOM focus is in the table: its root, or a panel mounted there. */
  private focusInTable(): boolean {
    const active = this.activeElementInRoot();
    return active !== null && this.element.contains(active);
  }

  /**
   * Load the inspector's chunk if need be, then open it on the cell as it is
   * by then: unless the request was dropped meanwhile (see
   * {@link openValueInspector}), or another panel or dialog is open.
   */
  private async showValueInspector(request: PanelRequest): Promise<void> {
    // Kept, unless it failed: every later open is then a microtask away.
    const loaded = await this.loadPanel(
      request,
      () =>
        (this.valueInspectorModule ??= import('./ValueInspector').catch((err: unknown) => {
          this.valueInspectorModule = null;
          throw err;
        })),
    );
    const bridge = this.bridge;
    const cell = request.cell;
    if (!loaded || !bridge || !cell) return;
    if (request.focusInTable && !this.focusInTable()) return;
    if (isAnyModalOpen() && !this.valueInspector?.getIsOpen()) return;
    // Rendered again, scrolled, or sorted while the chunk loaded: read the
    // cell anew, and give up if it holds nothing to inspect now.
    const target = this.tableBody?.getInspectTarget(cell.row, cell.column);
    const column = this.state.schema.get().find((c) => c.name === cell.column);
    const tableName = this.state.tableName.get();
    if (!target || !column || !tableName) return;
    if (!this.valueInspector) {
      const v = this.messages.values;
      this.valueInspector = new loaded.ValueInspector({
        bridge,
        classPrefix: this.resolvedOptions.classPrefix,
        messages: this.messages,
        colorSchemeSource: this.element,
        // Not the cell: a pooled cell can hold another row by the time the
        // panel closes. The grid keeps the cursor.
        returnFocus: this.gridElement,
        onOpenChange: this.extractingPanelOpenChange('valueInspector'),
        instanceId: this.resolvedOptions.instanceId,
        // "Add as column": the column goes in after its source, and the
        // cursor to the same row in it.
        extract:
          this.resolvedOptions.extractColumns !== false
            ? {
                onExtract: (request) =>
                  this.addExtract(
                    {
                      column: request.column,
                      path: request.path,
                      extract: request.extract,
                      jsonLeaf: request.jsonLeaf,
                      row: request.row,
                    },
                    'valueInspector',
                  ),
                labels: {
                  value: v.addAsColumn,
                  length: v.addLengthAsColumn,
                  size: v.addSizeAsColumn,
                  tag: v.addTagAsColumn,
                },
              }
            : undefined,
      });
      this.element.appendChild(this.valueInspector.getElement());
    }
    this.valueInspector.open({
      tableName,
      column,
      rowId: target.rowId,
      row: cell.row,
      anchor: target.cell,
    });
  }

  /**
   * Handle the extract button of a nested or JSON column header: load the
   * extract panel's chunk on the first click, then toggle the panel under
   * the button. Closes the other panels, and they close it, as does one
   * opened while the chunk loads. A chunk that fails to load is announced
   * and reported through the `onError` option.
   */
  private async handleExtractClick(column: string, anchorElement: HTMLElement): Promise<void> {
    if (!this.actions) return;
    const request = this.makeWayFor('extractPanel');

    if (!this.extractPanel) {
      const loaded = await this.loadPanel(
        request,
        () =>
          (this.extractPanelModule ??= import('./ExtractColumnPanel').catch((err: unknown) => {
            this.extractPanelModule = null;
            throw err;
          })),
      );
      // The header can have been rebuilt while the chunk loaded.
      if (!loaded || !anchorElement.isConnected) return;
      this.extractPanel = new loaded.ExtractColumnPanel(this.state, {
        classPrefix: this.resolvedOptions.classPrefix,
        instanceId: this.resolvedOptions.instanceId,
        messages: this.messages,
        colorSchemeSource: this.element,
        onSubmit: (request) => this.addExtract(request, 'extractPanel'),
        onOpenChange: this.extractingPanelOpenChange('extractPanel'),
      });
      this.element.appendChild(this.extractPanel.getElement());
    }

    this.extractPanel.toggle(column, anchorElement);
  }

  /**
   * Add a column that reads one part of a nested or JSON column, as
   * `actions.addNestedFieldColumn(column, path, options)` does, and show it:
   * the cursor goes to the new column, in `row` when given (where the value
   * inspector asked from) or else on its header (where the header's extract
   * panel asked from), the view scrolls to it, its header flashes as any
   * newly shown column's does, and the live region says it was added. Focus
   * still in the table goes to the grid, which carries the cursor.
   *
   * What the extract panel and the value inspector's "add as column" call.
   * The work is here, not in them: the new column re-renders the table,
   * which tears both panels down. A failure leaves them up, and they show
   * its reason; with neither open any more, the live region says it. The
   * same request (column, path, options and name) while one is still
   * running gets that one's promise, and adds no second column. When the
   * panel that asked was closed before the add landed, the live region
   * still says the column was added, but the cursor, the view and focus
   * stay where they are.
   *
   * @param request - The column, the path into it and the options
   *   `addNestedFieldColumn` takes, and the body row (0-based, as sorted and
   *   filtered) for the cursor.
   * @returns what `addNestedFieldColumn` resolves to: the new column's name,
   *   or why there is none.
   *
   * @example
   * ```typescript
   * await container.extractColumn({ column: 'point', path: ['x'] }); // cursor on point_x's header
   * await container.extractColumn({ column: 'tags', path: [], extract: 'length', row: 12 });
   * ```
   */
  extractColumn(
    request: NestedFieldColumnOptions & {
      column: string;
      path: readonly (string | number)[];
      row?: number | undefined;
    },
  ): Promise<{ success: boolean; name?: string; error?: string }> {
    return this.addExtract(request, null);
  }

  /**
   * {@link extractColumn}, for the value inspector, the extract panel, or
   * code (`asker` null). A request for an add still running, the same
   * column, path, options and name, gets that add's promise: one column,
   * however often it is asked for. Once the panel that asked has closed (by
   * the user's doing, not the re-render the new column causes), the add
   * still lands and the live region says so, but the cursor, the view and
   * focus stay where the user has since put them.
   */
  private addExtract(
    request: Parameters<TableContainer['extractColumn']>[0],
    asker: RunningExtract['asker'],
  ): Promise<ExtractResult> {
    const actions = this.actions;
    if (this.destroyed || !actions) {
      return Promise.resolve({ success: false, error: 'TableContainer is destroyed' });
    }
    const { column, path, row, ...options } = request;
    let key = '';
    try {
      key = JSON.stringify([
        column,
        path,
        options.extract ?? 'value',
        options.jsonLeaf ?? null,
        options.name ?? null,
      ]);
    } catch {
      // A step no add takes (a bigint): the action says why, as for any other.
    }
    const running = this.extracts.get(key);
    if (running) {
      // Asked again: whoever asked last is waiting on it now.
      running.asker = asker;
      running.abandoned = false;
      return running.promise;
    }
    const run = async (): Promise<ExtractResult> => {
      let result: ExtractResult;
      try {
        result = await actions.addNestedFieldColumn(column, path, options);
      } catch (err) {
        result = { success: false, error: err instanceof Error ? err.message : String(err) };
      }
      this.extracts.delete(key);
      if (this.destroyed) return result;
      const name = result.name;
      if (!result.success || name === undefined) {
        if (!this.extractPanel?.getIsOpen() && !this.valueInspector?.getIsOpen()) {
          this.announce(this.messages.values.extractFailed(result.error ?? ''));
        }
        return result;
      }
      if (!add.abandoned) this.showExtracted(name, row);
      this.announce(this.messages.values.columnAdded(name));
      return result;
    };
    const add: RunningExtract = { promise: run(), asker, abandoned: false };
    if (key) this.extracts.set(key, add);
    return add.promise;
  }

  /**
   * Put the cursor on a column just added, in `row` or else on its header,
   * bring the column into view, and give focus to the grid.
   */
  private showExtracted(name: string, row: number | undefined): void {
    if (this.state.visibleColumns.get().includes(name)) {
      this.actions?.setFocusedCell({ row: row ?? HEADER_ROW_INDEX, column: name });
      this.columnWindow.revealColumn(name);
    }
    // The add re-rendered the table, which closed the panel that asked and
    // gave focus back to the extract button it opened from (the inspector
    // gives it to the grid). The grid takes it from there, the cursor on the
    // new column; focus the user has since moved anywhere else stays put.
    const active = this.activeElementInRoot();
    if (
      this.gridSemanticsActive &&
      (active === null ||
        active === this.element.ownerDocument.body ||
        (active !== this.gridElement && this.gridElement.contains(active)))
    ) {
      this.gridElement.focus({ preventScroll: true });
    }
  }

  /**
   * The `onOpenChange` of a panel that adds columns: hold its column while
   * it is open (see {@link holdWhileOpen}), and once the user closes it, by
   * a button, Escape, a press outside, another panel or the cursor moving
   * on, let go of the adds it asked for: they land without moving the
   * cursor, the view or focus. Not when the table closes it (see
   * {@link closeForTable}): the add that re-renders the table, renaming the
   * relation to its VIEW, is the one the panel waits on.
   */
  private extractingPanelOpenChange(
    asker: 'valueInspector' | 'extractPanel',
  ): (column: string | null) => void {
    const hold = this.holdWhileOpen();
    return (column) => {
      hold(column);
      if (column !== null || this.closingForTable) return;
      for (const add of this.extracts.values()) if (add.asker === asker) add.abandoned = true;
    };
  }

  /** Run `close`, which closes panels for the table's own reasons rather than the user's. */
  private closeForTable(close: () => void): void {
    this.closingForTable = true;
    try {
      close();
    } finally {
      this.closingForTable = false;
    }
  }

  // =========================================
  // Annotation navigation
  // =========================================

  /**
   * `F8` and its siblings: start a navigation when there are annotations to
   * go to, and say whether the key was taken. There are when the store
   * holds a row or cell annotation (a column annotation singles out no row)
   * and the severity filter shows a severity, which the keys go to; else
   * the key is the page's, and nothing is said. A navigation dropped for a
   * newer one, a cursor move or a view change is the user's doing; any
   * other failure goes to the `onError` option.
   */
  private navigateAnnotations(direction: 'next' | 'previous'): boolean {
    const actions = this.actions;
    const store = this.resolvedOptions.annotations;
    if (!actions || !store || !this.state.tableName.get()) return false;
    if (store.countOfScope('row') + store.countOfScope('cell') === 0) return false;
    const shown = store.getSeverityFilter();
    if (!shown.error && !shown.warning && !shown.info) return false;
    (direction === 'next' ? actions.nextAnnotation() : actions.previousAnnotation()).catch(
      (error: unknown) => {
        if (this.destroyed) return;
        if (error instanceof DataTableError) {
          if (error.code !== 'QUERY_ABORTED') this.resolvedOptions.onError?.(error);
          return;
        }
        // An error the library did not raise, as from a bridge of the app's
        // own: reported as a query that failed, with it as the cause.
        this.resolvedOptions.onError?.(
          new QueryError(error instanceof Error ? error.message : String(error), {
            code: 'QUERY_RUNTIME',
            cause: error,
          }),
        );
      },
    );
    return true;
  }

  /**
   * The table's annotation navigator: its chunk loaded, and the navigator
   * built, on first use, by a navigation or by the annotated view looking
   * for the cursor's row, and the navigator itself from then on. A chunk
   * that did not load is asked for again the next time, as the panels' are.
   */
  private loadAnnotationNavigator(): AnnotationNavigator | Promise<AnnotationNavigator> {
    if (this.annotationNavigator) return this.annotationNavigator;
    const loading = import('../annotations/AnnotationNavigator').then(
      ({ AnnotationNavigator }) => {
        const { actions, bridge } = this;
        if (this.destroyed || !actions || !bridge) {
          throw new QueryError('The table is destroyed', { code: 'NO_TABLE' });
        }
        const store = this.resolvedOptions.annotations ?? null;
        return (this.annotationNavigator = new AnnotationNavigator({
          state: this.state,
          actions,
          bridge,
          store,
          source: this.annotatedRowsSource ?? NO_ANNOTATED_ROWS,
          messages: this.messages,
          getTableBody: () => this.tableBody,
          whenFilterCycleSettled: (signal) => this.whenFilterCycleSettled(signal),
          whenAnnotatedViewSettled: () => this.whenAnnotatedViewSettled(),
          viewVersion: () => this.annotatedViewVersion,
          cursorGap: () => {
            const gap = this.cursorGapAt(this.state.focusedCell.get());
            return gap && { rowId: gap.rowId, pos: gap.pos };
          },
          isFollowingRow: () => this.followingRow,
          revealColumn: (column) => void this.columnWindow.revealColumn(column),
          closeOverlays: () => {
            this.resolvedOptions.annotationPopover?.hide();
            this.pendingInspect = null;
            if (this.panelRequest?.panel === 'valueInspector') this.panelRequest = null;
            this.valueInspector?.close();
          },
          announce: (message) => this.announce(message),
        }));
      },
      (cause: unknown) => {
        throw new ConfigurationError(
          `The annotationNavigator chunk did not load: ${cause instanceof Error ? cause.message : String(cause)}`,
          { code: 'CHUNK_LOAD_FAILED', cause, details: { panel: 'annotationNavigator' } },
        );
      },
    );
    this.annotationNavigator = loading;
    loading.catch(() => {
      if (this.annotationNavigator === loading) this.annotationNavigator = null;
    });
    return loading;
  }

  /**
   * Say that the filter cycle of `filters` has settled: their row count is
   * in `state.filteredRows`, and the grid's scroll range follows it.
   * `createDataTable` calls it from its crossfilter coordinator. Navigation
   * waits for the filters in state to settle before it scrolls; a container
   * nobody calls this on does not wait.
   *
   * With `failure`, the count failed: there is no count, the grid has no rows
   * to show, and says why until the filters change or are counted again.
   *
   * @internal
   */
  filterCycleSettled(filters: readonly Filter[], failure: unknown = null): void {
    this.settledFilters = filters;
    this.countFailure = filters === this.state.filters.get() ? failure : null;
    this.scheduleFailureNotice();
    if (filters !== this.state.filters.get()) return;
    for (const resolve of this.filterCycleWaiters.splice(0)) resolve();
  }

  /**
   * Resolves once the filters in state have settled; see
   * {@link filterCycleSettled}. A wait `signal` aborts is dropped: its
   * navigation has stopped waiting.
   */
  private whenFilterCycleSettled(signal?: AbortSignal): Promise<void> {
    const settled = this.settledFilters;
    if (settled === null || settled === this.state.filters.get()) return Promise.resolve();
    return new Promise((resolve) => {
      const drop = (): void => {
        const index = this.filterCycleWaiters.indexOf(waiter);
        if (index !== -1) this.filterCycleWaiters.splice(index, 1);
      };
      const waiter = (): void => {
        signal?.removeEventListener('abort', drop);
        resolve();
      };
      signal?.addEventListener('abort', drop, { once: true });
      this.filterCycleWaiters.push(waiter);
    });
  }

  /**
   * Where fixed-position modals owned by this table mount. Returns the
   * `portalTarget` option if supplied, otherwise the page's modal `<dialog>`
   * around the table if there is one now, otherwise `document.body`. Exposed
   * as the single source of truth so higher-level wiring can honour the same
   * choice without re-implementing the fallback.
   */
  public getPortalTarget(): HTMLElement {
    return this.resolvedOptions.portalTarget ?? portalTargetFor(this.element);
  }

  /**
   * Mount a modal's element in {@link TableContainer.getPortalTarget}, before
   * each opening. `createDataTable()` mounts its export dialog with it too.
   *
   * @internal
   */
  mountOverPage(modal: HTMLElement): void {
    mountOver(this.element, modal, this.resolvedOptions.portalTarget);
  }

  /**
   * Resolves once the surviving `TableBody` has painted the rows in view:
   * its first fetch, and the refetch a restored session's sort or filters
   * cause.
   *
   * Used by `loadDataImpl` so `await createDataTable({ source })` and
   * `await table.loadData(source)` only resolve after the first row
   * fetch lands — closing the contract gap where consumers could call
   * `addFilter` synchronously and race the unfiltered initial SELECT.
   *
   * Resolves (never rejects) on every path: success, body-init error
   * (swallowed at the assignment site), `destroy()` mid-init, and the
   * no-fetch paths (zero rows, empty `visibleColumns`).
   */
  async whenBodyReady(): Promise<void> {
    // The body built for the load may be kept through the load's later
    // writes: a restored session sorts or filters it, and it fetches its rows
    // again. Wait for that too, and for any body built meanwhile.
    let body: TableBody | null;
    let init: Promise<void>;
    do {
      body = this.tableBody;
      init = this.currentBodyInit;
      await init;
      await body?.whenFetched();
    } while (!this.destroyed && (body !== this.tableBody || init !== this.currentBodyInit));
  }

  /**
   * Get the root element
   */
  getElement(): HTMLElement {
    return this.element;
  }

  /**
   * The outermost element the table put in its container: the one around
   * `getElement()` and the "+" button, where that button is shown.
   *
   * @internal
   */
  getOuterElement(): HTMLElement {
    return this.wrapperElement ?? this.element;
  }

  /**
   * Get the ARIA grid element — the keyboard cursor's tab stop.
   *
   * This is what `container.querySelector('[role="grid"]')` resolves to and
   * what to call `.focus()` on to put the keyboard cursor into the table. It
   * only carries `role="grid"` / `tabindex="0"` once a schema and table name
   * exist; before that it is an inert shell.
   *
   * @example
   * ```typescript
   * table.getContainer().getGridElement().focus();
   * ```
   */
  getGridElement(): HTMLElement {
    return this.gridElement;
  }

  /**
   * Get the header row element
   */
  getHeaderRow(): HTMLElement {
    return this.headerRow;
  }

  /**
   * Get the body container element
   */
  getBodyContainer(): HTMLElement {
    return this.bodyContainer;
  }

  /**
   * Get the scroll container element (body scroll)
   *
   * This is the container that handles both horizontal and vertical scrolling for the body.
   */
  getScrollContainer(): HTMLElement {
    return this.bodyScroll;
  }

  /**
   * Get the header scroll element
   *
   * This is the container that handles horizontal scrolling for the header.
   * It should be synced with the body scroll.
   */
  getHeaderScroll(): HTMLElement {
    return this.headerScroll;
  }

  /**
   * Get current container dimensions
   */
  getDimensions(): { width: number; height: number } {
    return { ...this.currentDimensions };
  }

  /**
   * Get the resolved options
   */
  getOptions(): Required<TableContainerOptions> {
    return { ...this.resolvedOptions };
  }

  /**
   * The instance identifier actually mixed into this table's element IDs.
   *
   * Not the `instanceId` a caller passed in: `resolveInstanceId` always
   * appends a random suffix, so two tables handed the same value still mint
   * disjoint cell ids. Anything that builds an ID referencing this table —
   * the export dialog's `aria-labelledby`, a consumer's own test selector —
   * has to read the resolved value from here rather than assume the input.
   *
   * @example
   * ```typescript
   * const cellId = `dt-${container.getInstanceId()}-cell-0-1`;
   * ```
   */
  getInstanceId(): string {
    return this.resolvedOptions.instanceId;
  }

  /**
   * Check if the container has been destroyed
   */
  isDestroyed(): boolean {
    return this.destroyed;
  }

  /**
   * Get the table body instance
   */
  getTableBody(): TableBody | null {
    return this.tableBody;
  }

  /**
   * The controller that makes every sideways scroll of the table and
   * publishes the columns to mount.
   *
   * @internal
   */
  getColumnWindow(): ColumnWindowController {
    return this.columnWindow;
  }

  /**
   * The DuckDB table of the annotated rows, for what reads it: the
   * annotated filter and annotation navigation. Its `ensureFresh` loads the
   * table's chunk first, the first time. `null` without an annotation store,
   * actions and a bridge.
   *
   * @internal
   */
  getAnnotatedRows(): AnnotatedRowsSource | null {
    return this.annotatedRowsSource;
  }

  /**
   * Get all column header instances, one per visible column, in order.
   * Useful for accessing visualization containers in each header.
   *
   * Every header has its stats and chart slots, but only the columns near the
   * view have their pin, hide, filter and sort buttons and their drag and
   * resize handles. The others are shells, whose `getControls()` holds at
   * most a derived column's f(x) icon and a column name with a tooltip.
   */
  getColumnHeaders(): ColumnHeader[] {
    return [...this.columnHeaders];
  }

  /**
   * Get the filter bar instance
   */
  getFilterBar(): FilterBar | null {
    return this.filterBar;
  }

  /**
   * Get the filter panel instance
   */
  getFilterPanel(): FilterPanel | null {
    return this.filterPanel;
  }

  /**
   * Destroy the table container and clean up resources
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    // First, so no annotation change reaches a part being torn down
    this.annotationOverlay?.destroy();

    // Stop syncing the annotated rows, and let nothing wait for them: the
    // gate held for their chunk goes with the subscriptions below. The
    // queries for where the cursor's row is now, and for which row it is on,
    // are aborted.
    this.annotatedRows?.destroy();
    this.annotatedRows = null;
    this.annotatedRefresh?.controller.abort();
    this.annotatedRefresh = null;
    this.cursorRowQuery?.abort();
    if (this.annotatedRowsSource) {
      this.actions?.setAnnotatedRowsSource(null);
      this.annotatedRowsSource = null;
    }

    // Destroy all column headers
    this.destroyColumnHeaders();

    // Destroy table body
    if (this.tableBody) {
      this.tableBody.destroy();
      this.tableBody = null;
    }

    // Destroy filter bar
    if (this.filterBar) {
      this.filterBar.destroy();
      this.filterBar = null;
    }

    // Destroy filter panel
    if (this.filterPanel) {
      this.filterPanel.destroy();
      this.filterPanel = null;
    }

    // Destroy preset panel
    if (this.presetPanel) {
      this.presetPanel.destroy();
      this.presetPanel = null;
    }

    // Destroy derived column edit panel
    if (this.derivedEditPanel) {
      this.derivedEditPanel.destroy();
      this.derivedEditPanel = null;
    }

    // Destroy the value inspector, which aborts its read
    if (this.valueInspector) {
      this.valueInspector.destroy();
      this.valueInspector = null;
    }

    // Destroy the extract panel
    if (this.extractPanel) {
      this.extractPanel.destroy();
      this.extractPanel = null;
    }

    // Destroy add column button
    if (this.addColumnButton) {
      this.addColumnButton.destroy();
      this.addColumnButton = null;
    }

    // Destroy derived column modal
    if (this.derivedModal) {
      this.derivedModal.destroy();
      this.derivedModal = null;
    }

    // Destroy SQL filter modal
    if (this.sqlFilterModal) {
      this.sqlFilterModal.destroy();
      this.sqlFilterModal = null;
    }

    // Destroy hidden columns gutter
    if (this.hiddenColumnsGutter) {
      this.hiddenColumnsGutter.destroy();
      this.hiddenColumnsGutter = null;
    }

    // Destroy column reorder handler
    if (this.columnReorder) {
      this.columnReorder.destroy();
      this.columnReorder = null;
    }

    // Remove pinned demarcation overlay
    if (this.pinnedDemarcation) {
      this.pinnedDemarcation.remove();
      this.pinnedDemarcation = null;
    }

    // Disconnect resize observer
    this.resizeObserver.disconnect();

    // Clear resize callbacks
    this.resizeCallbacks.clear();

    // Tear down keyboard navigator
    if (this.keyboardNavigator) {
      this.keyboardNavigator.destroy();
      this.keyboardNavigator = null;
    }

    // Abort a navigation running, and leave the actions none to run
    const navigator = this.annotationNavigator;
    this.annotationNavigator = null;
    if (navigator instanceof Promise) {
      void navigator.then(
        (built) => built.destroy(),
        () => undefined,
      );
    } else {
      navigator?.destroy();
    }
    this.filterCycleWaiters = [];
    if (this.actions && this.bridge) this.actions.setAnnotationNavigation(null);

    // Stop syncing and scrolling the header and body
    this.columnWindow.destroy();

    // Unsubscribe from all state subscriptions
    for (const unsub of this.unsubscribes) {
      unsub();
    }
    this.unsubscribes = [];

    // Remove element from DOM (wrapper or root)
    const topEl = this.getOuterElement();
    if (topEl.parentNode) {
      topEl.parentNode.removeChild(topEl);
    }
  }
}
