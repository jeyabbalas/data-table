/**
 * Worker message dispatcher — separated from `worker.ts` so it can be
 * unit-tested without `self.onmessage` / `self.postMessage` side effects
 * at module load.
 *
 * `worker.ts` is a tiny wrapper that imports `handleMessage` and posts the
 * `__ready__` sentinel. Tests construct a synthetic `respond` and drive
 * `handleMessage` directly.
 */

import {
  initializeDuckDB,
  executeQueryCancellable,
  getConnection,
  getDatabase,
  isInitialized,
} from './duckdb';
import { loadCSV } from './loaders/csv';
import { loadJSON } from './loaders/json';
import { loadParquet } from './loaders/parquet';
import { readBlob } from './loaders/textSource';
import type {
  WorkerMessage,
  WorkerResponseType,
  ErrorPayload,
  InitPayload,
  QueryPayload,
  LoadPayload,
  ExportPayload,
  CancelPayload,
} from './types';

export type Respond = (id: string, type: WorkerResponseType, payload: unknown) => void;

/** Message types that run through the queue — everything except `cancel`. */
export type RunnableType = 'init' | 'query' | 'load' | 'export';

interface QueueEntry {
  message: WorkerMessage;
  /** Narrowed once at enqueue so `runTask` needs no cast. */
  type: RunnableType;
  respond: Respond;
  /** Resolves the promise `handleMessage` returned for THIS message. */
  done: () => void;
  /** A query posted at `'elevated'` priority: see the queues below. */
  elevated: boolean;
}

/** The task under way. */
interface RunningTask {
  id: string;
  type: RunnableType;
  /** Set when a `cancel` named it: only then can its rejection be the cancel's. */
  cancelled?: boolean;
}

/**
 * Messages are serialized through an explicit FIFO of three priorities:
 * `high` for viewport row fetches, `elevated` for a read a user is waiting
 * on (`actions.getCellValue`, the value inspector), `normal` for
 * everything else. `high` entries have a queue of their own; an
 * `elevated` one goes into the normal queue, ahead of every `normal`
 * entry and behind the `elevated` ones before it, so that it jumps chart
 * and stats work but never a row fetch. `pump()` runs exactly one task at
 * a time (`running`); `cancel` messages bypass the queue entirely — a
 * queued target is removed without touching DuckDB, the running target is
 * interrupted via the connection's pending-query cancel.
 *
 * Why serialization does not hurt: SQL execution already serializes
 * inside duckdb-wasm's single-threaded WASM worker, so concurrent
 * dispatch here only ever overlapped Arrow→JS materialization with the
 * next query's start. We trade that sliver for truthful cancel
 * targeting, free dequeue-cancellation of queued work, and priority.
 *
 * Why a cancel can never hit the wrong query: the running-id check and
 * the `cancelSent()` call happen in one synchronous frame, and a later
 * query's start message can only be posted to duckdb-wasm's inner
 * worker after the current task settles. Same-source postMessage is
 * FIFO, so the inner worker processes the cancel before any later query
 * starts. If the target already finished, the cancel lands on an empty
 * pending slot and returns `false` — it never throws at an innocent
 * query.
 *
 * Priority starvation is accepted by design: only viewport row fetches
 * should be posted with `priority: 'high'`, and those are bounded by
 * scroll activity. `elevated` reads come one per user action; a host that
 * loops over `getCellValue` holds chart and stats work back meanwhile,
 * but not the grid's rows.
 */
let highQueue: QueueEntry[] = [];
let normalQueue: QueueEntry[] = [];
let running: RunningTask | null = null;

/**
 * Bumped by `__resetDispatcherForTests` so `finally` handlers of tasks
 * started before a reset cannot clear the fresh state or pump stale
 * queues.
 */
let epoch = 0;

/**
 * @internal Test-only — clear the queues and the running slot.
 * Production code never calls this; `pump()`'s `finally` owns the
 * lifecycle.
 */
export function __resetDispatcherForTests(): void {
  epoch += 1;
  highQueue = [];
  normalQueue = [];
  running = null;
}

/**
 * @internal Test-only — read the running-task reference for assertions.
 */
export function __getRunningForTests(): RunningTask | null {
  return running;
}

/**
 * @internal Test-only — read the queue depths for assertions.
 */
export function __getQueueDepthsForTests(): { high: number; normal: number } {
  return { high: highQueue.length, normal: normalQueue.length };
}

/**
 * Does this rejection read as one `connection.cancelSent()` causes?
 *
 * DuckDB does not ship a typed `CancelledError`; the rejection arrives as
 * a generic `Error` with an interrupt-shaped message. Best-effort match on
 * the canonical phrases — kept here behind a single helper so the
 * fragility is documented in one place. The pending-query path rejects
 * with exactly 'query was canceled'; a poll that races the cancel can
 * also reject with 'No active pending query'.
 *
 * The words alone prove nothing: a conversion error quotes the value it
 * could not convert, and `'Cancelled'` is a common one. See `wasCancelled`.
 */
export function isCancelRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message || '';
  return (
    /\bINTERRUPT\b/i.test(message) ||
    /interrupted/i.test(message) ||
    /cancell?ed/i.test(message) ||
    /no active pending query/i.test(message)
  );
}

/** Whether `task` failed because a `cancel` message named it. */
function wasCancelled(task: RunningTask, error: unknown): boolean {
  return task.cancelled === true && isCancelRejection(error);
}

/** What the CSV and JSON loaders take: text, or the bytes of a File, a Blob or a download. */
async function readSource(data: LoadPayload['data']): Promise<string | ArrayBuffer> {
  return data instanceof Blob ? readBlob(data) : data;
}

/**
 * DuckDB's words for an error, as `conn.query` and every other error give
 * them: `Parser Error: syntax error at …`. The pending-query path queries run
 * on (`conn.send`) hands a parser error over as
 * `{"exception_type":"Parser","exception_message":"syntax error at …",…}`.
 * Any other text is returned as it is.
 */
function plainMessage(message: string): string {
  if (!message.startsWith('{"exception_type":')) return message;
  try {
    const parsed = JSON.parse(message) as Record<string, unknown>;
    const { exception_type: type, exception_message: text } = parsed;
    if (typeof type === 'string' && typeof text === 'string' && text)
      return `${type} Error: ${text}`;
  } catch {
    // Not DuckDB's JSON after all.
  }
  return message;
}

/**
 * Build an error payload from a caught value, preserving any `code` /
 * `details` that loaders attached to the thrown `Error`. The main-thread
 * bridge passes this payload to `reconstructError()` to materialize a
 * typed subclass.
 *
 * Only a string `code` is kept. A `DOMException` is an `Error` too, but its
 * `code` is a legacy number: 25 for the `DataCloneError` that `postMessage`
 * throws on a result it cannot clone. Such errors get `fallbackCode`.
 */
export function toErrorPayload(
  error: unknown,
  fallbackMessage: string,
  fallbackCode?: string,
): ErrorPayload {
  if (error instanceof Error) {
    const withMeta = error as Error & {
      code?: unknown;
      details?: Record<string, unknown>;
    };
    const payload: ErrorPayload = {
      message: plainMessage(error.message) || fallbackMessage,
    };
    if (typeof withMeta.code === 'string' && withMeta.code) payload.code = withMeta.code;
    else if (fallbackCode) payload.code = fallbackCode;
    if (withMeta.details) payload.details = withMeta.details;
    return payload;
  }
  return {
    message: fallbackMessage,
    ...(fallbackCode ? { code: fallbackCode } : {}),
  };
}

/**
 * Dispatch one inbound message. Calls `respond(id, type, payload)` for
 * every reply (results, errors, progress). The returned promise resolves
 * when this message's processing completes — for queued work, after its
 * task has run (or it was dequeued by a cancel); for `cancel`, when the
 * cancel is answered.
 */
export function handleMessage(message: WorkerMessage, respond: Respond): Promise<void> {
  const { id, type, payload } = message;

  if (type === 'cancel') {
    return handleCancel(message, respond);
  }

  if (type !== 'init' && type !== 'query' && type !== 'load' && type !== 'export') {
    respond(id, 'error', {
      message: `Unknown message type: ${String(type)}`,
      code: 'INVARIANT',
    });
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const priority = type === 'query' ? (payload as QueryPayload | undefined)?.priority : undefined;
    const entry: QueueEntry = {
      message,
      type,
      respond,
      done: resolve,
      elevated: priority === 'elevated',
    };
    if (priority === 'high') {
      highQueue.push(entry);
    } else if (entry.elevated) {
      const at = normalQueue.findIndex((queued) => !queued.elevated);
      normalQueue.splice(at === -1 ? normalQueue.length : at, 0, entry);
    } else {
      normalQueue.push(entry);
    }
    pump();
  });
}

/**
 * Start the next task if none is running. The dequeue happens
 * synchronously — before any await — so `running` is truthful the moment
 * `handleMessage` returns, and a settling task chains straight into the
 * next one inside its `finally`.
 */
function pump(): void {
  if (running) return;
  const entry = highQueue.shift() ?? normalQueue.shift();
  if (!entry) return;

  const task: RunningTask = { id: entry.message.id, type: entry.type };
  running = task;
  const startedEpoch = epoch;
  void runTask(entry, task).finally(() => {
    if (epoch === startedEpoch && running?.id === entry.message.id) {
      running = null;
      pump();
    }
    entry.done();
  });
}

/**
 * Execute one queued task. Response shapes, progress emissions, and
 * error mapping are the per-type contract; `pump()` owns the lifecycle
 * (the `running` slot and chaining into the next task).
 */
async function runTask(entry: QueueEntry, task: RunningTask): Promise<void> {
  const { message, respond } = entry;
  const { id, payload } = message;

  try {
    switch (entry.type) {
      case 'init': {
        const { bundles } = (payload as InitPayload) ?? {};
        try {
          await initializeDuckDB(bundles);
        } catch (error) {
          // DuckDB did not start, whatever the error says: the bridge rejects
          // initialize() with a WorkerInitError, not a query's QueryError.
          respond(id, 'error', {
            ...toErrorPayload(error, 'DuckDB failed to initialize'),
            code: 'WORKER_CRASHED',
          });
          break;
        }
        respond(id, 'result', { initialized: true });
        break;
      }

      case 'query': {
        // Evaluated at execution time: a query queued behind a running
        // `init` correctly waits for it instead of racing it.
        if (!isInitialized()) {
          respond(id, 'error', {
            message: 'DuckDB not initialized',
            code: 'BRIDGE_NOT_READY',
          });
          break;
        }
        const { sql } = payload as QueryPayload;
        try {
          const rows = await executeQueryCancellable(sql);
          respond(id, 'result', { rows });
        } catch (error) {
          if (wasCancelled(task, error)) {
            respond(id, 'error', {
              message: error instanceof Error ? error.message : 'Query was cancelled',
              code: 'QUERY_CANCELLED',
            });
          } else {
            throw error;
          }
        }
        break;
      }

      case 'load': {
        if (!isInitialized()) {
          respond(id, 'error', {
            message: 'DuckDB not initialized',
            code: 'BRIDGE_NOT_READY',
          });
          break;
        }

        const { data, format, tableName, charset, timezone, csv, json, parquet } =
          payload as LoadPayload;

        respond(id, 'progress', {
          stage: 'reading',
          percent: 0,
          cancelable: true,
        });

        try {
          let result;

          if (format === 'csv') {
            respond(id, 'progress', {
              stage: 'parsing',
              percent: 25,
              cancelable: true,
            });
            result = await loadCSV(await readSource(data), {
              ...csv,
              charset,
              tableName,
              timezone,
            });
            respond(id, 'progress', {
              stage: 'indexing',
              percent: 90,
              cancelable: false,
            });
          } else if (format === 'json') {
            respond(id, 'progress', {
              stage: 'parsing',
              percent: 25,
              cancelable: true,
            });
            result = await loadJSON(await readSource(data), {
              ...json,
              charset,
              tableName,
              timezone,
            });
            respond(id, 'progress', {
              stage: 'indexing',
              percent: 90,
              cancelable: false,
            });
          } else if (format === 'parquet') {
            respond(id, 'progress', {
              stage: 'parsing',
              percent: 25,
              cancelable: true,
            });
            // A Blob goes through as is: the loader registers it as a file
            // handle, so DuckDB reads it from disk.
            const source = typeof data === 'string' ? new TextEncoder().encode(data).buffer : data;
            result = await loadParquet(source, { ...parquet, tableName, timezone });
            respond(id, 'progress', {
              stage: 'indexing',
              percent: 90,
              cancelable: false,
            });
          } else {
            respond(id, 'error', {
              message: `Format '${format}' not yet supported`,
              code: 'LOAD_FORMAT_UNSUPPORTED',
            });
            break;
          }

          respond(id, 'result', {
            loaded: true,
            tableName: result.tableName,
            rowCount: result.rowCount,
            columns: result.columns,
            schema: result.schema,
            warnings: result.warnings,
          });
        } catch (error) {
          if (wasCancelled(task, error)) {
            respond(id, 'error', {
              message: error instanceof Error ? error.message : 'Load was cancelled',
              code: 'QUERY_CANCELLED',
            });
          } else {
            respond(id, 'error', toErrorPayload(error, 'Failed to load data', 'LOAD_PARSE_FAILED'));
          }
        }
        break;
      }

      case 'export': {
        if (!isInitialized()) {
          respond(id, 'error', {
            message: 'DuckDB not initialized',
            code: 'BRIDGE_NOT_READY',
          });
          break;
        }

        const { sql: exportSql, format: exportFormat } = payload as ExportPayload;
        const exportFileName = `__export_${id}.${exportFormat}`;

        try {
          const exportConn = getConnection();
          const exportDb = getDatabase();

          await exportConn.query(
            `COPY (${exportSql}) TO '${exportFileName}' (FORMAT ${exportFormat.toUpperCase()})`,
          );

          const fileBuffer = await exportDb.copyFileToBuffer(exportFileName);
          await exportDb.dropFile(exportFileName);

          respond(id, 'result', { buffer: fileBuffer.buffer });
        } catch (error) {
          try {
            await getDatabase().dropFile(exportFileName);
          } catch {
            // Ignore cleanup errors
          }
          if (wasCancelled(task, error)) {
            respond(id, 'error', {
              message: error instanceof Error ? error.message : 'Export was cancelled',
              code: 'QUERY_CANCELLED',
            });
          } else {
            respond(id, 'error', toErrorPayload(error, 'Export failed', 'EXPORT_FAILED'));
          }
        }
        break;
      }
    }
  } catch (error) {
    respond(id, 'error', toErrorPayload(error, 'Unknown error', 'QUERY_RUNTIME'));
  }
}

/**
 * Handle a `cancel` message out-of-band — it never enters the queue, so
 * it can act while another task is running.
 *
 * - A **queued** target is dequeued for free: it gets a
 *   `QUERY_CANCELLED` error reply without DuckDB ever seeing it.
 * - The **running** target is forwarded to `cancelSent()`. For `query`
 *   tasks this genuinely interrupts execution once queries run through
 *   the pending-query path. For `load`/`export` tasks the underlying
 *   `conn.query()` calls are not interruptible — cancellation remains
 *   delivery-suppression by the bridge (late replies to aborted ids are
 *   dropped), exactly as before the queue existed.
 * - A running `init` is not cancellable: mid-init there is no
 *   connection yet, so `getConnection()` would throw out of the cancel
 *   path.
 */
async function handleCancel(message: WorkerMessage, respond: Respond): Promise<void> {
  const { id } = message;
  const targetId = (message.payload as CancelPayload | undefined)?.targetId;

  if (typeof targetId !== 'string') {
    respond(id, 'result', { cancelled: false, reason: 'no-matching-inflight' });
    return;
  }

  const queued =
    highQueue.find((entry) => entry.message.id === targetId) ??
    normalQueue.find((entry) => entry.message.id === targetId);
  if (queued) {
    const queue = highQueue.includes(queued) ? highQueue : normalQueue;
    queue.splice(queue.indexOf(queued), 1);
    queued.respond(targetId, 'error', {
      message: 'Cancelled before execution',
      code: 'QUERY_CANCELLED',
    });
    queued.done();
    respond(id, 'result', { cancelled: true, reason: 'dequeued' });
    return;
  }

  if (running?.id === targetId) {
    if (running.type === 'init') {
      respond(id, 'result', { cancelled: false, reason: 'not-cancellable' });
      return;
    }
    running.cancelled = true;
    try {
      const cancelled = await getConnection().cancelSent();
      respond(id, 'result', { cancelled });
    } catch (error) {
      respond(id, 'error', toErrorPayload(error, 'Cancel failed', 'QUERY_RUNTIME'));
    }
    return;
  }

  respond(id, 'result', { cancelled: false, reason: 'no-matching-inflight' });
}
