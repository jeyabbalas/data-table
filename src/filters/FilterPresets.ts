/**
 * Manages named, JSON-serialisable snapshots of a table's filter state
 * (a.k.a. "presets"): save / load / delete / rename / list / import / export.
 *
 * `createDataTable()` attaches one automatically when `presets: true`
 * (default); reach for a manual instance when you want to share the same
 * preset list across multiple tables on a page (dashboard scenarios) or
 * when plugging presets into app-level flows such as URL state or cloud
 * sync.
 *
 * @example
 * import {
 *   FilterPresetManager,
 *   createDataTable,
 * } from '@jeyabbalas/data-table';
 *
 * // Share one preset list across two tables:
 * const presetManager = new FilterPresetManager();
 * await createDataTable({ container: '#one', data: csvA, presetManager });
 * await createDataTable({ container: '#two', data: csvB, presetManager });
 *
 * // Round-trip presets to disk:
 * const json = presetManager.exportJSON();
 * localStorage.setItem('my-presets', json);
 * presetManager.importJSON(localStorage.getItem('my-presets')!);
 *
 * @see FilterPreset
 * @see FilterPresetCollection
 * @see ../../docs/guides/filter-presets.md
 */

import type { StateActions } from '../core/Actions';
import { ConfigurationError } from '../core/errors';
import { randomId } from '../core/randomId';
import { createSignal } from '../core/Signal';
import type { Signal } from '../core/Signal';
import type { SortColumn } from '../core/types';
import { serializeFilter, deserializeFilter, isDateWrapper } from '../persistence/SessionStore';
import type { SerializedFilter } from '../persistence/types';
import { ANNOTATED_FILTER_COLUMN, isAnnotationSeverity } from './annotatedFilters';
import type { FilterPreset, FilterPresetCollection } from './FilterPresetTypes';
import type { Filter } from './FilterTypes';

const VALID_PATTERN_MODES = new Set(['contains', 'starts', 'ends', 'regex']);

/**
 * The `valueType`s each filter type that reads one understands. An imported
 * filter naming another — from a later version, say — is skipped as invalid,
 * like an unknown filter type, rather than run as a comparison it was not
 * written for.
 */
const KNOWN_VALUE_TYPES: Readonly<Record<string, readonly unknown[]>> = {
  range: ['interval', 'time'],
  point: ['text'],
  set: ['text'],
  'not-set': ['text'],
};

/** Known filter type discriminants for import validation */
const KNOWN_FILTER_TYPES = new Set([
  'range',
  'point',
  'set',
  'not-set',
  'null',
  'not-null',
  'pattern',
  'raw-sql',
  'annotated',
]);

/**
 * Whether `value`, as a file holds it, has a date that does not exist, such
 * as `{ "__date__": "2024-13-45" }`. Read, it is an `Invalid Date`, which
 * matches no row and which no session can be saved with.
 */
function holdsInvalidDate(value: unknown): boolean {
  if (isDateWrapper(value)) return Number.isNaN(Date.parse(value.__date__));
  return typeof value === 'object' && value !== null && Object.values(value).some(holdsInvalidDate);
}

/** Whether `filter`, an entry of a preset file, says it is a raw SQL filter. */
function isRawSQL(filter: unknown): boolean {
  return (
    typeof filter === 'object' &&
    filter !== null &&
    (filter as Record<string, unknown>)['type'] === 'raw-sql'
  );
}

/**
 * The ids each manager's `delete` took out, for as long as the page is open.
 * Kept beside the class, whose public shape an app may implement itself.
 */
const deletedIds = new WeakMap<FilterPresetManager, Set<string>>();

/**
 * Merge `stored`, the presets a table saved with its session, into the list
 * of `manager`, which other tables share and which may be newer. A stored
 * preset takes the place of the one with its id, or with its name under
 * another id, when it was updated later, and is added when the list has
 * neither, unless it was deleted since the page opened.
 *
 * @internal
 */
export function mergePresets(manager: FilterPresetManager, stored: readonly FilterPreset[]): void {
  let merged = manager.presets.get();
  for (const preset of stored) {
    const byId = merged.find((p) => p.id === preset.id);
    const byName = merged.find((p) => p.id !== preset.id && p.name === preset.name);
    if (byId === undefined && deletedIds.get(manager)?.has(preset.id)) continue;
    if ([byId, byName].some((p) => p !== undefined && !(preset.updatedAt > p.updatedAt))) continue;
    const place = byId ?? byName;
    merged =
      place === undefined
        ? [...merged, preset]
        : merged.flatMap((p) => (p === place ? [preset] : p === byName ? [] : [p]));
  }
  if (merged !== manager.presets.get()) manager.loadPresets(merged);
}

/**
 * In-memory store for named filter presets with JSON import / export. Pass
 * one to {@link createDataTable} via `presets: { manager }` to share preset
 * state across multiple tables on a page.
 */
export class FilterPresetManager {
  readonly presets: Signal<FilterPreset[]>;

  constructor() {
    this.presets = createSignal<FilterPreset[]>([]);
  }

  /**
   * Save current filters as a named preset.
   *
   * Names are unique within a manager. Calling `save` with a name that
   * already exists throws `ConfigurationError({ code: 'PRESET_DUPLICATE_NAME' })`
   * — call `update(id, …)` to overwrite an existing preset, or pick a
   * different name.
   */
  save(
    name: string,
    filters: Filter[],
    sortColumns?: SortColumn[],
    description?: string,
  ): FilterPreset {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new ConfigurationError('Preset name is required', {
        code: 'OPTIONS_INVALID',
      });
    }

    if (this.presets.get().some((p) => p.name === trimmed)) {
      throw new ConfigurationError(`A preset named "${trimmed}" already exists`, {
        code: 'PRESET_DUPLICATE_NAME',
        details: { name: trimmed },
      });
    }

    const now = Date.now();
    const preset: FilterPreset = {
      id: randomId(),
      name: trimmed,
      description: description?.trim() || undefined,
      filters: filters.map(serializeFilter),
      sortColumns: sortColumns ? sortColumns.map((s) => ({ ...s })) : undefined,
      createdAt: now,
      updatedAt: now,
    };

    this.presets.set([...this.presets.get(), preset]);
    return preset;
  }

  /**
   * Load a preset by id: clears existing filters and applies the preset's
   * filters (and optionally sort state) in a single undo step.
   */
  load(id: string, actions: StateActions): void {
    const preset = this.presets.get().find((p) => p.id === id);
    if (!preset) return;

    const filters = preset.filters.map(deserializeFilter).filter((f): f is Filter => f !== null);
    actions.loadFilterPreset(filters, preset.sortColumns);
  }

  /**
   * Delete a preset by id.
   */
  delete(id: string): void {
    const deleted = deletedIds.get(this) ?? new Set();
    deletedIds.set(this, deleted.add(id));
    this.presets.set(this.presets.get().filter((p) => p.id !== id));
  }

  /**
   * Rename a preset.
   *
   * Throws `ConfigurationError({ code: 'PRESET_DUPLICATE_NAME' })` when
   * `newName` collides with another preset's name. Renaming a preset to its
   * own current name is a no-op. Empty / whitespace-only `newName` is also a
   * no-op.
   */
  rename(id: string, newName: string): void {
    const trimmed = newName.trim();
    if (!trimmed) return;

    const presets = this.presets.get();
    const target = presets.find((p) => p.id === id);
    if (!target || target.name === trimmed) return;

    if (presets.some((p) => p.id !== id && p.name === trimmed)) {
      throw new ConfigurationError(`A preset named "${trimmed}" already exists`, {
        code: 'PRESET_DUPLICATE_NAME',
        details: { name: trimmed },
      });
    }

    this.presets.set(
      presets.map((p) => (p.id === id ? { ...p, name: trimmed, updatedAt: Date.now() } : p)),
    );
  }

  /**
   * Update a preset's filters with the current set.
   */
  update(id: string, filters: Filter[]): void {
    this.presets.set(
      this.presets
        .get()
        .map((p) =>
          p.id === id ? { ...p, filters: filters.map(serializeFilter), updatedAt: Date.now() } : p,
        ),
    );
  }

  /**
   * Export all presets as a JSON string. A `bigint` in a filter is written as
   * its digits, as text, which DuckDB reads as the column's own type.
   */
  exportToJSON(): string {
    const collection: FilterPresetCollection = {
      version: 1,
      presets: this.presets.get(),
    };
    return JSON.stringify(
      collection,
      (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
      2,
    );
  }

  /**
   * Import presets from a JSON string. Assigns new IDs to avoid collisions.
   * Returns the count of successfully imported presets and any validation errors.
   *
   * A preset that holds a raw SQL filter is refused as a whole, with a line in
   * `errors` that names it, and counted in `rawSQLRefused`, which is there only
   * when one was. The other presets of the file are imported. Without its SQL
   * filter alone, the preset would show more rows than its author meant.
   *
   * **`allowRawSQL: true` imports it. That lets the file run code.** A preset
   * with raw SQL is a program, not data: once loaded, it can read every column
   * of every table on the bridge, run several statements, and send what it read
   * to any address the page may reach. Its chip shows the label its author
   * chose. Pass `true` only for JSON that your own users or your own server
   * wrote, never for a link or a file from someone else.
   *
   * @example
   * const { imported, errors, rawSQLRefused = 0 } = manager.importFromJSON(json);
   * if (rawSQLRefused > 0) console.warn('Holds SQL, not imported:', errors);
   */
  importFromJSON(
    json: string,
    options?: { allowRawSQL?: boolean | undefined },
  ): { imported: number; errors: string[]; rawSQLRefused?: number } {
    // `true` and nothing else: a setting read as text, `'false'`, is no yes.
    const allowRawSQL = options?.allowRawSQL === true;
    const errors: string[] = [];
    let rawSQLRefused = 0;
    let parsed: unknown;

    try {
      parsed = JSON.parse(json);
    } catch {
      return { imported: 0, errors: ['Invalid JSON'] };
    }

    if (typeof parsed !== 'object' || parsed === null) {
      return { imported: 0, errors: ['Expected a JSON object'] };
    }

    const obj = parsed as Record<string, unknown>;
    if (typeof obj['version'] !== 'number') {
      return { imported: 0, errors: ['Missing or invalid "version" field'] };
    }
    if (!Array.isArray(obj['presets'])) {
      return { imported: 0, errors: ['Missing or invalid "presets" array'] };
    }

    const valid: FilterPreset[] = [];
    const existingNames = new Set(this.presets.get().map((p) => p.name));
    const presetsArr = obj['presets'] as unknown[];
    for (let i = 0; i < presetsArr.length; i++) {
      const entry = presetsArr[i];
      if (typeof entry !== 'object' || entry === null) {
        errors.push(`Preset ${i}: not an object`);
        continue;
      }
      const p = entry as Record<string, unknown>;
      if (typeof p['name'] !== 'string' || !p['name'].trim()) {
        errors.push(`Preset ${i}: missing or empty name`);
        continue;
      }
      const trimmedName = p['name'].trim();
      if (existingNames.has(trimmedName)) {
        errors.push(`Preset ${i}: name "${trimmedName}" already exists; skipped`);
        continue;
      }
      if (!Array.isArray(p['filters'])) {
        errors.push(`Preset ${i}: missing filters array`);
        continue;
      }
      // By the type alone, before the checks of each filter: those skip a
      // malformed one and keep the rest of its preset.
      if (!allowRawSQL && p['filters'].some(isRawSQL)) {
        rawSQLRefused++;
        errors.push(
          `Preset ${i}: "${trimmedName}" holds a raw SQL filter, refused without \`allowRawSQL\`; skipped`,
        );
        continue;
      }

      // Validate individual filters — reject objects with unknown/missing types
      const validatedFilters: unknown[] = [];
      let filterErrors = 0;
      for (const f of p['filters']) {
        if (typeof f !== 'object' || f === null) {
          filterErrors++;
          continue;
        }
        const fObj = f as Record<string, unknown>;
        if (typeof fObj['type'] !== 'string' || !KNOWN_FILTER_TYPES.has(fObj['type'])) {
          filterErrors++;
          continue;
        }
        if (typeof fObj['column'] !== 'string' || !fObj['column']) {
          filterErrors++;
          continue;
        }
        // Type-specific required field validation
        let typeInvalid = false;
        switch (fObj['type']) {
          case 'raw-sql':
            if (typeof fObj['sql'] !== 'string' || typeof fObj['id'] !== 'string')
              typeInvalid = true;
            break;
          case 'range':
            if (fObj['min'] === undefined || fObj['max'] === undefined) typeInvalid = true;
            break;
          case 'set':
          case 'not-set':
            if (!Array.isArray(fObj['values'])) typeInvalid = true;
            break;
          case 'pattern':
            if (
              typeof fObj['pattern'] !== 'string' ||
              typeof fObj['mode'] !== 'string' ||
              !VALID_PATTERN_MODES.has(fObj['mode'])
            )
              typeInvalid = true;
            break;
          case 'annotated': {
            // Severities this version does not know would keep rows by
            // annotations the filter was not written for. The table it
            // names is the one it was saved on; a load reads the table's own.
            const severities = fObj['severities'];
            if (
              fObj['column'] !== ANNOTATED_FILTER_COLUMN ||
              (severities !== undefined &&
                (!Array.isArray(severities) || !severities.every(isAnnotationSeverity))) ||
              (fObj['table'] !== undefined && typeof fObj['table'] !== 'string')
            )
              typeInvalid = true;
            break;
          }
          // null, not-null, point: no additional required fields
        }
        const knownValueTypes = KNOWN_VALUE_TYPES[fObj['type']];
        if (
          knownValueTypes !== undefined &&
          fObj['valueType'] !== undefined &&
          !knownValueTypes.includes(fObj['valueType'])
        ) {
          typeInvalid = true;
        }
        if (holdsInvalidDate(fObj)) typeInvalid = true;
        if (typeInvalid) {
          filterErrors++;
          continue;
        }
        validatedFilters.push(f);
      }
      if (filterErrors > 0) {
        errors.push(`Preset ${i}: skipped ${filterErrors} invalid filter(s)`);
      }
      if (validatedFilters.length === 0 && (p['filters'] as unknown[]).length > 0) {
        errors.push(`Preset ${i}: no valid filters`);
        continue;
      }

      existingNames.add(trimmedName);
      valid.push({
        id: randomId(),
        name: trimmedName,
        description:
          typeof p['description'] === 'string' ? p['description'].trim() || undefined : undefined,
        filters: validatedFilters as SerializedFilter[],
        sortColumns: (() => {
          if (!Array.isArray(p['sortColumns'])) return undefined;
          const validated = (p['sortColumns'] as unknown[]).filter(
            (s): s is SortColumn =>
              typeof s === 'object' &&
              s !== null &&
              typeof (s as Record<string, unknown>)['column'] === 'string' &&
              ((s as Record<string, unknown>)['direction'] === 'asc' ||
                (s as Record<string, unknown>)['direction'] === 'desc'),
          );
          return validated.length > 0 ? validated : undefined;
        })(),
        createdAt: typeof p['createdAt'] === 'number' ? p['createdAt'] : Date.now(),
        updatedAt: typeof p['updatedAt'] === 'number' ? p['updatedAt'] : Date.now(),
      });
    }

    if (valid.length > 0) {
      this.presets.set([...this.presets.get(), ...valid]);
    }

    return { imported: valid.length, errors, ...(rawSQLRefused > 0 ? { rawSQLRefused } : {}) };
  }

  /**
   * Replace all presets (used for session restore).
   *
   * Checks nothing, raw SQL filters included, so give it only a list your own
   * app or server wrote. Everything else goes through
   * {@link FilterPresetManager.importFromJSON}.
   */
  loadPresets(presets: FilterPreset[]): void {
    this.presets.set(presets.map((p) => ({ ...p })));
  }

  /**
   * Get all presets (convenience for non-reactive access).
   */
  getPresets(): FilterPreset[] {
    return this.presets.get();
  }
}
