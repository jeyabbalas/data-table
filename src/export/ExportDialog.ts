/**
 * ExportDialog - Modal dialog for exporting table data
 *
 * Provides a centered modal overlay with format selection (CSV/JSON/Parquet),
 * scope selection (all/filtered/selected), column selection, format-specific
 * options, download, and copy-to-clipboard functionality.
 *
 * Normally the facade wires `table.openExportDialog()` for you; use this class
 * directly only when embedding the dialog inside a custom shell.
 *
 * @example
 * import { ExportDialog } from '@jeyabbalas/data-table/advanced';
 *
 * const dialog = new ExportDialog(table.state, table.bridge, {
 *   classPrefix: 'dt',
 *   instanceId: table.instanceId,
 * });
 * dialog.open();
 */

import { setButtonInUse } from '../core/buttonInUse';
import { DataTableError, ExportError } from '../core/errors';
import { nextInstanceId } from '../core/instanceId';
import { ModalHost } from '../core/ModalHost';
import { effectiveRowCount, type TableState } from '../core/State';
import { type Strings, defaultStrings } from '../core/Strings';
import type { WorkerBridge } from '../data/WorkerBridge';
import { writeWhenRead } from './Clipboard';
import { exportFromState } from './CSVExport';
import { exportJSONFromState } from './JSONExport';
import { exportParquetFromState } from './ParquetExport';

export type ExportFormat = 'csv' | 'json' | 'parquet';
export type ExportScope = 'all' | 'filtered' | 'selected';

const FILENAME_STEM_MAX_LENGTH = 100;

/**
 * For how long after a click on Download, or on the Cancel it turns into, the
 * button takes no other: the second click of a double click would cancel the
 * export the first one started, or start again the one it cancelled. Half a
 * second is what systems take for a double click by default.
 */
const DOUBLE_CLICK_MS = 500;

/**
 * Sanitise a user-provided filename stem (no extension) for safe use as a
 * `<a download>` filename. Strips:
 *
 *  - NUL bytes and ASCII control characters (`\x00–\x1f`, `\x7f`)
 *  - Path separators `/` and `\\`
 *  - Leading dots (so `.htaccess` becomes `htaccess`)
 *
 * Replaces every `..` run with `__` to defang parent-dir traversal hints,
 * and caps the final length at {@link FILENAME_STEM_MAX_LENGTH} to leave
 * room for the `_export.<ext>` suffix under the typical 255-char filesystem
 * limit.
 *
 * Returns an empty string if every character was sanitised away — callers
 * are responsible for falling back to `'export'` (or similar) in that case.
 */
export function sanitizeFilenameStem(name: string): string {
  // Strip control chars, path separators in one pass; keep ordinary text.
  // eslint-disable-next-line no-control-regex
  let cleaned = name.replace(/[\x00-\x1f\x7f/\\]/g, '');
  // Drop leading dots BEFORE defanging so `.htaccess` becomes `htaccess`
  // and `....hidden` becomes `hidden`. Internal `..` runs are still defanged
  // below to defuse parent-directory hints embedded in the middle of a name.
  cleaned = cleaned.replace(/^\.+/, '');
  cleaned = cleaned.replace(/\.{2,}/g, (match) => '_'.repeat(match.length));
  if (cleaned.length > FILENAME_STEM_MAX_LENGTH) {
    cleaned = cleaned.slice(0, FILENAME_STEM_MAX_LENGTH);
  }
  return cleaned;
}

/** Construction options for {@link ExportDialog}. */
export interface ExportDialogOptions {
  /** CSS class prefix (default: 'dt') */
  classPrefix?: string | undefined;
  /**
   * Unique per-instance identifier mixed into element IDs and radio group
   * names, so two tables on the same page don't collide on
   * `aria-labelledby` targets or share a checked radio. Normally supplied
   * by `createDataTable()`; a dialog constructed without one generates its
   * own.
   */
  instanceId?: string | undefined;
  /**
   * Element to mirror `data-dt-color-scheme` from. The dialog backdrop
   * portals to `<body>` so it doesn't inherit from `.dt-root` via the DOM —
   * pass the `.dt-root` element here to keep it theme-synced.
   */
  colorSchemeSource?: HTMLElement | undefined;
  /** Resolved i18n strings. Defaults to English. */
  messages?: Strings | undefined;
  /**
   * Awaited before an export or a copy of the filtered rows reads them,
   * with the export's signal: what the filters read is brought up to date
   * first, such as an annotated filter's table of annotated rows. A
   * rejection fails the export as its own error would. Not for the
   * selected rows, which are positions in the view as it shows them.
   *
   * @internal
   */
  beforeExport?: ((signal: AbortSignal) => Promise<void>) | undefined;
  /**
   * Called with the error of each download or copy that failed, as the
   * dialog shows it. Not for one the user cancelled.
   *
   * @internal
   */
  onError?: ((error: DataTableError) => void) | undefined;
}

/**
 * Modal dialog for exporting data — CSV / JSON / Parquet, with row-scope
 * (filtered / all / selected) and column inclusion toggles. Composed by the
 * facade; reach for it directly when assembling a custom export pipeline.
 */
export class ExportDialog {
  private element: HTMLElement;
  private destroyed = false;
  private isOpen = false;
  private readonly prefix: string;
  private readonly instanceId: string;
  private readonly colorSchemeSource?: HTMLElement | undefined;
  private readonly messages: Strings;
  private readonly beforeExport: ((signal: AbortSignal) => Promise<void>) | undefined;
  private readonly onError: ((error: DataTableError) => void) | undefined;

  // Source file base name (without extension) for export filenames
  private sourceName: string | null = null;

  // Export execution
  private abortController: AbortController | null = null;
  private exporting = false;
  /**
   * When Download, or the Cancel it turns into, last did something, by
   * `performance.now()`: see {@link DOUBLE_CLICK_MS}.
   */
  private lastClickAt = -Infinity;

  // Reactive subscriptions (created on open, cleaned on close)
  private unsubscribes: (() => void)[] = [];

  // DOM references for dynamic updates
  private allCountEl!: HTMLElement;
  private filteredCountEl!: HTMLElement;
  private selectedCountEl!: HTMLElement;
  private selectedOption!: HTMLLabelElement;
  private selectedRadio!: HTMLInputElement;
  private allRadio!: HTMLInputElement;
  private formatRadios: HTMLInputElement[] = [];
  private scopeRadios: HTMLInputElement[] = [];
  /**
   * Selected was checked when its count fell to 0, and All took its place.
   * Selected comes back with its count, unless a scope has been picked
   * since: a filter change can drop the count to 0 until its own count
   * lands.
   */
  private selectedScopeSetAside = false;
  private csvOptionsEl!: HTMLElement;
  private jsonOptionsEl!: HTMLElement;
  private copyBtn!: HTMLButtonElement;
  private exportBtn!: HTMLButtonElement;
  private errorEl!: HTMLElement;
  private dialogEl!: HTMLElement;

  // Format-specific inputs
  private delimiterSelect!: HTMLSelectElement;
  private headersCheckbox!: HTMLInputElement;
  private nullValueInput!: HTMLInputElement;
  private jsonFormatSelect!: HTMLSelectElement;
  private jsonPrettyCheckbox!: HTMLInputElement;

  // System-column opt-in (visible only when the schema has any `system: true`
  // columns, e.g. the synthetic `__rowid__`).
  private systemColumnsSection!: HTMLElement;
  private systemColumnsCheckbox!: HTMLInputElement;

  // Hidden-column opt-in (visible only when a column other than a system one
  // is hidden in the grid).
  private hiddenColumnsSection!: HTMLElement;
  private hiddenColumnsCheckbox!: HTMLInputElement;

  // Modal infrastructure (focus trap, Escape, scroll lock, ARIA).
  private modalHost = new ModalHost();

  constructor(
    private state: TableState,
    private bridge: WorkerBridge,
    options: ExportDialogOptions = {},
  ) {
    this.prefix = options.classPrefix ?? 'dt';
    // Radios that share a name and have no form are one group across the
    // whole document, so the radio names carry this too: named per prefix,
    // a second table's dialog, added with its defaults checked, unchecked
    // the first's.
    this.instanceId = options.instanceId || nextInstanceId();
    this.colorSchemeSource = options.colorSchemeSource;
    this.messages = options.messages ?? defaultStrings;
    this.beforeExport = options.beforeExport;
    this.onError = options.onError;
    this.element = this.createElement();
  }

  // =========================================
  // DOM Creation
  // =========================================

  private createElement(): HTMLElement {
    const p = this.prefix;

    // Backdrop (click-outside handled by ModalHost on open).
    const backdrop = document.createElement('div');
    backdrop.className = `${p}-export-backdrop`;

    // Dialog (role/aria-modal/aria-labelledby applied by ModalHost on open).
    const dialog = document.createElement('div');
    dialog.className = `${p}-export-dialog`;
    this.dialogEl = dialog;
    backdrop.appendChild(dialog);

    // Header
    const header = document.createElement('div');
    header.className = `${p}-export-header`;

    const title = document.createElement('span');
    title.className = `${p}-export-title`;
    title.id = `${p}-${this.instanceId}-export-title`;
    title.textContent = this.messages.export.title;

    const closeBtn = document.createElement('button');
    closeBtn.className = `${p}-export-close`;
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', this.messages.export.closeLabel);
    closeBtn.innerHTML = `
      <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
        <path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.75.75 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.75.75 0 1 1-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06z"/>
      </svg>
    `;
    closeBtn.addEventListener('click', () => this.close());

    header.appendChild(title);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    // Body
    const body = document.createElement('div');
    body.className = `${p}-export-body`;

    body.appendChild(this.createFormatSection());
    body.appendChild(this.createScopeSection());
    body.appendChild(this.createSystemColumnsSection());
    body.appendChild(this.createHiddenColumnsSection());
    body.appendChild(this.createCSVOptions());
    body.appendChild(this.createJSONOptions());

    // Error area: why the export or copy failed. Hidden by the stylesheet,
    // so shown with a `display` of its own, and an alert, so the text shown
    // in it is announced.
    this.errorEl = document.createElement('div');
    this.errorEl.className = `${p}-export-error`;
    this.errorEl.setAttribute('role', 'alert');
    body.appendChild(this.errorEl);

    dialog.appendChild(body);

    // Footer
    const footer = document.createElement('div');
    footer.className = `${p}-export-footer`;

    this.copyBtn = document.createElement('button');
    this.copyBtn.className = `${p}-export-copy-btn`;
    this.copyBtn.type = 'button';
    this.copyBtn.textContent = this.messages.export.copyButton;
    this.copyBtn.addEventListener('click', () => void this.handleCopy());

    this.exportBtn = document.createElement('button');
    this.exportBtn.className = `${p}-export-btn`;
    this.exportBtn.type = 'button';
    this.exportBtn.textContent = this.messages.export.downloadButton;
    this.exportBtn.addEventListener('click', () => void this.handleExport());

    footer.appendChild(this.copyBtn);
    footer.appendChild(this.exportBtn);
    dialog.appendChild(footer);

    return backdrop;
  }

  private createFormatSection(): HTMLFieldSetElement {
    const p = this.prefix;
    const fieldset = document.createElement('fieldset');
    fieldset.className = `${p}-export-section`;

    const legend = document.createElement('legend');
    legend.textContent = this.messages.export.formatLabel;
    fieldset.appendChild(legend);

    const formats: { value: ExportFormat; label: string }[] = [
      { value: 'csv', label: this.messages.export.formats.csv },
      { value: 'json', label: this.messages.export.formats.json },
      { value: 'parquet', label: this.messages.export.formats.parquet },
    ];

    for (const fmt of formats) {
      const label = document.createElement('label');
      label.className = `${p}-export-option`;

      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = `${p}-${this.instanceId}-export-format`;
      radio.value = fmt.value;
      if (fmt.value === 'csv') radio.checked = true;
      this.formatRadios.push(radio);

      radio.addEventListener('change', () => this.onFormatChange(fmt.value));

      label.appendChild(radio);
      label.appendChild(document.createTextNode(` ${fmt.label}`));
      fieldset.appendChild(label);
    }

    return fieldset;
  }

  private createScopeSection(): HTMLFieldSetElement {
    const p = this.prefix;
    const fieldset = document.createElement('fieldset');
    fieldset.className = `${p}-export-section`;

    const legend = document.createElement('legend');
    legend.textContent = this.messages.export.scopeLabel;
    fieldset.appendChild(legend);

    // All rows
    const allLabel = document.createElement('label');
    allLabel.className = `${p}-export-option`;
    this.allRadio = document.createElement('input');
    this.allRadio.type = 'radio';
    this.allRadio.name = `${p}-${this.instanceId}-export-scope`;
    this.allRadio.value = 'all';
    this.allRadio.checked = true;
    this.allCountEl = document.createElement('span');
    this.allCountEl.className = `${p}-export-count`;
    allLabel.appendChild(this.allRadio);
    allLabel.appendChild(document.createTextNode(` ${this.messages.export.scopes.all} `));
    allLabel.appendChild(this.allCountEl);
    fieldset.appendChild(allLabel);

    // Filtered rows
    const filteredLabel = document.createElement('label');
    filteredLabel.className = `${p}-export-option`;
    const filteredRadio = document.createElement('input');
    filteredRadio.type = 'radio';
    filteredRadio.name = `${p}-${this.instanceId}-export-scope`;
    filteredRadio.value = 'filtered';
    this.filteredCountEl = document.createElement('span');
    this.filteredCountEl.className = `${p}-export-count`;
    filteredLabel.appendChild(filteredRadio);
    filteredLabel.appendChild(document.createTextNode(` ${this.messages.export.scopes.filtered} `));
    filteredLabel.appendChild(this.filteredCountEl);
    fieldset.appendChild(filteredLabel);

    // Selected rows
    this.selectedOption = document.createElement('label');
    this.selectedOption.className = `${p}-export-option`;
    this.selectedRadio = document.createElement('input');
    this.selectedRadio.type = 'radio';
    this.selectedRadio.name = `${p}-${this.instanceId}-export-scope`;
    this.selectedRadio.value = 'selected';
    this.selectedCountEl = document.createElement('span');
    this.selectedCountEl.className = `${p}-export-count`;
    this.selectedOption.appendChild(this.selectedRadio);
    this.selectedOption.appendChild(
      document.createTextNode(` ${this.messages.export.scopes.selected} `),
    );
    this.selectedOption.appendChild(this.selectedCountEl);
    fieldset.appendChild(this.selectedOption);

    this.scopeRadios = [this.allRadio, filteredRadio, this.selectedRadio];
    for (const radio of this.scopeRadios) {
      radio.addEventListener('change', () => {
        this.selectedScopeSetAside = false;
      });
    }
    return fieldset;
  }

  private createSystemColumnsSection(): HTMLElement {
    const p = this.prefix;
    const container = document.createElement('div');
    container.className = `${p}-export-field`;
    // Hidden by default; `open()` reveals it only when the schema has any
    // system columns. Avoids leaking an irrelevant control to plain datasets.
    container.style.display = 'none';

    const label = document.createElement('label');
    this.systemColumnsCheckbox = document.createElement('input');
    this.systemColumnsCheckbox.type = 'checkbox';
    this.systemColumnsCheckbox.checked = false;
    label.appendChild(this.systemColumnsCheckbox);
    label.appendChild(
      document.createTextNode(` ${this.messages.export.includeSystemColumnsLabel}`),
    );

    container.appendChild(label);
    this.systemColumnsSection = container;
    return container;
  }

  private createHiddenColumnsSection(): HTMLElement {
    const container = document.createElement('div');
    container.className = `${this.prefix}-export-field`;
    // Hidden by default; `open()` reveals it only while a column is hidden.
    container.style.display = 'none';

    const label = document.createElement('label');
    this.hiddenColumnsCheckbox = document.createElement('input');
    this.hiddenColumnsCheckbox.type = 'checkbox';
    this.hiddenColumnsCheckbox.checked = false;
    label.appendChild(this.hiddenColumnsCheckbox);
    label.appendChild(
      document.createTextNode(` ${this.messages.export.includeHiddenColumnsLabel}`),
    );

    container.appendChild(label);
    this.hiddenColumnsSection = container;
    return container;
  }

  /** The names of the system columns, which only their own checkbox adds. */
  private systemColumnNames(): string[] {
    return this.state.schema
      .get()
      .filter((c) => c.system === true)
      .map((c) => c.name);
  }

  /** Whether the grid hides a column that is not a system one. */
  private hasHiddenColumns(): boolean {
    const system = new Set(this.systemColumnNames());
    const visible = new Set(this.state.visibleColumns.get());
    return this.state.columnOrder.get().some((n) => !visible.has(n) && !system.has(n));
  }

  /**
   * Return the columns option to pass to exporters: the columns the grid
   * shows, or every one when the user asks for the hidden ones too. System
   * columns follow their own checkbox, whether the grid shows them or not,
   * and go first. `'all'` when that is every column but the system ones.
   */
  private getColumnsForExport(): 'all' | string[] {
    const systemNames = this.systemColumnNames();
    const withHidden = this.hiddenColumnsCheckbox.checked || !this.hasHiddenColumns();
    const withSystem = systemNames.length > 0 && this.systemColumnsCheckbox.checked;
    if (withHidden && !withSystem) return 'all';

    const visible = this.state.visibleColumns.get();
    const system = new Set(systemNames);
    const columns = (withHidden ? this.state.columnOrder.get() : visible).filter(
      (n) => !system.has(n),
    );
    if (withSystem) return [...systemNames, ...columns];
    // Only system columns are left in the grid: write those, not an empty file.
    return columns.length > 0 ? columns : [...visible];
  }

  private createCSVOptions(): HTMLElement {
    const p = this.prefix;
    const container = document.createElement('div');
    container.className = `${p}-export-format-options`;

    // Delimiter
    const delimField = document.createElement('div');
    delimField.className = `${p}-export-field`;
    const delimLabel = document.createElement('label');
    delimLabel.textContent = this.messages.export.csv.delimiterLabel;
    const delimId = `${p}-${this.instanceId}-export-csv-delimiter`;
    delimLabel.htmlFor = delimId;
    this.delimiterSelect = document.createElement('select');
    this.delimiterSelect.id = delimId;
    this.delimiterSelect.className = `${p}-filter-select`;
    const delimiters = [
      { value: ',', label: this.messages.export.csv.delimiters.comma },
      { value: '\t', label: this.messages.export.csv.delimiters.tab },
      { value: ';', label: this.messages.export.csv.delimiters.semicolon },
      { value: '|', label: this.messages.export.csv.delimiters.pipe },
    ];
    for (const d of delimiters) {
      const option = document.createElement('option');
      option.value = d.value;
      option.textContent = d.label;
      this.delimiterSelect.appendChild(option);
    }
    delimField.appendChild(delimLabel);
    delimField.appendChild(this.delimiterSelect);
    container.appendChild(delimField);

    // Include headers — wrap checkbox inside its label for implicit a11y
    // association (axe `label` rule).
    const headersField = document.createElement('div');
    headersField.className = `${p}-export-field`;
    const headersLabel = document.createElement('label');
    this.headersCheckbox = document.createElement('input');
    this.headersCheckbox.type = 'checkbox';
    this.headersCheckbox.checked = true;
    headersLabel.appendChild(this.headersCheckbox);
    headersLabel.appendChild(document.createTextNode(` ${this.messages.export.csv.headersLabel}`));
    headersField.appendChild(headersLabel);
    container.appendChild(headersField);

    // Null value — explicit for/id association.
    const nullField = document.createElement('div');
    nullField.className = `${p}-export-field`;
    const nullLabel = document.createElement('label');
    nullLabel.textContent = this.messages.export.csv.nullValueLabel;
    const nullId = `${p}-${this.instanceId}-export-csv-null`;
    nullLabel.htmlFor = nullId;
    this.nullValueInput = document.createElement('input');
    this.nullValueInput.id = nullId;
    this.nullValueInput.type = 'text';
    this.nullValueInput.className = `${p}-filter-input`;
    this.nullValueInput.value = '';
    this.nullValueInput.placeholder = this.messages.export.csv.nullValuePlaceholder;
    nullField.appendChild(nullLabel);
    nullField.appendChild(this.nullValueInput);
    container.appendChild(nullField);

    this.csvOptionsEl = container;
    return container;
  }

  private createJSONOptions(): HTMLElement {
    const p = this.prefix;
    const container = document.createElement('div');
    container.className = `${p}-export-format-options`;
    container.style.display = 'none';

    // Format
    const fmtField = document.createElement('div');
    fmtField.className = `${p}-export-field`;
    const fmtLabel = document.createElement('label');
    fmtLabel.textContent = this.messages.export.json.formatLabel;
    const fmtId = `${p}-${this.instanceId}-export-json-format`;
    fmtLabel.htmlFor = fmtId;
    this.jsonFormatSelect = document.createElement('select');
    this.jsonFormatSelect.id = fmtId;
    this.jsonFormatSelect.className = `${p}-filter-select`;
    const formats = [
      { value: 'array', label: this.messages.export.json.formats.array },
      { value: 'ndjson', label: this.messages.export.json.formats.ndjson },
    ];
    for (const f of formats) {
      const option = document.createElement('option');
      option.value = f.value;
      option.textContent = f.label;
      this.jsonFormatSelect.appendChild(option);
    }
    fmtField.appendChild(fmtLabel);
    fmtField.appendChild(this.jsonFormatSelect);
    container.appendChild(fmtField);

    // Pretty-print — wrap checkbox inside its label for implicit a11y
    // association (axe `label` rule).
    const prettyField = document.createElement('div');
    prettyField.className = `${p}-export-field`;
    const prettyLabel = document.createElement('label');
    this.jsonPrettyCheckbox = document.createElement('input');
    this.jsonPrettyCheckbox.type = 'checkbox';
    this.jsonPrettyCheckbox.checked = false;
    prettyLabel.appendChild(this.jsonPrettyCheckbox);
    prettyLabel.appendChild(document.createTextNode(` ${this.messages.export.json.prettyLabel}`));
    prettyField.appendChild(prettyLabel);
    container.appendChild(prettyField);

    this.jsonOptionsEl = container;
    return container;
  }

  // =========================================
  // Format Switching
  // =========================================

  private onFormatChange(format: ExportFormat): void {
    this.csvOptionsEl.style.display = format === 'csv' ? '' : 'none';
    this.jsonOptionsEl.style.display = format === 'json' ? '' : 'none';
    this.copyBtn.style.display = format === 'parquet' ? 'none' : '';
  }

  // =========================================
  // Scope Updates
  // =========================================

  private updateScopeCounts(): void {
    const total = this.state.totalRows.get();
    const filtered = this.state.filteredRows.get();
    // The selected rows a Selected export writes. A selection holds
    // positions in the view, and a filter change keeps them: those past the
    // view's last row name no row.
    const viewRows = effectiveRowCount(this.state);
    let selected = 0;
    for (const position of this.state.selectedRows.get()) {
      if (position < viewRows) selected++;
    }

    this.allCountEl.textContent = `(${total.toLocaleString()})`;
    this.filteredCountEl.textContent = `(${filtered.toLocaleString()})`;
    this.selectedCountEl.textContent = `(${selected.toLocaleString()})`;

    const disabled = selected === 0;
    this.selectedRadio.disabled = disabled;
    this.selectedOption.classList.toggle(`${this.prefix}-export-option--disabled`, disabled);

    // Auto-fallback if selected scope is active but no rows are selected,
    // and back once there are, unless a scope has been picked meanwhile.
    if (disabled && this.selectedRadio.checked) {
      this.selectedRadio.checked = false;
      this.allRadio.checked = true;
      this.selectedScopeSetAside = true;
    } else if (!disabled && this.selectedScopeSetAside) {
      this.selectedRadio.checked = true;
      this.selectedScopeSetAside = false;
    }
  }

  // =========================================
  // Open / Close
  // =========================================

  open(): void {
    if (this.destroyed || this.isOpen) return;

    this.isOpen = true;
    this.element.classList.add(`${this.prefix}-export-backdrop--open`);

    // Subscribe to state for live updates
    this.unsubscribes.push(
      this.state.totalRows.subscribe(() => {
        if (this.isOpen) this.updateScopeCounts();
      }),
    );
    this.unsubscribes.push(
      this.state.filteredRows.subscribe(() => {
        if (this.isOpen) this.updateScopeCounts();
      }),
    );
    // The view's row count, which the Selected count is clamped to, also
    // depends on whether a filter is active.
    this.unsubscribes.push(
      this.state.filters.subscribe(() => {
        if (this.isOpen) this.updateScopeCounts();
      }),
    );
    this.unsubscribes.push(
      this.state.selectedRows.subscribe(() => {
        if (this.isOpen) this.updateScopeCounts();
      }),
    );

    // Initial count update
    this.updateScopeCounts();

    // Reveal the system-columns checkbox only if the current schema has any
    // system columns. Reset the checkbox each time the dialog opens so the
    // default remains exclusion.
    const hasSystem = this.state.schema.get().some((c) => c.system === true);
    this.systemColumnsSection.style.display = hasSystem ? '' : 'none';
    this.systemColumnsCheckbox.checked = false;

    // The same for the hidden columns: offered only while there are any.
    this.hiddenColumnsSection.style.display = this.hasHiddenColumns() ? '' : 'none';
    this.hiddenColumnsCheckbox.checked = false;

    // Clear any previous error
    this.errorEl.style.display = 'none';
    this.errorEl.textContent = '';

    const firstRadio = this.element.querySelector('input[type="radio"]') as HTMLInputElement | null;
    this.modalHost.open({
      mode: 'modal',
      element: this.element,
      dialog: this.dialogEl,
      labelledBy: `${this.prefix}-${this.instanceId}-export-title`,
      initialFocus: firstRadio,
      onClose: () => this.handleHostClose(),
      colorSchemeSource: this.colorSchemeSource,
    });
  }

  close(): void {
    if (!this.isOpen) return;
    // ModalHost.close() calls back into handleHostClose() which performs the
    // component-local cleanup (subscriptions, abort controller, DOM class).
    this.modalHost.close();
  }

  private handleHostClose(): void {
    this.isOpen = false;
    this.selectedScopeSetAside = false;
    this.element.classList.remove(`${this.prefix}-export-backdrop--open`);

    // Cancel any in-flight export
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.resetExportState();

    // Unsubscribe
    for (const unsub of this.unsubscribes) {
      unsub();
    }
    this.unsubscribes = [];
  }

  // =========================================
  // Form State Reading
  // =========================================

  private getFormat(): ExportFormat {
    const checked = this.formatRadios.find((radio) => radio.checked);
    return (checked?.value as ExportFormat | undefined) ?? 'csv';
  }

  private getScope(): ExportScope {
    const checked = this.scopeRadios.find((radio) => radio.checked);
    return (checked?.value as ExportScope | undefined) ?? 'all';
  }

  // =========================================
  // Export Execution
  // =========================================

  private async handleExport(): Promise<void> {
    const now = performance.now();
    if (now - this.lastClickAt < DOUBLE_CLICK_MS) return;

    if (this.exporting) {
      // Cancel in-flight export
      this.lastClickAt = now;
      this.abortController?.abort();
      return;
    }

    const tableName = this.state.tableName.get();
    if (!tableName) return;
    this.lastClickAt = now;

    const format = this.getFormat();
    const scope = this.getScope();

    const controller = new AbortController();
    const { signal } = controller;
    this.abortController = controller;
    this.setExportingState(true);

    try {
      await this.prepareRows(scope, signal);

      const columns = this.getColumnsForExport();

      if (format === 'csv') {
        const result = await exportFromState(
          this.state,
          this.bridge,
          {
            scope,
            columns,
            delimiter: this.delimiterSelect.value,
            includeHeaders: this.headersCheckbox.checked,
            nullValue: this.nullValueInput.value,
          },
          signal,
        );

        const blob = new Blob([result], { type: 'text/csv;charset=utf-8' });
        this.triggerDownload(blob, this.getExportFilename('csv'));
      } else if (format === 'json') {
        const jsonFormat = this.jsonFormatSelect.value as 'array' | 'ndjson';
        const result = await exportJSONFromState(
          this.state,
          this.bridge,
          {
            scope,
            columns,
            format: jsonFormat,
            pretty: this.jsonPrettyCheckbox.checked,
          },
          signal,
        );

        const mimeType = jsonFormat === 'ndjson' ? 'application/x-ndjson' : 'application/json';
        const ext = jsonFormat === 'ndjson' ? 'ndjson' : 'json';
        const blob = new Blob([result], { type: mimeType });
        this.triggerDownload(blob, this.getExportFilename(ext));
      } else {
        const result = await exportParquetFromState(
          this.state,
          this.bridge,
          {
            scope,
            columns,
          },
          signal,
        );

        const blob = new Blob([result.buffer as ArrayBuffer], { type: 'application/octet-stream' });
        this.triggerDownload(blob, this.getExportFilename('parquet'));
      }

      // Auto-close on successful download
      this.close();
    } catch (error) {
      this.exportFailed(error, signal, this.messages.export.exportFailedFallback);
    } finally {
      this.exportEnded(controller);
    }
  }

  private async handleCopy(): Promise<void> {
    if (this.exporting) return;

    const tableName = this.state.tableName.get();
    if (!tableName) return;

    const format = this.getFormat();
    if (format === 'parquet') return;

    const scope = this.getScope();

    const controller = new AbortController();
    const { signal } = controller;
    this.abortController = controller;
    this.setExportingState(true);

    try {
      // The write starts now, while the click is being handled.
      await writeWhenRead(this.readForCopy(format, scope, signal));
      this.showCopiedFeedback();
    } catch (error) {
      this.exportFailed(error, signal, this.messages.export.copyFailedFallback);
    } finally {
      this.exportEnded(controller);
    }
  }

  /**
   * Show why a download or a copy failed, and report it. One that was
   * cancelled ends without a word, whatever it rejects with: the bridge
   * rejects with a `QueryError`, not an `AbortError`.
   */
  private exportFailed(error: unknown, signal: AbortSignal, fallback: string): void {
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;

    let message = error instanceof Error ? error.message : fallback;
    if (error instanceof ExportError) {
      if (error.code === 'EXPORT_DATA_CHANGED') {
        message = this.messages.export.dataChanged;
      } else if (error.code === 'CLIPBOARD_UNAVAILABLE' && error.cause === undefined) {
        // Without a cause, the page has no clipboard, and no browser's words
        // for it that the user could read.
        message = fallback;
      }
    }
    this.showError(message);
    this.onError?.(
      error instanceof DataTableError
        ? error
        : new ExportError(message, { code: 'EXPORT_FAILED', cause: error }),
    );
  }

  /** Put the buttons back, unless the dialog was closed, and may run another export by now. */
  private exportEnded(controller: AbortController): void {
    if (this.abortController !== controller) return;
    this.abortController = null;
    this.setExportingState(false);
  }

  /** The text the Copy button puts on the clipboard, by the options chosen. */
  private async readForCopy(
    format: 'csv' | 'json',
    scope: ExportScope,
    signal: AbortSignal,
  ): Promise<string> {
    await this.prepareRows(scope, signal);
    const columns = this.getColumnsForExport();

    if (format === 'csv') {
      return exportFromState(
        this.state,
        this.bridge,
        {
          scope,
          columns,
          delimiter: this.delimiterSelect.value,
          includeHeaders: this.headersCheckbox.checked,
          nullValue: this.nullValueInput.value,
        },
        signal,
      );
    }
    return exportJSONFromState(
      this.state,
      this.bridge,
      {
        scope,
        columns,
        format: this.jsonFormatSelect.value as 'array' | 'ndjson',
        pretty: this.jsonPrettyCheckbox.checked,
      },
      signal,
    );
  }

  /**
   * Before an export or a copy of the filtered rows, bring what the filters
   * read up to date (`beforeExport`). The selected rows are read as the view
   * shows them: they are positions in it, which bringing it up to date could
   * give to other rows.
   */
  private async prepareRows(scope: ExportScope, signal: AbortSignal): Promise<void> {
    if (scope === 'filtered') await this.beforeExport?.(signal);
  }

  private getExportFilename(ext: string): string {
    // sourceName is already sanitised in setSourceName(); the table name comes
    // from data loading and may reflect the source filename, so re-sanitise
    // here. The base table's: with derived columns, `tableName` is their
    // VIEW's, `__dt_view_<table>__`.
    const raw =
      this.sourceName ?? this.state.baseTableName.get() ?? this.state.tableName.get() ?? 'export';
    const baseName = sanitizeFilenameStem(raw) || 'export';
    return `${baseName}_export.${ext}`;
  }

  private triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // =========================================
  // UI State Helpers
  // =========================================

  private setExportingState(exporting: boolean): void {
    this.exporting = exporting;
    this.exportBtn.textContent = exporting
      ? this.messages.export.cancelButton
      : this.messages.export.downloadButton;
    this.exportBtn.classList.toggle(`${this.prefix}-export-btn--loading`, exporting);
    setButtonInUse(this.copyBtn, !exporting);
  }

  private resetExportState(): void {
    this.exporting = false;
    this.lastClickAt = -Infinity;
    this.exportBtn.textContent = this.messages.export.downloadButton;
    this.exportBtn.classList.remove(`${this.prefix}-export-btn--loading`);
    setButtonInUse(this.copyBtn, true);
  }

  private showError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.style.display = 'block';
  }

  private showCopiedFeedback(): void {
    const original = this.copyBtn.textContent;
    this.copyBtn.textContent = this.messages.export.copiedFeedback;
    setTimeout(() => {
      if (!this.destroyed) {
        this.copyBtn.textContent = original;
      }
    }, 1500);
  }

  // =========================================
  // Public API
  // =========================================

  /**
   * Set the source file name used as the base for exported file names.
   * Pass the original filename (e.g. "sales_data.csv") — the extension
   * will be stripped and replaced with the chosen export format's extension.
   *
   * The stem is sanitised to remove path separators, NUL/control characters,
   * leading dots, and runs of `..`, then capped at 100 characters so the
   * full `<stem>_export.<ext>` name comfortably fits the typical 255-char
   * filesystem limit.
   */
  setSourceName(name: string): void {
    // Strip extension to get base name
    const dotIndex = name.lastIndexOf('.');
    const stem = dotIndex > 0 ? name.substring(0, dotIndex) : name;
    this.sourceName = sanitizeFilenameStem(stem);
  }

  getElement(): HTMLElement {
    return this.element;
  }

  getIsOpen(): boolean {
    return this.isOpen;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.close();
    this.modalHost.destroy();

    if (this.element.parentNode) {
      this.element.parentNode.removeChild(this.element);
    }
  }
}
