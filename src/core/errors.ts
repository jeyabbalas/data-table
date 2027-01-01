/**
 * Typed error model for `@jeyabbalas/data-table`.
 *
 * All errors thrown by the library extend {@link DataTableError}, which
 * extends the native `Error`. Consumers can therefore continue to catch
 * with `instanceof Error`, or narrow to `instanceof DataTableError` and
 * branch on `err.code`.
 *
 * Error codes use `SCREAMING_SNAKE_CASE` and group by prefix:
 *
 * | Prefix        | Subclass              |
 * |---------------|-----------------------|
 * | `LOAD_*`      | {@link LoadError}            |
 * | `QUERY_*`     | {@link QueryError}           |
 * | `WORKER_*`    | {@link WorkerInitError} / {@link WorkerTerminatedError} (WORKER_TERMINATED only) |
 * | `SQL_*`       | {@link SQLValidationError}   |
 * | `EXPORT_*`    | {@link ExportError}          |
 * | `DERIVED_*`   | {@link DerivedColumnError}   |
 * | `PERSIST_*` / `IDB_*` | {@link PersistenceError} |
 * | `ANNOTATION_*` | {@link AnnotationError}     |
 * | `CONFIG_*` / `OPTIONS_*` / `CONTAINER_*` / `BRIDGE_*` / `PRESET_*` / `INVARIANT` / `CHUNK_LOAD_FAILED` | {@link ConfigurationError} |
 * | `DESTROYED`   | {@link DestroyedError}       |
 *
 * {@link reconstructError} maps a plain `{ code, message, details }` payload
 * (the shape that crosses the worker boundary) back to the right subclass.
 */

import type { ErrorPayload } from '../worker/types';

/**
 * Constructor options for {@link DataTableError} and its subclasses. All
 * fields are optional; `code` defaults to `'UNKNOWN'` (subclasses pass a
 * type-specific default), `cause` chains via the standard `Error.cause`
 * mechanism, and `details` is a free-form structured payload that consumers
 * read off `err.details` after narrowing on `err.code`.
 */
export interface DataTableErrorOptions {
  code?: string | undefined;
  cause?: unknown;
  details?: Record<string, unknown> | undefined;
}

/**
 * Base class for every error thrown by the library.
 *
 * @example
 * import { DataTableError } from '@jeyabbalas/data-table';
 *
 * table.on('error', ({ error, source }) => {
 *   if (error instanceof DataTableError) {
 *     log({ name: error.name, code: error.code, source, details: error.details });
 *   }
 * });
 */
export class DataTableError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown> | undefined;

  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code ?? 'UNKNOWN';
    this.details = options.details;
  }

  toJSON(): {
    name: string;
    code: string;
    message: string;
    details?: Record<string, unknown> | undefined;
    cause?: unknown;
  } {
    const cause = this.cause;
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details,
      cause: cause instanceof Error ? cause.message : cause,
    };
  }
}

function withDefault(options: DataTableErrorOptions, defaultCode: string): DataTableErrorOptions {
  return { ...options, code: options.code ?? defaultCode };
}

/**
 * Worker bootstrap / crash / unsupported-environment failures.
 *
 * @example
 * try {
 *   await createDataTable({ container, source, strictBrowserCheck: true });
 * } catch (err) {
 *   if (err instanceof WorkerInitError && err.code === 'WORKER_UNSUPPORTED') {
 *     renderUnsupportedScreen(err.details?.missing as string[]);
 *   }
 * }
 */
export class WorkerInitError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'WORKER_CRASHED'));
  }
}

/**
 * Worker terminated mid-flight (intentional or unexpected).
 *
 * @example
 * try { await table.actions.applyFilter(f); }
 * catch (err) {
 *   if (err instanceof WorkerTerminatedError) return; // table is tearing down; bail
 *   throw err;
 * }
 */
export class WorkerTerminatedError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'WORKER_TERMINATED'));
  }
}

/**
 * SQL query failure at runtime (syntax, missing column, abort).
 *
 * @example
 * table.on('error', ({ error, source }) => {
 *   if (source === 'query' && error instanceof QueryError) {
 *     toast(`Query failed (${error.code}): ${error.message}`);
 *   }
 * });
 */
export class QueryError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'QUERY_RUNTIME'));
  }
}

/**
 * Data-loading failure: fetch, parse, schema detection, abort.
 *
 * @example
 * try { await table.loadData(file); }
 * catch (err) {
 *   if (err instanceof LoadError && err.code === 'LOAD_PARSE_FAILED') {
 *     toast('That file does not look like a valid CSV/JSON/Parquet.');
 *   }
 * }
 */
export class LoadError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'PARSE_FAILED'));
  }
}

/**
 * A raw-SQL filter that is empty, or an identifier that cannot be quoted.
 * Thrown to the caller, not emitted as an `error` event. SQL that DuckDB
 * refuses is not one of these: `actions.validateSQLFilter` resolves
 * `{ valid: false, error }` for it.
 *
 * @example
 * try { table.actions.addRawSQLFilter(input.value); }
 * catch (err) {
 *   if (err instanceof SQLValidationError) showInlineErrorInEditor(err.message);
 *   else throw err;
 * }
 */
export class SQLValidationError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'SQL_SYNTAX'));
  }
}

/**
 * Derived-column expression / vector / lifecycle error.
 *
 * The derived-column actions resolve with their failures rather than throw:
 * `replaceDerivedColumn` with this error, `addDerivedColumn` and
 * `updateDerivedColumn` with its message. A derived column a restored
 * session, an undo or a redo cannot bring back is reported with it in a
 * `console.warn`, coded `DUPLICATE_NAME` for a name another column has.
 *
 * @example
 * const result = await table.actions.replaceDerivedColumn('tip_pct', def);
 * if (!result.success && result.error.code === 'DEPENDENTS_INCOMPATIBLE') {
 *   console.warn('It would break:', result.error.details?.dependentsAffected);
 * }
 */
export class DerivedColumnError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'EXPRESSION_INVALID'));
  }
}

/**
 * Session persistence (IndexedDB) error.
 *
 * @example
 * table.on('error', ({ error, source }) => {
 *   if (source === 'persistence' && error instanceof PersistenceError) {
 *     // IDB writes are best-effort; degrade gracefully.
 *     console.warn('Session save failed:', error.code);
 *   }
 * });
 */
export class PersistenceError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'SAVE_FAILED'));
  }
}

/**
 * Annotation CRUD, JSON I/O, or session-restore error.
 *
 * Codes: `ANNOTATION_DUPLICATE_ID`, `ANNOTATION_NOT_FOUND`,
 * `ANNOTATION_INVALID_SHAPE`, `ANNOTATION_VERSION_UNSUPPORTED`,
 * `ANNOTATION_ID_IMMUTABLE`, `ANNOTATION_SCOPE_IMMUTABLE`,
 * `ANNOTATION_ROWID_IMMUTABLE`, `ANNOTATION_COLUMN_IMMUTABLE`,
 * `ANNOTATION_TABLENAME_MISMATCH`, default `ANNOTATION_FAILED`.
 *
 * @example
 * try { table.annotations.loadJSON(file); }
 * catch (err) {
 *   if (err instanceof AnnotationError && err.code === 'ANNOTATION_VERSION_UNSUPPORTED') {
 *     toast('Annotation file was produced by a newer version.');
 *   }
 * }
 */
export class AnnotationError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'ANNOTATION_FAILED'));
  }
}

/**
 * Export-pipeline failure (CSV / JSON / Parquet / clipboard).
 *
 * The export helpers of `/advanced` reject with it, or with a `QueryError`
 * when reading the rows fails, and fire no event. The export dialog shows its
 * failures, and the table emits an `error` event for each, with `source:
 * 'export'`. `EXPORT_DATA_CHANGED` says that the data changed while an export
 * was reading it: export again.
 *
 * @example
 * try { download(await exportFromState(table.state, table.bridge)); }
 * catch (err) {
 *   if (err instanceof ExportError && err.code === 'NO_TABLE_LOADED') toast('Load a file first.');
 *   else toast(`Export failed: ${(err as Error).message}`);
 * }
 */
export class ExportError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'EXPORT_FAILED'));
  }
}

/**
 * Invalid configuration / options / internal invariant violation.
 *
 * @example
 * try { table.setColorScheme('neon' as 'light'); }
 * catch (err) {
 *   if (err instanceof ConfigurationError && err.code === 'OPTIONS_INVALID') {
 *     // Programmer error — surface loudly in dev.
 *   }
 * }
 */
export class ConfigurationError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'INVARIANT'));
  }
}

/**
 * Thrown by public methods called after {@link DataTable.destroy} has run.
 *
 * @example
 * useEffect(() => {
 *   let cancelled = false;
 *   let table: DataTable | undefined;
 *   void createDataTable(opts).then((t) => {
 *     if (cancelled) void t.destroy(); // unmounted while it was loading
 *     else table = t;
 *   });
 *   return () => {
 *     cancelled = true;
 *     if (table && !table.isDestroyed()) void table.destroy();
 *   };
 * }, []);
 */
export class DestroyedError extends DataTableError {
  constructor(message: string, options: DataTableErrorOptions = {}) {
    super(message, withDefault(options, 'DESTROYED'));
  }
}

// Name each class in a string literal, which no minifier renames. The build
// emits `var a = class extends e {…}`, and an app's bundler can rename the
// classes again, so a class would take its name from its binding (`a`), and
// `DataTableError` gives each error `new.target.name` as its `name`: what
// `String(error)`, `toJSON()` and the stack header show. A subclass the
// library does not define keeps its own name.
for (const [errorClass, name] of [
  [DataTableError, 'DataTableError'],
  [WorkerInitError, 'WorkerInitError'],
  [WorkerTerminatedError, 'WorkerTerminatedError'],
  [QueryError, 'QueryError'],
  [LoadError, 'LoadError'],
  [SQLValidationError, 'SQLValidationError'],
  [DerivedColumnError, 'DerivedColumnError'],
  [PersistenceError, 'PersistenceError'],
  [AnnotationError, 'AnnotationError'],
  [ExportError, 'ExportError'],
  [ConfigurationError, 'ConfigurationError'],
  [DestroyedError, 'DestroyedError'],
] as const) {
  Object.defineProperty(errorClass, 'name', { value: name });
}

/** `value` as an error message: a string as is, nothing as `''`. */
function errorText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return String(value);
  } catch {
    // `{ toString: 'x' }` survives a structured clone, and has no string form.
    return Object.prototype.toString.call(value);
  }
}

/**
 * Rehydrate a typed error from the flat `{ code, message, details }` shape
 * that crosses the worker / main-thread boundary (or any other IPC boundary).
 *
 * Unknown codes fall back to {@link QueryError} with `QUERY_RUNTIME` since
 * the worker's dominant responsibility is running SQL.
 *
 * The payload's fields are only as typed as whatever sent it. A `code` that
 * is not a non-empty string counts as no code, a `message` that is not a
 * string is converted to one, and `details` that are not an object are
 * dropped, so that any payload that came through a structured clone yields
 * an error.
 */
export function reconstructError(payload: ErrorPayload): DataTableError {
  const raw = payload as { code?: unknown; message?: unknown; details?: unknown };
  const code = typeof raw.code === 'string' && raw.code ? raw.code : undefined;
  const message = errorText(raw.message);
  const details =
    typeof raw.details === 'object' && raw.details !== null
      ? (raw.details as Record<string, unknown>)
      : undefined;
  const options: DataTableErrorOptions = {
    code,
    details,
  };

  if (!code) {
    return new QueryError(message, { ...options, code: 'QUERY_RUNTIME' });
  }

  if (code === 'WORKER_TERMINATED') return new WorkerTerminatedError(message, options);
  if (code.startsWith('WORKER_')) return new WorkerInitError(message, options);
  if (code.startsWith('LOAD_')) return new LoadError(message, options);
  if (code.startsWith('QUERY_')) return new QueryError(message, options);
  if (code.startsWith('SQL_')) return new SQLValidationError(message, options);
  if (
    code.startsWith('EXPORT_') ||
    code === 'NO_TABLE_LOADED' ||
    code === 'CLIPBOARD_UNAVAILABLE' ||
    code === 'CANVAS_UNAVAILABLE'
  ) {
    return new ExportError(message, options);
  }
  if (
    code.startsWith('DERIVED_') ||
    code === 'EXPRESSION_INVALID' ||
    code === 'DUPLICATE_NAME' ||
    code === 'VECTOR_LENGTH_MISMATCH' ||
    code === 'CIRCULAR_DEPENDENCY' ||
    code === 'NOT_FOUND' ||
    code === 'DEPENDENTS_INCOMPATIBLE'
  ) {
    return new DerivedColumnError(message, options);
  }
  if (
    code.startsWith('PERSIST_') ||
    code.startsWith('PERSISTENCE_') ||
    code.startsWith('IDB_') ||
    code === 'SNAPSHOT_INVALID' ||
    code === 'VERSION_MISMATCH' ||
    code === 'SAVE_FAILED'
  ) {
    return new PersistenceError(message, options);
  }
  if (code.startsWith('ANNOTATION_')) {
    return new AnnotationError(message, options);
  }
  if (code === 'DESTROYED') return new DestroyedError(message, options);
  if (
    code === 'BRIDGE_NOT_READY' ||
    code === 'CONTAINER_INVALID' ||
    code === 'OPTIONS_INVALID' ||
    code === 'INVARIANT' ||
    code === 'CHUNK_LOAD_FAILED' ||
    code.startsWith('CONFIG_') ||
    code.startsWith('OPTIONS_') ||
    code.startsWith('CONTAINER_') ||
    code.startsWith('PRESET_')
  ) {
    return new ConfigurationError(message, options);
  }

  return new QueryError(message, { ...options, code: code ?? 'QUERY_RUNTIME' });
}
