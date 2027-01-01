/**
 * LRU + TTL Query Cache
 *
 * Caches SQL query results to avoid redundant worker round-trips.
 * Uses a Map for O(1) get/set with insertion-order-based LRU eviction.
 */

import type { TableState } from '../core/State';
import type { WorkerBridge } from './WorkerBridge';

/**
 * Tuning knobs for the per-bridge query result cache. Pass via
 * {@link WorkerBridgeOptions.cache} (a `Partial<QueryCacheOptions>`) to
 * override either the LRU size or the TTL while keeping the other default.
 * Set `maxEntries: 0` to disable caching entirely.
 */
export interface QueryCacheOptions {
  /** Maximum number of cached query results. Set to 0 to disable caching. Default: 100 */
  maxEntries: number;
  /**
   * Time-to-live in milliseconds for each cached entry. Default: 30000 (30 s),
   * and 1800000 (30 min) for what the built-in header charts read. Those read
   * only the table, and a change to it empties the cache; any other query may
   * read what changes unseen, such as a file at a URL or the time of day.
   */
  ttlMs: number;
}

interface CacheEntry {
  value: unknown[];
  expiresAt: number;
}

const DEFAULT_MAX_ENTRIES = 100;
const DEFAULT_TTL_MS = 30_000;
/** For a result that only a change which empties the cache can make stale. */
const DEFAULT_LASTING_TTL_MS = 30 * 60_000;

export class QueryCache {
  private cache = new Map<string, CacheEntry>();
  private maxEntries: number;
  private ttlMs: number;
  private lastingTtlMs: number;
  private clears = 0;

  constructor(options?: Partial<QueryCacheOptions>) {
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
    this.lastingTtlMs = options?.ttlMs ?? DEFAULT_LASTING_TTL_MS;
  }

  /**
   * Get a cached result. Returns undefined on miss or expiry.
   * Promotes the entry to most-recently-used on hit.
   *
   * The array is the caller's own, to sort or cut as it likes; the rows in
   * it are those every other caller gets.
   */
  get<T>(key: string): T[] | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;

    // TTL expiry
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return undefined;
    }

    // LRU promotion: delete and re-insert to move to end
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value.slice() as T[];
  }

  /**
   * How many times the cache has been cleared, in whole or in part (see
   * {@link invalidate}). A query reads it as it starts, and passes it to
   * {@link set} with its result.
   */
  get generation(): number {
    return this.clears;
  }

  /**
   * Store a query result with TTL. Evicts LRU entry if at capacity.
   *
   * With `generation`, the {@link generation} read as the query started,
   * the result is stored only if the cache has not been cleared, in whole or
   * in part, since: a clear means what the queries read changed, and a
   * result in flight across it may have read the data from before.
   *
   * A `lasting` result is kept for longer: see {@link QueryCacheOptions.ttlMs}.
   */
  set(key: string, value: unknown[], generation?: number, lasting = false): void {
    if (this.maxEntries <= 0) return;
    if (generation !== undefined && generation !== this.clears) return;

    // Remove existing entry to update position
    this.cache.delete(key);

    // Evict LRU (first entry in map) if at capacity
    if (this.cache.size >= this.maxEntries) {
      const lruKey = this.cache.keys().next().value;
      if (lruKey !== undefined) {
        this.cache.delete(lruKey);
      }
    }

    this.cache.set(key, {
      // The caller keeps `value`, and may change it.
      value: value.slice(),
      expiresAt: Date.now() + (lasting ? this.lastingTtlMs : this.ttlMs),
    });
  }

  /** Clear all cached entries */
  clear(): void {
    this.cache.clear();
    this.clears++;
  }

  /**
   * Drop the cached results whose SQL `stale` picks, keeping the others: for
   * a change to data that only some queries read, such as one table of
   * several that share a bridge. As after a {@link clear}, no result in
   * flight is stored, since `stale` cannot see what a query in flight read.
   */
  invalidate(stale: (sql: string) => boolean): void {
    for (const key of this.cache.keys()) {
      if (stale(key)) this.cache.delete(key);
    }
    this.clears++;
  }

  /** Current number of entries (including potentially expired ones) */
  get size(): number {
    return this.cache.size;
  }

  /** Check if a key exists and is not expired */
  has(key: string): boolean {
    const entry = this.cache.get(key);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return false;
    }
    return true;
  }
}

/**
 * Empty a bridge's cache for a change the library makes itself. An app says
 * with `clearQueryCache()` that it changed a table, and the header charts
 * then read it again (see `WorkerBridge.dataVersion`): nothing here changes
 * the rows of a table that is on screen.
 *
 * @internal
 */
export function emptyQueryCache(
  bridge: Pick<WorkerBridge, 'clearQueryCache'> & Partial<Pick<WorkerBridge, 'invalidateQueries'>>,
): void {
  if (typeof bridge.invalidateQueries === 'function') bridge.invalidateQueries(() => true);
  else bridge.clearQueryCache();
}

/**
 * Subscribe to state signals that should invalidate the query cache.
 * Returns an unsubscribe function to tear down all subscriptions.
 */
export function attachCacheInvalidation(bridge: WorkerBridge, state: TableState): () => void {
  const clear = () => emptyQueryCache(bridge);

  const unsubs = [
    state.filters.subscribe(clear),
    state.sortColumns.subscribe(clear),
    state.derivedColumns.subscribe(clear),
    state.totalRows.subscribe(clear),
    state.tableName.subscribe(clear),
  ];

  return () => {
    for (const unsub of unsubs) {
      unsub();
    }
  };
}
