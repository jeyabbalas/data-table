/**
 * CrossfilterCoordinator - Watches state.filters and propagates filter changes
 * to all registered visualizations, including the source that emitted the filter.
 *
 * Composed by `createDataTable()` for you. Use directly only when building a
 * custom pipeline of `BaseVisualization` instances outside the facade.
 *
 * @example
 * import { CrossfilterCoordinator } from '@jeyabbalas/data-table/advanced';
 *
 * const coord = new CrossfilterCoordinator(state, actions, bridge);
 * coord.register('age', ageHistogram);
 * coord.register('country', countryValueCounts);
 * // later:
 * coord.destroy();
 *
 * @see VisualizationRegistry
 * @see InteractionManager
 */

import type { StateActions } from '../core/Actions';
import { nextTask } from '../core/nextTask';
import type { TableState } from '../core/State';
import type { Filter } from '../core/types';
import type { WorkerBridge } from '../data/WorkerBridge';
import { filtersToWhereClause, quoteIdentifier } from '../filters/FilterSQL';
import type { BaseVisualization } from './BaseVisualization';

/** Default max number of visualization queries in flight at once.
 *  DuckDB-WASM runs single-threaded in one worker, so fanning out 20+ queries
 *  on a wide table just queues them behind each other and blocks interactive
 *  queries. A small cap (4) keeps the worker fed without head-of-line blocking. */
const DEFAULT_VIZ_CONCURRENCY = 4;

/**
 * Optional hooks the facade can pass into the coordinator. `onFilterCycleComplete`
 * fires for a filter cycle as soon as its async row-count query has settled,
 * unless a newer cycle has started by then — that's the contract the public
 * `filterChange` event relies on so its `filteredRowCount` payload is never
 * stale. It does not wait for the charts' refetches, which run alongside the
 * count and can take seconds longer on a large table.
 *
 * `onFilterCycleFailed` fires instead when the row-count query failed: the
 * count is not known, and `state.filteredRows` is 0. Without it,
 * `onFilterCycleComplete` fires then too.
 */
export interface CrossfilterCoordinatorOptions {
  onFilterCycleComplete?: (filters: Filter[]) => void;
  onFilterCycleFailed?: (filters: Filter[], error: unknown) => void;
}

/**
 * Coordinates filter rebroadcasting across all column-header visualizations
 * on a table. Composed by the facade; rarely needed directly. Bounds in-flight
 * fan-out via a small concurrency cap so DuckDB-WASM (single-threaded) stays
 * responsive on wide tables.
 */
export class CrossfilterCoordinator {
  private visualizations = new Map<string, BaseVisualization>();
  private unsubscribe: (() => void) | null = null;
  private filterSequence = 0;
  private destroyed = false;
  private readonly concurrency: number;
  private readonly options: CrossfilterCoordinatorOptions;

  constructor(
    private state: TableState,
    private actions: StateActions,
    private bridge: WorkerBridge,
    concurrency: number = DEFAULT_VIZ_CONCURRENCY,
    options: CrossfilterCoordinatorOptions = {},
  ) {
    this.concurrency = Math.max(1, concurrency);
    this.options = options;
    this.unsubscribe = state.filters.subscribe((filters) => void this.onFiltersChanged(filters));
  }

  /** Register a visualization for crossfilter updates */
  register(columnName: string, viz: BaseVisualization): void {
    this.visualizations.set(columnName, viz);
  }

  /** Unregister a visualization */
  unregister(columnName: string): void {
    this.visualizations.delete(columnName);
  }

  /** Sync filtered row count with current filter state. Returns a promise
   * that resolves once the row-count query settles (or immediately when
   * there are no filters in state). The facade awaits this during `loadData`
   * so `loadComplete` doesn't fire while the count query is still in flight.
   *
   * Call after registering all visualizations when filters may have been
   * restored from persistence before the coordinator was created. */
  syncExistingFilters(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    const filters = this.state.filters.get();
    if (filters.length === 0) return Promise.resolve();
    return this.countFilteredRows(filters, ++this.filterSequence);
  }

  /**
   * Run a filter cycle for the filters in force, as a change to them would:
   * count the filtered rows, refetch the charts, and fire
   * `onFilterCycleComplete` once the count has settled. For when the rows
   * the filters keep changed while the filters did not, as an annotated
   * filter's do when annotations change. A cycle in flight is superseded.
   * Resolves once the count has settled (or a newer cycle superseded it),
   * without waiting for the charts, which go on refetching: what waits on
   * it, annotation navigation among others, needs the count only.
   *
   * @internal
   */
  refresh(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    return this.onFiltersChanged(this.state.filters.get());
  }

  /** Route a visualization's onFilterChange to StateActions */
  handleFilterChange(columnName: string, filter: Filter | null): void {
    if (filter) {
      this.actions.addFilter(filter);
    } else {
      this.actions.removeFilter(columnName);
    }
  }

  private onFiltersChanged(filters: Filter[]): Promise<void> {
    const seq = ++this.filterSequence;
    // The charts to refetch are the ones live now: a chart made from here on
    // is made with these filters.
    const charts = [...this.visualizations.entries()];

    // Run visualization updates and filtered row count in parallel (independent
    // queries), but cap viz fan-out so we don't queue N queries behind DuckDB's
    // single-threaded worker on wide tables. The cycle-complete hook goes with
    // the count, not with the charts, and so does the returned promise.
    //
    // Without a table there is nothing to refetch: a load or a clear is
    // resetting the state, and the charts are those of the data on its way
    // out. Their queries would hold up the load, or find their table gone.
    if (this.state.tableName.get() !== null) {
      void this.updateVisualizations(charts, filters, seq);
    }
    return this.countFilteredRows(filters, seq);
  }

  /**
   * Count the filtered rows, then fire `onFilterCycleComplete` once
   * `state.filteredRows` has settled, so the public `filterChange` event
   * payload carries an up-to-date count without waiting for the charts.
   * When the count fails, fire `onFilterCycleFailed` instead, with no rows
   * counted: the previous filters' count would be another view's.
   * Skip it when a newer filter cycle has already started — the latest cycle
   * will emit its own event and we don't want a stale snapshot to overwrite
   * it — or the coordinator was destroyed meanwhile.
   */
  private async countFilteredRows(filters: Filter[], seq: number): Promise<void> {
    const failure = await this.updateFilteredRowCount(filters, seq);
    if (this.destroyed || seq !== this.filterSequence) return;
    if (failure) {
      this.state.filteredRows.set(0);
      if (this.options.onFilterCycleFailed) {
        this.options.onFilterCycleFailed(filters, failure.error);
        return;
      }
    }
    this.options.onFilterCycleComplete?.(filters);
  }

  /** Run async tasks with a ceiling on simultaneous in-flight count.
   *  Semantics mirror `Promise.all(tasks.map(t => t()))`: results preserve input
   *  order, and the first rejection aborts the combined promise while sibling
   *  tasks continue to run to completion in the background. */
  private async runLimited<T>(tasks: (() => Promise<T>)[]): Promise<T[]> {
    const results: T[] = new Array(tasks.length);
    let cursor = 0;
    const workerCount = Math.min(this.concurrency, tasks.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        const i = cursor++;
        if (i >= tasks.length) return;
        results[i] = await tasks[i]!();
      }
    });
    await Promise.all(workers);
    return results;
  }

  /**
   * Refetch the charts that were live when the filters changed and still
   * are, each once the relation it queries can be read. That is checked as
   * each refetch goes out: a cycle runs a few at a time, and a change can
   * start while the rest wait their turn. Only the latest filter cycle
   * refetches after a wait: a chart held through several filter changes
   * refetches once, with the filters in force.
   *
   * The same goes for a wait for a turn. A newer cycle refetches every chart
   * with its own filters, and can get to one before an older cycle's turn
   * for it comes: refetched then, it would show the older filters until the
   * next change.
   */
  private async updateVisualizations(
    charts: [string, BaseVisualization][],
    filters: Filter[],
    seq: number,
  ): Promise<void> {
    const vizTasks = charts.map(([columnName, viz]) => async () => {
      if (!this.actions.isRelationReadable() && !(await this.waitForReadableRelation(seq))) return;
      if (this.destroyed || seq !== this.filterSequence) return;
      if (this.visualizations.get(columnName) !== viz || viz.isDestroyed()) return;
      await viz.updateFilters(filters);
    });
    await this.runLimited(vizTasks);
  }

  /**
   * Wait out a derived-column change that can be dropping or rebuilding the
   * relation `state.tableName` names, which a query of fails meanwhile: until
   * it has settled, and a task more, when the state update that follows a
   * successful change has landed. False if a newer filter cycle started, or
   * the coordinator was destroyed, meanwhile.
   */
  private async waitForReadableRelation(seq: number): Promise<boolean> {
    while (!this.actions.isRelationReadable()) {
      await this.actions.whenRelationReadable();
      await nextTask();
      if (this.destroyed || seq !== this.filterSequence) return false;
    }
    return true;
  }

  /** Resolves with what the count failed with, if it did. */
  private async updateFilteredRowCount(
    filters: Filter[],
    seq: number,
  ): Promise<{ error: unknown } | void> {
    if (filters.length === 0) {
      this.state.filteredRows.set(this.state.totalRows.get());
      return;
    }
    if (!this.actions.isRelationReadable() && !(await this.waitForReadableRelation(seq))) return;
    const tableName = this.state.tableName.get();
    if (!tableName) return;
    try {
      const where = filtersToWhereClause(filters);
      const sql = `SELECT COUNT(*) as cnt FROM ${quoteIdentifier(tableName)} WHERE ${where}`;
      // Ahead of the chart and stats queries the same change queues: the
      // grid sizes its scroll range by this count, and the row count
      // shows it. On a large table those can take seconds in all.
      const result = await this.bridge.query<{ cnt: number }>(sql, undefined, {
        priority: 'elevated',
      });
      // Only apply if this is still the latest filter change
      if (this.destroyed || seq !== this.filterSequence) return;
      this.state.filteredRows.set(Number(result[0]!.cnt));
    } catch (error) {
      // A count still in flight when the table is destroyed typically fails
      // because its worker was terminated — expected, not worth reporting.
      if (this.destroyed) return;
      console.error('[CrossfilterCoordinator] Failed to update filtered row count:', error);
      return { error };
    }
  }

  /**
   * Clean up signal subscription and clear registrations. A row-count query
   * still in flight is discarded when it settles: it writes nothing to
   * `state.filteredRows` and fires no `onFilterCycleComplete`.
   */
  destroy(): void {
    this.destroyed = true;
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.visualizations.clear();
  }
}
