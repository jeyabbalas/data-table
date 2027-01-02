/**
 * PanelManager - the one owner of the rules for the panels and dialogs a
 * table opens: which one is open, what closes it, and that focus can go back
 * to where it came from.
 *
 * `TableContainer` has an opener for each, which says what the panel is built
 * with and what it is opened on. What holds for all of them is here, and so
 * for the next one too:
 *
 * - One is open at a time. An opener starts with {@link PanelManager.makeWayFor},
 *   which closes the others and drops what was waiting to open.
 * - A panel whose chunk has to load first opens only if nothing else was
 *   asked for meanwhile (see {@link PanelManager.load}).
 * - A render destroys the panels in the table, as what they stand at, a
 *   header's button or a cell, may be gone with it; the next opening builds
 *   them anew. The dialogs over the page outlive it: a new schema closes
 *   them, and they are kept for the next time.
 * - Focus goes back to what opened the panel, which `ModalHost` sees to. For
 *   a header's button that takes its column staying mounted meanwhile (see
 *   {@link PanelManager.holdWhileOpen}).
 * - The value inspector shows one cell of the view. It closes, and an opening
 *   still waiting is dropped, when the view changes or the cursor goes
 *   elsewhere (see {@link PanelManager.subscribeToState}).
 */
import type { TableState } from '../core/State';
import type { DerivedColumnEditPanel } from '../derived/DerivedColumnEditPanel';
import type { DerivedColumnModal } from '../derived/DerivedColumnModal';
import type { FilterPanel } from '../filters/FilterPanel';
import type { FilterPresetPanel } from '../filters/FilterPresetPanel';
import type { SQLFilterModal } from '../filters/SQLFilterModal';
import type { ExtractColumnPanel } from './ExtractColumnPanel';
import type { ValueInspector } from './ValueInspector';

/** A cell of the grid: a row's position in the view, and a column. */
export type GridCell = { readonly row: number; readonly column: string };

/** The panels and dialogs, by the name a `CHUNK_LOAD_FAILED` error gives in `details.panel`. */
export interface TablePanels {
  filterPanel: FilterPanel;
  derivedEditPanel: DerivedColumnEditPanel;
  derivedModal: DerivedColumnModal;
  sqlFilterModal: SQLFilterModal;
  presetPanel: FilterPresetPanel;
  valueInspector: ValueInspector;
  extractPanel: ExtractColumnPanel;
}

export type PanelName = keyof TablePanels;

/**
 * Where each is mounted, which says how long it lives: in the table, until
 * the next render, or over the page, for as long as the table.
 */
const PLACES: Readonly<Record<PanelName, 'table' | 'page'>> = {
  filterPanel: 'table',
  derivedEditPanel: 'table',
  derivedModal: 'page',
  sqlFilterModal: 'page',
  presetPanel: 'table',
  valueInspector: 'table',
  extractPanel: 'table',
};
const NAMES = Object.keys(PLACES) as PanelName[];

/**
 * The panel asked for last (see {@link PanelManager.makeWayFor}). A panel
 * whose chunk is still loading opens only while its request is still this one.
 */
export interface PanelRequest {
  readonly panel: PanelName;
  /**
   * The value inspector's: the cell asked for, which follows its row through
   * an in-place refresh of the annotated rows.
   */
  cell?: GridCell | undefined;
  /** The value inspector's: whether focus was in the table when it was asked for. */
  readonly focusInTable?: boolean | undefined;
}

export interface PanelManagerOptions {
  readonly state: TableState;
  /** `.dt-root`, which the panels in the table are mounted in. */
  readonly rootElement: HTMLElement;
  /** Keep a column's header mounted until the function returned is called. */
  readonly holdColumn: (column: string) => () => void;
  /**
   * Whether the table itself is moving the cursor, with the row it is on.
   * {@link PanelManager.followRow} then says where the row went.
   */
  readonly isFollowingRow: () => boolean;
  /** The chunk of a panel the user is waiting for did not load. */
  readonly onLoadFailed: (panel: PanelName, cause: unknown) => void;
}

export class PanelManager {
  /**
   * A cell F2 asked to inspect while its row was loading: the inspector
   * opens on it once the row renders (see `TableContainer.openPendingInspect`),
   * unless the user has gone elsewhere.
   */
  pendingInspect: GridCell | null = null;

  /** The panels built, open or closed. */
  private readonly panels: { [Name in PanelName]?: TablePanels[Name] } = {};
  /**
   * The panel asked for last, while it may still be waiting on its chunk. A
   * newer request replaces it; the cursor leaving the inspector's cell, and a
   * new filter, sort, selection or table, drop the inspector's.
   */
  private request: PanelRequest | null = null;
  /**
   * Set while the table itself closes the panels, not the user: a render
   * destroying them, or the relation changing under them, as adding a derived
   * column renames it to its VIEW.
   */
  private closingForTable = false;
  private destroyed = false;
  private unsubscribes: (() => void)[] = [];

  constructor(private readonly options: PanelManagerOptions) {}

  /** The panel as it is, open or closed, or `null` while it is not built. */
  get<Name extends PanelName>(name: Name): TablePanels[Name] | null {
    return this.panels[name] ?? null;
  }

  /**
   * Take charge of a panel just built, and mount it if its place is in the
   * table. A dialog is mounted at each opening instead, by its opener, as the
   * page may have moved the table since the last one.
   */
  add<Name extends PanelName>(name: Name, panel: TablePanels[Name]): TablePanels[Name] {
    this.panels[name] = panel;
    if (PLACES[name] === 'table') this.options.rootElement.appendChild(panel.getElement());
    return panel;
  }

  // =========================================
  // Opening
  // =========================================

  /**
   * Make way for `panel`, one panel at a time: close every other panel and
   * dialog, and drop what was waiting to open, an inspector F2 asked for on
   * a row still loading and a panel whose chunk is still loading. Every
   * opener calls it first. Returns the opener's request: one whose chunk has
   * to load first opens only if it is still the request asked for last.
   */
  makeWayFor(
    panel: PanelName,
    inspect?: Pick<PanelRequest, 'cell' | 'focusInTable'>,
  ): PanelRequest {
    this.pendingInspect = null;
    const request: PanelRequest = { panel, ...inspect };
    this.request = request;
    for (const name of NAMES) if (name !== panel) this.panels[name]?.close();
    return request;
  }

  /**
   * Load the chunk of the panel `request` asked for. `null` when the panel
   * must not open: the table is gone, another panel was asked for while the
   * chunk loaded, or it did not load, which `onLoadFailed` hears of unless
   * the user had already gone on.
   *
   * A load that failed (the network, a CSP, a deploy that removed the chunk)
   * is not kept, so the next open asks for the chunk again. That fetches it
   * again only where the browser lets it: Chrome keeps a failed module fetch
   * for the life of the page, and answers every later import of it with the
   * same error until a reload.
   */
  async load<T>(request: PanelRequest, load: () => Promise<T>): Promise<T | null> {
    let loaded: T | null = null;
    let failure: { cause: unknown } | null = null;
    try {
      loaded = await load();
    } catch (cause) {
      failure = { cause };
    }
    if (this.destroyed || this.request !== request) return null;
    this.request = null;
    if (failure) this.options.onLoadFailed(request.panel, failure.cause);
    return loaded;
  }

  /**
   * An `onOpenChange` for a panel anchored on a header's button or a cell:
   * hold the column the panel is open for, and let it go when it closes.
   * Closing gives focus back to the button that opened the panel, which has
   * to be there.
   *
   * @param onUserClose - Called after the user closed the panel, by a button,
   *   Escape, a press outside, another panel or the cursor moving on; not
   *   after the table did, for a render or a new relation.
   */
  holdWhileOpen(onUserClose?: () => void): (column: string | null) => void {
    let release: (() => void) | null = null;
    return (column) => {
      release?.();
      release = column === null ? null : this.options.holdColumn(column);
      if (column === null && !this.closingForTable) onUserClose?.();
    };
  }

  // =========================================
  // Closing
  // =========================================

  /**
   * Close the value inspector when the view or the cursor moves on. It shows
   * one value of one row, titled with the row's position. A new filter, sort
   * or relation moves or replaces that row, and the cursor or the selection
   * moving elsewhere is the user going on to another cell (a press on the
   * inspected cell itself is not an outside click, so this is what closes the
   * panel for a click on it). Each also drops an open still waiting: the
   * chunk loading, or F2's row.
   *
   * Not done by the constructor: subscribers are called in the order they
   * came, and these come after the table's own.
   */
  subscribeToState(): void {
    const { state, isFollowingRow } = this.options;
    const close = (): void => this.closeInspector();
    this.unsubscribes.push(
      state.filters.subscribe(close),
      state.sortColumns.subscribe(close),
      state.tableName.subscribe(() => this.closeForTable(close)),
      state.selectedRows.subscribe(close),
      state.focusedCell.subscribe((cell) => {
        // The table's own move, following the cursor's row through an
        // in-place refresh: what waits on the cell, or shows it, follows the
        // row too (see followRow).
        if (isFollowingRow()) return;
        const elsewhere = (at: GridCell): boolean =>
          cell?.row !== at.row || cell.column !== at.column;
        if (this.pendingInspect && elsewhere(this.pendingInspect)) this.pendingInspect = null;
        const asked = this.request?.cell;
        if (asked && elsewhere(asked)) this.request = null;
        const shown = this.panels.valueInspector?.getShown();
        if (shown && elsewhere(shown)) this.closeInspector();
      }),
    );
  }

  /** Close the value inspector, and drop an open of it still waiting. */
  closeInspector(): void {
    this.pendingInspect = null;
    if (this.request?.panel === 'valueInspector') this.request = null;
    if (!this.destroyed) this.panels.valueInspector?.close();
  }

  /**
   * The row at the cell `from` is at position `to` of the view now, or has
   * left it (`null`), by an in-place refresh of the annotated rows. What
   * waits on that cell, or shows it, follows the row: an open of the value
   * inspector asked for there, and the inspector itself. With the row gone
   * the open is dropped, and the inspector stays on the value it shows.
   */
  followRow(from: GridCell, to: number | null): void {
    const at = (cell: GridCell | null | undefined): boolean =>
      cell != null && cell.row === from.row && cell.column === from.column;
    if (at(this.pendingInspect)) {
      this.pendingInspect = to === null ? null : { row: to, column: from.column };
    }
    const request = this.request;
    if (request?.panel === 'valueInspector' && at(request.cell)) {
      if (to === null) this.request = null;
      else request.cell = { row: to, column: from.column };
    }
    const inspector = this.panels.valueInspector;
    if (to !== null && inspector?.getShown()?.row === from.row) inspector.moveTo(to);
  }

  /** Close the dialogs over the page, for a new schema: a render does not reach them. */
  closeDialogs(): void {
    for (const name of NAMES) if (PLACES[name] === 'page') this.panels[name]?.close();
  }

  /**
   * Destroy the panels in the table, for a render; the next opening builds
   * them anew. Focus goes back to what opened the one that was open.
   */
  destroyInTable(): void {
    this.closeForTable(() => {
      for (const name of NAMES) if (PLACES[name] === 'table') this.destroyPanel(name);
    });
    this.pendingInspect = null;
  }

  /** Destroy every panel and dialog, with the table. A chunk still loading opens nothing. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const name of NAMES) this.destroyPanel(name);
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes = [];
  }

  private destroyPanel(name: PanelName): void {
    this.panels[name]?.destroy();
    delete this.panels[name];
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
}
