import { describe, it, expect } from 'vitest';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import type { TableState } from '@/core/State';
import type { ColumnSchema, SortColumn } from '@/core/types';
import { FilterPresetManager } from '@/filters/FilterPresets';
import type { FilterPreset } from '@/filters/FilterPresetTypes';
import type { Filter, RangeFilter, SetFilter } from '@/filters/FilterTypes';
import {
  snapshotFromState,
  restoreStateFromSnapshot,
  serializeStateSnapshot,
  deserializeStateSnapshot,
} from '@/persistence/serialization';
import { SNAPSHOT_VERSION, isPooledVectorRef } from '@/persistence/types';
import type { SessionSnapshot, SerializedStateSnapshot } from '@/persistence/types';
import { UndoManager, captureSnapshot } from '@/core/UndoManager';
import type { StateSnapshot } from '@/core/UndoManager';

// --- Test helpers ---

const sampleSchema: ColumnSchema[] = [
  { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
  { name: 'name', type: 'string', nullable: true, originalType: 'VARCHAR' },
  { name: 'age', type: 'integer', nullable: true, originalType: 'INTEGER' },
  {
    name: 'created',
    type: 'timestamp',
    nullable: true,
    originalType: 'TIMESTAMP',
  },
];

function setupState(schema: ColumnSchema[] = sampleSchema): TableState {
  const state = createTableState();
  state.tableName.set('test_table');
  state.totalRows.set(1000);
  state.filteredRows.set(1000);
  initializeColumnsFromSchema(state, schema);
  return state;
}

function createTestSnapshot(overrides: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    version: SNAPSHOT_VERSION,
    timestamp: Date.now(),
    tableName: 'test_table',
    filters: [],
    sortColumns: [],
    visibleColumns: ['id', 'name', 'age', 'created'],
    columnOrder: ['id', 'name', 'age', 'created'],
    columnWidths: {},
    pinnedColumns: [],
    hiddenColumnInfo: {},
    derivedColumns: [],
    ...overrides,
  };
}

// =========================================
// snapshotFromState
// =========================================

describe('snapshotFromState', () => {
  it('produces a snapshot with correct version and timestamp', () => {
    const state = setupState();
    const before = Date.now();
    const snapshot = snapshotFromState(state);
    const after = Date.now();

    expect(snapshot.version).toBe(SNAPSHOT_VERSION);
    expect(snapshot.timestamp).toBeGreaterThanOrEqual(before);
    expect(snapshot.timestamp).toBeLessThanOrEqual(after);
    expect(snapshot.tableName).toBe('test_table');
  });

  it('serializes filters with Date values as DateWrapper', () => {
    const state = setupState();
    const d1 = new Date('2024-01-15T00:00:00.000Z');
    const d2 = new Date('2024-06-30T23:59:59.999Z');
    state.filters.set([{ type: 'range', column: 'created', min: d1, max: d2 }]);

    const snapshot = snapshotFromState(state);
    expect(snapshot.filters).toHaveLength(1);
    const f = snapshot.filters[0] as { min: unknown; max: unknown };
    expect(f.min).toEqual({ __date__: '2024-01-15T00:00:00.000Z' });
    expect(f.max).toEqual({ __date__: '2024-06-30T23:59:59.999Z' });
  });

  it('converts columnWidths Map to Record', () => {
    const state = setupState();
    state.columnWidths.set(
      new Map([
        ['id', 120],
        ['name', 250],
      ]),
    );

    const snapshot = snapshotFromState(state);
    expect(snapshot.columnWidths).toEqual({ id: 120, name: 250 });
  });

  it('converts hiddenColumnInfo Map to Record', () => {
    const state = setupState();
    state.hiddenColumnInfo.set(
      new Map([['age', { column: 'age', leftNeighbor: 'name', rightNeighbor: 'created' }]]),
    );

    const snapshot = snapshotFromState(state);
    expect(snapshot.hiddenColumnInfo).toEqual({
      age: { column: 'age', leftNeighbor: 'name', rightNeighbor: 'created' },
    });
  });

  it('copies array signals as independent arrays', () => {
    const state = setupState();
    state.sortColumns.set([{ column: 'id', direction: 'asc' }]);

    const snapshot = snapshotFromState(state);
    state.sortColumns.set([]);

    expect(snapshot.sortColumns).toEqual([{ column: 'id', direction: 'asc' }]);
  });

  it('serializes empty derivedColumns when none exist', () => {
    const state = setupState();
    const snapshot = snapshotFromState(state);
    expect(snapshot.derivedColumns).toEqual([]);
  });

  it('serializes expression derived columns from state', () => {
    const state = setupState();
    state.derivedColumns.set([
      { kind: 'expression', name: 'total', expression: 'price * quantity' },
    ]);

    const snapshot = snapshotFromState(state);
    expect(snapshot.derivedColumns).toHaveLength(1);
    expect(snapshot.derivedColumns[0]).toEqual({
      kind: 'expression',
      name: 'total',
      expression: 'price * quantity',
    });
  });

  it('deep-copies vector derived column values', () => {
    const state = setupState();
    const values = [1, 2, 3];
    state.derivedColumns.set([{ kind: 'vector', name: 'scores', vectorType: 'float', values }]);

    const snapshot = snapshotFromState(state);
    expect(snapshot.derivedColumns).toHaveLength(1);

    const vec = snapshot.derivedColumns[0];
    expect(vec.kind).toBe('vector');
    if (vec.kind === 'vector') {
      expect(vec.values).toEqual([1, 2, 3]);
      // Must be a deep copy — mutating original should not affect snapshot
      values.push(4);
      expect(vec.values).toHaveLength(3);
    }
  });

  it('uses baseTableName for tableName when available', () => {
    const state = setupState();
    state.baseTableName.set('base_table');
    state.tableName.set('__dt_view_base_table__');

    const snapshot = snapshotFromState(state);
    expect(snapshot.tableName).toBe('base_table');
  });

  it('falls back to tableName when baseTableName is null', () => {
    const state = setupState();
    // baseTableName defaults to null
    const snapshot = snapshotFromState(state);
    expect(snapshot.tableName).toBe('test_table');
  });
});

// =========================================
// restoreStateFromSnapshot — round-trip
// =========================================

describe('restoreStateFromSnapshot — round-trip', () => {
  it('round-trips all signal types', () => {
    const stateA = setupState();
    stateA.filters.set([{ type: 'range', column: 'age', min: 18, max: 65, maxInclusive: true }]);
    stateA.sortColumns.set([{ column: 'name', direction: 'desc' }]);
    // A custom order that keeps the pinned column first, as the column
    // actions do, with the visible columns following it.
    stateA.visibleColumns.set(['id', 'age', 'name']);
    stateA.columnOrder.set(['id', 'age', 'name', 'created']);
    stateA.columnWidths.set(
      new Map([
        ['id', 80],
        ['name', 200],
      ]),
    );
    stateA.pinnedColumns.set(['id']);
    stateA.hiddenColumnInfo.set(
      new Map([
        [
          'created',
          {
            column: 'created',
            leftNeighbor: 'age',
            rightNeighbor: null,
          },
        ],
      ]),
    );

    const snapshot = snapshotFromState(stateA);

    const stateB = setupState();
    restoreStateFromSnapshot(stateB, snapshot);

    expect(stateB.filters.get()).toEqual(stateA.filters.get());
    expect(stateB.sortColumns.get()).toEqual(stateA.sortColumns.get());
    expect(stateB.visibleColumns.get()).toEqual(stateA.visibleColumns.get());
    expect(stateB.columnOrder.get()).toEqual(stateA.columnOrder.get());
    expect(stateB.columnWidths.get()).toEqual(stateA.columnWidths.get());
    expect(stateB.pinnedColumns.get()).toEqual(stateA.pinnedColumns.get());
    expect(stateB.hiddenColumnInfo.get()).toEqual(stateA.hiddenColumnInfo.get());
  });

  it('round-trips Date-containing filters', () => {
    const state = setupState();
    const d1 = new Date('2024-01-15T00:00:00.000Z');
    const d2 = new Date('2024-12-31T23:59:59.999Z');
    state.filters.set([{ type: 'range', column: 'created', min: d1, max: d2 }]);

    const snapshot = snapshotFromState(state);

    const restored = setupState();
    restoreStateFromSnapshot(restored, snapshot);

    const filter = restored.filters.get()[0] as RangeFilter;
    expect(filter.min).toBeInstanceOf(Date);
    expect(filter.max).toBeInstanceOf(Date);
    expect((filter.min as Date).getTime()).toBe(d1.getTime());
    expect((filter.max as Date).getTime()).toBe(d2.getTime());
  });

  it('round-trips Map-based signals', () => {
    const state = setupState();
    state.columnWidths.set(new Map([['id', 150]]));
    state.hiddenColumnInfo.set(
      new Map([['age', { column: 'age', leftNeighbor: 'name', rightNeighbor: 'created' }]]),
    );

    const snapshot = snapshotFromState(state);
    const restored = setupState();
    restoreStateFromSnapshot(restored, snapshot);

    expect(restored.columnWidths.get()).toBeInstanceOf(Map);
    expect(restored.columnWidths.get().get('id')).toBe(150);
    expect(restored.hiddenColumnInfo.get()).toBeInstanceOf(Map);
    expect(restored.hiddenColumnInfo.get().get('age')).toEqual({
      column: 'age',
      leftNeighbor: 'name',
      rightNeighbor: 'created',
    });
  });
});

// =========================================
// restoreStateFromSnapshot — schema validation
// =========================================

describe('restoreStateFromSnapshot — schema validation', () => {
  it('drops filters referencing columns not in schema', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      filters: [
        { type: 'range', column: 'id', min: 1, max: 100 },
        { type: 'pattern', column: 'removed_col', pattern: 'x', mode: 'contains' },
        { type: 'null', column: 'name' },
      ],
    });

    restoreStateFromSnapshot(state, snapshot);
    const filters = state.filters.get();
    expect(filters).toHaveLength(2);
    expect(filters[0].column).toBe('id');
    expect(filters[1].column).toBe('name');
  });

  it('sets empty filters when all filter columns are removed', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      filters: [
        { type: 'pattern', column: 'removed_a', pattern: 'x', mode: 'contains' },
        { type: 'null', column: 'removed_b' },
      ],
    });

    restoreStateFromSnapshot(state, snapshot);
    expect(state.filters.get()).toEqual([]);
  });

  it('drops sort columns referencing missing columns', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      sortColumns: [
        { column: 'id', direction: 'asc' },
        { column: 'removed_col', direction: 'desc' },
      ],
    });

    restoreStateFromSnapshot(state, snapshot);
    expect(state.sortColumns.get()).toEqual([{ column: 'id', direction: 'asc' }]);
  });

  it('drops a sort whose direction is neither asc nor desc, from the undo steps and presets too', () => {
    const stored = [
      { column: 'age', direction: 'asc, (SELECT 1)' },
      { column: 'id', direction: 'desc' },
      { column: 'name' },
      null,
    ] as unknown as SortColumn[];
    const kept = [{ column: 'id', direction: 'desc' }];
    const undoManager = new UndoManager();
    const step = serializeStateSnapshot(captureSnapshot(setupState()));
    const preset = (id: string, sortColumns?: SortColumn[]): FilterPreset => ({
      id,
      name: id,
      filters: [],
      createdAt: 1,
      updatedAt: 1,
      ...(sortColumns ? { sortColumns } : {}),
    });
    const snapshot = createTestSnapshot({
      sortColumns: stored,
      undoStack: [{ ...step, sortColumns: stored }],
      redoStack: [{ ...step, sortColumns: stored }],
      filterPresets: [preset('sorted', stored), preset('unsorted')],
    });

    for (const shared of [false, true]) {
      const state = setupState();
      const presets = new FilterPresetManager();
      restoreStateFromSnapshot(
        state,
        structuredClone(snapshot),
        undoManager,
        presets,
        undefined,
        undefined,
        shared,
      );
      expect(state.sortColumns.get()).toEqual(kept);
      const { undoStack, redoStack } = undoManager.getStacks();
      expect(undoStack[0]!.sortColumns).toEqual(kept);
      expect(redoStack[0]!.sortColumns).toEqual(kept);
      expect(presets.getPresets()).toEqual([
        preset('sorted', kept as SortColumn[]),
        preset('unsorted'),
      ]);
    }
  });

  it('filters visibleColumns to only schema columns', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      visibleColumns: ['id', 'removed_col', 'name'],
    });

    restoreStateFromSnapshot(state, snapshot);
    expect(state.visibleColumns.get()).toEqual(['id', 'name']);
  });

  it('falls back to all schema columns when visibleColumns becomes empty', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      visibleColumns: ['removed_a', 'removed_b'],
    });

    restoreStateFromSnapshot(state, snapshot);
    expect(state.visibleColumns.get()).toEqual(['id', 'name', 'age', 'created']);
  });

  it('appends new schema columns to columnOrder', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      columnOrder: ['id', 'name'],
    });

    restoreStateFromSnapshot(state, snapshot);
    expect(state.columnOrder.get()).toEqual(['id', 'name', 'age', 'created']);
  });

  it('filters columnOrder and appends missing schema columns', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      columnOrder: ['removed_col', 'name', 'id'],
      visibleColumns: ['name', 'id', 'age', 'created'],
    });

    restoreStateFromSnapshot(state, snapshot);
    expect(state.columnOrder.get()).toEqual(['name', 'id', 'age', 'created']);
  });

  it('drops columnWidths for columns not in schema', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      columnWidths: { id: 100, removed_col: 200, name: 150 },
    });

    restoreStateFromSnapshot(state, snapshot);
    const widths = state.columnWidths.get();
    expect(widths.size).toBe(2);
    expect(widths.get('id')).toBe(100);
    expect(widths.get('name')).toBe(150);
    expect(widths.has('removed_col')).toBe(false);
  });

  it('filters pinnedColumns to only schema columns', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      pinnedColumns: ['id', 'removed_col'],
    });

    restoreStateFromSnapshot(state, snapshot);
    expect(state.pinnedColumns.get()).toEqual(['id']);
  });

  it('drops hiddenColumnInfo for columns not in schema', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      hiddenColumnInfo: {
        age: { column: 'age', leftNeighbor: 'name', rightNeighbor: 'created' },
        removed_col: {
          column: 'removed_col',
          leftNeighbor: 'id',
          rightNeighbor: 'name',
        },
      },
    });

    restoreStateFromSnapshot(state, snapshot);
    const info = state.hiddenColumnInfo.get();
    expect(info.size).toBe(1);
    expect(info.has('age')).toBe(true);
    expect(info.has('removed_col')).toBe(false);
  });

  it('nullifies hiddenColumnInfo neighbor references to removed columns', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      hiddenColumnInfo: {
        age: {
          column: 'age',
          leftNeighbor: 'removed_col',
          rightNeighbor: 'name',
        },
      },
    });

    restoreStateFromSnapshot(state, snapshot);
    const info = state.hiddenColumnInfo.get().get('age')!;
    expect(info.leftNeighbor).toBeNull();
    expect(info.rightNeighbor).toBe('name');
  });
});

// =========================================
// restoreStateFromSnapshot — edge cases
// =========================================

describe('restoreStateFromSnapshot — edge cases', () => {
  it('does not restore when schema is empty', () => {
    const state = createTableState();
    // schema is empty by default
    const snapshot = createTestSnapshot({
      sortColumns: [{ column: 'id', direction: 'asc' }],
      pinnedColumns: ['id'],
    });

    restoreStateFromSnapshot(state, snapshot);
    expect(state.sortColumns.get()).toEqual([]);
    expect(state.pinnedColumns.get()).toEqual([]);
  });

  it('handles snapshot with all empty arrays gracefully', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      filters: [],
      sortColumns: [],
      visibleColumns: [],
      columnOrder: [],
      columnWidths: {},
      pinnedColumns: [],
      hiddenColumnInfo: {},
    });

    restoreStateFromSnapshot(state, snapshot);
    // visibleColumns should fall back to all schema columns
    expect(state.visibleColumns.get()).toEqual(['id', 'name', 'age', 'created']);
    // columnOrder should contain all schema columns (appended)
    expect(state.columnOrder.get()).toEqual(['id', 'name', 'age', 'created']);
    expect(state.filters.get()).toEqual([]);
    expect(state.sortColumns.get()).toEqual([]);
    expect(state.pinnedColumns.get()).toEqual([]);
  });

  it('deserializes SetFilter with Date values in round-trip', () => {
    const state = setupState();
    const d = new Date('2024-05-01T00:00:00.000Z');
    state.filters.set([
      {
        type: 'set',
        column: 'created',
        values: [d, 'text', 42],
        includeNull: true,
      } as SetFilter,
    ]);

    const snapshot = snapshotFromState(state);
    const restored = setupState();
    restoreStateFromSnapshot(restored, snapshot);

    const filter = restored.filters.get()[0] as SetFilter;
    expect(filter.values[0]).toBeInstanceOf(Date);
    expect((filter.values[0] as Date).getTime()).toBe(d.getTime());
    expect(filter.values[1]).toBe('text');
    expect(filter.values[2]).toBe(42);
    expect(filter.includeNull).toBe(true);
  });
});

// =========================================
// restoreStateFromSnapshot — derivedColumns
// =========================================

describe('restoreStateFromSnapshot — derivedColumns', () => {
  it('restores expression derived columns to state signal', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      derivedColumns: [{ kind: 'expression', name: 'total', expression: 'id * 2' }],
    });

    restoreStateFromSnapshot(state, snapshot);
    const derived = state.derivedColumns.get();
    expect(derived).toHaveLength(1);
    expect(derived[0]).toEqual({
      kind: 'expression',
      name: 'total',
      expression: 'id * 2',
    });
  });

  it('restores vector derived columns with deep-copied values', () => {
    const values = [10, 20, 30];
    const state = setupState();
    const snapshot = createTestSnapshot({
      derivedColumns: [{ kind: 'vector', name: 'scores', vectorType: 'float', values }],
    });

    restoreStateFromSnapshot(state, snapshot);
    const derived = state.derivedColumns.get();
    expect(derived).toHaveLength(1);
    if (derived[0].kind === 'vector') {
      expect(derived[0].values).toEqual([10, 20, 30]);
      // Must be a deep copy
      values.push(40);
      expect(derived[0].values).toHaveLength(3);
    }
  });

  it('leaves derivedColumns empty when snapshot has none', () => {
    const state = setupState();
    state.derivedColumns.set([{ kind: 'expression', name: 'old', expression: 'id + 1' }]);

    const snapshot = createTestSnapshot({ derivedColumns: [] });
    restoreStateFromSnapshot(state, snapshot);

    // derivedColumns should NOT be cleared — empty array means "no derived columns in snapshot"
    // but the signal is only set when snapshot has entries
    // This verifies the guard: if (snapshot.derivedColumns.length > 0)
    expect(state.derivedColumns.get()).toHaveLength(1);
  });
});

// =========================================
// restoreStateFromSnapshot — derived column state preservation
// =========================================

describe('restoreStateFromSnapshot — derived column state preservation', () => {
  it('preserves filters, sorts, pins, widths, hiddenInfo, and order for derived columns', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      filters: [
        { type: 'range', column: 'age', min: 18, max: 65 },
        { type: 'range', column: 'total', min: 0, max: 1000 },
      ],
      sortColumns: [{ column: 'total', direction: 'desc' }],
      visibleColumns: ['id', 'total', 'name', 'age', 'created'],
      columnOrder: ['id', 'total', 'name', 'age', 'created'],
      columnWidths: { total: 200, id: 100 },
      // `total` unpinned, so its place in the order is the restore's to keep.
      pinnedColumns: ['id'],
      hiddenColumnInfo: {},
      derivedColumns: [{ kind: 'expression', name: 'total', expression: 'id * 2' }],
    });

    restoreStateFromSnapshot(state, snapshot);

    // Derived column filter preserved
    expect(state.filters.get()).toHaveLength(2);
    expect(state.filters.get().find((f) => f.column === 'total')).toBeDefined();

    // Derived column sort preserved
    expect(state.sortColumns.get()).toEqual([{ column: 'total', direction: 'desc' }]);

    // Derived column in visibleColumns at correct position
    expect(state.visibleColumns.get()).toEqual(['id', 'total', 'name', 'age', 'created']);

    // Derived column in columnOrder at correct position (not appended to end)
    expect(state.columnOrder.get().indexOf('total')).toBe(1);

    // Derived column width preserved
    expect(state.columnWidths.get().get('total')).toBe(200);

    expect(state.pinnedColumns.get()).toEqual(['id']);
  });

  it('keeps a pin on a derived column', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      visibleColumns: ['total', 'id', 'name', 'age', 'created'],
      columnOrder: ['total', 'id', 'name', 'age', 'created'],
      pinnedColumns: ['total'],
      derivedColumns: [{ kind: 'expression', name: 'total', expression: 'id * 2' }],
    });

    restoreStateFromSnapshot(state, snapshot);

    expect(state.pinnedColumns.get()).toEqual(['total']);
    expect(state.visibleColumns.get()[0]).toBe('total');
  });

  it('preserves hidden state for derived columns', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      visibleColumns: ['id', 'name', 'age', 'created'],
      columnOrder: ['id', 'total', 'name', 'age', 'created'],
      hiddenColumnInfo: {
        total: {
          column: 'total',
          leftNeighbor: 'id',
          rightNeighbor: 'name',
        },
      },
      derivedColumns: [{ kind: 'expression', name: 'total', expression: 'id * 2' }],
    });

    restoreStateFromSnapshot(state, snapshot);

    // 'total' NOT in visibleColumns (it's hidden)
    expect(state.visibleColumns.get()).not.toContain('total');

    // 'total' IS in columnOrder (preserves position)
    expect(state.columnOrder.get()).toContain('total');
    expect(state.columnOrder.get().indexOf('total')).toBe(1);

    // hiddenColumnInfo for 'total' preserved
    const info = state.hiddenColumnInfo.get().get('total');
    expect(info).toBeDefined();
    expect(info!.leftNeighbor).toBe('id');
    expect(info!.rightNeighbor).toBe('name');
  });

  it('still drops truly stale columns even with derived columns present', () => {
    const state = setupState();
    const snapshot = createTestSnapshot({
      filters: [
        { type: 'range', column: 'total', min: 0, max: 100 },
        { type: 'range', column: 'nonexistent', min: 0, max: 50 },
      ],
      pinnedColumns: ['total', 'nonexistent'],
      derivedColumns: [{ kind: 'expression', name: 'total', expression: 'id * 2' }],
    });

    restoreStateFromSnapshot(state, snapshot);

    // 'total' is kept (derived column), 'nonexistent' is dropped (truly stale)
    expect(state.filters.get()).toHaveLength(1);
    expect(state.filters.get()[0].column).toBe('total');
    expect(state.pinnedColumns.get()).toEqual(['total']);
  });
});

// =========================================
// serializeStateSnapshot / deserializeStateSnapshot — derivedColumns
// =========================================

describe('serializeStateSnapshot — derivedColumns', () => {
  function createRuntimeSnapshot(overrides?: Partial<StateSnapshot>): StateSnapshot {
    return {
      filters: [],
      sortColumns: [],
      visibleColumns: ['id', 'name'],
      columnOrder: ['id', 'name'],
      columnWidths: new Map(),
      pinnedColumns: [],
      hiddenColumnInfo: new Map(),
      derivedColumns: [],
      ...overrides,
    };
  }

  it('serializes empty derivedColumns', () => {
    const snap = createRuntimeSnapshot();
    const serialized = serializeStateSnapshot(snap);
    expect(serialized.derivedColumns).toEqual([]);
  });

  it('serializes expression derived columns', () => {
    const snap = createRuntimeSnapshot({
      derivedColumns: [{ kind: 'expression', name: 'total', expression: 'a * b' }],
    });
    const serialized = serializeStateSnapshot(snap);
    expect(serialized.derivedColumns).toHaveLength(1);
    expect(serialized.derivedColumns![0]).toEqual({
      kind: 'expression',
      name: 'total',
      expression: 'a * b',
    });
  });

  it('deep-copies vector values for IndexedDB independence', () => {
    const values = [1, 2, 3];
    const snap = createRuntimeSnapshot({
      derivedColumns: [{ kind: 'vector', name: 'v', vectorType: 'float', values }],
    });
    const serialized = serializeStateSnapshot(snap);
    // Mutating original should not affect serialized
    values.push(4);
    expect(serialized.derivedColumns![0].kind).toBe('vector');
    if (serialized.derivedColumns![0].kind === 'vector') {
      expect(serialized.derivedColumns![0].values).toEqual([1, 2, 3]);
    }
  });
});

describe('deserializeStateSnapshot — derivedColumns', () => {
  it('restores derivedColumns from serialized entry', () => {
    const serialized: SerializedStateSnapshot = {
      filters: [],
      sortColumns: [],
      visibleColumns: ['id', 'name', 'total'],
      columnOrder: ['id', 'name', 'total'],
      columnWidths: {},
      pinnedColumns: [],
      hiddenColumnInfo: {},
      derivedColumns: [{ kind: 'expression', name: 'total', expression: 'id * 2' }],
    };
    const validColumns = new Set(['id', 'name']);
    const result = deserializeStateSnapshot(serialized, validColumns);

    expect(result.derivedColumns).toHaveLength(1);
    expect(result.derivedColumns[0]).toEqual({
      kind: 'expression',
      name: 'total',
      expression: 'id * 2',
    });
  });

  it('expands validColumns with derived column names', () => {
    const serialized: SerializedStateSnapshot = {
      filters: [{ type: 'range', column: 'total', min: 0, max: 100 }],
      sortColumns: [{ column: 'total', direction: 'asc' }],
      visibleColumns: ['id', 'total'],
      columnOrder: ['id', 'total'],
      columnWidths: { total: 200 },
      pinnedColumns: ['total'],
      hiddenColumnInfo: {},
      derivedColumns: [{ kind: 'expression', name: 'total', expression: 'id * 2' }],
    };
    const validColumns = new Set(['id', 'name']);
    const result = deserializeStateSnapshot(serialized, validColumns);

    // 'total' is a derived column — it should NOT be stripped as stale
    expect(result.filters).toHaveLength(1);
    expect(result.filters[0].column).toBe('total');
    expect(result.sortColumns).toEqual([{ column: 'total', direction: 'asc' }]);
    expect(result.visibleColumns).toContain('total');
    expect(result.columnOrder).toContain('total');
    expect(result.columnWidths.get('total')).toBe(200);
    expect(result.pinnedColumns).toContain('total');
  });

  it('defaults to empty array when derivedColumns is absent', () => {
    const serialized: SerializedStateSnapshot = {
      filters: [],
      sortColumns: [],
      visibleColumns: ['id', 'name'],
      columnOrder: ['id', 'name'],
      columnWidths: {},
      pinnedColumns: [],
      hiddenColumnInfo: {},
      // No derivedColumns field — simulates pre-feature data
    };
    const validColumns = new Set(['id', 'name']);
    const result = deserializeStateSnapshot(serialized, validColumns);

    expect(result.derivedColumns).toEqual([]);
  });

  it('round-trips derivedColumns through serialize/deserialize', () => {
    const original: StateSnapshot = {
      filters: [],
      sortColumns: [],
      visibleColumns: ['id', 'name', 'total'],
      columnOrder: ['id', 'name', 'total'],
      columnWidths: new Map([['total', 150]]),
      pinnedColumns: [],
      hiddenColumnInfo: new Map(),
      derivedColumns: [
        { kind: 'expression', name: 'total', expression: 'id * 2' },
        { kind: 'vector', name: 'scores', vectorType: 'float', values: [1.0, 2.0, 3.0] },
      ],
    };

    const serialized = serializeStateSnapshot(original);
    const validColumns = new Set(['id', 'name']);
    const deserialized = deserializeStateSnapshot(serialized, validColumns);

    expect(deserialized.derivedColumns).toHaveLength(2);
    expect(deserialized.derivedColumns[0]).toEqual({
      kind: 'expression',
      name: 'total',
      expression: 'id * 2',
    });
    expect(deserialized.derivedColumns[1].kind).toBe('vector');
    if (deserialized.derivedColumns[1].kind === 'vector') {
      expect(deserialized.derivedColumns[1].values).toEqual([1.0, 2.0, 3.0]);
    }
    // Derived column references preserved in other fields
    expect(deserialized.visibleColumns).toContain('total');
    expect(deserialized.columnWidths.get('total')).toBe(150);
  });

  it('should preserve raw-sql filters through column validation (synthetic keys bypass)', () => {
    const original: StateSnapshot = {
      filters: [
        { type: 'range', column: 'id', min: 1, max: 100 },
        { type: 'raw-sql', column: '__raw_sql_abc__', sql: 'age > 30', id: 'abc', label: 'Adults' },
        { type: 'raw-sql', column: '__raw_sql_def__', sql: 'status = 1', id: 'def' },
      ],
      sortColumns: [],
      visibleColumns: ['id', 'name'],
      columnOrder: ['id', 'name'],
      columnWidths: new Map(),
      pinnedColumns: [],
      hiddenColumnInfo: new Map(),
      derivedColumns: [],
    };

    const serialized = serializeStateSnapshot(original);
    const validColumns = new Set(['id', 'name']);
    const deserialized = deserializeStateSnapshot(serialized, validColumns);

    // All 3 filters should survive: range (valid column) + 2 raw-sql (bypass validation)
    expect(deserialized.filters).toHaveLength(3);
    expect(deserialized.filters[0].type).toBe('range');
    expect(deserialized.filters[1].type).toBe('raw-sql');
    expect(deserialized.filters[2].type).toBe('raw-sql');

    // Verify raw-sql filter properties are intact
    const sqlFilter = deserialized.filters[1] as import('@/filters/FilterTypes').RawSQLFilter;
    expect(sqlFilter.sql).toBe('age > 30');
    expect(sqlFilter.id).toBe('abc');
    expect(sqlFilter.label).toBe('Adults');
  });

  it('should drop stale column filters but keep raw-sql filters', () => {
    const original: StateSnapshot = {
      filters: [
        { type: 'range', column: 'deleted_column', min: 1, max: 100 },
        { type: 'raw-sql', column: '__raw_sql_abc__', sql: 'age > 30', id: 'abc' },
      ],
      sortColumns: [],
      visibleColumns: ['id', 'name'],
      columnOrder: ['id', 'name'],
      columnWidths: new Map(),
      pinnedColumns: [],
      hiddenColumnInfo: new Map(),
      derivedColumns: [],
    };

    const serialized = serializeStateSnapshot(original);
    const validColumns = new Set(['id', 'name']);
    const deserialized = deserializeStateSnapshot(serialized, validColumns);

    // Only raw-sql filter survives (range filter's column doesn't exist)
    expect(deserialized.filters).toHaveLength(1);
    expect(deserialized.filters[0].type).toBe('raw-sql');
  });
});

// =========================================
// Vector value pool deduplication (v4+)
// =========================================

describe('snapshotFromState — vector value pool deduplication', () => {
  it('SNAPSHOT_VERSION is 5', () => {
    expect(SNAPSHOT_VERSION).toBe(5);
  });

  it('creates pool when vector columns exist in undo stacks', () => {
    const state = setupState();
    state.derivedColumns.set([
      { kind: 'vector', name: 'scores', vectorType: 'float', values: [1, 2, 3] },
    ]);

    const undoManager = new UndoManager();
    // Push a snapshot with the vector column
    undoManager.push(captureSnapshot(state));

    const snapshot = snapshotFromState(state, undoManager);
    expect(snapshot.vectorValuePool).toBeDefined();
    expect(Object.keys(snapshot.vectorValuePool!)).toHaveLength(1);
  });

  it('deduplicates shared vector values across undo entries by reference', () => {
    const state = setupState();
    const values = [10, 20, 30, 40, 50];
    state.derivedColumns.set([{ kind: 'vector', name: 'v', vectorType: 'integer', values }]);

    const undoManager = new UndoManager();

    // Push 5 snapshots — vector column unchanged, so all share the same values ref
    for (let i = 0; i < 5; i++) {
      undoManager.push(captureSnapshot(state));
      // Mutate something else so each snapshot is captured
      state.filters.set([{ type: 'range', column: 'age', min: i, max: 100 }]);
    }

    const snapshot = snapshotFromState(state, undoManager);

    // Only 1 pool entry despite 5 stack entries
    expect(Object.keys(snapshot.vectorValuePool!)).toHaveLength(1);

    // All undo stack entries use _poolRef
    for (const entry of snapshot.undoStack!) {
      expect(entry.derivedColumns).toHaveLength(1);
      const d = entry.derivedColumns![0];
      expect(isPooledVectorRef(d)).toBe(true);
    }
  });

  it('creates separate pool entries when vector values change', () => {
    const state = setupState();
    state.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'float', values: [1, 2, 3] },
    ]);

    const undoManager = new UndoManager();

    // Push 2 snapshots with original values
    undoManager.push(captureSnapshot(state));
    state.filters.set([{ type: 'null', column: 'name' }]);
    undoManager.push(captureSnapshot(state));

    // Change vector values (new reference)
    state.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'float', values: [4, 5, 6] },
    ]);

    // Push 2 more snapshots with new values
    undoManager.push(captureSnapshot(state));
    state.filters.set([]);
    undoManager.push(captureSnapshot(state));

    const snapshot = snapshotFromState(state, undoManager);

    // 2 distinct pool entries: one for [1,2,3], one for [4,5,6]
    expect(Object.keys(snapshot.vectorValuePool!)).toHaveLength(2);
  });

  it('does not create pool when no vector columns exist', () => {
    const state = setupState();
    state.derivedColumns.set([{ kind: 'expression', name: 'total', expression: 'id * 2' }]);

    const undoManager = new UndoManager();
    undoManager.push(captureSnapshot(state));

    const snapshot = snapshotFromState(state, undoManager);
    expect(snapshot.vectorValuePool).toBeUndefined();
  });

  it('does not create pool when undo stacks are empty', () => {
    const state = setupState();
    state.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'float', values: [1, 2, 3] },
    ]);

    const undoManager = new UndoManager();
    // No pushes — stacks are empty

    const snapshot = snapshotFromState(state, undoManager);
    expect(snapshot.undoStack).toEqual([]);
    expect(snapshot.vectorValuePool).toBeUndefined();
  });

  it('handles multiple vector columns with independent dedup', () => {
    const state = setupState();
    const valuesA = [1, 2, 3];
    const valuesB = ['a', 'b', 'c'];
    state.derivedColumns.set([
      { kind: 'vector', name: 'nums', vectorType: 'integer', values: valuesA },
      { kind: 'vector', name: 'strs', vectorType: 'string', values: valuesB },
    ]);

    const undoManager = new UndoManager();
    // Push 3 snapshots — both columns unchanged
    for (let i = 0; i < 3; i++) {
      undoManager.push(captureSnapshot(state));
      state.filters.set([{ type: 'range', column: 'age', min: i, max: 100 }]);
    }

    const snapshot = snapshotFromState(state, undoManager);

    // 2 pool entries (one per column), not 6 (3 entries × 2 columns)
    expect(Object.keys(snapshot.vectorValuePool!)).toHaveLength(2);
  });

  it('pool values are independent copies (mutating original does not affect pool)', () => {
    const state = setupState();
    const values = [1, 2, 3];
    state.derivedColumns.set([{ kind: 'vector', name: 'v', vectorType: 'float', values }]);

    const undoManager = new UndoManager();
    undoManager.push(captureSnapshot(state));

    const snapshot = snapshotFromState(state, undoManager);

    // Mutate original
    values.push(4);

    // Pool should have the original 3 elements
    const poolEntry = Object.values(snapshot.vectorValuePool!)[0];
    expect(poolEntry.values).toEqual([1, 2, 3]);
  });

  // Phase 7: lock the documented reference-identity (NOT content-hash) semantic.
  // Two structurally-identical-but-distinct arrays produce TWO pool entries —
  // dedup is by JS reference identity, the cheap O(n) path that covers the
  // captureSnapshot-shares-refs common case.
  it('two structurally-identical-but-distinct arrays produce TWO pool entries (ref-id dedup)', () => {
    const state = setupState();
    // Distinct array objects with identical contents.
    const valuesA = [1, 2, 3];
    const valuesB = [1, 2, 3];
    expect(valuesA).not.toBe(valuesB);
    expect(valuesA).toEqual(valuesB);

    state.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'integer', values: valuesA },
    ]);

    const undoManager = new UndoManager();
    undoManager.push(captureSnapshot(state));
    state.filters.set([{ type: 'null', column: 'name' }]);

    // Swap the column to a structurally-identical NEW array reference.
    state.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'integer', values: valuesB },
    ]);
    undoManager.push(captureSnapshot(state));

    const snapshot = snapshotFromState(state, undoManager);

    // Documents reference-identity dedup: TWO entries, not one. A content-hash
    // implementation would emit only one entry — this test fails first if the
    // dedup strategy is ever changed (and the JSDoc on
    // PooledVectorColumnRef / VectorValuePoolEntry needs updating in lockstep).
    expect(Object.keys(snapshot.vectorValuePool!)).toHaveLength(2);
    const [keyA, keyB] = Object.keys(snapshot.vectorValuePool!);
    expect(snapshot.vectorValuePool![keyA].values).toEqual([1, 2, 3]);
    expect(snapshot.vectorValuePool![keyB].values).toEqual([1, 2, 3]);
  });

  // Sanity check: the same array reference reused across an explicit undo
  // boundary still dedupes — confirms the "common case" the dedup is sized for.
  it('same array reference across distinct stack entries shares one pool entry', () => {
    const state = setupState();
    const sharedRef = [42, 43, 44];

    state.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'integer', values: sharedRef },
    ]);

    const undoManager = new UndoManager();
    undoManager.push(captureSnapshot(state));
    state.filters.set([{ type: 'null', column: 'name' }]);

    // Re-set with the SAME ref (consumer re-supplies the same array literal,
    // e.g. an idempotent re-import). Dedup should fire.
    state.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'integer', values: sharedRef },
    ]);
    undoManager.push(captureSnapshot(state));

    const snapshot = snapshotFromState(state, undoManager);
    expect(Object.keys(snapshot.vectorValuePool!)).toHaveLength(1);
  });
});

// =========================================
// Vector value pool — round-trip (serialize → restore)
// =========================================

describe('vector value pool — round-trip', () => {
  it('round-trips undo/redo stacks with pooled vector values', () => {
    const state = setupState();
    state.derivedColumns.set([
      { kind: 'vector', name: 'scores', vectorType: 'float', values: [10, 20, 30] },
    ]);

    const undoManager = new UndoManager();

    // Simulate: push initial state, change filter, push again
    undoManager.push(captureSnapshot(state));
    state.filters.set([{ type: 'null', column: 'name' }]);
    undoManager.push(captureSnapshot(state));

    const snapshot = snapshotFromState(state, undoManager);

    // Restore into fresh state + undoManager
    const restored = setupState();
    restored.derivedColumns.set([
      { kind: 'vector', name: 'scores', vectorType: 'float', values: [10, 20, 30] },
    ]);
    const restoredUndo = new UndoManager();
    restoreStateFromSnapshot(restored, snapshot, restoredUndo);

    // Undo stacks should be restored
    expect(restoredUndo.canUndo).toBe(true);
    expect(restoredUndo.undoDepth).toBe(2);

    // Undo to first entry and check vector values
    const current = captureSnapshot(restored);
    const prev = restoredUndo.undo(current);
    expect(prev).not.toBeNull();
    expect(prev!.derivedColumns).toHaveLength(1);
    expect(prev!.derivedColumns[0].kind).toBe('vector');
    if (prev!.derivedColumns[0].kind === 'vector') {
      expect(prev!.derivedColumns[0].values).toEqual([10, 20, 30]);
    }
  });

  it('deserialized pool entries share array references across stack entries', () => {
    const state = setupState();
    state.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'integer', values: [1, 2, 3] },
    ]);

    const undoManager = new UndoManager();
    // Push 3 snapshots with same vector values
    for (let i = 0; i < 3; i++) {
      undoManager.push(captureSnapshot(state));
      state.filters.set([{ type: 'range', column: 'age', min: i, max: 100 }]);
    }

    const snapshot = snapshotFromState(state, undoManager);

    // Restore
    const restoredState = setupState();
    restoredState.derivedColumns.set([
      { kind: 'vector', name: 'v', vectorType: 'integer', values: [1, 2, 3] },
    ]);
    const restoredUndo = new UndoManager();
    restoreStateFromSnapshot(restoredState, snapshot, restoredUndo);

    // Get deserialized stacks and verify reference sharing
    const stacks = restoredUndo.getStacks();
    expect(stacks.undoStack.length).toBe(3);

    const vec0 = stacks.undoStack[0].derivedColumns[0];
    const vec1 = stacks.undoStack[1].derivedColumns[0];
    const vec2 = stacks.undoStack[2].derivedColumns[0];

    if (vec0.kind === 'vector' && vec1.kind === 'vector' && vec2.kind === 'vector') {
      // All three should share the same array reference (from the hydrated pool)
      expect(vec0.values).toBe(vec1.values);
      expect(vec1.values).toBe(vec2.values);
      expect(vec0.values).toEqual([1, 2, 3]);
    }
  });

  it('backward compat: deserializes pre-v4 inline values without pool', () => {
    const state = setupState();
    const undoManager = new UndoManager();

    // Simulate a pre-v4 snapshot with inline values and no pool
    const preV4Snapshot = createTestSnapshot({
      derivedColumns: [{ kind: 'vector', name: 'v', vectorType: 'float', values: [7, 8, 9] }],
      // These have inline values (no _poolRef) — pre-v4 format
      undoStack: [
        {
          filters: [],
          sortColumns: [],
          visibleColumns: ['id', 'name', 'v'],
          columnOrder: ['id', 'name', 'v'],
          columnWidths: {},
          pinnedColumns: [],
          hiddenColumnInfo: {},
          derivedColumns: [{ kind: 'vector', name: 'v', vectorType: 'float', values: [7, 8, 9] }],
        },
      ],
      // No vectorValuePool — pre-v4
    }) as SessionSnapshot;

    restoreStateFromSnapshot(state, preV4Snapshot, undoManager);

    expect(undoManager.canUndo).toBe(true);
    const stacks = undoManager.getStacks();
    const vec = stacks.undoStack[0].derivedColumns[0];
    expect(vec.kind).toBe('vector');
    if (vec.kind === 'vector') {
      expect(vec.values).toEqual([7, 8, 9]);
    }
  });

  it('gracefully handles missing pool reference', () => {
    const state = setupState();
    const undoManager = new UndoManager();

    // Snapshot with a _poolRef that doesn't exist in the pool
    const snapshot = createTestSnapshot({
      derivedColumns: [],
      undoStack: [
        {
          filters: [],
          sortColumns: [],
          visibleColumns: ['id', 'name'],
          columnOrder: ['id', 'name'],
          columnWidths: {},
          pinnedColumns: [],
          hiddenColumnInfo: {},
          derivedColumns: [
            { kind: 'vector', name: 'v', vectorType: 'float', _poolRef: 'nonexistent' } as any,
          ],
        },
      ],
      vectorValuePool: {}, // empty pool — ref won't resolve
    }) as SessionSnapshot;

    // Should not throw — graceful degradation
    restoreStateFromSnapshot(state, snapshot, undoManager);

    const stacks = undoManager.getStacks();
    const vec = stacks.undoStack[0].derivedColumns[0];
    expect(vec.kind).toBe('vector');
    if (vec.kind === 'vector') {
      // Graceful fallback to empty array
      expect(vec.values).toEqual([]);
    }
  });
});

// =========================================
// Column order consistency on restore
// =========================================

describe('deserializeStateSnapshot — column order', () => {
  it('puts the pinned columns first in an undo entry saved without them first', () => {
    // An entry from before the column actions kept pinned columns first:
    // hide a, pin b, show a put `a` back ahead of the pinned `b`.
    const serialized: SerializedStateSnapshot = {
      filters: [],
      sortColumns: [],
      visibleColumns: ['id', 'name', 'age', 'created'],
      columnOrder: ['name', 'id', 'age', 'created'],
      columnWidths: {},
      pinnedColumns: ['name'],
      hiddenColumnInfo: {},
    };
    const entry = deserializeStateSnapshot(serialized, new Set(['id', 'name', 'age', 'created']));

    expect(entry.visibleColumns).toEqual(['name', 'id', 'age', 'created']);
    expect(entry.columnOrder).toEqual(['name', 'id', 'age', 'created']);
    expect(entry.pinnedColumns).toEqual(['name']);
  });

  it('leaves an entry that keeps the rules as it is', () => {
    const serialized: SerializedStateSnapshot = {
      filters: [],
      sortColumns: [],
      visibleColumns: ['age', 'name'],
      columnOrder: ['age', 'id', 'name', 'created'],
      columnWidths: {},
      pinnedColumns: ['age'],
      hiddenColumnInfo: {},
    };
    const entry = deserializeStateSnapshot(serialized, new Set(['id', 'name', 'age', 'created']));

    expect(entry.visibleColumns).toEqual(['age', 'name']);
    expect(entry.columnOrder).toEqual(['age', 'id', 'name', 'created']);
    expect(entry.pinnedColumns).toEqual(['age']);
  });
});

// =========================================
// A column the data gained since the session was saved
// =========================================

describe('undo and redo entries saved before the data gained a column', () => {
  const entry = (overrides: Partial<SerializedStateSnapshot> = {}): SerializedStateSnapshot => ({
    filters: [],
    sortColumns: [],
    visibleColumns: ['id', 'age'],
    columnOrder: ['id', 'age'],
    columnWidths: {},
    pinnedColumns: [],
    hiddenColumnInfo: {},
    ...overrides,
  });

  /** The entries an undo manager holds once the session is restored over `sampleSchema`. */
  function restoredStacks(snapshot: Partial<SessionSnapshot>) {
    const state = setupState();
    const undoManager = new UndoManager();
    restoreStateFromSnapshot(
      state,
      createTestSnapshot({
        visibleColumns: ['id', 'age'],
        columnOrder: ['id', 'age'],
        ...snapshot,
      }),
      undoManager,
    );
    return { state, ...undoManager.getStacks() };
  }

  it('have it where the restored table has it, hidden', () => {
    const { state, undoStack, redoStack } = restoredStacks({
      undoStack: [entry(), entry({ sortColumns: [{ column: 'id', direction: 'asc' }] })],
      redoStack: [entry()],
    });

    expect(state.columnOrder.get()).toEqual(['id', 'name', 'age', 'created']);
    expect(state.visibleColumns.get()).toEqual(['id', 'age']);
    for (const step of [...undoStack, ...redoStack]) {
      expect(step.columnOrder).toEqual(['id', 'name', 'age', 'created']);
      expect(step.visibleColumns).toEqual(['id', 'age']);
    }
  });

  it('have it after their pinned columns', () => {
    const { undoStack } = restoredStacks({
      undoStack: [
        entry({
          visibleColumns: ['age', 'id'],
          columnOrder: ['age', 'id'],
          pinnedColumns: ['age'],
        }),
      ],
      redoStack: [],
    });

    expect(undoStack[0]!.columnOrder).toEqual(['age', 'name', 'id', 'created']);
    expect(undoStack[0]!.pinnedColumns).toEqual(['age']);
  });

  it('do not get a derived column that came after them', () => {
    const total = { kind: 'expression' as const, name: 'total', expression: 'age * 2' };
    const { undoStack } = restoredStacks({
      derivedColumns: [total],
      visibleColumns: ['id', 'age', 'total'],
      columnOrder: ['id', 'age', 'total'],
      undoStack: [entry()],
      redoStack: [],
    });

    expect(undoStack[0]!.columnOrder).toEqual(['id', 'name', 'age', 'created']);
  });
});

// =========================================
// Filters comparing a nested column's text (valueType) — session and undo
// =========================================

describe('filters with valueType survive the session and the undo stacks', () => {
  // A text filter restored without its valueType would compare the value
  // instead: "tags" = '[a, b]' rather than CAST("tags" AS VARCHAR) = '[a, b]'.
  const nestedSchema: ColumnSchema[] = [
    { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
    { name: 'tags', type: 'nested', nullable: true, originalType: 'VARCHAR[]' },
    {
      name: 'choice',
      type: 'nested',
      nullable: true,
      originalType: 'UNION(i INTEGER, s VARCHAR)',
    },
    { name: 'point', type: 'nested', nullable: true, originalType: 'STRUCT(x DOUBLE)' },
    { name: 'wait', type: 'interval', nullable: true, originalType: 'INTERVAL' },
    { name: 'pickup', type: 'time', nullable: true, originalType: 'TIME WITH TIME ZONE' },
  ];
  const filters: Filter[] = [
    { type: 'point', column: 'tags', value: "['it\\'s', NULL]", valueType: 'text' },
    { type: 'set', column: 'choice', values: ['0', '42'], includeNull: true, valueType: 'text' },
    { type: 'not-set', column: 'point', values: ["{'x': 1.5}"], valueType: 'text' },
    { type: 'range', column: 'wait', min: '1 day', max: '2 days', valueType: 'interval' },
    { type: 'range', column: 'pickup', min: '01:30:00', max: '06:00:00', valueType: 'time' },
  ];

  it('restores them from a session snapshot, as IndexedDB and as JSON give it back', () => {
    const state = setupState(nestedSchema);
    state.filters.set(filters);
    const snapshot = snapshotFromState(state);

    for (const stored of [structuredClone(snapshot), JSON.parse(JSON.stringify(snapshot))]) {
      const restored = setupState(nestedSchema);
      restoreStateFromSnapshot(restored, stored as SessionSnapshot);
      expect(restored.filters.get()).toEqual(filters);
    }
  });

  it('keeps them in a serialized undo entry', () => {
    const entry = serializeStateSnapshot({
      filters,
      sortColumns: [],
      visibleColumns: ['id', 'tags'],
      columnOrder: ['id', 'tags', 'choice', 'point', 'wait'],
      columnWidths: new Map(),
      pinnedColumns: [],
      hiddenColumnInfo: new Map(),
      derivedColumns: [],
    });
    expect(entry.filters).toEqual(filters);
    const back = deserializeStateSnapshot(
      structuredClone(entry),
      new Set(nestedSchema.map((c) => c.name)),
    );
    expect(back.filters).toEqual(filters);
  });

  it('restores the undo and redo stacks saved with the session', () => {
    const state = setupState(nestedSchema);
    const undoManager = new UndoManager();
    undoManager.push(captureSnapshot(state));
    state.filters.set(filters.slice(0, 2));
    undoManager.push(captureSnapshot(state));
    state.filters.set(filters);
    // One step back, so the redo stack holds the full set.
    const previous = undoManager.undo(captureSnapshot(state));
    state.filters.set(previous!.filters);

    const snapshot = structuredClone(snapshotFromState(state, undoManager));

    const restored = setupState(nestedSchema);
    const restoredUndo = new UndoManager();
    restoreStateFromSnapshot(restored, snapshot, restoredUndo);
    const { undoStack, redoStack } = restoredUndo.getStacks();
    expect(undoStack[0]!.filters).toEqual([]);
    expect(redoStack[0]!.filters).toEqual(filters);
    expect(restored.filters.get()).toEqual(filters.slice(0, 2));
  });
});

// =========================================
// Exact filters on JSON columns saved without valueType
// =========================================

describe('exact filters on a JSON column saved without valueType', () => {
  // A session from before 0.9 can hold `"doc" = 'abc'`: with DuckDB's json
  // extension loaded, text that is not JSON fails every query that filter
  // is in. Restored, it compares the column's text instead.
  const jsonSchema: ColumnSchema[] = [
    { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
    { name: 'doc', type: 'string', nullable: true, originalType: 'JSON' },
    { name: 'tags', type: 'nested', nullable: true, originalType: 'VARCHAR[]' },
  ];
  const saved: Filter[] = [
    { type: 'point', column: 'doc', value: 'abc' },
    { type: 'set', column: 'doc', values: ['{"a": 1}'], includeNull: true },
    { type: 'point', column: 'tags', value: '[a, b]' },
  ];
  const restoredFilters: Filter[] = [
    { type: 'point', column: 'doc', value: 'abc', valueType: 'text' },
    { type: 'set', column: 'doc', values: ['{"a": 1}'], includeNull: true, valueType: 'text' },
    // A nested column's filter compares by value, as it did.
    { type: 'point', column: 'tags', value: '[a, b]' },
  ];

  function entry(filters: Filter[]): SerializedStateSnapshot {
    return serializeStateSnapshot({
      filters,
      sortColumns: [],
      visibleColumns: ['id', 'doc', 'tags'],
      columnOrder: ['id', 'doc', 'tags'],
      columnWidths: new Map(),
      pinnedColumns: [],
      hiddenColumnInfo: new Map(),
      derivedColumns: [],
    });
  }

  it('gives them valueType text, in the filters and in the undo and redo entries', () => {
    const state = setupState(jsonSchema);
    const undoManager = new UndoManager();
    restoreStateFromSnapshot(
      state,
      createTestSnapshot({
        filters: saved.map((f) => ({ ...f })) as SessionSnapshot['filters'],
        visibleColumns: ['id', 'doc', 'tags'],
        columnOrder: ['id', 'doc', 'tags'],
        undoStack: [entry(saved.slice(0, 1))],
        redoStack: [entry(saved)],
      }),
      undoManager,
    );
    expect(state.filters.get()).toEqual(restoredFilters);
    const { undoStack, redoStack } = undoManager.getStacks();
    expect(undoStack[0]!.filters).toEqual(restoredFilters.slice(0, 1));
    expect(redoStack[0]!.filters).toEqual(restoredFilters);
  });
});

// =========================================
// Range filters on TIME WITH TIME ZONE columns saved without valueType
// =========================================

describe('range filters on a TIME WITH TIME ZONE column saved without valueType', () => {
  // The column's chart places a value by its time of day as written, and its
  // brush compares `CAST("pickup" AS TIME)`. A range saved before 0.9
  // compared the column as TIME WITH TIME ZONE, by instant, with bounds in
  // the session's time zone. Restored, it compares the time of day, unless
  // its bounds named instants.
  const tzSchema: ColumnSchema[] = [
    { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
    { name: 'pickup', type: 'time', nullable: true, originalType: 'TIME WITH TIME ZONE' },
    { name: 'dropoff', type: 'time', nullable: true, originalType: 'TIME WITH TIME ZONE' },
    { name: 'start', type: 'time', nullable: true, originalType: 'TIME' },
  ];
  const columns = tzSchema.map((c) => c.name);
  const saved: Filter[] = [
    { type: 'range', column: 'pickup', min: '01:30:00', max: '06:00:00' },
    { type: 'range', column: 'dropoff', min: '20:00:00+00', max: '23:00:00+00' },
    { type: 'range', column: 'start', min: '09:00', max: '17:00', maxInclusive: true },
    { type: 'range', column: 'id', min: 1, max: 5, valueType: 'time' },
  ];
  const restoredFilters: Filter[] = [
    { type: 'range', column: 'pickup', min: '01:30:00', max: '06:00:00', valueType: 'time' },
    // Bounds with an offset named instants: compared as they were.
    { type: 'range', column: 'dropoff', min: '20:00:00+00', max: '23:00:00+00' },
    // A TIME column's filter compares the column, as it did.
    { type: 'range', column: 'start', min: '09:00', max: '17:00', maxInclusive: true },
    // CAST("id" AS TIME) would fail every query.
    { type: 'range', column: 'id', min: 1, max: 5 },
  ];

  function entry(filters: Filter[]): SerializedStateSnapshot {
    return serializeStateSnapshot({
      filters,
      sortColumns: [],
      visibleColumns: columns,
      columnOrder: columns,
      columnWidths: new Map(),
      pinnedColumns: [],
      hiddenColumnInfo: new Map(),
      derivedColumns: [],
    });
  }

  it('gives them the valueType their columns take, in the filters and in the undo and redo entries', () => {
    const state = setupState(tzSchema);
    const undoManager = new UndoManager();
    restoreStateFromSnapshot(
      state,
      createTestSnapshot({
        filters: saved.map((f) => ({ ...f })) as SessionSnapshot['filters'],
        visibleColumns: columns,
        columnOrder: columns,
        undoStack: [entry(saved.slice(0, 1))],
        redoStack: [entry(saved)],
      }),
      undoManager,
    );
    expect(state.filters.get()).toEqual(restoredFilters);
    const { undoStack, redoStack } = undoManager.getStacks();
    expect(undoStack[0]!.filters).toEqual(restoredFilters.slice(0, 1));
    expect(redoStack[0]!.filters).toEqual(restoredFilters);
  });
});

describe('a session with a vector column does not grow from visit to visit', () => {
  const values = [1.5, 2.5, null, 4.5];

  /** The distinct arrays of values a record holds: IndexedDB stores each once. */
  function storedVectors(record: SessionSnapshot): Set<unknown> {
    const arrays = new Set<unknown>(
      Object.values(record.vectorValuePool ?? {}).map((entry) => entry.values),
    );
    for (const d of record.derivedColumns) if (d.kind === 'vector') arrays.add(d.values);
    return arrays;
  }

  function vectorsOf(state: TableState, undoManager: UndoManager): Set<unknown> {
    const { undoStack, redoStack } = undoManager.getStacks();
    const defs = [...undoStack, ...redoStack].flatMap((entry) => entry.derivedColumns);
    return new Set(
      [...state.derivedColumns.get(), ...defs].map((d) => (d.kind === 'vector' ? d.values : d)),
    );
  }

  /** A table restored from `record`, or with a new vector column. */
  function visit(record: SessionSnapshot | null) {
    const state = setupState();
    const undoManager = new UndoManager();
    if (record) restoreStateFromSnapshot(state, record, undoManager);
    else {
      state.derivedColumns.set([{ kind: 'vector', name: 'score', vectorType: 'float', values }]);
    }
    return { state, undoManager };
  }

  it.each([
    ['IndexedDB', (record: SessionSnapshot) => structuredClone(record)],
    // What a store of the app's own may do.
    ['JSON', (record: SessionSnapshot) => JSON.parse(JSON.stringify(record)) as SessionSnapshot],
  ])('stored in %s', (_label, store) => {
    let record: SessionSnapshot | null = null;
    for (let i = 0; i < 5; i++) {
      const { state, undoManager } = visit(record);
      undoManager.push(captureSnapshot(state));
      state.sortColumns.set([{ column: 'id', direction: i % 2 === 0 ? 'asc' : 'desc' }]);
      const saved = snapshotFromState(state, undoManager);
      expect(storedVectors(saved).size).toBe(1);
      record = store(saved);
    }
    const { state, undoManager } = visit(record);
    expect(undoManager.getStacks().undoStack).toHaveLength(5);
    expect([...vectorsOf(state, undoManager)]).toEqual([values]);
    // The table's own copy, not the record's.
    expect(storedVectors(record!).has([...vectorsOf(state, undoManager)][0])).toBe(false);
  });

  it('one saved before with a copy for each visit comes back with one', () => {
    const { state, undoManager } = visit(null);
    for (const name of ['a', 'b', 'c']) {
      undoManager.push(captureSnapshot(state));
      state.columnWidths.set(new Map([[name, 100]]));
    }
    const record = snapshotFromState(state, undoManager);
    record.vectorValuePool = Object.fromEntries(
      [0, 1, 2].map((i) => [`vp_${i}`, { vectorType: 'float', values: [...values] }]),
    );
    record.undoStack!.forEach((entry, i) => {
      entry.derivedColumns = [
        { kind: 'vector', name: 'score', vectorType: 'float', _poolRef: `vp_${i}` },
      ];
    });
    expect(storedVectors(record).size).toBe(4);

    const next = visit(record);
    expect([...vectorsOf(next.state, next.undoManager)]).toEqual([values]);
    expect(storedVectors(snapshotFromState(next.state, next.undoManager)).size).toBe(1);
  });

  it('keeps two vectors of one length apart', () => {
    const { state, undoManager } = visit(null);
    undoManager.push(captureSnapshot(state));
    const other = [...values.slice(0, -1), 5.5];
    state.derivedColumns.set([
      { kind: 'vector', name: 'score', vectorType: 'float', values: other },
    ]);
    const next = visit(structuredClone(snapshotFromState(state, undoManager)));
    expect([...vectorsOf(next.state, next.undoManager)]).toEqual([other, values]);
  });
});
