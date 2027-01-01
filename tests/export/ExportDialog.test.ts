/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ExportDialog } from '@/export/ExportDialog';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import { StateActions } from '@/core/Actions';
import { DataTableError, ExportError, QueryError } from '@/core/errors';
import { defaultStrings, mergeStrings } from '@/core/Strings';
import type { TableState } from '@/core/State';
import type { ColumnSchema } from '@/core/types';

// Mock export functions
vi.mock('@/export/CSVExport', () => ({
  exportFromState: vi.fn().mockResolvedValue('col1,col2\na,b\n'),
}));
vi.mock('@/export/JSONExport', () => ({
  exportJSONFromState: vi.fn().mockResolvedValue('[{"col1":"a"}]'),
}));
vi.mock('@/export/ParquetExport', () => ({
  exportParquetFromState: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
}));

import { exportFromState } from '@/export/CSVExport';
import { exportJSONFromState } from '@/export/JSONExport';
import { exportParquetFromState } from '@/export/ParquetExport';

// Mock WorkerBridge
const mockBridge = {
  query: vi.fn().mockResolvedValue([]),
  initialize: vi.fn().mockResolvedValue(undefined),
  loadData: vi.fn().mockResolvedValue({ schema: [], rowCount: 0 }),
  exportToBuffer: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
  destroy: vi.fn(),
  clearQueryCache: vi.fn(),
} as any;

const testSchema: ColumnSchema[] = [
  { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
  { name: 'name', type: 'string', nullable: true, originalType: 'VARCHAR' },
  { name: 'price', type: 'float', nullable: true, originalType: 'DOUBLE' },
];

/** Move the clock the dialog tells a double click by on, until mocks are restored. */
function secondsLater(seconds: number): void {
  const now = performance.now() + seconds * 1000;
  vi.spyOn(performance, 'now').mockReturnValue(now);
}

// Mock URL.createObjectURL / revokeObjectURL
const mockCreateObjectURL = vi.fn().mockReturnValue('blob:mock-url');
const mockRevokeObjectURL = vi.fn();

// Mock clipboard
const mockWriteText = vi.fn().mockResolvedValue(undefined);

describe('ExportDialog', () => {
  let state: TableState;
  let actions: StateActions;
  let dialog: ExportDialog;

  beforeEach(() => {
    vi.clearAllMocks();

    state = createTableState();
    actions = new StateActions(state, mockBridge);
    initializeColumnsFromSchema(state, testSchema);
    state.tableName.set('test_table');
    state.totalRows.set(1000);
    state.filteredRows.set(500);

    // Setup global mocks
    global.URL.createObjectURL = mockCreateObjectURL;
    global.URL.revokeObjectURL = mockRevokeObjectURL;
    Object.assign(navigator, {
      clipboard: { writeText: mockWriteText },
    });

    dialog = new ExportDialog(state, mockBridge);
    document.body.appendChild(dialog.getElement());
  });

  afterEach(() => {
    dialog.destroy();
    document.body.innerHTML = '';
    vi.mocked(performance.now).mockRestore?.();
  });

  // =========================================
  // Lifecycle
  // =========================================

  describe('lifecycle', () => {
    it('should create DOM element', () => {
      const el = dialog.getElement();
      expect(el).toBeDefined();
      expect(el.classList.contains('dt-export-backdrop')).toBe(true);
    });

    it('should start closed', () => {
      expect(dialog.getIsOpen()).toBe(false);
      expect(dialog.getElement().classList.contains('dt-export-backdrop--open')).toBe(false);
    });

    it('should open and close', () => {
      dialog.open();
      expect(dialog.getIsOpen()).toBe(true);
      expect(dialog.getElement().classList.contains('dt-export-backdrop--open')).toBe(true);

      dialog.close();
      expect(dialog.getIsOpen()).toBe(false);
      expect(dialog.getElement().classList.contains('dt-export-backdrop--open')).toBe(false);
    });

    it('should not open if already open', () => {
      dialog.open();
      dialog.open(); // no-op
      expect(dialog.getIsOpen()).toBe(true);
    });

    it('should not close if already closed', () => {
      dialog.close(); // no-op, should not throw
      expect(dialog.getIsOpen()).toBe(false);
    });

    it('should remove element from DOM on destroy', () => {
      expect(document.body.contains(dialog.getElement())).toBe(true);
      dialog.destroy();
      expect(document.body.contains(dialog.getElement())).toBe(false);
    });

    it('should not open after destroy', () => {
      dialog.destroy();
      dialog.open();
      expect(dialog.getIsOpen()).toBe(false);
    });

    it('should not destroy twice', () => {
      dialog.destroy();
      dialog.destroy(); // should not throw
    });
  });

  // =========================================
  // DOM Structure
  // =========================================

  describe('DOM structure', () => {
    it('should have dialog with role and aria attributes', () => {
      // ARIA attributes are applied by ModalHost on open().
      dialog.open();
      const dialogEl = dialog.getElement().querySelector('.dt-export-dialog');
      expect(dialogEl?.getAttribute('role')).toBe('dialog');
      expect(dialogEl?.getAttribute('aria-modal')).toBe('true');
      const labelledBy = dialogEl?.getAttribute('aria-labelledby');
      expect(labelledBy).toMatch(/-export-title$/);
      // Integrity: aria-labelledby must resolve to an element inside this dialog.
      expect(dialog.getElement().querySelector(`#${labelledBy}`)).not.toBeNull();
      dialog.close();
    });

    it('should have title', () => {
      const title = dialog.getElement().querySelector('.dt-export-title');
      expect(title?.textContent).toBe('Export Data');
    });

    it('should have format radio buttons', () => {
      const radios = dialog
        .getElement()
        .querySelectorAll<HTMLInputElement>('input[type="radio"][name$="-export-format"]');
      expect(radios.length).toBe(3);
      expect(new Set(Array.from(radios, (r) => r.name)).size).toBe(1);
    });

    it('should have scope radio buttons', () => {
      const radios = dialog
        .getElement()
        .querySelectorAll<HTMLInputElement>('input[type="radio"][name$="-export-scope"]');
      expect(radios.length).toBe(3);
      expect(new Set(Array.from(radios, (r) => r.name)).size).toBe(1);
    });

    it('should have Download and Copy buttons', () => {
      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn');
      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn');
      expect(downloadBtn?.textContent).toBe('Download');
      expect(copyBtn?.textContent).toBe('Copy to Clipboard');
    });
  });

  // =========================================
  // Close Triggers
  // =========================================

  describe('close triggers', () => {
    it('should close on close button click', () => {
      dialog.open();
      const closeBtn = dialog.getElement().querySelector('.dt-export-close') as HTMLButtonElement;
      closeBtn.click();
      expect(dialog.getIsOpen()).toBe(false);
    });

    it('should close on Escape key', () => {
      dialog.open();
      // ModalHost scopes the keydown listener to the dialog element.
      const inner = dialog.getElement().querySelector('.dt-export-dialog') as HTMLElement;
      inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(dialog.getIsOpen()).toBe(false);
    });

    it('should close on backdrop click', () => {
      dialog.open();
      const backdrop = dialog.getElement();
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      expect(dialog.getIsOpen()).toBe(false);
    });

    it('should NOT close when clicking inside dialog', () => {
      dialog.open();
      const dialogInner = dialog.getElement().querySelector('.dt-export-dialog') as HTMLElement;
      dialogInner.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      expect(dialog.getIsOpen()).toBe(true);
    });

    it('should remove Escape handler after close', () => {
      dialog.open();
      dialog.close();

      // Re-open and close via Escape should still work (listener is re-installed on open).
      dialog.open();
      const inner = dialog.getElement().querySelector('.dt-export-dialog') as HTMLElement;
      inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(dialog.getIsOpen()).toBe(false);
    });
  });

  // =========================================
  // Format Selection
  // =========================================

  describe('format selection', () => {
    it('should default to CSV with CSV options visible', () => {
      const csvRadio = dialog.getElement().querySelector('input[value="csv"]') as HTMLInputElement;
      expect(csvRadio.checked).toBe(true);

      const csvOptions = dialog.getElement().querySelectorAll('.dt-export-format-options');
      expect((csvOptions[0] as HTMLElement).style.display).toBe('');
      expect((csvOptions[1] as HTMLElement).style.display).toBe('none');
    });

    it('should show JSON options when JSON format selected', () => {
      const jsonRadio = dialog
        .getElement()
        .querySelector('input[value="json"]') as HTMLInputElement;
      jsonRadio.checked = true;
      jsonRadio.dispatchEvent(new Event('change'));

      const csvOptions = dialog.getElement().querySelectorAll('.dt-export-format-options');
      expect((csvOptions[0] as HTMLElement).style.display).toBe('none');
      expect((csvOptions[1] as HTMLElement).style.display).toBe('');
    });

    it('should hide both option panels and Copy button for Parquet', () => {
      const parquetRadio = dialog
        .getElement()
        .querySelector('input[value="parquet"]') as HTMLInputElement;
      parquetRadio.checked = true;
      parquetRadio.dispatchEvent(new Event('change'));

      const formatOptions = dialog.getElement().querySelectorAll('.dt-export-format-options');
      expect((formatOptions[0] as HTMLElement).style.display).toBe('none');
      expect((formatOptions[1] as HTMLElement).style.display).toBe('none');

      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLElement;
      expect(copyBtn.style.display).toBe('none');
    });

    it('should show Copy button when switching back to CSV', () => {
      // Switch to Parquet
      const parquetRadio = dialog
        .getElement()
        .querySelector('input[value="parquet"]') as HTMLInputElement;
      parquetRadio.checked = true;
      parquetRadio.dispatchEvent(new Event('change'));

      // Switch back to CSV
      const csvRadio = dialog.getElement().querySelector('input[value="csv"]') as HTMLInputElement;
      csvRadio.checked = true;
      csvRadio.dispatchEvent(new Event('change'));

      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLElement;
      expect(copyBtn.style.display).toBe('');
    });
  });

  // =========================================
  // Scope Selection
  // =========================================

  describe('scope selection', () => {
    it('should default to all', () => {
      const allRadio = dialog.getElement().querySelector('input[value="all"]') as HTMLInputElement;
      expect(allRadio.checked).toBe(true);
    });

    it('should show row counts when opened', () => {
      dialog.open();

      const counts = dialog.getElement().querySelectorAll('.dt-export-count');
      expect(counts[0].textContent).toContain('1,000'); // all
      expect(counts[1].textContent).toContain('500'); // filtered
      expect(counts[2].textContent).toContain('0'); // selected
    });

    it('should disable selected radio when no rows selected', () => {
      dialog.open();

      const selectedRadio = dialog
        .getElement()
        .querySelector('input[value="selected"]') as HTMLInputElement;
      expect(selectedRadio.disabled).toBe(true);

      const selectedLabel = selectedRadio.closest('.dt-export-option');
      expect(selectedLabel?.classList.contains('dt-export-option--disabled')).toBe(true);
    });

    it('should enable selected radio when rows are selected', () => {
      state.selectedRows.set(new Set([0, 1, 2]));
      dialog.open();

      const selectedRadio = dialog
        .getElement()
        .querySelector('input[value="selected"]') as HTMLInputElement;
      expect(selectedRadio.disabled).toBe(false);

      const counts = dialog.getElement().querySelectorAll('.dt-export-count');
      expect(counts[2].textContent).toContain('3');
    });

    it('should auto-fallback from selected to all when selection clears', () => {
      state.selectedRows.set(new Set([0, 1]));
      dialog.open();

      const selectedRadio = dialog
        .getElement()
        .querySelector('input[value="selected"]') as HTMLInputElement;
      const allRadio = dialog.getElement().querySelector('input[value="all"]') as HTMLInputElement;

      selectedRadio.checked = true;

      // Clear selection
      state.selectedRows.set(new Set());

      expect(selectedRadio.checked).toBe(false);
      expect(allRadio.checked).toBe(true);
    });
  });

  // =========================================
  // Selected count under a filter
  // =========================================

  describe('selected count under a filter', () => {
    // A selection holds positions in the filtered, sorted view, and a filter
    // change leaves it as it is: positions past the view's last row name no
    // row, and a Selected export or copy writes none for them.
    const filter = { column: 'price', type: 'range', min: 0, max: 10 } as const;
    const counts = () =>
      [...dialog.getElement().querySelectorAll('.dt-export-count')].map((el) => el.textContent);
    const selectedRadio = () =>
      dialog.getElement().querySelector('input[value="selected"]') as HTMLInputElement;

    it('counts only the selected positions inside the filtered view', () => {
      state.filters.set([filter]);
      state.filteredRows.set(2);
      state.selectedRows.set(new Set([0, 1, 5]));
      dialog.open();

      expect(counts()).toEqual(['(1,000)', '(2)', '(2)']);
      expect(selectedRadio().disabled).toBe(false);
    });

    it('disables Selected rows when no selected position is in the view', () => {
      state.filters.set([filter]);
      state.filteredRows.set(2);
      state.selectedRows.set(new Set([7]));
      dialog.open();

      expect(counts()[2]).toBe('(0)');
      expect(selectedRadio().disabled).toBe(true);
    });

    it('re-counts when the filtered count settles and when the filters change', () => {
      state.selectedRows.set(new Set([0, 1, 5]));
      dialog.open();
      selectedRadio().checked = true;
      expect(counts()[2]).toBe('(3)');

      // The filter lands first; its count, a DuckDB query, later.
      state.filters.set([filter]);
      expect(counts()[2]).toBe('(3)');
      state.filteredRows.set(2);
      expect(counts()[2]).toBe('(2)');
      state.filteredRows.set(0);
      expect(counts()[2]).toBe('(0)');
      expect(selectedRadio().checked).toBe(false);

      // Without filters the view is every row, whatever filteredRows holds.
      state.filters.set([]);
      expect(counts()[2]).toBe('(3)');
    });

    it('does not let a stale filteredRows shrink the count without filters', () => {
      state.filteredRows.set(2);
      state.selectedRows.set(new Set([0, 1, 5]));
      dialog.open();

      expect(counts()[2]).toBe('(3)');
    });

    const radio = (scope: string) =>
      dialog.getElement().querySelector(`input[value="${scope}"]`) as HTMLInputElement;

    /** Open on a filtered view of 10 rows with row 5 selected, and pick Selected. */
    function openWithSelectedPicked(): void {
      state.filters.set([filter]);
      state.filteredRows.set(10);
      state.selectedRows.set(new Set([5]));
      dialog.open();
      radio('selected').click();
      expect(radio('selected').checked).toBe(true);
    }

    it('checks Selected again once a filter change that emptied its count settles', () => {
      openWithSelectedPicked();

      // Another filter, whose count passes through 0 before it settles.
      state.filters.set([{ ...filter, max: 20 }]);
      state.filteredRows.set(0);
      expect(counts()[2]).toBe('(0)');
      expect(radio('all').checked).toBe(true);
      state.filteredRows.set(10);

      expect(counts()[2]).toBe('(1)');
      expect(radio('selected').checked).toBe(true);
      expect(radio('all').checked).toBe(false);
    });

    it('keeps a scope picked while Selected was set aside', () => {
      openWithSelectedPicked();
      state.filteredRows.set(0);
      expect(radio('all').checked).toBe(true);

      radio('filtered').click();
      state.filteredRows.set(10);

      expect(radio('filtered').checked).toBe(true);
      expect(radio('selected').checked).toBe(false);
    });
  });

  // =========================================
  // Reactive Updates
  // =========================================

  describe('reactive updates', () => {
    it('should update counts when state changes while open', () => {
      dialog.open();

      state.totalRows.set(2000);
      const counts = dialog.getElement().querySelectorAll('.dt-export-count');
      expect(counts[0].textContent).toContain('2,000');
    });

    it('should update filtered count reactively', () => {
      dialog.open();

      state.filteredRows.set(250);
      const counts = dialog.getElement().querySelectorAll('.dt-export-count');
      expect(counts[1].textContent).toContain('250');
    });

    it('should not update counts after close', () => {
      dialog.open();
      dialog.close();

      // Changing state after close should not cause errors
      state.totalRows.set(9999);
      // Just verify no exceptions thrown
    });
  });

  // =========================================
  // Export Execution
  // =========================================

  describe('export execution', () => {
    it('should call exportFromState for CSV format', async () => {
      dialog.open();

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      // Wait for async export
      await vi.waitFor(() => {
        expect(exportFromState).toHaveBeenCalledTimes(1);
      });

      expect(exportFromState).toHaveBeenCalledWith(
        state,
        mockBridge,
        expect.objectContaining({
          scope: 'all',
          columns: 'all',
          delimiter: ',',
          includeHeaders: true,
          nullValue: '',
        }),
        expect.any(AbortSignal),
      );
    });

    it('should call exportJSONFromState for JSON format', async () => {
      dialog.open();

      // Switch to JSON
      const jsonRadio = dialog
        .getElement()
        .querySelector('input[value="json"]') as HTMLInputElement;
      jsonRadio.checked = true;
      jsonRadio.dispatchEvent(new Event('change'));

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        expect(exportJSONFromState).toHaveBeenCalledTimes(1);
      });

      expect(exportJSONFromState).toHaveBeenCalledWith(
        state,
        mockBridge,
        expect.objectContaining({
          scope: 'all',
          columns: 'all',
          format: 'array',
          pretty: false,
        }),
        expect.any(AbortSignal),
      );
    });

    it('should call exportParquetFromState for Parquet format', async () => {
      dialog.open();

      const parquetRadio = dialog
        .getElement()
        .querySelector('input[value="parquet"]') as HTMLInputElement;
      parquetRadio.checked = true;
      parquetRadio.dispatchEvent(new Event('change'));

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        expect(exportParquetFromState).toHaveBeenCalledTimes(1);
      });
    });

    it('should trigger file download with correct filename', async () => {
      dialog.open();

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        expect(mockCreateObjectURL).toHaveBeenCalledTimes(1);
      });

      expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
    });

    it('names the file after the loaded table, not the VIEW of its derived columns', async () => {
      state.baseTableName.set('trips');
      state.tableName.set('__dt_view_trips__');
      const names: string[] = [];
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        names.push(this.download);
      });
      try {
        dialog.open();
        const downloadBtn = dialog
          .getElement()
          .querySelector('.dt-export-btn') as HTMLButtonElement;
        downloadBtn.click();
        await vi.waitFor(() => expect(names).toEqual(['trips_export.csv']));
      } finally {
        click.mockRestore();
      }
    });

    it('should pass scope option correctly', async () => {
      dialog.open();

      // Select filtered scope
      const filteredRadio = dialog
        .getElement()
        .querySelector('input[value="filtered"]') as HTMLInputElement;
      filteredRadio.checked = true;

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        expect(exportFromState).toHaveBeenCalledWith(
          state,
          mockBridge,
          expect.objectContaining({
            scope: 'filtered',
            columns: 'all',
          }),
          expect.any(AbortSignal),
        );
      });
    });

    it('should show loading state during export', async () => {
      // Make export slow
      (exportFromState as ReturnType<typeof vi.fn>).mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve('data'), 100)),
      );

      dialog.open();
      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      expect(downloadBtn.textContent).toBe('Cancel');
      expect(downloadBtn.classList.contains('dt-export-btn--loading')).toBe(true);
    });

    it('should auto-close on successful download', async () => {
      dialog.open();
      expect(dialog.getIsOpen()).toBe(true);

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        expect(dialog.getIsOpen()).toBe(false);
      });
    });

    it('should show error on export failure', async () => {
      (exportFromState as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new Error('Query failed'),
      );

      dialog.open();
      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        const errorEl = dialog.getElement().querySelector('.dt-export-error') as HTMLElement;
        expect(errorEl.textContent).toBe('Query failed');
        // Not '': the stylesheet hides it, and clearing the inline display
        // would leave it hidden.
        expect(errorEl.style.display).toBe('block');
      });
    });

    it('should silently handle abort errors', async () => {
      (exportFromState as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new DOMException('Export aborted', 'AbortError'),
      );

      dialog.open();
      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        const errorEl = dialog.getElement().querySelector('.dt-export-error') as HTMLElement;
        // Error should NOT be shown for abort
        expect(errorEl.style.display).toBe('none');
      });
    });

    it('should pass CSV-specific options', async () => {
      dialog.open();

      // Change delimiter to tab
      const delimiterSelect = dialog.getElement().querySelector('select') as HTMLSelectElement;
      delimiterSelect.value = '\t';

      // Uncheck headers
      const headersCheckbox = dialog
        .getElement()
        .querySelector('.dt-export-format-options input[type="checkbox"]') as HTMLInputElement;
      headersCheckbox.checked = false;

      // Set null value
      const nullInput = dialog
        .getElement()
        .querySelector('.dt-export-format-options input[type="text"]') as HTMLInputElement;
      nullInput.value = 'N/A';

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        expect(exportFromState).toHaveBeenCalledWith(
          state,
          mockBridge,
          expect.objectContaining({
            delimiter: '\t',
            includeHeaders: false,
            nullValue: 'N/A',
          }),
          expect.any(AbortSignal),
        );
      });
    });

    it('should not export when no table is loaded', async () => {
      state.tableName.set(null);
      dialog.open();

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      // Should not call any export function
      await new Promise((r) => setTimeout(r, 50));
      expect(exportFromState).not.toHaveBeenCalled();
    });
  });

  // =========================================
  // Copy to Clipboard
  // =========================================

  describe('copy to clipboard', () => {
    it('should call clipboard writeText for CSV', async () => {
      // Ensure mock returns expected CSV string
      (exportFromState as ReturnType<typeof vi.fn>).mockResolvedValue('col1,col2\na,b\n');

      dialog.open();

      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement;
      copyBtn.click();

      await vi.waitFor(() => {
        expect(mockWriteText).toHaveBeenCalledWith('col1,col2\na,b\n');
      });
    });

    it('should call clipboard writeText for JSON', async () => {
      dialog.open();

      const jsonRadio = dialog
        .getElement()
        .querySelector('input[value="json"]') as HTMLInputElement;
      jsonRadio.checked = true;
      jsonRadio.dispatchEvent(new Event('change'));

      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement;
      copyBtn.click();

      await vi.waitFor(() => {
        expect(mockWriteText).toHaveBeenCalledWith('[{"col1":"a"}]');
      });
    });

    it('should show "Copied!" feedback', async () => {
      dialog.open();

      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement;
      copyBtn.click();

      await vi.waitFor(() => {
        expect(copyBtn.textContent).toBe('Copied!');
      });
    });

    it('should not copy for Parquet format', async () => {
      dialog.open();

      const parquetRadio = dialog
        .getElement()
        .querySelector('input[value="parquet"]') as HTMLInputElement;
      parquetRadio.checked = true;
      parquetRadio.dispatchEvent(new Event('change'));

      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement;
      copyBtn.click();

      await new Promise((r) => setTimeout(r, 50));
      expect(mockWriteText).not.toHaveBeenCalled();
    });

    it('should not close dialog after copy', async () => {
      dialog.open();

      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement;
      copyBtn.click();

      await vi.waitFor(() => {
        expect(mockWriteText).toHaveBeenCalled();
      });

      expect(dialog.getIsOpen()).toBe(true);
    });

    it('should show error on clipboard failure', async () => {
      mockWriteText.mockRejectedValueOnce(new Error('Clipboard blocked'));

      dialog.open();
      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement;
      copyBtn.click();

      await vi.waitFor(() => {
        const errorEl = dialog.getElement().querySelector('.dt-export-error') as HTMLElement;
        expect(errorEl.textContent).toBe('Clipboard blocked');
      });
    });

    it('says that the copy failed, in its own words, on a page without a clipboard', async () => {
      // As on `http://`, away from localhost: there is no reason of the browser to show.
      Object.assign(navigator, { clipboard: undefined });

      dialog.open();
      const copyBtn = dialog.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement;
      copyBtn.click();

      await vi.waitFor(() => {
        const errorEl = dialog.getElement().querySelector('.dt-export-error') as HTMLElement;
        expect(errorEl.textContent).toBe('Copy failed');
      });
      expect(copyBtn.textContent).toBe('Copy to Clipboard');
    });
  });

  // =========================================
  // Body Scroll Lock
  // =========================================

  describe('body scroll lock', () => {
    it('should lock body scroll on open', () => {
      const addSpy = vi.spyOn(document, 'addEventListener');
      dialog.open();
      expect(addSpy).toHaveBeenCalledWith('wheel', expect.any(Function), { passive: false });
      expect(addSpy).toHaveBeenCalledWith('touchmove', expect.any(Function), { passive: false });
      addSpy.mockRestore();
    });

    it('should restore body scroll on close', () => {
      const addSpy = vi.spyOn(document, 'addEventListener');
      const removeSpy = vi.spyOn(document, 'removeEventListener');
      dialog.open();
      dialog.close();
      expect(removeSpy).toHaveBeenCalledWith('wheel', expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith('touchmove', expect.any(Function));
      addSpy.mockRestore();
      removeSpy.mockRestore();
    });
  });

  // =========================================
  // System columns toggle (Phase 7)
  // =========================================
  //
  // The "Include system columns" checkbox is hidden when the schema has no
  // system columns. When visible, default-unchecked excludes them; toggling
  // checked prepends them to the column order passed to the exporter.

  describe('system columns toggle', () => {
    function getSystemCheckbox(): HTMLInputElement | null {
      // Locate the system-columns checkbox by its accompanying label text.
      const labels = Array.from(
        dialog.getElement().querySelectorAll('label'),
      ) as HTMLLabelElement[];
      const match = labels.find((l) => l.textContent?.includes('Include system columns'));
      if (!match) return null;
      return match.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
    }

    function getSystemCheckboxField(): HTMLElement | null {
      const cb = getSystemCheckbox();
      return cb ? (cb.closest('.dt-export-field') as HTMLElement | null) : null;
    }

    it('hides the system-columns checkbox when the schema has no system columns', () => {
      // testSchema has only id / name / price — no system columns.
      dialog.open();
      const field = getSystemCheckboxField();
      // The field exists in the DOM but display is 'none' — created at
      // build time, conditionally revealed in open().
      expect(field).not.toBeNull();
      expect(field!.style.display).toBe('none');
    });

    it('reveals the checkbox when the schema includes a system column', () => {
      // Re-initialise the schema with a system column. ExportDialog reads
      // schema in open(), so we set it before opening.
      const schemaWithSystem: ColumnSchema[] = [
        {
          name: '__rowid__',
          type: 'integer',
          nullable: false,
          originalType: 'BIGINT',
          system: true,
        },
        ...testSchema,
      ];
      initializeColumnsFromSchema(state, schemaWithSystem);
      dialog.open();

      const field = getSystemCheckboxField();
      expect(field).not.toBeNull();
      expect(field!.style.display).not.toBe('none');

      const cb = getSystemCheckbox()!;
      expect(cb.checked).toBe(false); // unchecked by default
    });

    it("default-unchecked → exporter receives columns: 'all' (which excludes system columns via resolveColumns)", async () => {
      const schemaWithSystem: ColumnSchema[] = [
        {
          name: '__rowid__',
          type: 'integer',
          nullable: false,
          originalType: 'BIGINT',
          system: true,
        },
        ...testSchema,
      ];
      initializeColumnsFromSchema(state, schemaWithSystem);
      dialog.open();

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        expect(exportFromState).toHaveBeenCalledTimes(1);
      });
      expect(exportFromState).toHaveBeenCalledWith(
        state,
        mockBridge,
        expect.objectContaining({ columns: 'all' }),
        expect.any(AbortSignal),
      );
    });

    it('checkbox toggled checked → exporter receives an explicit array prepending the system column', async () => {
      const schemaWithSystem: ColumnSchema[] = [
        {
          name: '__rowid__',
          type: 'integer',
          nullable: false,
          originalType: 'BIGINT',
          system: true,
        },
        ...testSchema,
      ];
      initializeColumnsFromSchema(state, schemaWithSystem);
      dialog.open();

      const cb = getSystemCheckbox()!;
      cb.checked = true;
      cb.dispatchEvent(new Event('change'));

      const downloadBtn = dialog.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      downloadBtn.click();

      await vi.waitFor(() => {
        expect(exportFromState).toHaveBeenCalledTimes(1);
      });

      const callArgs = (exportFromState as ReturnType<typeof vi.fn>).mock.calls[0];
      const opts = callArgs[2] as { columns: string[] };
      expect(Array.isArray(opts.columns)).toBe(true);
      expect(opts.columns[0]).toBe('__rowid__'); // prepended
      // Non-system columns from columnOrder follow.
      expect(opts.columns).toContain('id');
      expect(opts.columns).toContain('name');
      expect(opts.columns).toContain('price');
    });
  });

  // =========================================
  // Hidden columns: left out, unless their checkbox is ticked
  // =========================================

  describe('hidden columns', () => {
    const ROWID: ColumnSchema = {
      name: '__rowid__',
      type: 'integer',
      nullable: false,
      originalType: 'BIGINT',
      system: true,
    };

    /** The checkbox whose label holds `text`, or `null` while the dialog does not offer it. */
    const offered = (text: string): HTMLInputElement | null => {
      const field = Array.from(
        dialog.getElement().querySelectorAll<HTMLElement>('.dt-export-field'),
      ).find((element) => element.textContent?.includes(text));
      if (!field) throw new Error(`no field "${text}"`);
      return field.style.display === 'none' ? null : field.querySelector('input');
    };
    const hiddenBox = () => offered('Include hidden columns');
    const systemBox = () => offered('Include system columns');

    /** Press a button of the open dialog, and return the `columns` the exporter was given. */
    const columnsOf = async (
      button: '.dt-export-btn' | '.dt-export-copy-btn',
      exporter: unknown = exportFromState,
    ): Promise<'all' | string[]> => {
      const mock = exporter as ReturnType<typeof vi.fn>;
      mock.mockClear();
      (dialog.getElement().querySelector(button) as HTMLButtonElement).click();
      await vi.waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
      await vi.waitFor(() =>
        expect(dialog.getElement().querySelector('.dt-export-btn')!.textContent).toBe('Download'),
      );
      return (mock.mock.calls[0]![2] as { columns: 'all' | string[] }).columns;
    };

    beforeEach(() => {
      initializeColumnsFromSchema(state, [ROWID, ...testSchema]);
    });

    it('stay out of every format and out of a copy', async () => {
      actions.hideColumn('name');
      for (const [format, exporter] of [
        ['csv', exportFromState],
        ['json', exportJSONFromState],
        ['parquet', exportParquetFromState],
      ] as const) {
        dialog.open();
        const radio = dialog
          .getElement()
          .querySelector(`input[value="${format}"]`) as HTMLInputElement;
        radio.checked = true;
        expect(await columnsOf('.dt-export-btn', exporter), format).toEqual(['id', 'price']);
      }
      dialog.open();
      const csv = dialog.getElement().querySelector('input[value="csv"]') as HTMLInputElement;
      csv.checked = true;
      expect(await columnsOf('.dt-export-copy-btn')).toEqual(['id', 'price']);
    });

    it('come back in their places with the checkbox ticked', async () => {
      actions.hideColumn('name');
      dialog.open();
      hiddenBox()!.checked = true;
      expect(await columnsOf('.dt-export-btn')).toBe('all');
    });

    it('have a checkbox only while there are any, unticked each time the dialog opens', () => {
      // `__rowid__` is hidden from the start, and is no hidden column.
      dialog.open();
      expect(hiddenBox()).toBeNull();
      dialog.close();

      actions.hideColumn('name');
      dialog.open();
      expect(hiddenBox()!.checked).toBe(false);
      hiddenBox()!.checked = true;
      dialog.close();
      dialog.open();
      expect(hiddenBox()!.checked).toBe(false);
      dialog.close();

      actions.showColumn('name');
      dialog.open();
      expect(hiddenBox()).toBeNull();
    });

    it('do not include the system columns, which follow their own checkbox', async () => {
      actions.hideColumn('name');
      dialog.open();
      systemBox()!.checked = true;
      expect(await columnsOf('.dt-export-btn')).toEqual(['__rowid__', 'id', 'price']);

      dialog.open();
      systemBox()!.checked = true;
      hiddenBox()!.checked = true;
      expect(await columnsOf('.dt-export-btn')).toEqual(['__rowid__', 'id', 'name', 'price']);

      // Shown in the grid, `__rowid__` still waits for its checkbox.
      actions.showColumn('__rowid__');
      dialog.open();
      expect(await columnsOf('.dt-export-btn')).toEqual(['id', 'price']);
    });

    it('leave __rowid__ in the file when the grid shows nothing else', async () => {
      actions.showColumn('__rowid__');
      for (const { name } of testSchema) actions.hideColumn(name);
      dialog.open();
      expect(await columnsOf('.dt-export-btn')).toEqual(['__rowid__']);
    });

    it('follow the order of the grid, pinned columns first', async () => {
      actions.toggleColumnPin('price');
      actions.hideColumn('id');
      dialog.open();
      expect(await columnsOf('.dt-export-btn')).toEqual(['price', 'name']);
    });
  });

  // =========================================
  // Cancelled, failed and double-clicked exports
  // =========================================

  describe('an export that is cancelled, fails or is clicked twice', () => {
    let failures: DataTableError[];
    let reporting: ExportDialog;

    const button = (selector: string) =>
      reporting.getElement().querySelector<HTMLButtonElement>(selector)!;
    const downloadButton = () => button('.dt-export-btn');
    const copyButton = () => button('.dt-export-copy-btn');
    const shownError = () => {
      const errorEl = reporting.getElement().querySelector<HTMLElement>('.dt-export-error')!;
      return errorEl.style.display === 'none' ? null : errorEl.textContent;
    };
    const signals = () =>
      vi.mocked(exportFromState).mock.calls.map(([, , , signal]) => signal as AbortSignal);

    beforeEach(() => {
      failures = [];
      reporting = new ExportDialog(state, mockBridge, { onError: (error) => failures.push(error) });
      document.body.appendChild(reporting.getElement());
      // As the bridge ends a query whose signal is aborted.
      vi.mocked(exportFromState).mockImplementation(
        (_state, _bridge, _options, signal) =>
          new Promise((_, reject) => {
            signal!.addEventListener('abort', () =>
              reject(new QueryError('Operation aborted', { code: 'QUERY_ABORTED' })),
            );
          }),
      );
      reporting.open();
    });

    afterEach(() => {
      reporting.destroy();
      vi.mocked(exportFromState).mockReset().mockResolvedValue('col1,col2\na,b\n');
    });

    it.each([
      ['a download', downloadButton],
      ['a copy', copyButton],
    ])('ends %s that is cancelled without a word', async (_, start) => {
      start().click();
      await vi.waitFor(() => expect(signals()).toHaveLength(1));
      secondsLater(1);
      downloadButton().click(); // Cancel
      expect(signals()[0]!.aborted).toBe(true);
      await vi.waitFor(() => expect(downloadButton().textContent).toBe('Download'));
      expect(shownError()).toBeNull();
      expect(failures).toEqual([]);
      expect(reporting.getIsOpen()).toBe(true);
      expect(mockCreateObjectURL).not.toHaveBeenCalled();
    });

    it('takes the second click of a double click for no click on Cancel', async () => {
      downloadButton().click();
      downloadButton().click();
      await vi.waitFor(() => expect(signals()).toHaveLength(1));
      expect(signals()[0]!.aborted).toBe(false);
      expect(downloadButton().textContent).toBe('Cancel');

      secondsLater(1);
      downloadButton().click();
      expect(signals()[0]!.aborted).toBe(true);
    });

    it('nor for one on Download, which Cancel has become again', async () => {
      downloadButton().click();
      await vi.waitFor(() => expect(signals()).toHaveLength(1));
      secondsLater(1);
      downloadButton().click(); // Cancel
      await vi.waitFor(() => expect(downloadButton().textContent).toBe('Download'));
      downloadButton().click();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(signals()).toHaveLength(1);

      secondsLater(2);
      downloadButton().click();
      await vi.waitFor(() => expect(signals()).toHaveLength(2));
    });

    it('takes a click on Download at once in a dialog opened again', async () => {
      downloadButton().click();
      await vi.waitFor(() => expect(signals()).toHaveLength(1));
      reporting.close();
      reporting.open();
      downloadButton().click();
      await vi.waitFor(() => expect(signals()).toHaveLength(2));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(signals().map((signal) => signal.aborted)).toEqual([true, false]);
      expect(downloadButton().textContent).toBe('Cancel');
      expect(failures).toEqual([]);
    });

    it.each([
      ['a download', downloadButton],
      ['a copy', copyButton],
    ])('shows and reports %s that failed', async (_, start) => {
      const error = new QueryError('Conversion Error: no', { code: 'QUERY_RUNTIME' });
      vi.mocked(exportFromState).mockRejectedValueOnce(error);
      start().click();
      await vi.waitFor(() => expect(shownError()).toBe('Conversion Error: no'));
      expect(failures).toEqual([error]);
    });

    it('reports an error without a type as an ExportError around it', async () => {
      const cause = new RangeError('Invalid string length');
      vi.mocked(exportFromState).mockRejectedValueOnce(cause);
      downloadButton().click();
      await vi.waitFor(() => expect(shownError()).toBe('Invalid string length'));
      expect(failures).toHaveLength(1);
      expect(failures[0]).toBeInstanceOf(ExportError);
      expect(failures[0]).toMatchObject({
        code: 'EXPORT_FAILED',
        message: 'Invalid string length',
        cause,
      });
    });

    it("says in the app's language that the data changed", async () => {
      reporting.destroy();
      reporting = new ExportDialog(state, mockBridge, {
        messages: mergeStrings(defaultStrings, { export: { dataChanged: 'Données modifiées' } }),
        onError: (error) => failures.push(error),
      });
      document.body.appendChild(reporting.getElement());
      reporting.open();
      const error = new ExportError('The data changed', { code: 'EXPORT_DATA_CHANGED' });
      vi.mocked(exportFromState).mockRejectedValue(error);
      downloadButton().click();
      await vi.waitFor(() => expect(shownError()).toBe('Données modifiées'));
      copyButton().click();
      await vi.waitFor(() => expect(failures).toEqual([error, error]));
      expect(shownError()).toBe('Données modifiées');
    });
  });

  // =========================================
  // beforeExport: what the filters read, brought up to date first
  // =========================================

  describe('beforeExport', () => {
    let ready: { resolve: () => void; reject: (error: unknown) => void };
    let beforeExport: ReturnType<typeof vi.fn>;
    let prepared: ExportDialog;

    const scope = (value: string): void => {
      (prepared.getElement().querySelector(`input[value="${value}"]`) as HTMLInputElement).checked =
        true;
    };
    const download = (): HTMLButtonElement => {
      const button = prepared.getElement().querySelector('.dt-export-btn') as HTMLButtonElement;
      button.click();
      return button;
    };

    beforeEach(() => {
      beforeExport = vi.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            ready = { resolve, reject };
          }),
      );
      prepared = new ExportDialog(state, mockBridge, { beforeExport });
      document.body.appendChild(prepared.getElement());
      prepared.open();
    });

    afterEach(() => {
      prepared.destroy();
    });

    it('is awaited before an export of the filtered rows reads them', async () => {
      scope('filtered');
      download();
      await vi.waitFor(() => expect(beforeExport).toHaveBeenCalledWith(expect.any(AbortSignal)));
      await new Promise((r) => setTimeout(r, 10));
      expect(exportFromState).not.toHaveBeenCalled();

      ready.resolve();
      await vi.waitFor(() => expect(exportFromState).toHaveBeenCalledTimes(1));
    });

    it('and before a copy of the filtered rows', async () => {
      scope('filtered');
      (prepared.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement).click();
      await vi.waitFor(() => expect(beforeExport).toHaveBeenCalledTimes(1));
      expect(mockWriteText).not.toHaveBeenCalled();
      ready.resolve();
      await vi.waitFor(() => expect(mockWriteText).toHaveBeenCalledTimes(1));
    });

    it('is not asked for an export of every row, which reads no filter', async () => {
      scope('all');
      download();
      await vi.waitFor(() => expect(exportFromState).toHaveBeenCalledTimes(1));
      expect(beforeExport).not.toHaveBeenCalled();
    });

    it('nor for the selected rows: the positions selected in the view as it shows them', async () => {
      state.selectedRows.set(new Set([0]));
      scope('selected');
      (prepared.getElement().querySelector('.dt-export-copy-btn') as HTMLButtonElement).click();
      await vi.waitFor(() => expect(mockWriteText).toHaveBeenCalledTimes(1));
      download();
      await vi.waitFor(() => expect(exportFromState).toHaveBeenCalledTimes(1));
      expect(beforeExport).not.toHaveBeenCalled();
    });

    it('fails the export as its own error would', async () => {
      scope('filtered');
      download();
      await vi.waitFor(() => expect(beforeExport).toHaveBeenCalled());
      ready.reject(new Error('Out of Memory Error'));
      await vi.waitFor(() => {
        const errorEl = prepared.getElement().querySelector('.dt-export-error') as HTMLElement;
        expect(errorEl.textContent).toBe('Out of Memory Error');
      });
      expect(exportFromState).not.toHaveBeenCalled();
    });

    it('cancelled while it waits, ends as a cancelled export: no error, no export', async () => {
      scope('filtered');
      const button = download();
      await vi.waitFor(() => expect(beforeExport).toHaveBeenCalled());
      const [signal] = beforeExport.mock.calls[0]! as [AbortSignal];
      secondsLater(1);
      button.click(); // Cancel
      expect(signal.aborted).toBe(true);
      ready.reject(new Error('Operation aborted'));
      await vi.waitFor(() => expect(button.textContent).toBe('Download'));
      const errorEl = prepared.getElement().querySelector('.dt-export-error') as HTMLElement;
      expect(errorEl.style.display).toBe('none');
      expect(exportFromState).not.toHaveBeenCalled();
    });
  });
});
