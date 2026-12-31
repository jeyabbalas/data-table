/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { defaultStrings } from '@/core/Strings';
import { FilterPresetPanel, type FilterPresetPanelOptions } from '@/filters/FilterPresetPanel';
import { FilterPresetManager } from '@/filters/FilterPresets';
import { createTableState } from '@/core/State';
import type { TableState } from '@/core/State';
import type { StateActions } from '@/core/Actions';
import type { Filter } from '@/filters/FilterTypes';

// --- Helpers ---

function createMockActions(): StateActions {
  return {
    loadFilterPreset: vi.fn(),
  } as unknown as StateActions;
}

function rangeFilter(column = 'price'): Filter {
  return { type: 'range', column, min: 0, max: 100 };
}

describe('FilterPresetPanel', () => {
  let state: TableState;
  let actions: StateActions;
  let manager: FilterPresetManager;
  let panel: FilterPresetPanel;
  let anchor: HTMLElement;

  beforeEach(() => {
    state = createTableState();
    actions = createMockActions();
    manager = new FilterPresetManager();
    panel = new FilterPresetPanel(manager, state, actions);

    anchor = document.createElement('button');
    anchor.getBoundingClientRect = () => ({
      top: 100,
      left: 50,
      bottom: 130,
      right: 150,
      width: 100,
      height: 30,
      x: 50,
      y: 100,
      toJSON: () => {},
    });

    // Panel needs a parent for positioning
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      bottom: 600,
      right: 800,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    container.appendChild(panel.getElement());
    document.body.appendChild(container);
  });

  afterEach(() => {
    panel.destroy();
    document.body.innerHTML = '';
  });

  // ==========================================
  // Open / Close / Toggle
  // ==========================================

  describe('open/close/toggle', () => {
    it('opens and shows the panel', () => {
      panel.toggle(anchor);
      expect(panel.getIsOpen()).toBe(true);
      expect(panel.getElement().style.display).not.toBe('none');
    });

    it('is a dialog named by its title', () => {
      panel.toggle(anchor);
      const el = panel.getElement();
      expect(el.getAttribute('role')).toBe('dialog');
      const title = document.getElementById(el.getAttribute('aria-labelledby')!);
      expect(title).toBe(el.querySelector('.dt-filter-preset-title'));
      expect(title!.textContent).toBe('Filter Presets');
    });

    it('gives each panel a title id of its own', () => {
      const other = new FilterPresetPanel(manager, state, actions);
      const ids = [panel, other].map(
        (p) => p.getElement().querySelector('.dt-filter-preset-title')!.id,
      );
      expect(ids[0]).toMatch(/^dt-t\d+-[0-9a-f]{4}-filter-preset-title$/);
      expect(ids[1]).toMatch(/-filter-preset-title$/);
      expect(ids[1]).not.toBe(ids[0]);
      other.destroy();
    });

    it('mints its title id from the table instance id it is given', () => {
      const named = new FilterPresetPanel(manager, state, actions, { instanceId: 't7-ab12' });
      document.body.appendChild(named.getElement());
      named.open(anchor);
      expect(named.getElement().getAttribute('aria-labelledby')).toBe(
        'dt-t7-ab12-filter-preset-title',
      );
      named.destroy();
    });

    it('closes the panel', () => {
      panel.toggle(anchor);
      panel.close();
      expect(panel.getIsOpen()).toBe(false);
      expect(panel.getElement().style.display).toBe('none');
    });

    it('toggles between open and closed', () => {
      panel.toggle(anchor);
      expect(panel.getIsOpen()).toBe(true);
      panel.toggle(anchor);
      expect(panel.getIsOpen()).toBe(false);
    });

    it('closes on Escape key', async () => {
      panel.toggle(anchor);
      // Close handlers are registered inside requestAnimationFrame
      await new Promise((resolve) => requestAnimationFrame(resolve));
      // ModalHost scopes the keydown listener to the panel element.
      panel
        .getElement()
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(panel.getIsOpen()).toBe(false);
    });
  });

  // ==========================================
  // Save
  // ==========================================

  describe('save', () => {
    it('save button is disabled when no filters', () => {
      panel.toggle(anchor);
      const nameInput = panel.getElement().querySelector('input[type="text"]') as HTMLInputElement;
      nameInput.value = 'Test';
      nameInput.dispatchEvent(new Event('input'));

      const saveBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-save-btn"]') as HTMLButtonElement;
      expect(saveBtn?.disabled).toBe(true);
    });

    it('save button is disabled when no name', () => {
      state.filters.set([rangeFilter()]);
      panel.toggle(anchor);

      const saveBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-save-btn"]') as HTMLButtonElement;
      expect(saveBtn?.disabled).toBe(true);
    });

    it('save button is enabled when both name and filters present', () => {
      state.filters.set([rangeFilter()]);
      panel.toggle(anchor);

      const nameInput = panel.getElement().querySelector('input[type="text"]') as HTMLInputElement;
      nameInput.value = 'Test';
      nameInput.dispatchEvent(new Event('input'));

      const saveBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-save-btn"]') as HTMLButtonElement;
      expect(saveBtn?.disabled).toBe(false);
    });

    it('creates preset and clears inputs', () => {
      state.filters.set([rangeFilter()]);
      panel.toggle(anchor);

      const nameInput = panel.getElement().querySelector('input[type="text"]') as HTMLInputElement;
      nameInput.value = 'My Preset';
      nameInput.dispatchEvent(new Event('input'));

      const saveBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-save-btn"]') as HTMLButtonElement;
      saveBtn?.click();

      expect(manager.getPresets()).toHaveLength(1);
      expect(manager.getPresets()[0].name).toBe('My Preset');
      expect(nameInput.value).toBe('');
    });
  });

  // ==========================================
  // Load
  // ==========================================

  describe('load', () => {
    it('calls presetManager.load and closes panel', () => {
      state.filters.set([rangeFilter()]);
      manager.save('P', [rangeFilter()]);

      panel.toggle(anchor);

      const loadBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-action-btn--load"]') as HTMLButtonElement;
      loadBtn?.click();

      expect(actions.loadFilterPreset).toHaveBeenCalled();
      expect(panel.getIsOpen()).toBe(false);
    });
  });

  // ==========================================
  // Delete with confirmation
  // ==========================================

  describe('delete', () => {
    it('shows confirmation on Delete click', () => {
      manager.save('P', [rangeFilter()]);
      panel.toggle(anchor);

      const deleteBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-action-btn--delete"]') as HTMLButtonElement;
      deleteBtn?.click();

      const confirmDiv = panel
        .getElement()
        .querySelector('[class$="filter-preset-delete-confirm"]') as HTMLElement;
      expect(confirmDiv?.style.display).toBe('flex');
      expect(deleteBtn?.style.display).toBe('none');
    });

    it('Yes button confirms deletion', () => {
      manager.save('P', [rangeFilter()]);
      panel.toggle(anchor);

      // Click Delete, then Yes
      const deleteBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-action-btn--delete"]') as HTMLButtonElement;
      deleteBtn?.click();

      // The Yes button is the second .dt-filter-preset-action-btn--delete in the confirm div
      const confirmDiv = panel
        .getElement()
        .querySelector('[class$="filter-preset-delete-confirm"]') as HTMLElement;
      const yesBtn = confirmDiv?.querySelectorAll('button')[0] as HTMLButtonElement;
      yesBtn?.click();

      expect(manager.getPresets()).toHaveLength(0);
    });

    it('No button cancels deletion', () => {
      manager.save('P', [rangeFilter()]);
      panel.toggle(anchor);

      const deleteBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-action-btn--delete"]') as HTMLButtonElement;
      deleteBtn?.click();

      const confirmDiv = panel
        .getElement()
        .querySelector('[class$="filter-preset-delete-confirm"]') as HTMLElement;
      const noBtn = confirmDiv?.querySelectorAll('button')[1] as HTMLButtonElement;
      noBtn?.click();

      expect(manager.getPresets()).toHaveLength(1);
      expect(confirmDiv?.style.display).toBe('none');
      expect(deleteBtn?.style.display).toBe('');
    });

    // Each step hides the button it was taken on, which would drop focus out
    // of the panel, and with it the focus trap and Escape.
    it('keeps focus in the panel through the confirmation', async () => {
      manager.save('P', [rangeFilter()]);
      panel.toggle(anchor);
      // The panel takes focus a frame after it opens.
      await new Promise((r) => requestAnimationFrame(r));

      const deleteBtn = panel
        .getElement()
        .querySelector('[class$="filter-preset-action-btn--delete"]') as HTMLButtonElement;
      const confirmDiv = panel
        .getElement()
        .querySelector('[class$="filter-preset-delete-confirm"]') as HTMLElement;
      const noBtn = confirmDiv.querySelectorAll('button')[1] as HTMLButtonElement;

      deleteBtn.focus();
      deleteBtn.click();
      expect(document.activeElement).toBe(noBtn);

      noBtn.click();
      expect(document.activeElement).toBe(deleteBtn);
    });

    // Deleting rebuilds the list, and the focused Yes button with it; the
    // panel stays open, and focus left on the page would put it out of reach
    // of Escape.
    it('keeps focus in the panel after a preset is deleted', async () => {
      for (const name of ['P1', 'P2', 'P3']) manager.save(name, [rangeFilter()]);
      panel.toggle(anchor);
      await new Promise((r) => requestAnimationFrame(r));
      const el = panel.getElement();
      const deleteOf = (name: string): HTMLButtonElement => {
        const item = Array.from(el.querySelectorAll('.dt-filter-preset-item')).find(
          (i) => i.querySelector('.dt-filter-preset-item-name')?.textContent === name,
        )!;
        return item.querySelector<HTMLButtonElement>(
          '.dt-filter-preset-item-actions > .dt-filter-preset-action-btn--delete',
        )!;
      };
      const confirmDelete = (name: string): void => {
        const deleteBtn = deleteOf(name);
        deleteBtn.click();
        const yesBtn = deleteBtn.parentElement!.querySelector<HTMLButtonElement>(
          '.dt-filter-preset-delete-confirm button',
        )!;
        yesBtn.focus();
        yesBtn.click();
      };

      // The next preset takes the deleted one's place.
      confirmDelete('P2');
      expect(document.activeElement).toBe(deleteOf('P3'));
      // The last one: the one before it.
      confirmDelete('P3');
      expect(document.activeElement).toBe(deleteOf('P1'));
      // The only one: the name field.
      confirmDelete('P1');
      expect(document.activeElement).toBe(el.querySelector('.dt-filter-input'));
      expect(panel.getIsOpen()).toBe(true);
    });
  });

  // ==========================================
  // Export
  // ==========================================

  describe('export', () => {
    it('export button is disabled when no presets', () => {
      panel.toggle(anchor);
      const exportBtn = panel
        .getElement()
        .querySelectorAll('[class$="filter-preset-io-btn"]')[0] as HTMLButtonElement;
      expect(exportBtn?.disabled).toBe(true);
    });

    it('export button is enabled when presets exist', () => {
      manager.save('P', [rangeFilter()]);
      panel.toggle(anchor);
      const exportBtn = panel
        .getElement()
        .querySelectorAll('[class$="filter-preset-io-btn"]')[0] as HTMLButtonElement;
      expect(exportBtn?.disabled).toBe(false);
    });
  });

  // ==========================================
  // Saving: a name that is taken, and words being composed
  // ==========================================

  describe('saving', () => {
    const query = <T extends HTMLElement>(selector: string): T =>
      panel.getElement().querySelector<T>(selector)!;
    const status = () => query('.dt-filter-preset-import-status');
    const saveButton = () => query<HTMLButtonElement>('.dt-filter-preset-save-btn');
    const inputs = () => [
      ...panel
        .getElement()
        .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
          '.dt-filter-preset-save-section :is(input, textarea)',
        ),
    ];

    function type(name: string, description = ''): void {
      inputs()[0]!.value = name;
      inputs()[1]!.value = description;
      inputs()[0]!.dispatchEvent(new Event('input'));
    }

    const enter = (init: KeyboardEventInit = {}): void => {
      inputs()[0]!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }),
      );
    };

    beforeEach(() => {
      state.filters.set([rangeFilter()]);
      panel.open(anchor);
    });

    it('says that the name is taken, and keeps what was typed', () => {
      manager.save('Cheap', [rangeFilter()]);
      type('Cheap', 'under 100');
      saveButton().click();

      expect(status().textContent).toBe('A preset named "Cheap" already exists');
      expect(status().className).toContain('--warning');
      expect(manager.getPresets()).toHaveLength(1);
      expect(inputs().map((input) => input.value)).toEqual(['Cheap', 'under 100']);

      // Under another name it saves.
      type('Cheaper', 'under 100');
      saveButton().click();
      expect(manager.getPresets().map((preset) => preset.name)).toEqual(['Cheap', 'Cheaper']);
      expect(status().textContent).toBe('');
      expect(inputs().map((input) => input.value)).toEqual(['', '']);
    });

    it('says why, in the words of the error, when the manager refuses otherwise', () => {
      vi.spyOn(manager, 'save').mockImplementation(() => {
        throw new Error('Presets are read-only here');
      });
      type('Cheap');
      enter();
      expect(status().textContent).toBe('Presets are read-only here');
      expect(inputs()[0]!.value).toBe('Cheap');
    });

    it('saves on Enter, but not on the one that accepts a composed word', () => {
      type('売上');
      enter({ isComposing: true });
      // Safari's, which comes after the composition has ended.
      enter({ keyCode: 229 });
      expect(manager.getPresets()).toEqual([]);
      expect(inputs()[0]!.value).toBe('売上');

      enter({ keyCode: 13 });
      expect(manager.getPresets().map((preset) => preset.name)).toEqual(['売上']);
    });
  });

  // ==========================================
  // Import, and what the panel says of it
  // ==========================================

  describe('import', () => {
    const SQL_FILTER = { type: 'raw-sql', column: '__raw_sql_a__', id: 'a', sql: 'x > 1' };

    function open(options?: FilterPresetPanelOptions): HTMLElement {
      if (options) {
        const parent = panel.getElement().parentElement!;
        panel.destroy();
        panel = new FilterPresetPanel(manager, state, actions, options);
        parent.appendChild(panel.getElement());
      }
      panel.open(anchor);
      return panel.getElement();
    }

    function status(): HTMLElement {
      return panel.getElement().querySelector<HTMLElement>('.dt-filter-preset-import-status')!;
    }

    /** Pick a preset file in the panel's file input, and wait until it is read. */
    async function pick(...presets: { name: string; filters: unknown[] }[]): Promise<void> {
      const input = panel.getElement().querySelector<HTMLInputElement>('input[type="file"]')!;
      const text = JSON.stringify({ version: 1, presets });
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: [new File([text], 'presets.json')],
      });
      const read = vi.spyOn(manager, 'importFromJSON');
      input.dispatchEvent(new Event('change'));
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      read.mockRestore();
    }

    afterEach(() => vi.useRealTimers());

    it('says that a preset holds an SQL expression, which the app does not allow', async () => {
      open();
      await pick({ name: 'Active customers', filters: [SQL_FILTER] });

      expect(manager.getPresets()).toEqual([]);
      expect(status().textContent).toBe(defaultStrings.presets.importRawSQLRefused(1));
      expect(status().textContent).toMatch(/SQL expression.*does not allow/);
      expect(status().className).toContain('--warning');
    });

    it('says what became of the other presets of the file above it', async () => {
      open();
      const refusal = defaultStrings.presets.importRawSQLRefused(2);
      const sql = [
        { name: 'S1', filters: [SQL_FILTER] },
        { name: 'S2', filters: [SQL_FILTER] },
      ];
      await pick(...sql, { name: 'A', filters: [rangeFilter()] });
      expect(status().textContent).toBe(`Imported 1 preset(s)\n${refusal}`);

      // `A` is there now, which is an error of its own.
      await pick(...sql, { name: 'A', filters: [rangeFilter()] });
      expect(status().textContent).toBe(`Imported 0, 1 error(s)\n${refusal}`);
    });

    it('keeps saying it until the next import or until it closes', async () => {
      open();
      // A status with a timer first: it must not take the refusal away.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await pick({ name: 'A', filters: [rangeFilter()] });
      expect(status().textContent).toBe('Imported 1 preset(s)');
      vi.advanceTimersByTime(3000);
      await pick({ name: 'S', filters: [SQL_FILTER] });
      vi.advanceTimersByTime(60_000);
      expect(status().textContent).toBe(defaultStrings.presets.importRawSQLRefused(1));

      await pick({ name: 'B', filters: [rangeFilter()] });
      expect(status().textContent).toBe('Imported 1 preset(s)');
      vi.advanceTimersByTime(4000);
      expect(status().textContent).toBe('');

      await pick({ name: 'S', filters: [SQL_FILTER] });
      panel.close();
      panel.open(anchor);
      expect(status().textContent).toBe('');
    });

    it('is a live region, there before it has a text', () => {
      open();
      expect(status().getAttribute('role')).toBe('status');
      expect(status().textContent).toBe('');
    });

    it('imports it with allowRawSQL, and says in the list that it holds SQL', async () => {
      open({ allowRawSQL: true });
      await pick(
        { name: 'With', filters: [rangeFilter(), SQL_FILTER, { ...SQL_FILTER, sql: 'y < 2' }] },
        { name: 'Without', filters: [rangeFilter()] },
      );

      expect(status().textContent).toBe('Imported 2 preset(s)');
      const [withSQL, without] = panel.getElement().querySelectorAll('.dt-filter-preset-item');
      const note = withSQL!.querySelector<HTMLElement>('.dt-filter-preset-item-sql')!;
      expect(note.textContent).toBe(defaultStrings.presets.holdsRawSQL);
      expect(note.title).toBe('x > 1\ny < 2');
      expect(without!.querySelector('.dt-filter-preset-item-sql')).toBeNull();
    });

    it("counts errors as before for a manager with an import of the app's own", async () => {
      open();
      manager.importFromJSON = () => ({ imported: 0, errors: ['Holds SQL'] });
      await pick({ name: 'S', filters: [SQL_FILTER] });
      expect(status().textContent).toBe('Imported 0, 1 error(s)');
    });
  });

  // ==========================================
  // Reactive updates
  // ==========================================

  describe('reactive updates', () => {
    it('re-renders list when presets change', () => {
      panel.toggle(anchor);
      // Initially empty
      const emptyMsg = panel.getElement().querySelector('[class$="filter-preset-empty"]');
      expect(emptyMsg?.textContent).toContain('No saved presets');

      // Save a preset — list should update reactively
      manager.save('P1', [rangeFilter()]);

      const items = panel.getElement().querySelectorAll('[class$="filter-preset-item"]');
      expect(items).toHaveLength(1);
    });
  });

  // ==========================================
  // Destroy
  // ==========================================

  describe('destroy', () => {
    it('unsubscribes from signals', () => {
      panel.destroy();
      // Should not throw when presets change after destroy
      expect(() => manager.save('P', [rangeFilter()])).not.toThrow();
    });

    it('removes element from DOM', () => {
      const parent = panel.getElement().parentNode;
      panel.destroy();
      expect(parent?.contains(panel.getElement())).toBe(false);
    });
  });
});
