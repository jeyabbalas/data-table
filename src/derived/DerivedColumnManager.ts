/**
 * Derived Column Manager
 *
 * Handles all DuckDB operations for derived columns: VIEW lifecycle,
 * vector helper tables, expression validation, and type detection.
 *
 * When derived columns exist, a DuckDB VIEW is created that includes
 * all base columns plus derived columns. All existing query paths
 * transparently query through the VIEW via state.tableName.
 *
 * Most consumers should use `table.actions.addDerivedColumn()` instead of
 * instantiating this directly; it only makes sense to construct one when
 * composing a custom pipeline with the `/advanced` primitives.
 *
 * @example
 * // Preferred: go through StateActions
 * await table.actions.addDerivedColumn({
 *   kind: 'expression',
 *   name: 'price_tier',
 *   expression: `CASE WHEN price < 10 THEN 'low' WHEN price < 100 THEN 'mid' ELSE 'high' END`,
 * });
 *
 * @see DerivedColumnModal
 * @see DerivedColumnEditPanel
 * @see AddColumnButton
 * @see DefaultExpressionEditor
 */

import { columnNameKey, takenColumnName } from '../core/columnNames';
import { ConfigurationError, DerivedColumnError } from '../core/errors';
import type { ColumnSchema, DataType } from '../core/types';
import { mapDuckDBType } from '../data/SchemaDetector';
import type { QueryOptions, WorkerBridge } from '../data/WorkerBridge';
import { quoteIdentifier, formatSQLValue } from '../filters/FilterSQL';
import { columnReads } from './columnReads';
import type {
  DerivedColumnDef,
  DerivedColumnInfo,
  VectorColumnDef,
  VectorDataType,
  CompletionContext,
} from './types';
import { firstFraction, sameVector } from './vectorValues';

/** Batch size for vector INSERT statements */
const VECTOR_BATCH_SIZE = 1000;

/** The end of a timestamp's text that has a UTC offset: `:05+05:30`, `:05.25-0730`, `:05+00` */
const UTC_OFFSET = /:\d+(\.\d*)?[+-]\d\d(:?\d\d){0,2}\s*$/;

/**
 * The SQL literal of a vector's value, for the INSERT into its helper table.
 * It is {@link formatSQLValue}'s, but for two kinds of value:
 *
 * - A float vector's infinities, which DOUBLE holds. `formatSQLValue` writes
 *   NULL for them, and for `NaN`, which stays NULL here: a `Float64Array` has
 *   no other way to say that a value is missing.
 * - A timestamp's text with a UTC offset, `2024-01-02T03:04:05+05:30`: the
 *   same instant in UTC, as the cells of a TIMESTAMP WITH TIME ZONE column
 *   show one. DuckDB's cast to TIMESTAMP drops the offset, and one by way of
 *   TIMESTAMPTZ gives the time in the session's zone, which
 *   `sourceOptions.timezone` sets.
 */
function vectorValueSQL(value: unknown, vectorType: VectorDataType): string {
  if (vectorType === 'float' && (value === Infinity || value === -Infinity)) {
    return `'${value}'::DOUBLE`;
  }
  const literal = formatSQLValue(value);
  return vectorType === 'timestamp' && typeof value === 'string' && UTC_OFFSET.test(value)
    ? `make_timestamp(epoch_us(${literal}::TIMESTAMPTZ))`
    : literal;
}

/**
 * A query that binds `select`, and so reports its errors, without reading a
 * row or returning its columns. The result of `select` itself would have to
 * cross Arrow even when empty, and Arrow has no VARIANT type: a VARIANT
 * expression failed validation with "Unsupported Arrow type VARIANT".
 */
function bindOnly(select: string): string {
  return `SELECT NULL FROM (${select}) LIMIT 0`;
}

/**
 * The SELECT of the VIEW's layer for one expression column: every column of
 * `from` and the expression's value as `name`. Validation binds the same
 * SELECT, so that it refuses what the VIEW could not be built with.
 */
function layerSelect(expression: string, name: string, from: string): string {
  return `SELECT *, (${expression}) AS ${quoteIdentifier(name)} FROM ${from}`;
}

/** An error's message, or the value as text. */
function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * What a derived column is refused for when its expression returns several
 * rows for a row, or none: `unnest(tags)` gives a row for each element.
 */
const SET_RETURNING_MESSAGE =
  'An expression that returns several rows for each row, such as unnest(), cannot be a column. ' +
  'Use a list function such as list_transform, or a subquery.';

/**
 * What a derived column is refused for when its expression is an aggregate,
 * which makes one row of the table.
 */
const AGGREGATE_MESSAGE = 'sum() and other aggregates need a window to be a column: sum(x) OVER ()';

/** The error of derived columns that read each other in a circle, or of one that reads itself. */
function circularError(names: readonly string[], cause?: unknown): DerivedColumnError {
  const cycle = names.map((name) => `"${name}"`);
  return new DerivedColumnError(
    `Circular dependency detected among derived columns: ${cycle.join(', ')}`,
    { code: 'CIRCULAR_DEPENDENCY', details: { cycle }, ...(cause !== undefined && { cause }) },
  );
}

/**
 * The {@link circularError} of the column that reads itself, when that is
 * what DuckDB refused with `err`, else `undefined`. In the layer that makes
 * it, `SELECT *, (a + 1) AS "a" FROM …`, the name is an alias of the same
 * SELECT, and DuckDB says so. It is DuckDB that tells, since the text can
 * look like it in an expression that is fine.
 *
 * @param names - The columns `err` can be about.
 */
function selfReadError(err: unknown, names: readonly string[]): DerivedColumnError | undefined {
  const [, read] =
    /Column "(.*)" referenced that exists in the SELECT clause/.exec(errorText(err)) ?? [];
  if (read === undefined) return undefined;
  const name = names.find((n) => columnNameKey(n) === columnNameKey(read));
  return name === undefined ? undefined : circularError([name], err);
}

/**
 * `defs` with each column after the ones its expression reads, and otherwise
 * in the order given: that very order when no column reads one after it, or
 * when columns seem to read each other, as only a name that is no column's
 * can make them (see {@link columnReads}).
 */
function inReadingOrder(defs: readonly DerivedColumnDef[]): DerivedColumnDef[] {
  const byName = new Map<string, DerivedColumnDef[]>();
  for (const def of defs) {
    const key = columnNameKey(def.name);
    byName.set(key, [...(byName.get(key) ?? []), def]);
  }
  const ordered = new Set<DerivedColumnDef>();
  const open = new Set<DerivedColumnDef>();
  let circular = false;
  const place = (def: DerivedColumnDef): void => {
    if (ordered.has(def)) return;
    if (open.has(def)) {
      circular = true;
      return;
    }
    open.add(def);
    if (def.kind === 'expression') {
      for (const name of columnReads(def.expression)) {
        for (const read of byName.get(name) ?? []) if (read.name !== def.name) place(read);
      }
    }
    open.delete(def);
    ordered.add(def);
  };
  for (const def of defs) place(def);
  return circular ? [...defs] : [...ordered];
}

/** `err` as a `DerivedColumnError`: DuckDB's, as the cause of one coded `EXPRESSION_INVALID`. */
export function toDerivedColumnError(err: unknown): DerivedColumnError {
  return err instanceof DerivedColumnError
    ? err
    : new DerivedColumnError(errorText(err), { code: 'EXPRESSION_INVALID', cause: err });
}

/**
 * The number the next manager made on each bridge takes, which its helper
 * tables are named with. Per bridge, since a bridge is one DuckDB database:
 * two tables sharing one must not share a helper table, nor must the
 * managers one table goes through as it loads new data or undoes a change.
 */
const nextManagerNumbers = new WeakMap<object, number>();

/**
 * How long the app must have sent nothing that may change a table before the
 * VIEW joins by position again: a run of its statements has it do so once.
 */
const REJOIN_DELAY_MS = 500;

/** The DuckDB table a vector column's values are stored in. */
interface HelperTable {
  readonly table: string;
  /** The column of the values: the name the vector column had as they were stored. */
  readonly column: string;
}

/**
 * Owns derived-column lifecycle: validates SQL expressions through DuckDB
 * (binding, without reading a row, the column each would be in the VIEW),
 * maintains a wrapper VIEW (`__dt_view_<baseTableName>__`) over the source
 * table, generates SELECT lists for each derived column, and re-validates
 * dependents on rename / replace. Every change is all or nothing: when one
 * fails, the derived columns and the VIEW are as they were. Composed by the
 * facade; reachable on `/advanced` for power users.
 */
export class DerivedColumnManager {
  /** VIEW name: __dt_view_<baseTableName>__ */
  readonly viewName: string;

  /** Ordered list of derived column info */
  private columns: DerivedColumnInfo[] = [];

  /** Monotonic counter for unique helper table names */
  private nextHelperTableId = 0;
  /**
   * The helper table of each vector column, by the column's info: every
   * helper table this manager made and has not dropped. A change makes the
   * new column's under a name of its own, beside the old column's, and
   * drops the one no column reads once the VIEW is built, or, when the VIEW
   * cannot be, the new one.
   */
  private helperTables = new Map<DerivedColumnInfo, HelperTable>();
  /** The vector columns {@link rebuildColumns} replaces, whose values it may take over. */
  private replaced: DerivedColumnInfo[] = [];
  /** `__dt_vec_<n>_`, `n` this manager's number on its bridge */
  private readonly helperTablePrefix: string;

  /** VIEW name: __dt_rows_<baseTableName>__, see {@link getRowRangeTableName} */
  private readonly rowsViewName: string;
  /** Whether the VIEW joins by position, and {@link rowsViewName} is there beside it. */
  private byPosition = false;
  /** Whether {@link rowsViewName} may be there, in whatever state. */
  private rowsViewMade = false;
  /**
   * How many rows the base table has, when they are stored in the order of
   * their `__rowid__`, 0 to the last, and 0 when they are not. Unknown until
   * asked, and after whatever may have changed them.
   */
  private rowsInPlace: number | undefined;
  /** Goes up when {@link rowsInPlace} is unknown again, also for an answer on its way. */
  private placeVersion = 0;
  /**
   * The VIEW statements that may be the one in force, in the order sent, each
   * as it is without a join by position: those waiting, and the last that
   * landed when it joins by position. {@link leavePosition} sends them again.
   */
  private views: { readonly safe: string }[] = [];
  private stopWatching: (() => void) | null = null;
  private rejoinTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private bridge: WorkerBridge,
    private baseTableName: string,
    private getTotalRows: () => number = () => 0,
  ) {
    this.viewName = `__dt_view_${baseTableName}__`;
    this.rowsViewName = `__dt_rows_${baseTableName}__`;
    const managerNumber = nextManagerNumbers.get(bridge) ?? 0;
    nextManagerNumbers.set(bridge, managerNumber + 1);
    this.helperTablePrefix = `__dt_vec_${managerNumber}_`;
  }

  // --- Public API ---

  /** Returns VIEW name if derived columns exist, base table name otherwise */
  getEffectiveTableName(): string {
    return this.columns.length > 0 ? this.viewName : this.baseTableName;
  }

  /**
   * The relation to read a range of `__rowid__` from: the same columns as
   * {@link getEffectiveTableName}, but joined on `__rowid__`. DuckDB skips to
   * such a range through a `LEFT JOIN`, and reads every row up to the last
   * through a join by position: 1 ms against 90 ms for 128 rows of 12 columns
   * at 5 million. Any other read is faster through the join by position.
   */
  getRowRangeTableName(): string {
    return this.byPosition ? this.rowsViewName : this.getEffectiveTableName();
  }

  /** Returns current derived column info list (copy) */
  getColumns(): DerivedColumnInfo[] {
    return [...this.columns];
  }

  /**
   * Add a derived column. Validates expression (or creates helper table for vectors),
   * detects type via DuckDB, recreates VIEW, returns its info. All or nothing: when
   * any step fails, the derived columns and the VIEW are as they were.
   */
  async addColumn(def: DerivedColumnDef): Promise<DerivedColumnInfo> {
    if (def.kind === 'vector') this.assertNoFractions(def);
    return this.addSavedColumn(def);
  }

  /**
   * {@link addColumn} for a definition that was a column before, in a saved
   * session or an undo entry: with the fractions an integer vector took
   * before they were refused, which DuckDB rounds, as it did then.
   */
  private async addSavedColumn(def: DerivedColumnDef): Promise<DerivedColumnInfo> {
    let info: DerivedColumnInfo;

    if (def.kind === 'expression') {
      // Check for circular dependencies BEFORE SQL validation.
      // This prevents self-referential expressions from passing validation
      // against the VIEW (where the old column would still exist).
      const tentativeInfo: DerivedColumnInfo = {
        def,
        detectedType: 'string', // placeholder
        detectedOriginalType: 'VARCHAR',
      };
      const savedColumns = this.columns;
      this.columns = [...savedColumns, tentativeInfo];
      try {
        this.topologicalSortExpressions();
      } catch (err) {
        this.columns = savedColumns;
        throw err;
      }
      this.columns = savedColumns;

      // Validate expression
      await this.validateExpressionSQL(def.expression, def.name);
      // Detect result type
      info = { def, ...(await this.detectType(def.expression)) };
    } else {
      // Vector column: create helper table
      this.assertVectorLength(def);
      info = this.takeStoredValues(def) ?? (await this.vectorColumnInfo(def));
    }

    await this.commitColumns([...this.columns, info]);
    return info;
  }

  /**
   * Update a derived column's expression/name/values.
   * Validates, recreates VIEW (and helper table if vector). Returns updated info.
   * All or nothing: when any step fails, the column keeps its definition, and a
   * vector column its helper table. Once it has landed, {@link getColumns} has
   * the types it gave the columns that read this one.
   */
  async updateColumn(oldName: string, def: DerivedColumnDef): Promise<DerivedColumnInfo> {
    const oldIndex = this.columns.findIndex((c) => c.def.name === oldName);
    if (oldIndex === -1) {
      throw new DerivedColumnError(`Derived column "${oldName}" not found`, {
        code: 'NOT_FOUND',
        details: { column: oldName },
      });
    }

    // Block rename if other columns depend on this one
    const isRename = oldName !== def.name;
    if (isRename) {
      const dependents = this.getDependents(oldName);
      if (dependents.length > 0) {
        throw new DerivedColumnError(
          `Cannot rename "${oldName}" because it is referenced by: ${dependents.map((d) => `"${d}"`).join(', ')}. Update those columns first.`,
          {
            code: 'EXPRESSION_INVALID',
            details: { column: oldName, dependents },
          },
        );
      }
    }

    let newInfo: DerivedColumnInfo;

    if (def.kind === 'expression') {
      // Cycle detection: tentatively replace and check
      const tentativeInfo: DerivedColumnInfo = {
        def,
        detectedType: 'string',
        detectedOriginalType: 'VARCHAR',
      };
      const savedColumns = [...this.columns];
      this.columns[oldIndex] = tentativeInfo;
      try {
        this.topologicalSortExpressions();
      } catch (err) {
        this.columns = savedColumns;
        throw err;
      }
      this.columns = savedColumns;

      await this.validateExpressionSQL(def.expression, def.name);
      newInfo = { def, ...(await this.detectType(def.expression)) };
    } else {
      this.assertVectorLength(def);
      // A rename hands back the values the column has, a restored one's too.
      const old = this.columns[oldIndex]!.def;
      if (old.kind !== 'vector' || !sameVector(old, def)) this.assertNoFractions(def);
      newInfo = await this.vectorColumnInfo(def);
    }

    // Replace in-place to maintain order. An old vector column's helper
    // table is dropped once the VIEW no longer reads it.
    const columns = [...this.columns];
    columns[oldIndex] = newInfo;
    await this.commitColumns(columns);
    await this.redetectTypesBeside(newInfo);

    return newInfo;
  }

  /**
   * Replace a derived column at the same name with a new definition.
   *
   * Same-name-only — does not support renaming (use {@link updateColumn} for that).
   * Pre-flights every dependent against the proposed new def before touching the
   * VIEW. On dependent incompatibility, throws a `DEPENDENTS_INCOMPATIBLE` error
   * whose `details.dependentsAffected` lists the dependent names and
   * `details.reasons` maps each name to the DuckDB error. All or nothing, as
   * {@link updateColumn} is.
   */
  async replaceColumn(name: string, newDef: DerivedColumnDef): Promise<DerivedColumnInfo> {
    if (newDef.name !== name) {
      throw new DerivedColumnError(
        `replaceColumn does not support renaming: target "${name}" vs new "${newDef.name}". Use updateColumn instead.`,
        { code: 'EXPRESSION_INVALID', details: { target: name, newName: newDef.name } },
      );
    }

    const oldIndex = this.columns.findIndex((c) => c.def.name === name);
    if (oldIndex === -1) {
      throw new DerivedColumnError(`Derived column "${name}" not found`, {
        code: 'NOT_FOUND',
        details: { column: name },
      });
    }

    let newInfo: DerivedColumnInfo;

    if (newDef.kind === 'expression') {
      // 1. Validate the new expression in isolation against the current VIEW.
      await this.validateExpressionSQL(newDef.expression, newDef.name);

      // 2. Detect the new expression's result type.
      newInfo = { def: newDef, ...(await this.detectType(newDef.expression)) };

      // 3. Cycle check with tentative in-memory swap.
      const savedColumns = [...this.columns];
      this.columns[oldIndex] = newInfo;
      try {
        this.topologicalSortExpressions();
      } catch (err) {
        this.columns = savedColumns;
        throw err;
      }
      this.columns = savedColumns;

      // 4. CTE-based pre-flight of every dependent against the proposed new def.
      const reasons = await this.validateDependentsAgainst(name, newDef);
      if (Object.keys(reasons).length > 0) {
        throw new DerivedColumnError(
          `Replacing "${name}" would break ${Object.keys(reasons).length} dependent column(s): ${Object.keys(
            reasons,
          )
            .map((d) => `"${d}"`)
            .join(', ')}`,
          {
            code: 'DEPENDENTS_INCOMPATIBLE',
            details: {
              column: name,
              dependentsAffected: Object.keys(reasons),
              reasons,
            },
          },
        );
      }
    } else {
      this.assertVectorLength(newDef);
      this.assertNoFractions(newDef);
      // For vector replace, defer helper-table creation until after dependent
      // pre-flight (dependents of a vector are empty in practice, but we still
      // run the check for symmetry and to catch forward-compat regressions).
      const reasons = await this.validateDependentsAgainst(name, newDef);
      if (Object.keys(reasons).length > 0) {
        throw new DerivedColumnError(
          `Replacing vector "${name}" would break ${Object.keys(reasons).length} dependent column(s): ${Object.keys(reasons).join(', ')}`,
          {
            code: 'DEPENDENTS_INCOMPATIBLE',
            details: {
              column: name,
              dependentsAffected: Object.keys(reasons),
              reasons,
            },
          },
        );
      }
      newInfo = await this.vectorColumnInfo(newDef);
    }

    // The new vector column's helper table stands beside the old column's
    // until the VIEW reads it, and the one no column reads is dropped.
    const columns = [...this.columns];
    columns[oldIndex] = newInfo;
    await this.commitColumns(columns);
    await this.redetectTypesBeside(newInfo);

    return newInfo;
  }

  /**
   * Remove a derived column. Drops helper table if vector.
   * Recreates VIEW without column, or drops VIEW entirely if last derived column.
   * All or nothing: when the VIEW cannot be rebuilt or dropped, the column stays,
   * with its helper table.
   */
  async removeColumn(name: string): Promise<void> {
    const index = this.columns.findIndex((c) => c.def.name === name);
    if (index === -1) {
      throw new DerivedColumnError(`Derived column "${name}" not found`, {
        code: 'NOT_FOUND',
        details: { column: name },
      });
    }

    // Block deletion if other columns depend on this one
    const dependents = this.getDependents(name);
    if (dependents.length > 0) {
      throw new DerivedColumnError(
        `Cannot delete "${name}" because it is referenced by: ${dependents.map((d) => `"${d}"`).join(', ')}. Delete those columns first.`,
        {
          code: 'EXPRESSION_INVALID',
          details: { column: name, dependents },
        },
      );
    }

    // Recreate or drop VIEW, then drop the helper table of a vector column.
    await this.commitColumns(this.columns.filter((_, i) => i !== index));
  }

  /**
   * Validate an expression without adding it. For UI preview/validation button.
   */
  async validateExpression(
    expression: string,
    alias?: string,
  ): Promise<{
    valid: boolean;
    type?: DataType;
    originalType?: string;
    error?: string;
  }> {
    try {
      await this.validateExpressionSQL(expression, alias ?? '__test__');
      const typeInfo = await this.detectType(expression);
      return {
        valid: true,
        type: typeInfo.detectedType,
        originalType: typeInfo.detectedOriginalType,
      };
    } catch (err) {
      return {
        valid: false,
        error: this.cleanErrorMessage(err),
      };
    }
  }

  /**
   * Build completion context for editor autocompletion.
   * Lists all base + derived column names with types.
   */
  getCompletionContext(baseSchema: ColumnSchema[]): CompletionContext {
    const columns: CompletionContext['columns'] = [];

    for (const col of baseSchema) {
      if (!col.isDerived) {
        columns.push({
          name: col.name,
          type: col.originalType,
          isDerived: false,
        });
      }
    }

    for (const info of this.columns) {
      columns.push({
        name: info.def.name,
        type: info.detectedOriginalType,
        isDerived: true,
      });
    }

    return { columns };
  }

  /**
   * Make `defs` the derived columns, in place of those there are, for an undo
   * or a redo: {@link restoreColumns}, but that the stored values of a vector
   * column of this manager serve the one of `defs` that has the same, under
   * whatever name. Storing them takes a statement for each thousand, and the
   * VIEW, which is built anew, next to nothing.
   */
  async rebuildColumns(
    defs: DerivedColumnDef[],
    columnNames?: readonly string[],
    onSkipped?: (def: DerivedColumnDef, error: DerivedColumnError) => void,
  ): Promise<ColumnSchema[]> {
    const hadView = this.columns.length > 0;
    this.replaced = this.vectors();
    this.columns = [];
    try {
      if (hadView) {
        await this.recreateView().catch(() => {
          // Best-effort: the first column replaces it.
        });
      }
      return await this.restoreColumns(defs, columnNames, onSkipped);
    } finally {
      this.replaced = [];
      await this.dropUnusedHelperTables();
    }
  }

  /**
   * Recreate all derived columns from saved definitions, for a session
   * restore. Creates helper tables for vectors, then creates VIEW.
   *
   * Each column is added once the ones its expression reads are there, since
   * an edit can make a column read one after it in the list. The columns
   * keep the order of the list.
   *
   * Skips columns that fail with a warning: one whose expression no longer
   * binds, and one named as a column of `columnNames` or one restored before
   * it, ignoring the case of ASCII letters as DuckDB does (`Total` beside
   * `total`, which the VIEW would rename `Total_1`, so that reads of "Total"
   * returned `total`'s values), or `__rowid__` in any case.
   *
   * @param columnNames - The names of the columns of the table itself, which
   *   the derived columns are restored beside.
   * @param onSkipped - Told of each column skipped, with why. An error of
   *   DuckDB's is the `cause` of one coded `EXPRESSION_INVALID`.
   */
  async restoreColumns(
    defs: DerivedColumnDef[],
    columnNames: readonly string[] = [],
    onSkipped?: (def: DerivedColumnDef, error: DerivedColumnError) => void,
  ): Promise<ColumnSchema[]> {
    const restored = new Map<DerivedColumnDef, ColumnSchema>();

    for (const def of inReadingOrder(defs)) {
      try {
        const taken = takenColumnName(def.name, [
          ...columnNames,
          ...this.columns.map((c) => c.def.name),
        ]);
        if (taken !== undefined) {
          throw new DerivedColumnError(
            `Column name "${def.name}" is taken by the column "${taken}"${taken === def.name ? '' : ' (column names ignore letter case)'}`,
            { code: 'DUPLICATE_NAME', details: { column: def.name, taken } },
          );
        }
        const info = await this.addSavedColumn(def);
        restored.set(def, {
          name: def.name,
          type: info.detectedType,
          nullable: true,
          originalType: info.detectedOriginalType,
          isDerived: true,
          expression: def.kind === 'expression' ? def.expression : undefined,
        });
      } catch (err) {
        console.warn(`Failed to restore derived column "${def.name}":`, err);
        onSkipped?.(def, toDerivedColumnError(err));
      }
    }

    const place = new Map(defs.map((def, i) => [def, i]));
    this.columns.sort((a, b) => (place.get(a.def) ?? -1) - (place.get(b.def) ?? -1));
    return defs.flatMap((def) => restored.get(def) ?? []);
  }

  /** Clean up: drop VIEW, drop all helper tables */
  async destroy(): Promise<void> {
    this.stopWatching?.();
    this.stopWatching = null;
    this.forgetPlace();
    // Drop every helper table this manager made and has not dropped: its
    // vector columns', and one a failed change could not drop.
    for (const { table } of [...this.helperTables.values()]) {
      try {
        await this.query(`DROP TABLE IF EXISTS ${quoteIdentifier(table)}`);
      } catch {
        // Best-effort cleanup
      }
    }

    // Drop VIEW
    this.columns = [];
    try {
      await this.recreateView();
    } catch {
      // Best-effort cleanup
    }

    this.helperTables.clear();
    this.nextHelperTableId = 0;
  }

  // --- Dependency tracking ---

  /**
   * The derived columns the expression of the column `ownName` reads, by
   * {@link columnReads}. Never itself, which DuckDB refuses (see
   * {@link circularError}): a name only looks like a read of the column in
   * `list_transform(l, lambda year: year + 1)`, and a column that read
   * itself could be neither built beside another nor deleted.
   */
  private getExpressionDependencies(expression: string, ownName: string): Set<string> {
    const reads = columnReads(expression);
    const deps = new Set<string>();
    for (const { def } of this.columns) {
      if (def.name !== ownName && reads.has(columnNameKey(def.name))) deps.add(def.name);
    }
    return deps;
  }

  /**
   * Return expression columns in dependency order using Kahn's algorithm.
   * Throws if a circular dependency is detected.
   * Operates only on expression columns — vectors have no dependencies.
   */
  private topologicalSortExpressions(): DerivedColumnInfo[] {
    const expressions = this.columns.filter((c) => c.def.kind === 'expression');
    if (expressions.length <= 1) return expressions;

    const exprNames = new Set(expressions.map((c) => c.def.name));
    const exprMap = new Map(expressions.map((c) => [c.def.name, c]));

    // Build adjacency: for each column, which other expression columns does it depend on?
    const deps = new Map<string, Set<string>>();
    for (const col of expressions) {
      const allDeps = this.getExpressionDependencies(
        (col.def as { expression: string }).expression,
        col.def.name,
      );
      // Only keep dependencies on other expression columns
      deps.set(col.def.name, new Set([...allDeps].filter((d) => exprNames.has(d))));
    }

    // Kahn's algorithm
    const inDegree = new Map<string, number>();
    for (const [name, d] of deps) {
      inDegree.set(name, d.size);
    }

    const queue: string[] = [];
    for (const [name, degree] of inDegree) {
      if (degree === 0) queue.push(name);
    }

    const sorted: string[] = [];
    while (queue.length > 0) {
      const name = queue.shift()!;
      sorted.push(name);

      for (const [other, otherDeps] of deps) {
        if (otherDeps.has(name)) {
          otherDeps.delete(name);
          const newDegree = inDegree.get(other)! - 1;
          inDegree.set(other, newDegree);
          if (newDegree === 0) {
            queue.push(other);
          }
        }
      }
    }

    if (sorted.length !== expressions.length) {
      throw circularError(
        expressions.map((c) => c.def.name).filter((name) => !sorted.includes(name)),
      );
    }

    return sorted.map((name) => exprMap.get(name)!);
  }

  /**
   * Return names of expression columns that directly reference the given column.
   * Used for deletion protection and rename blocking.
   */
  getDependents(columnName: string): string[] {
    const dependents: string[] = [];
    for (const col of this.columns) {
      if (col.def.kind === 'expression') {
        const deps = this.getExpressionDependencies(
          (col.def as { expression: string }).expression,
          col.def.name,
        );
        if (deps.has(columnName)) {
          dependents.push(col.def.name);
        }
      }
    }
    return dependents;
  }

  // --- Private implementation ---

  /** Send `sql`, about the VIEW and the tables it reads, which whoever changes them accounts for. */
  private query<T = Record<string, unknown>>(
    sql: string,
    priority?: QueryOptions['priority'],
  ): Promise<T[]> {
    return this.bridge.query<T>(sql, undefined, {
      own: true,
      ...(priority === undefined ? {} : { priority }),
    });
  }

  /**
   * Table name to use for validation and type detection queries.
   * Uses the VIEW (which includes all existing derived columns) when available,
   * falls back to the base table when no derived columns exist yet.
   */
  private get validationTableName(): string {
    return this.columns.length > 0 ? this.viewName : this.baseTableName;
  }

  /**
   * Validate expression as the column of the VIEW it would be: binds the
   * VIEW's layer for it, `SELECT *, (<expr>) AS "<alias>" FROM
   * "<view_or_base>"` (see {@link layerSelect}), without reading a row (see
   * {@link bindOnly}). An aggregate binds alone, as `SELECT sum(price) FROM
   * t`, and not beside the other columns, where DuckDB asks for one of them,
   * often `__rowid__`, to be grouped by: it is refused with what to write
   * instead. Whether the expression has one value for each row is for
   * {@link detectType} to check.
   */
  private async validateExpressionSQL(expression: string, alias: string): Promise<void> {
    const sql = bindOnly(layerSelect(expression, alias, quoteIdentifier(this.validationTableName)));
    try {
      await this.query(sql);
    } catch (err) {
      if (/must appear in the GROUP BY clause/i.test(errorText(err))) {
        throw new DerivedColumnError(AGGREGATE_MESSAGE, { code: 'EXPRESSION_INVALID', cause: err });
      }
      throw selfReadError(err, [alias]) ?? err;
    }
  }

  /**
   * Enforce that a vector column's values array has exactly one entry per base
   * table row. Short arrays previously produced silent NULLs via the rowid
   * LEFT JOIN; long arrays silently dropped entries.
   */
  private assertVectorLength(def: VectorColumnDef): void {
    const expected = this.getTotalRows();
    const actual = def.values.length;
    if (expected > 0 && actual !== expected) {
      throw new DerivedColumnError(
        `Vector column "${def.name}" has ${actual} values but the table has ${expected} rows`,
        {
          code: 'VECTOR_LENGTH_MISMATCH',
          details: { column: def.name, expected, actual },
        },
      );
    }
  }

  /** Refuse an integer vector that holds a fraction, naming the first. */
  private assertNoFractions(def: VectorColumnDef): void {
    const index = firstFraction(def);
    if (index === -1) return;
    const value = def.values[index];
    throw new DerivedColumnError(
      `Vector column "${def.name}" is an integer column, but values[${index}] is ${String(value).trim()}. ` +
        `Round the values, or give the column vectorType 'float'`,
      { code: 'EXPRESSION_INVALID', details: { column: def.name, index, value } },
    );
  }

  /**
   * Pre-flight every dependent's expression against a tentative replacement of
   * `oldName` with `newDef`, without mutating the real VIEW. Walks dependents
   * in topological order and builds a scratch CTE per dependent that includes
   * the new expression (and any previously-validated intermediate dependents
   * it transitively depends on). Returns a map of `dependentName → duckdbError`
   * for failures; an empty map means the replacement is safe.
   *
   * Vector replacements cannot have dependents (vectors are terminal in the
   * dependency graph), so this returns an empty map when `newDef.kind === 'vector'`.
   */
  private async validateDependentsAgainst(
    oldName: string,
    newDef: DerivedColumnDef,
  ): Promise<Record<string, string>> {
    const reasons: Record<string, string> = {};

    // Collect the transitive set of expression columns that depend on `oldName`.
    const directDependents = new Set(this.getDependents(oldName));
    if (directDependents.size === 0) return reasons;

    // Build transitive closure by repeatedly expanding via getDependents.
    const transitive = new Set<string>(directDependents);
    let frontier: string[] = [...directDependents];
    while (frontier.length > 0) {
      const next: string[] = [];
      for (const depName of frontier) {
        for (const innerDep of this.getDependents(depName)) {
          if (!transitive.has(innerDep)) {
            transitive.add(innerDep);
            next.push(innerDep);
          }
        }
      }
      frontier = next;
    }

    // Topologically order the transitive dependents so earlier CTE layers feed
    // later ones. Reuse the manager's existing sort, then filter to our set.
    const sortedAll = this.topologicalSortExpressions();
    const sortedDependents = sortedAll.filter((info) => transitive.has(info.def.name));

    // Build scratch CTE SQL. Layer 0 = base table + the replacement. Layers 1..N =
    // each dependent in topo order. We validate by running `SELECT (<depExpr>)
    // FROM <lastLayer> LIMIT 0` at each layer. Any dependent that fails gets
    // its error captured; validation of later dependents continues using the
    // dependent's original expression (best-effort enumeration).
    const replacementExpr =
      newDef.kind === 'expression' ? (newDef as { expression: string }).expression : null;

    if (replacementExpr === null) {
      // Vector replacements produce a fixed type; no expression to inject.
      // For dependents that reference the vector column, the column still
      // exists with its new DuckDB type. Validate each dependent against a
      // scratch CTE that shadows the vector column with a CAST to the new type.
      const newVectorType = (newDef as VectorColumnDef).vectorType;
      const duckdbType = this.vectorTypeToDuckDBType(newVectorType);
      for (const depInfo of sortedDependents) {
        const depExpr = (depInfo.def as { expression: string }).expression;
        const preflightCTE = `WITH __dt_preflight AS (SELECT * REPLACE (CAST(${quoteIdentifier(oldName)} AS ${duckdbType}) AS ${quoteIdentifier(oldName)}) FROM ${quoteIdentifier(this.validationTableName)})`;
        const sql = `${preflightCTE} ${bindOnly(`SELECT (${depExpr}) AS ${quoteIdentifier(depInfo.def.name)} FROM __dt_preflight`)}`;
        try {
          await this.query(sql);
        } catch (err) {
          reasons[depInfo.def.name] = this.cleanErrorMessage(err);
        }
      }
      return reasons;
    }

    // Expression replacement. Build a layered CTE where layer 0 replaces
    // `oldName` with `(newExpr)` and subsequent layers add each intermediate
    // dependent so transitive dependents see the correct type.
    const cteLayers: string[] = [];
    const baseCTE = `__dt_preflight_0 AS (SELECT * REPLACE ((${replacementExpr}) AS ${quoteIdentifier(oldName)}) FROM ${quoteIdentifier(this.validationTableName)})`;
    cteLayers.push(baseCTE);

    let prevLayer = '__dt_preflight_0';
    for (let i = 0; i < sortedDependents.length; i++) {
      const depInfo = sortedDependents[i]!;
      const depExpr = (depInfo.def as { expression: string }).expression;
      const layerName = `__dt_preflight_${i + 1}`;

      // Validate the dependent's expression against the previous layer.
      const validateSql = `WITH ${cteLayers.join(', ')} ${bindOnly(`SELECT (${depExpr}) AS ${quoteIdentifier(depInfo.def.name)} FROM ${prevLayer}`)}`;
      try {
        await this.query(validateSql);
      } catch (err) {
        reasons[depInfo.def.name] = this.cleanErrorMessage(err);
        // Continue validating remaining dependents; the failed layer will
        // silently carry the original (pre-replace) column into subsequent
        // layers, which is enough to keep enumeration going.
      }

      // Add this dependent as a layer for subsequent transitive dependents.
      cteLayers.push(
        `${layerName} AS (SELECT *, (${depExpr}) AS ${quoteIdentifier(depInfo.def.name)} FROM ${prevLayer})`,
      );
      prevLayer = layerName;
    }

    return reasons;
  }

  /**
   * Detect type: `DESCRIBE SELECT (<expr>) AS v FROM "<view_or_base>"`, then
   * mapDuckDBType().
   *
   * DESCRIBE binds the query without running it, so the type is known on an
   * empty table too: a `typeof()` over the rows had none to read there, and
   * fell back to `VARCHAR`.
   *
   * Its QUALIFY binds the expression once more, where DuckDB refuses UNNEST
   * ("UNNEST not supported here"): `unnest(tags)`, and an unnest in a CASE or
   * behind a macro such as `generate_subscripts`, which return a row for each
   * element of a list and none for an empty one. As a column, one gave the
   * VIEW more rows than the table, or fewer, with `__rowid__` repeated. An
   * unnest in a subquery, `(SELECT max(u) FROM unnest(tags) AS x(u))`, is one
   * value, and binds. QUALIFY takes window functions, and needs one: the
   * `row_number() OVER ()`. It refuses a star expression too, which a column
   * takes (`COLUMNS('price') * 2`): one is described without it, unchecked.
   */
  private async detectType(expression: string): Promise<{
    detectedType: DataType;
    detectedOriginalType: string;
  }> {
    const describe = `DESCRIBE SELECT (${expression}) AS v FROM ${quoteIdentifier(this.validationTableName)}`;
    let rows: { column_name: string; column_type: string }[];
    try {
      rows = await this.query(
        `${describe} QUALIFY row_number() OVER () > 0 AND (${expression}) IS NOT NULL`,
      );
    } catch (err) {
      const text = errorText(err);
      if (/UNNEST not supported here/i.test(text)) {
        throw new DerivedColumnError(SET_RETURNING_MESSAGE, {
          code: 'EXPRESSION_INVALID',
          cause: err,
        });
      }
      if (!/STAR expression is not supported here/i.test(text)) throw err;
      rows = await this.query(describe);
    }
    const originalType = rows[0]?.column_type ?? 'VARCHAR';
    return {
      detectedType: mapDuckDBType(originalType),
      detectedOriginalType: originalType,
    };
  }

  /**
   * A vector column's info, with its helper table made and its values
   * INSERTed in batches. The table is named
   * `__dt_vec_<manager>_<sanitizedName>_<id>__`, `<manager>` this manager's
   * number on its bridge and `<id>` the table's number in this manager: no
   * two tables in one DuckDB database share a name, and the table of an
   * update stands beside the one it replaces until the VIEW reads it. When a
   * step fails, the table stays listed, for the next change or
   * {@link destroy} to drop.
   */
  private async vectorColumnInfo(def: VectorColumnDef): Promise<DerivedColumnInfo> {
    const duckdbType = this.vectorTypeToDuckDBType(def.vectorType);
    const info: DerivedColumnInfo = {
      def,
      detectedType: mapDuckDBType(duckdbType),
      detectedOriginalType: duckdbType,
    };
    const sanitized = def.name.replace(/[^a-zA-Z0-9]/g, '_');
    const tableName = `${this.helperTablePrefix}${sanitized}_${this.nextHelperTableId++}__`;
    this.helperTables.set(info, { table: tableName, column: def.name });

    // Dropped first, as a CREATE TABLE of a name taken fails.
    await this.query(`DROP TABLE IF EXISTS ${quoteIdentifier(tableName)}`);

    // Create table
    await this.query(
      `CREATE TABLE ${quoteIdentifier(tableName)} (__rowid__ BIGINT, ${quoteIdentifier(def.name)} ${duckdbType})`,
    );

    // Insert values in batches. Iterate by index so both plain arrays and
    // TypedArrays (Uint8Array etc.) work — TypedArray.prototype.map returns
    // another TypedArray that coerces string callbacks to NaN→0.
    const values = def.values;
    for (let i = 0; i < values.length; i += VECTOR_BATCH_SIZE) {
      const end = Math.min(i + VECTOR_BATCH_SIZE, values.length);
      const parts: string[] = [];
      for (let j = i; j < end; j++) {
        parts.push(`(${j}, ${vectorValueSQL(values[j], def.vectorType)})`);
      }
      await this.query(`INSERT INTO ${quoteIdentifier(tableName)} VALUES ${parts.join(', ')}`);
    }
    return info;
  }

  /** `def` over the values stored for one of the {@link replaced} columns, if they are its own. */
  private takeStoredValues(def: VectorColumnDef): DerivedColumnInfo | undefined {
    const index = this.replaced.findIndex((info) => sameVector(info.def as VectorColumnDef, def));
    if (index === -1) return undefined;
    const [stored] = this.replaced.splice(index, 1);
    const info = { ...stored!, def };
    this.helperTables.set(info, this.helperTableOf(stored!));
    this.helperTables.delete(stored!);
    return info;
  }

  /** The helper table of a vector column, by its info. */
  private helperTableOf(info: DerivedColumnInfo): HelperTable {
    const helper = this.helperTables.get(info);
    if (helper === undefined) {
      throw new ConfigurationError(`No helper table for column "${info.def.name}"`, {
        code: 'INVARIANT',
        details: { column: info.def.name },
      });
    }
    return helper;
  }

  /**
   * Make `columns` the derived columns: build the VIEW for them, or drop it
   * for none, then drop the helper tables none of them reads. All or
   * nothing: when the VIEW cannot be built or dropped, the columns are left
   * as they were, and so is the VIEW (a CREATE OR REPLACE VIEW that fails
   * leaves the one there was), and the helper tables made for the change
   * are dropped.
   */
  private async commitColumns(columns: DerivedColumnInfo[]): Promise<void> {
    const previous = this.columns;
    this.columns = columns;
    try {
      await this.recreateView();
    } catch (err) {
      this.columns = previous;
      await this.dropUnusedHelperTables();
      // An edited column was there to read when its expression was checked.
      const names = columns.map((c) => c.def.name);
      throw selfReadError(err, names) ?? err;
    }
    await this.dropUnusedHelperTables();
  }

  /**
   * Read the types of the expression columns besides `edited` again, once
   * the VIEW has its new definition: one that reads it, directly or through
   * others, can have another type now. {@link getColumns} then has an info
   * of its own for each that does. All of them are read, in one DESCRIBE,
   * since the text does not tell every reader (`COLUMNS('…')`).
   */
  private async redetectTypesBeside(edited: DerivedColumnInfo): Promise<void> {
    if (!this.columns.some((c) => c !== edited && c.def.kind === 'expression')) return;
    try {
      const rows = await this.query<{ column_name: string; column_type: string }>(
        `DESCRIBE ${quoteIdentifier(this.viewName)}`,
      );
      const types = new Map(rows.map((row) => [row.column_name, row.column_type]));
      this.columns = this.columns.map((info) => {
        const type = types.get(info.def.name);
        if (info === edited || info.def.kind === 'vector') return info;
        if (type === undefined || type === info.detectedOriginalType) return info;
        return { ...info, detectedType: mapDuckDBType(type), detectedOriginalType: type };
      });
    } catch {
      // The edit itself has landed: the types stay as they were.
    }
  }

  /**
   * Drop the helper tables no derived column reads. Best-effort: one whose
   * DROP fails stays listed, for a later change or {@link destroy} to drop.
   */
  private async dropUnusedHelperTables(): Promise<void> {
    for (const [info, { table }] of [...this.helperTables]) {
      if (this.columns.includes(info) || this.replaced.includes(info)) continue;
      try {
        await this.query(`DROP TABLE IF EXISTS ${quoteIdentifier(table)}`);
        this.helperTables.delete(info);
      } catch {
        // Stays listed.
      }
    }
  }

  /** Map VectorDataType to DuckDB type string */
  private vectorTypeToDuckDBType(vt: VectorDataType): string {
    switch (vt) {
      case 'integer':
        return 'BIGINT';
      case 'float':
        return 'DOUBLE';
      case 'decimal':
        return 'DECIMAL(18,6)';
      case 'string':
        return 'VARCHAR';
      case 'boolean':
        return 'BOOLEAN';
      case 'uuid':
        return 'UUID';
      case 'date':
        return 'DATE';
      case 'timestamp':
        return 'TIMESTAMP';
      case 'time':
        return 'TIME';
      case 'interval':
        return 'INTERVAL';
    }
  }

  /**
   * Build the VIEW for the columns there are, or drop it for none: first
   * with a `LEFT JOIN`, which is right whatever became of the base table,
   * then by position where that gives the same ({@link joinByPosition}).
   */
  private async recreateView(): Promise<void> {
    await this.sendView(
      this.columns.length > 0
        ? this.viewSQL(this.viewName)
        : `DROP VIEW IF EXISTS ${quoteIdentifier(this.viewName)}`,
    );
    this.byPosition = false;
    if (this.vectors().length > 0) await this.joinByPosition();
    else if (this.rowsViewMade) await this.dropRowsView();
  }

  /**
   * The statement that creates the VIEW `name` for the columns there are.
   *
   * Structure:
   *   WITH __dt_base AS (SELECT t.*, [vector JOINs] FROM base t ...),
   *        __dt_layer_1 AS (SELECT *, (expr) AS col FROM __dt_base),
   *        __dt_layer_2 AS (SELECT *, (expr) AS col FROM __dt_layer_1),
   *        ...
   *   SELECT * FROM __dt_layer_N
   *
   * Vector columns go in the base CTE (JOINed via rowid, which is only
   * available on physical tables). Expression columns are topologically
   * sorted so each layer can reference columns from all previous layers.
   */
  private viewSQL(name: string, byPosition = false): string {
    // --- Base CTE: base table columns + vector columns ---
    const baseSelectParts: string[] = ['t.*'];
    const joinParts: string[] = [];

    this.vectors().forEach((info, i) => {
      const alias = `h${i + 1}`;
      const { table, column } = this.helperTableOf(info);
      const stored = `${alias}.${quoteIdentifier(column)}`;
      baseSelectParts.push(
        column === info.def.name ? stored : `${stored} AS ${quoteIdentifier(info.def.name)}`,
      );
      // Join on the explicit `__rowid__` column synthesized at load time.
      // DuckDB's implicit `rowid` pseudo-column is reassigned whenever a
      // table is rewritten (e.g. by CREATE TABLE AS SELECT), so joining on
      // it is not stable; `__rowid__` survives rewrites.
      joinParts.push(
        byPosition
          ? ` POSITIONAL JOIN ${quoteIdentifier(table)} ${alias}`
          : ` LEFT JOIN ${quoteIdentifier(table)} ${alias} ON t.__rowid__ = ${alias}.__rowid__`,
      );
    });

    const ctes = [
      `__dt_base AS (SELECT ${baseSelectParts.join(', ')} FROM ${quoteIdentifier(this.baseTableName)} t${joinParts.join('')})`,
    ];

    // --- Expression layers: one CTE per expression column in dependency order ---
    let prevLayer = '__dt_base';
    this.topologicalSortExpressions().forEach((info, i) => {
      const layerName = `__dt_layer_${i + 1}`;
      const expr = (info.def as { expression: string }).expression;
      ctes.push(`${layerName} AS (${layerSelect(expr, info.def.name, prevLayer)})`);
      prevLayer = layerName;
    });

    return `CREATE OR REPLACE VIEW ${quoteIdentifier(name)} AS WITH ${ctes.join(', ')} SELECT * FROM ${prevLayer}`;
  }

  private vectors(): DerivedColumnInfo[] {
    return this.columns.filter((c) => c.def.kind === 'vector');
  }

  /** Best-effort: one whose DROP fails stays noted, for a later change or {@link destroy}. */
  private async dropRowsView(): Promise<void> {
    try {
      await this.query(`DROP VIEW IF EXISTS ${quoteIdentifier(this.rowsViewName)}`);
      this.rowsViewMade = false;
    } catch {
      // Nothing reads it.
    }
  }

  /** Send a statement about the VIEW, `safe` being the same without a join by position. */
  private async sendView(
    sql: string,
    safe = sql,
    priority?: QueryOptions['priority'],
  ): Promise<void> {
    const view = { safe };
    this.views.push(view);
    try {
      await this.query(sql, priority);
    } catch (err) {
      // The VIEW there was is still in force.
      this.views = this.views.filter((other) => other !== view);
      throw err;
    }
    const at = this.views.indexOf(view);
    this.views.splice(0, sql === safe ? at + 1 : at);
  }

  /**
   * Join the vector columns' stored values by position, which costs a query
   * next to nothing, where a `LEFT JOIN` hashes every one of them for each
   * query, also for one that reads no vector column: 160 ms against 8 ms to
   * count the rows of a filter at 5 million rows.
   *
   * By position, the values are right only while the base table's rows are
   * stored in the order of their `__rowid__` with none missing, as a load
   * stores them and only SQL of the app's own can change. So this looks
   * first, and {@link watchApp} has the VIEW joined on `__rowid__` again
   * before such SQL runs. Best-effort: the VIEW with the `LEFT JOIN` stays
   * where this cannot be told.
   */
  private async joinByPosition(): Promise<void> {
    // A bridge that is not the library's own does not tell.
    if (!this.watchApp()) return;
    if (this.rowsInPlace === undefined) await this.findRowsInPlace();
    // From here to the sending nothing is awaited: the app sends nothing in between.
    const vectors = this.vectors();
    const rows = this.rowsInPlace;
    if (!rows || vectors.length === 0) return;
    if (vectors.some(({ def }) => (def as VectorColumnDef).values.length !== rows)) return;

    const version = this.placeVersion;
    this.rowsViewMade = true;
    try {
      // `'high'`, as what leavePosition() sends, so that they run in the order sent.
      await Promise.all([
        this.query(this.viewSQL(this.rowsViewName), 'high'),
        this.sendView(this.viewSQL(this.viewName, true), this.viewSQL(this.viewName), 'high'),
      ]);
      if (version === this.placeVersion) this.byPosition = true;
    } catch {
      // The VIEW there was stays.
    }
  }

  /** Have {@link leavePosition} called before the app's own SQL runs. */
  private watchApp(): boolean {
    this.stopWatching ??=
      this.bridge.watchOutside?.({
        before: () => this.leavePosition(),
        after: () => {
          this.rejoinTimer = setTimeout(() => {
            if (this.vectors().length > 0) void this.joinByPosition();
          }, REJOIN_DELAY_MS);
        },
      }) ?? null;
    return this.stopWatching !== null;
  }

  /** Have the VIEW join on `__rowid__` before whatever the app is sending runs. */
  private leavePosition(): void {
    this.forgetPlace();
    for (const { safe } of this.views.splice(0)) {
      // One that fails was refused the first time too, or its tables are gone.
      this.query(safe, 'high').catch(() => undefined);
    }
  }

  private forgetPlace(): void {
    clearTimeout(this.rejoinTimer);
    this.placeVersion++;
    this.rowsInPlace = undefined;
    this.byPosition = false;
  }

  /**
   * Learn {@link rowsInPlace}, unless the app begins to change tables
   * meanwhile. What it sent before, the worker runs before this.
   */
  private async findRowsInPlace(): Promise<void> {
    const version = this.placeVersion;
    try {
      // Numbers the rows as a join by position meets them, 11 ms for 5 million.
      const [found] = await this.query<{ n: number }>(
        `SELECT count(*) AS n FROM (SELECT __rowid__ = row_number() OVER () - 1 AS in_place` +
          ` FROM ${quoteIdentifier(this.baseTableName)}) HAVING bool_and(in_place)`,
      );
      if (version === this.placeVersion) this.rowsInPlace = found ? Number(found.n) : 0;
    } catch {
      // Stays unknown.
    }
  }

  /** Extract a clean error message from a DuckDB error */
  private cleanErrorMessage(err: unknown): string {
    if (err instanceof Error) {
      // Strip common DuckDB prefixes
      return err.message
        .replace(
          /^(Catalog Error|Parser Error|Binder Error|Runtime Error|Conversion Error):\s*/i,
          '',
        )
        .trim();
    }
    return String(err);
  }
}
