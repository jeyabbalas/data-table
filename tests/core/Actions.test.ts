import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StateActions } from '@/core/Actions';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import type { TableState } from '@/core/State';
import type { Filter, ColumnSchema } from '@/core/types';

// Mock WorkerBridge
const createMockBridge = () => ({
  initialize: vi.fn().mockResolvedValue(undefined),
  query: vi.fn().mockResolvedValue([]),
  loadData: vi.fn().mockResolvedValue(undefined),
  terminate: vi.fn(),
  isInitialized: vi.fn().mockReturnValue(true),
  clearQueryCache: vi.fn(),
});

describe('StateActions', () => {
  let state: TableState;
  let mockBridge: ReturnType<typeof createMockBridge>;
  let actions: StateActions;

  // Sample schema for testing
  const sampleSchema: ColumnSchema[] = [
    { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
    { name: 'name', type: 'string', nullable: true, originalType: 'VARCHAR' },
    { name: 'age', type: 'integer', nullable: true, originalType: 'INTEGER' },
    { name: 'email', type: 'string', nullable: true, originalType: 'VARCHAR' },
  ];

  beforeEach(() => {
    state = createTableState();
    mockBridge = createMockBridge();
    actions = new StateActions(state, mockBridge as any);

    // Initialize with sample schema for most tests
    initializeColumnsFromSchema(state, sampleSchema);
    state.totalRows.set(100);
    state.filteredRows.set(100);
  });

  describe('Filter Actions', () => {
    it('addFilter() should add filter to empty list', () => {
      const filter: Filter = { column: 'age', type: 'range', min: 18, max: 65 };

      actions.addFilter(filter);

      expect(state.filters.get()).toEqual([filter]);
    });

    it('addFilter() should add multiple filters for different columns', () => {
      const filter1: Filter = { column: 'age', type: 'range', min: 18, max: 65 };
      const filter2: Filter = {
        column: 'name',
        type: 'pattern',
        pattern: 'John',
        mode: 'contains',
      };

      actions.addFilter(filter1);
      actions.addFilter(filter2);

      expect(state.filters.get()).toEqual([filter1, filter2]);
    });

    it('addFilter() should replace existing filter for same column/type', () => {
      const filter1: Filter = { column: 'age', type: 'range', min: 18, max: 65 };
      const filter2: Filter = { column: 'age', type: 'range', min: 21, max: 50 };

      actions.addFilter(filter1);
      actions.addFilter(filter2);

      expect(state.filters.get()).toEqual([filter2]);
    });

    it('addFilter() should replace filter for same column regardless of type', () => {
      const filter1: Filter = { column: 'age', type: 'range', min: 18, max: 100 };
      const filter2: Filter = { column: 'age', type: 'not-null' };

      actions.addFilter(filter1);
      actions.addFilter(filter2);

      // addFilter replaces by column, so filter2 replaces filter1
      expect(state.filters.get()).toEqual([filter2]);
    });

    it('removeFilter(column) should remove all filters for column', () => {
      actions.addFilter({ column: 'age', type: 'range', min: 0, max: 100 });
      actions.addFilter({ column: 'age', type: 'not-null' });
      actions.addFilter({ column: 'name', type: 'pattern', pattern: 'test', mode: 'contains' });

      actions.removeFilter('age');

      expect(state.filters.get()).toEqual([
        { column: 'name', type: 'pattern', pattern: 'test', mode: 'contains' },
      ]);
    });

    it('removeFilter(column, type) should remove specific filter type', () => {
      actions.addFilter({ column: 'age', type: 'range', min: 0, max: 100 });
      actions.addFilter({ column: 'age', type: 'not-null' });

      actions.removeFilter('age', 'range');

      expect(state.filters.get()).toEqual([{ column: 'age', type: 'not-null' }]);
    });

    it('clearFilters() should remove all filters', () => {
      actions.addFilter({ column: 'age', type: 'range', min: 0, max: 100 });
      actions.addFilter({ column: 'name', type: 'pattern', pattern: 'test', mode: 'contains' });

      actions.clearFilters();

      expect(state.filters.get()).toEqual([]);
    });

    it('clearFilters() should reset filteredRows to totalRows', () => {
      state.filteredRows.set(50);

      actions.clearFilters();

      expect(state.filteredRows.get()).toBe(100);
    });
  });

  describe('Sort Actions', () => {
    it('setSort() should set sort columns directly', () => {
      const sortColumns = [
        { column: 'name', direction: 'asc' as const },
        { column: 'age', direction: 'desc' as const },
      ];

      actions.setSort(sortColumns);

      expect(state.sortColumns.get()).toEqual(sortColumns);
    });

    it('toggleSort() should cycle: none → asc', () => {
      actions.toggleSort('name');

      expect(state.sortColumns.get()).toEqual([{ column: 'name', direction: 'asc' }]);
    });

    it('toggleSort() should cycle: asc → desc', () => {
      state.sortColumns.set([{ column: 'name', direction: 'asc' }]);

      actions.toggleSort('name');

      expect(state.sortColumns.get()).toEqual([{ column: 'name', direction: 'desc' }]);
    });

    it('toggleSort() should cycle: desc → none', () => {
      state.sortColumns.set([{ column: 'name', direction: 'desc' }]);

      actions.toggleSort('name');

      expect(state.sortColumns.get()).toEqual([]);
    });

    it('toggleSort() should replace existing sort with new column', () => {
      state.sortColumns.set([{ column: 'name', direction: 'asc' }]);

      actions.toggleSort('age');

      expect(state.sortColumns.get()).toEqual([{ column: 'age', direction: 'asc' }]);
    });

    it('addToSort() should add column to multi-sort', () => {
      state.sortColumns.set([{ column: 'name', direction: 'asc' }]);

      actions.addToSort('age');

      expect(state.sortColumns.get()).toEqual([
        { column: 'name', direction: 'asc' },
        { column: 'age', direction: 'asc' },
      ]);
    });

    it('addToSort() should toggle existing column: asc → desc', () => {
      state.sortColumns.set([
        { column: 'name', direction: 'asc' },
        { column: 'age', direction: 'asc' },
      ]);

      actions.addToSort('age');

      expect(state.sortColumns.get()).toEqual([
        { column: 'name', direction: 'asc' },
        { column: 'age', direction: 'desc' },
      ]);
    });

    it('addToSort() should remove column: desc → remove', () => {
      state.sortColumns.set([
        { column: 'name', direction: 'asc' },
        { column: 'age', direction: 'desc' },
      ]);

      actions.addToSort('age');

      expect(state.sortColumns.get()).toEqual([{ column: 'name', direction: 'asc' }]);
    });

    it('clearSort() should clear all sorting', () => {
      state.sortColumns.set([
        { column: 'name', direction: 'asc' },
        { column: 'age', direction: 'desc' },
      ]);

      actions.clearSort();

      expect(state.sortColumns.get()).toEqual([]);
    });
  });

  describe('Column Visibility Actions', () => {
    it('hideColumn() should remove from visibleColumns', () => {
      actions.hideColumn('name');

      expect(state.visibleColumns.get()).toEqual(['id', 'age', 'email']);
    });

    it('hideColumn() should record neighbor info in hiddenColumnInfo', () => {
      actions.hideColumn('name');

      const info = state.hiddenColumnInfo.get().get('name');
      expect(info).toBeDefined();
      expect(info!.column).toBe('name');
      expect(info!.leftNeighbor).toBe('id');
      expect(info!.rightNeighbor).toBe('age');
    });

    it('hideColumn() should record null left neighbor for first column', () => {
      actions.hideColumn('id');

      const info = state.hiddenColumnInfo.get().get('id');
      expect(info!.leftNeighbor).toBeNull();
      expect(info!.rightNeighbor).toBe('name');
    });

    it('hideColumn() should record null right neighbor for last column', () => {
      actions.hideColumn('email');

      const info = state.hiddenColumnInfo.get().get('email');
      expect(info!.leftNeighbor).toBe('age');
      expect(info!.rightNeighbor).toBeNull();
    });

    it('hideColumn() should not hide the last visible column', () => {
      state.visibleColumns.set(['id']);

      actions.hideColumn('id');

      expect(state.visibleColumns.get()).toEqual(['id']);
      expect(state.hiddenColumnInfo.get().size).toBe(0);
    });

    it('hideColumn() should do nothing if column already hidden', () => {
      state.visibleColumns.set(['id', 'age']);

      actions.hideColumn('name');

      expect(state.visibleColumns.get()).toEqual(['id', 'age']);
    });

    it('showColumn() should restore between adjacent neighbors', () => {
      // Hide 'name' (between 'id' and 'age')
      actions.hideColumn('name');

      // Restore — id and age are still adjacent
      actions.showColumn('name');

      expect(state.visibleColumns.get()).toEqual(['id', 'name', 'age', 'email']);
    });

    it('showColumn() should restore next to closer neighbor when not adjacent', () => {
      // Hide 'name' (between 'id' and 'age')
      actions.hideColumn('name');

      // Reorder so id and age are separated: email, age, name(hidden), id
      state.visibleColumns.set(['email', 'age', 'id']);
      state.columnOrder.set(['email', 'age', 'name', 'id']);

      // Restore — both neighbors visible but not adjacent
      // name is at index 2 in columnOrder, id at 3, age at 1
      // leftNeighbor = 'id' (distance = |2-3| = 1), rightNeighbor = 'age' (distance = |2-1| = 1)
      // Equal distance → picks left neighbor (id), inserts after id's position
      actions.showColumn('name');

      const visible = state.visibleColumns.get();
      expect(visible).toContain('name');
      // name should be next to one of its original neighbors
      const nameIdx = visible.indexOf('name');
      const idIdx = visible.indexOf('id');
      const ageIdx = visible.indexOf('age');
      expect(
        nameIdx === idIdx + 1 ||
          nameIdx === idIdx - 1 ||
          nameIdx === ageIdx + 1 ||
          nameIdx === ageIdx - 1,
      ).toBe(true);
    });

    it('showColumn() should restore next to visible left neighbor when right is hidden', () => {
      // columns: id, name, age, email
      actions.hideColumn('age'); // neighbors: name, email
      actions.hideColumn('name'); // neighbors: id, age (but age is hidden)

      // Restore name — left neighbor 'id' is visible, right neighbor 'age' is hidden
      actions.showColumn('name');

      expect(state.visibleColumns.get()).toEqual(['id', 'name', 'email']);
    });

    it('showColumn() should restore next to visible right neighbor when left is hidden', () => {
      // columns: id, name, age, email
      actions.hideColumn('name'); // neighbors: id, age
      actions.hideColumn('id'); // neighbors: null, name (but name is hidden)

      // Restore id — left neighbor null, right neighbor 'name' is hidden
      // Should walk outward to find age
      actions.showColumn('id');

      const visible = state.visibleColumns.get();
      expect(visible).toContain('id');
      expect(visible.indexOf('id')).toBeLessThan(visible.indexOf('age'));
    });

    it('showColumn() should remove entry from hiddenColumnInfo after restore', () => {
      actions.hideColumn('name');
      expect(state.hiddenColumnInfo.get().has('name')).toBe(true);

      actions.showColumn('name');
      expect(state.hiddenColumnInfo.get().has('name')).toBe(false);
    });

    it('showColumn() should do nothing if column already visible', () => {
      const callback = vi.fn();
      state.visibleColumns.subscribe(callback);

      actions.showColumn('name');

      expect(callback).not.toHaveBeenCalled();
    });

    it('showColumn() should fallback to columnOrder when no neighbor info', () => {
      state.visibleColumns.set(['id', 'age', 'email']);

      actions.showColumn('name');

      expect(state.visibleColumns.get()).toEqual(['id', 'name', 'age', 'email']);
    });

    it('showColumn() should handle first position correctly', () => {
      state.visibleColumns.set(['name', 'age', 'email']);

      actions.showColumn('id');

      expect(state.visibleColumns.get()).toEqual(['id', 'name', 'age', 'email']);
    });

    it('showColumn() should handle last position correctly', () => {
      state.visibleColumns.set(['id', 'name', 'age']);

      actions.showColumn('email');

      expect(state.visibleColumns.get()).toEqual(['id', 'name', 'age', 'email']);
    });

    it('showAllColumns() should restore all columns in columnOrder', () => {
      actions.hideColumn('name');
      actions.hideColumn('age');

      actions.showAllColumns();

      expect(state.visibleColumns.get()).toEqual(['id', 'name', 'age', 'email']);
    });

    it('showAllColumns() should clear hiddenColumnInfo', () => {
      actions.hideColumn('name');
      actions.hideColumn('age');
      expect(state.hiddenColumnInfo.get().size).toBe(2);

      actions.showAllColumns();

      expect(state.hiddenColumnInfo.get().size).toBe(0);
    });

    it('setColumnOrder() should update order', () => {
      actions.setColumnOrder(['email', 'age', 'name', 'id']);

      expect(state.columnOrder.get()).toEqual(['email', 'age', 'name', 'id']);
    });

    it('setColumnOrder() should reorder visible columns', () => {
      actions.setColumnOrder(['email', 'age', 'name', 'id']);

      expect(state.visibleColumns.get()).toEqual(['email', 'age', 'name', 'id']);
    });

    it('setColumnOrder() counts a name given twice once, at its first place', () => {
      actions.setColumnOrder(['email', 'age', 'email', 'name', 'id', 'age']);

      expect(state.columnOrder.get()).toEqual(['email', 'age', 'name', 'id']);
      expect(state.visibleColumns.get()).toEqual(['email', 'age', 'name', 'id']);
    });

    it('setColumnOrder() ignores a name the table does not have', () => {
      // An order saved when the data still had a column "dropped".
      actions.setColumnOrder(['email', 'dropped', 'age', 'name', 'id']);

      expect(state.columnOrder.get()).toEqual(['email', 'age', 'name', 'id']);
      expect(state.visibleColumns.get()).toEqual(['email', 'age', 'name', 'id']);

      // With only such names, the order stays.
      actions.setColumnOrder(['dropped', 'gone']);
      actions.showAllColumns();

      expect(state.columnOrder.get()).toEqual(['email', 'age', 'name', 'id']);
      expect(state.visibleColumns.get()).toEqual(['email', 'age', 'name', 'id']);
    });

    it('setColumnOrder() should maintain hidden columns as hidden', () => {
      state.visibleColumns.set(['id', 'age']);

      actions.setColumnOrder(['email', 'age', 'name', 'id']);

      expect(state.visibleColumns.get()).toEqual(['age', 'id']);
    });

    it('setColumnOrder() should preserve hidden columns in columnOrder when called with only visible columns', () => {
      // This simulates what happens when ColumnReorder drag-drops:
      // it only knows about visible columns from DOM headers
      actions.hideColumn('name');
      expect(state.visibleColumns.get()).toEqual(['id', 'age', 'email']);

      // Reorder with only visible columns (as ColumnReorder does)
      actions.setColumnOrder(['age', 'id', 'email']);

      // columnOrder should include the hidden column 'name' at a sensible position
      const order = state.columnOrder.get();
      expect(order).toContain('name');
      expect(order).toContain('id');
      expect(order).toContain('age');
      expect(order).toContain('email');
      expect(order.length).toBe(4);

      // visibleColumns should reflect the new visible order
      expect(state.visibleColumns.get()).toEqual(['age', 'id', 'email']);
    });

    it('toggleColumnPin() should pin unpinned column', () => {
      actions.toggleColumnPin('id');

      expect(state.pinnedColumns.get()).toEqual(['id']);
    });

    it('toggleColumnPin() should unpin pinned column', () => {
      state.pinnedColumns.set(['id', 'name']);

      actions.toggleColumnPin('id');

      expect(state.pinnedColumns.get()).toEqual(['name']);
    });

    it('setColumnWidth() should set width for column', () => {
      actions.setColumnWidth('name', 200);

      expect(state.columnWidths.get().get('name')).toBe(200);
    });

    it('setColumnWidth() should update existing width', () => {
      actions.setColumnWidth('name', 100);
      actions.setColumnWidth('name', 200);

      expect(state.columnWidths.get().get('name')).toBe(200);
    });
  });

  describe('Row Selection Actions', () => {
    it('selectRow(i, "replace") should replace selection', () => {
      state.selectedRows.set(new Set([1, 2, 3]));

      actions.selectRow(5, 'replace');

      expect(state.selectedRows.get()).toEqual(new Set([5]));
    });

    it('selectRow(i, "toggle") should add to selection', () => {
      state.selectedRows.set(new Set([1, 2]));

      actions.selectRow(3, 'toggle');

      expect(state.selectedRows.get()).toEqual(new Set([1, 2, 3]));
    });

    it('selectRow(i, "toggle") should remove from selection', () => {
      state.selectedRows.set(new Set([1, 2, 3]));

      actions.selectRow(2, 'toggle');

      expect(state.selectedRows.get()).toEqual(new Set([1, 3]));
    });

    it('selectRow(i, "range") should select range from last', () => {
      actions.selectRow(2, 'replace');
      actions.selectRow(5, 'range');

      expect(state.selectedRows.get()).toEqual(new Set([2, 3, 4, 5]));
    });

    it('selectRow(i, "range") should work backwards', () => {
      actions.selectRow(5, 'replace');
      actions.selectRow(2, 'range');

      expect(state.selectedRows.get()).toEqual(new Set([2, 3, 4, 5]));
    });

    it('selectRow(i, "range") should treat as replace if no previous selection', () => {
      actions.selectRow(5, 'range');

      expect(state.selectedRows.get()).toEqual(new Set([5]));
    });

    it('clearSelection() should clear all selection', () => {
      state.selectedRows.set(new Set([1, 2, 3, 4, 5]));

      actions.clearSelection();

      expect(state.selectedRows.get().size).toBe(0);
    });

    it('selectAll() should select all rows', () => {
      state.totalRows.set(5);

      actions.selectAll();

      expect(state.selectedRows.get()).toEqual(new Set([0, 1, 2, 3, 4]));
    });

    it('selectAll() selects the rows of the filtered view while a filter is active', () => {
      actions.addFilter({ column: 'age', type: 'range', min: 18, max: 65 });
      // The count the crossfilter coordinator writes once the filter's
      // COUNT(*) has settled, before `filterChange` fires.
      state.filteredRows.set(3);

      actions.selectAll();

      expect(state.selectedRows.get()).toEqual(new Set([0, 1, 2]));
    });

    it('selectAll() ignores a stale filteredRows when no filter is active', () => {
      state.totalRows.set(5);
      state.filteredRows.set(2);

      actions.selectAll();

      expect(state.selectedRows.get()).toEqual(new Set([0, 1, 2, 3, 4]));
    });

    it('default mode should be replace', () => {
      state.selectedRows.set(new Set([1, 2, 3]));

      actions.selectRow(5);

      expect(state.selectedRows.get()).toEqual(new Set([5]));
    });

    it('a filter or sort change keeps the selection and where a range starts', () => {
      actions.selectRow(2);
      actions.addFilter({ column: 'age', type: 'range', min: 18, max: 65 });
      actions.toggleSort('name');

      expect(state.selectedRows.get()).toEqual(new Set([2]));
      actions.selectRow(5, 'range');
      expect(state.selectedRows.get()).toEqual(new Set([2, 3, 4, 5]));
    });

    it('clearData() forgets where a range starts', async () => {
      actions.selectRow(2);

      await actions.clearData();
      actions.selectRow(5, 'range');

      expect(state.selectedRows.get()).toEqual(new Set([5]));
    });

    it('a load that lands forgets where a range starts', async () => {
      mockBridge.loadData.mockResolvedValueOnce({
        tableName: 't2',
        rowCount: 10,
        columns: ['n'],
        schema: [{ name: 'n', type: 'integer', nullable: true, originalType: 'INTEGER' }],
      });
      actions.selectRow(2);

      await actions.loadData('n\n1\n2', { format: 'csv' });
      actions.selectRow(5, 'range');

      expect(state.selectedRows.get()).toEqual(new Set([5]));
    });

    it('a load turned away for its source options keeps the selection and where a range starts', async () => {
      actions.selectRow(2);

      await expect(
        actions.loadData('n\n1\n2', {
          format: 'csv',
          sourceOptions: { timezone: 'Not a zone!' },
        }),
      ).rejects.toMatchObject({ code: 'LOAD_INVALID_TIMEZONE' });

      expect(state.selectedRows.get()).toEqual(new Set([2]));
      actions.selectRow(5, 'range');
      expect(state.selectedRows.get()).toEqual(new Set([2, 3, 4, 5]));
    });

    it('a load that fails another way forgets where a range starts, with the selection', async () => {
      mockBridge.loadData.mockRejectedValueOnce(new Error('Parser Error: unterminated quote'));
      actions.selectRow(2);

      await expect(actions.loadData('n\n1\n2', { format: 'csv' })).rejects.toThrow('Parser Error');
      expect(state.selectedRows.get().size).toBe(0);
      // Rows to range over, so that a range from row 2 would show.
      state.totalRows.set(100);
      actions.selectRow(5, 'range');

      expect(state.selectedRows.get()).toEqual(new Set([5]));
    });

    it("a 'range' from a row past the end of the view selects its row alone", () => {
      // Row 90 of 100 selected, then a filter down to 10 rows.
      actions.selectRow(90);
      actions.addFilter({ column: 'age', type: 'range', min: 18, max: 65 });
      state.filteredRows.set(10);

      actions.selectRow(3, 'range');
      expect(state.selectedRows.get()).toEqual(new Set([3]));

      // Row 3 is where the next range starts.
      actions.selectRow(5, 'range');
      expect(state.selectedRows.get()).toEqual(new Set([3, 4, 5]));
    });
  });

  describe('UI State Actions', () => {
    it('setHoveredRow() should set hovered row', () => {
      actions.setHoveredRow(5);

      expect(state.hoveredRow.get()).toBe(5);
    });

    it('setHoveredRow(null) should clear hovered row', () => {
      state.hoveredRow.set(5);

      actions.setHoveredRow(null);

      expect(state.hoveredRow.get()).toBeNull();
    });

    it('setHoveredColumn() should set hovered column', () => {
      actions.setHoveredColumn('name');

      expect(state.hoveredColumn.get()).toBe('name');
    });

    it('setHoveredColumn(null) should clear hovered column', () => {
      state.hoveredColumn.set('name');

      actions.setHoveredColumn(null);

      expect(state.hoveredColumn.get()).toBeNull();
    });
  });

  describe('State change notifications', () => {
    it('should notify subscribers on filter change', () => {
      const callback = vi.fn();
      state.filters.subscribe(callback);

      actions.addFilter({ column: 'age', type: 'range', min: 0, max: 100 });

      expect(callback).toHaveBeenCalled();
    });

    it('should notify subscribers on sort change', () => {
      const callback = vi.fn();
      state.sortColumns.subscribe(callback);

      actions.toggleSort('name');

      expect(callback).toHaveBeenCalled();
    });

    it('should notify subscribers on visibility change', () => {
      const callback = vi.fn();
      state.visibleColumns.subscribe(callback);

      actions.hideColumn('name');

      expect(callback).toHaveBeenCalled();
    });

    it('should notify subscribers on selection change', () => {
      const callback = vi.fn();
      state.selectedRows.subscribe(callback);

      actions.selectRow(5);

      expect(callback).toHaveBeenCalled();
    });
  });

  // ==========================================
  // Raw SQL Filter API Guards
  // ==========================================

  describe('Raw SQL Filter API Guards', () => {
    it('addRawSQLFilter throws on empty string', () => {
      expect(() => actions.addRawSQLFilter('')).toThrow('SQL expression must not be empty');
    });

    it('addRawSQLFilter throws on whitespace-only string', () => {
      expect(() => actions.addRawSQLFilter('   ')).toThrow('SQL expression must not be empty');
    });

    it('addRawSQLFilter does not capture undo before throwing', () => {
      const filtersBefore = state.filters.get();
      try {
        actions.addRawSQLFilter('');
      } catch {
        /* expected */
      }
      expect(state.filters.get()).toBe(filtersBefore);
    });

    it('addRawSQLFilter succeeds with valid SQL', () => {
      const id = actions.addRawSQLFilter('age > 30', 'Adults');
      expect(id).toBeDefined();
      const filters = state.filters.get();
      expect(filters).toHaveLength(1);
      expect(filters[0].type).toBe('raw-sql');
    });

    it('updateRawSQLFilter throws on empty string', () => {
      const id = actions.addRawSQLFilter('age > 30');
      expect(() => actions.updateRawSQLFilter(id, '')).toThrow('SQL expression must not be empty');
    });

    it('updateRawSQLFilter throws on whitespace-only string', () => {
      const id = actions.addRawSQLFilter('age > 30');
      expect(() => actions.updateRawSQLFilter(id, '   ')).toThrow(
        'SQL expression must not be empty',
      );
    });

    it('updateRawSQLFilter succeeds with valid SQL', () => {
      const id = actions.addRawSQLFilter('age > 30');
      actions.updateRawSQLFilter(id, 'age > 40', 'Older adults');
      const filters = state.filters.get();
      expect(filters).toHaveLength(1);
      expect((filters[0] as any).sql).toBe('age > 40');
      expect((filters[0] as any).label).toBe('Older adults');
    });
  });
});
