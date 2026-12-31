/**
 * FilterPresetPanel — floating dropdown panel for managing filter presets
 *
 * Provides save/load/delete/export/import controls for named filter presets.
 * Follows the same positioning and close-handler patterns as FilterPanel.
 */

import type { StateActions } from '../core/Actions';
import { isCompositionKey } from '../core/composition';
import { ConfigurationError } from '../core/errors';
import { nextInstanceId } from '../core/instanceId';
import { ModalHost } from '../core/ModalHost';
import type { TableState } from '../core/State';
import { type Strings, defaultStrings } from '../core/Strings';
import type { FilterPresetManager } from './FilterPresets';
import type { FilterPreset } from './FilterPresetTypes';

/** Construction options for {@link FilterPresetPanel}. */
export interface FilterPresetPanelOptions {
  classPrefix?: string | undefined;
  /**
   * Unique per-instance identifier mixed into the title's id, which names
   * the panel, so two tables on the same page don't share it. Normally
   * supplied by `createDataTable()`; a panel constructed without one
   * generates its own.
   */
  instanceId?: string | undefined;
  /** Element to mirror `data-dt-color-scheme` from (typically `.dt-root`). */
  colorSchemeSource?: HTMLElement | undefined;
  /** Resolved i18n strings. Defaults to English. */
  messages?: Strings | undefined;
  /**
   * Let the Import button take presets that hold raw SQL. Default: `false`.
   * Such a preset is a program: it can send the table to another server. See
   * {@link FilterPresetManager.importFromJSON} before turning it on.
   */
  allowRawSQL?: boolean | undefined;
}

/**
 * Floating panel that hosts the save / load / import / export UI for filter
 * presets. Composed by the facade when `presets` is enabled; reach for it
 * directly to embed the preset list inside a custom shell.
 */
export class FilterPresetPanel {
  private element: HTMLElement;
  private nameInput!: HTMLInputElement;
  private descriptionInput!: HTMLTextAreaElement;
  private saveBtn!: HTMLButtonElement;
  private presetListEl!: HTMLElement;
  private exportBtn!: HTMLButtonElement;
  private importStatusEl!: HTMLElement;
  private fileInput!: HTMLInputElement;
  private readonly prefix: string;
  /** Id of the title, which names the panel. */
  private readonly titleId: string;
  private readonly colorSchemeSource?: HTMLElement | undefined;
  private readonly messages: Strings;
  private readonly allowRawSQL: boolean;
  private statusTimer: ReturnType<typeof setTimeout> | undefined;
  private isOpen = false;
  private destroyed = false;
  private modalHost = new ModalHost();
  private unsubPresets: (() => void) | null = null;
  private unsubFilters: (() => void) | null = null;

  constructor(
    private presetManager: FilterPresetManager,
    private state: TableState,
    private actions: StateActions,
    options?: FilterPresetPanelOptions,
  ) {
    this.prefix = options?.classPrefix ?? 'dt';
    this.titleId = `${this.prefix}-${options?.instanceId || nextInstanceId()}-filter-preset-title`;
    this.colorSchemeSource = options?.colorSchemeSource;
    this.messages = options?.messages ?? defaultStrings;
    this.allowRawSQL = options?.allowRawSQL === true;
    this.element = this.createElement();

    // Subscribe to presets signal for reactive list updates
    this.unsubPresets = this.presetManager.presets.subscribe(() => {
      if (!this.destroyed) {
        this.renderPresetList();
        this.updateExportButtonState();
      }
    });

    // Subscribe to filters signal to enable/disable save button
    this.unsubFilters = this.state.filters.subscribe(() => {
      if (!this.destroyed) {
        this.updateSaveButtonState();
      }
    });
  }

  // =========================================
  // DOM Creation
  // =========================================

  private createElement(): HTMLElement {
    const p = this.prefix;

    const el = document.createElement('div');
    el.className = `${p}-filter-preset-panel`;
    el.style.display = 'none';
    el.setAttribute('role', 'dialog');

    // --- Header ---
    const header = document.createElement('div');
    header.className = `${p}-filter-preset-header`;

    const title = document.createElement('span');
    title.className = `${p}-filter-preset-title`;
    title.id = this.titleId;
    title.textContent = this.messages.presets.title;

    const closeBtn = document.createElement('button');
    closeBtn.className = `${p}-filter-preset-close`;
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', this.messages.presets.closeLabel);
    closeBtn.innerHTML = `
      <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
        <path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.75.75 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.75.75 0 1 1-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06z"/>
      </svg>
    `;
    closeBtn.addEventListener('click', () => this.close());

    header.appendChild(title);
    header.appendChild(closeBtn);
    el.appendChild(header);

    // --- Body ---
    const body = document.createElement('div');
    body.className = `${p}-filter-preset-body`;

    // Save section
    const saveSection = document.createElement('div');
    saveSection.className = `${p}-filter-preset-save-section`;

    this.nameInput = document.createElement('input');
    this.nameInput.type = 'text';
    this.nameInput.className = `${p}-filter-input`;
    this.nameInput.placeholder = this.messages.presets.namePlaceholder;
    this.nameInput.addEventListener('input', () => this.updateSaveButtonState());
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !isCompositionKey(e) && !this.saveBtn.disabled) {
        this.handleSave();
      }
    });

    this.descriptionInput = document.createElement('textarea');
    this.descriptionInput.className = `${p}-filter-input`;
    this.descriptionInput.placeholder = this.messages.presets.descriptionPlaceholder;
    this.descriptionInput.rows = 2;

    this.saveBtn = document.createElement('button');
    this.saveBtn.className = `${p}-filter-preset-save-btn`;
    this.saveBtn.type = 'button';
    this.saveBtn.textContent = this.messages.presets.saveButton;
    this.saveBtn.disabled = true;
    this.saveBtn.addEventListener('click', () => this.handleSave());

    saveSection.appendChild(this.nameInput);
    saveSection.appendChild(this.descriptionInput);
    saveSection.appendChild(this.saveBtn);
    body.appendChild(saveSection);

    // Divider
    body.appendChild(this.createDivider());

    // Preset list
    this.presetListEl = document.createElement('div');
    this.presetListEl.className = `${p}-filter-preset-list`;
    body.appendChild(this.presetListEl);

    // Divider
    body.appendChild(this.createDivider());

    // Import/Export section
    const ioSection = document.createElement('div');
    ioSection.className = `${p}-filter-preset-io`;

    this.exportBtn = document.createElement('button');
    this.exportBtn.className = `${p}-filter-preset-io-btn`;
    this.exportBtn.type = 'button';
    this.exportBtn.textContent = this.messages.presets.exportButton;
    this.exportBtn.disabled = this.presetManager.getPresets().length === 0;
    this.exportBtn.addEventListener('click', () => this.handleExport());

    const importBtn = document.createElement('button');
    importBtn.className = `${p}-filter-preset-io-btn`;
    importBtn.type = 'button';
    importBtn.textContent = this.messages.presets.importButton;
    importBtn.addEventListener('click', () => this.fileInput.click());

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.json';
    this.fileInput.style.display = 'none';
    this.fileInput.addEventListener('change', () => this.handleImport());

    this.importStatusEl = document.createElement('span');
    this.importStatusEl.className = `${p}-filter-preset-import-status`;
    // Read out when its text changes, as focus is elsewhere then.
    this.importStatusEl.setAttribute('role', 'status');

    ioSection.appendChild(this.exportBtn);
    ioSection.appendChild(importBtn);
    ioSection.appendChild(this.fileInput);
    ioSection.appendChild(this.importStatusEl);
    body.appendChild(ioSection);

    el.appendChild(body);
    return el;
  }

  private createDivider(): HTMLElement {
    const div = document.createElement('div');
    div.className = `${this.prefix}-filter-preset-divider`;
    return div;
  }

  // =========================================
  // Positioning (same algorithm as FilterPanel)
  // =========================================

  private position(anchorElement: HTMLElement): void {
    const rootEl = this.element.parentElement;
    if (!rootEl) return;

    const rootRect = rootEl.getBoundingClientRect();
    const anchorRect = anchorElement.getBoundingClientRect();

    let left = anchorRect.left - rootRect.left;
    const top = anchorRect.bottom - rootRect.top + 4; // 4px gap

    // Read the live width after the panel is visible so --dt-panel-width
    // overrides drive edge clamping.
    const panelWidth = this.element.offsetWidth || 320;

    // Clamp left so panel doesn't overflow right edge
    if (left + panelWidth > rootRect.width) {
      left = Math.max(0, rootRect.width - panelWidth);
    }

    this.element.style.left = `${left}px`;
    this.element.style.top = `${top}px`;
  }

  // =========================================
  // Open / Close / Toggle
  // =========================================

  toggle(anchorElement: HTMLElement): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open(anchorElement);
    }
  }

  open(anchorElement: HTMLElement): void {
    if (this.destroyed) return;

    this.isOpen = true;
    this.element.style.display = '';

    this.updateSaveButtonState();
    this.updateExportButtonState();
    this.renderPresetList();
    this.position(anchorElement);

    this.modalHost.open({
      mode: 'panel',
      element: this.element,
      labelledBy: this.titleId,
      initialFocus: this.nameInput,
      outsideClickIgnore: [`.${this.prefix}-filter-presets-btn`],
      onClose: () => this.handleHostClose(),
      colorSchemeSource: this.colorSchemeSource,
    });
  }

  close(): void {
    if (!this.isOpen) return;
    this.modalHost.close();
  }

  private handleHostClose(): void {
    this.isOpen = false;
    this.element.style.display = 'none';
    this.clearImportStatus();
  }

  // =========================================
  // Save / Load / Delete
  // =========================================

  private handleSave(): void {
    const name = this.nameInput.value.trim();
    if (!name) {
      this.nameInput.classList.add(`${this.prefix}-filter-input--error`);
      setTimeout(() => {
        this.nameInput.classList.remove(`${this.prefix}-filter-input--error`);
      }, 1500);
      return;
    }

    const filters = this.state.filters.get();
    if (filters.length === 0) return;

    const description = this.descriptionInput.value.trim() || undefined;
    const sortColumns = this.state.sortColumns.get();

    try {
      this.presetManager.save(
        name,
        filters,
        sortColumns.length > 0 ? sortColumns : undefined,
        description,
      );
    } catch (error) {
      // Most often the name is taken. What was typed stays, to be changed.
      const isTaken = error instanceof ConfigurationError && error.code === 'PRESET_DUPLICATE_NAME';
      this.showImportStatus(
        isTaken
          ? this.messages.presets.duplicateName(name)
          : error instanceof Error
            ? error.message
            : String(error),
        'warning',
      );
      return;
    }

    // Clear inputs after successful save, and what an earlier one was told
    this.clearImportStatus();
    this.nameInput.value = '';
    this.descriptionInput.value = '';
    this.updateSaveButtonState();
  }

  private handleLoad(id: string): void {
    this.presetManager.load(id, this.actions);
    this.close();
  }

  private handleDelete(id: string): void {
    const index = this.presetManager.getPresets().findIndex((preset) => preset.id === id);
    this.presetManager.delete(id);
    // The list has been rebuilt, and the Yes button that had focus with it:
    // focus would drop to the page, where Escape no longer reaches the panel.
    // It goes to the Delete button of the preset now in the deleted one's
    // place, else of the one before it, else to the name field.
    const p = this.prefix;
    const items = this.presetListEl.querySelectorAll(`.${p}-filter-preset-item`);
    const neighbour = items[index] ?? items[index - 1];
    const deleteBtn = neighbour?.querySelector<HTMLButtonElement>(
      `.${p}-filter-preset-item-actions > .${p}-filter-preset-action-btn--delete`,
    );
    (deleteBtn ?? this.nameInput).focus();
  }

  // =========================================
  // Export / Import
  // =========================================

  private handleExport(): void {
    const json = this.presetManager.exportToJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'filter-presets.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  private handleImport(): void {
    const file = this.fileInput.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const result = this.presetManager.importFromJSON(reader.result as string, {
        allowRawSQL: this.allowRawSQL,
      });
      const refused = result.rawSQLRefused ?? 0;
      if (refused > 0) {
        this.showRawSQLRefused(result.imported, result.errors.length - refused, refused);
      } else if (result.errors.length > 0) {
        this.showImportStatus(
          this.messages.presets.importPartial(result.imported, result.errors.length),
          'warning',
        );
      } else if (result.imported > 0) {
        this.showImportStatus(this.messages.presets.importSuccess(result.imported), 'success');
      } else {
        this.showImportStatus(this.messages.presets.importEmpty, 'warning');
      }
      this.fileInput.value = '';
    };
    reader.onerror = () => {
      this.showImportStatus(this.messages.presets.importFailed, 'warning');
      this.fileInput.value = '';
    };
    reader.readAsText(file);
  }

  /**
   * Say that `refused` presets hold raw SQL, beneath what became of the
   * others, if any. It stays until the next status, a save, or until the
   * panel closes: it takes longer to read than a count, and nothing in the
   * list shows that a preset is missing.
   */
  private showRawSQLRefused(imported: number, otherErrors: number, refused: number): void {
    const m = this.messages.presets;
    const others =
      otherErrors > 0
        ? m.importPartial(imported, otherErrors)
        : imported > 0
          ? m.importSuccess(imported)
          : null;
    const lines = [others, m.importRawSQLRefused(refused)].filter((line) => line !== null);
    this.showImportStatus(lines.join('\n'), 'warning', true);
  }

  private showImportStatus(text: string, type: 'success' | 'warning', stays = false): void {
    // The timer of the status before would take this one away early.
    this.clearImportStatus();
    this.importStatusEl.textContent = text;
    this.importStatusEl.className = `${this.prefix}-filter-preset-import-status ${this.prefix}-filter-preset-import-status--${type}`;
    if (!stays) this.statusTimer = setTimeout(() => this.clearImportStatus(), 4000);
  }

  private clearImportStatus(): void {
    clearTimeout(this.statusTimer);
    this.importStatusEl.textContent = '';
    this.importStatusEl.className = `${this.prefix}-filter-preset-import-status`;
  }

  // =========================================
  // Preset List Rendering
  // =========================================

  private renderPresetList(): void {
    const p = this.prefix;
    const presets = this.presetManager.getPresets();

    this.presetListEl.innerHTML = '';

    if (presets.length === 0) {
      const empty = document.createElement('div');
      empty.className = `${p}-filter-preset-empty`;
      empty.textContent = this.messages.presets.emptyState;
      this.presetListEl.appendChild(empty);
      return;
    }

    for (const preset of presets) {
      this.presetListEl.appendChild(this.createPresetItem(preset));
    }
  }

  private createPresetItem(preset: FilterPreset): HTMLElement {
    const p = this.prefix;

    const item = document.createElement('div');
    item.className = `${p}-filter-preset-item`;

    // Header row: name + meta
    const headerRow = document.createElement('div');
    headerRow.className = `${p}-filter-preset-item-header`;

    const nameEl = document.createElement('div');
    nameEl.className = `${p}-filter-preset-item-name`;
    nameEl.textContent = preset.name;

    const metaEl = document.createElement('div');
    metaEl.className = `${p}-filter-preset-item-meta`;
    const filterCount = preset.filters.length;
    const dateStr = new Date(preset.updatedAt).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    metaEl.textContent = this.messages.presets.meta(filterCount, dateStr);

    headerRow.appendChild(nameEl);
    headerRow.appendChild(metaEl);
    item.appendChild(headerRow);

    // Description (if present)
    if (preset.description) {
      const descEl = document.createElement('div');
      descEl.className = `${p}-filter-preset-item-desc`;
      descEl.textContent = preset.description;
      item.appendChild(descEl);
    }

    // A preset can bring SQL of someone else's: say so before it is loaded,
    // with the SQL as the title.
    const sql = preset.filters.flatMap((f) => (f.type === 'raw-sql' ? [f.sql] : []));
    if (sql.length > 0) {
      const sqlEl = document.createElement('div');
      sqlEl.className = `${p}-filter-preset-item-sql`;
      sqlEl.textContent = this.messages.presets.holdsRawSQL;
      sqlEl.title = sql.join('\n');
      item.appendChild(sqlEl);
    }

    // Action buttons
    const actionsEl = document.createElement('div');
    actionsEl.className = `${p}-filter-preset-item-actions`;

    const loadBtn = document.createElement('button');
    loadBtn.className = `${p}-filter-preset-action-btn ${p}-filter-preset-action-btn--load`;
    loadBtn.type = 'button';
    loadBtn.textContent = this.messages.presets.loadButton;
    loadBtn.addEventListener('click', () => this.handleLoad(preset.id));

    const deleteBtn = document.createElement('button');
    deleteBtn.className = `${p}-filter-preset-action-btn ${p}-filter-preset-action-btn--delete`;
    deleteBtn.type = 'button';
    deleteBtn.textContent = this.messages.presets.deleteButton;

    // Inline confirmation for destructive delete action
    const deleteConfirmDiv = document.createElement('div');
    deleteConfirmDiv.className = `${p}-filter-preset-delete-confirm`;
    deleteConfirmDiv.style.display = 'none';

    const confirmText = document.createElement('span');
    confirmText.textContent = this.messages.presets.deleteConfirmText;

    const confirmBtn = document.createElement('button');
    confirmBtn.className = `${p}-filter-preset-action-btn ${p}-filter-preset-action-btn--delete`;
    confirmBtn.type = 'button';
    confirmBtn.textContent = this.messages.common.yes;
    confirmBtn.addEventListener('click', () => this.handleDelete(preset.id));

    const cancelBtn = document.createElement('button');
    cancelBtn.className = `${p}-filter-preset-action-btn`;
    cancelBtn.type = 'button';
    cancelBtn.textContent = this.messages.common.no;

    // Each hides the button that was clicked, which takes focus out of the
    // panel, and with it the focus trap and Escape. The confirmation puts
    // focus on its No, the choice that changes nothing, and No puts it back
    // on Delete.
    cancelBtn.addEventListener('click', () => {
      deleteConfirmDiv.style.display = 'none';
      deleteBtn.style.display = '';
      deleteBtn.focus();
    });

    deleteConfirmDiv.appendChild(confirmText);
    deleteConfirmDiv.appendChild(confirmBtn);
    deleteConfirmDiv.appendChild(cancelBtn);

    deleteBtn.addEventListener('click', () => {
      deleteBtn.style.display = 'none';
      deleteConfirmDiv.style.display = 'flex';
      cancelBtn.focus();
    });

    actionsEl.appendChild(loadBtn);
    actionsEl.appendChild(deleteBtn);
    actionsEl.appendChild(deleteConfirmDiv);
    item.appendChild(actionsEl);

    return item;
  }

  // =========================================
  // Button State
  // =========================================

  private updateSaveButtonState(): void {
    const hasFilters = this.state.filters.get().length > 0;
    const hasName = this.nameInput.value.trim().length > 0;
    this.saveBtn.disabled = !hasFilters || !hasName;
  }

  private updateExportButtonState(): void {
    this.exportBtn.disabled = this.presetManager.getPresets().length === 0;
  }

  // =========================================
  // Public API
  // =========================================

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

    if (this.unsubPresets) {
      this.unsubPresets();
      this.unsubPresets = null;
    }
    if (this.unsubFilters) {
      this.unsubFilters();
      this.unsubFilters = null;
    }

    if (this.element.parentNode) {
      this.element.parentNode.removeChild(this.element);
    }
  }
}
