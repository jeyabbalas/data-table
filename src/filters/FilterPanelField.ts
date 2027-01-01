/**
 * FilterPanelField - Per-column filter control row
 *
 * Renders type-specific filter controls for a single column.
 * Supports numeric, string, boolean, date, timestamp, time, uuid, and interval types.
 * Includes a null toggle (any / is null / is not null) for all types.
 * Filters are applied explicitly via an "Apply" button or Enter key.
 * Boolean checkboxes and null radio apply immediately (single-click toggles).
 */

import type { StateActions } from '../core/Actions';
import { isCompositionKey } from '../core/composition';
import { isTimestampWithTimeZone, isTimeWithTimeZone } from '../core/duckdbType';
import type { TableState } from '../core/State';
import { type Strings, defaultStrings } from '../core/Strings';
import type { ColumnSchema } from '../core/types';
import { outlinedColumnType } from '../nested/typeOutline';
import { CHIP_VALUE_MAX_LENGTH, formatFilter, shortenText } from './FilterChip';
import type { Filter, PatternFilter } from './FilterTypes';
import { readTypedNumber } from './typedNumbers';

/**
 * Options for FilterPanelField
 */
export interface FilterPanelFieldOptions {
  /** CSS class prefix (default: 'dt') */
  classPrefix?: string;
  /** Resolved i18n strings. Defaults to English. */
  messages?: Strings;
}

/**
 * What the controls say: a filter, `null` when they are empty, or
 * `'incomplete'` when something in them is left out or is none of the
 * column's values.
 */
type ControlsFilter = Filter | null | 'incomplete';

/** How much of DuckDB's reason for refusing a regex the browser's bubble shows. */
const REASON_MAX_LENGTH = 120;

/** Whether a range's bound is an open end, `±Infinity`. */
function isOpen(bound: unknown): boolean {
  return typeof bound === 'number' && !Number.isFinite(bound);
}

/** Put `text` in `input`. False when it is none the input takes, which leaves it empty. */
function fill(input: HTMLInputElement, text: string): boolean {
  input.value = text;
  return input.value !== '';
}

/**
 * FilterPanelField renders filter controls for a single column.
 */
export class FilterPanelField {
  private element: HTMLElement;
  private controlsContainer: HTMLElement;
  private nullGroup: HTMLElement;
  /** The words of a filter the controls cannot say; hidden otherwise. */
  private filterNote: HTMLElement;
  private destroyed = false;
  private readonly prefix: string;
  private readonly messages: Strings;
  private applyDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  // Flag to prevent re-entrant sync when we apply our own filters.
  // This is safe because Signal.notify() is synchronous: the subscriber in
  // FilterPanel sees isSelfUpdate === true during the addFilter() call.
  // The queueMicrotask reset runs after all synchronous subscriber callbacks.
  isSelfUpdate = false;

  /**
   * The filter the controls last showed or applied, `null` for none, and what
   * they held then. While both hold, applying the controls changes nothing.
   */
  private shown: { filter: Filter | null; controls: string } = { filter: null, controls: '' };

  constructor(
    private column: ColumnSchema,
    private state: TableState,
    private actions: StateActions,
    options: FilterPanelFieldOptions = {},
  ) {
    this.prefix = options.classPrefix ?? 'dt';
    this.messages = options.messages ?? defaultStrings;
    this.element = this.createElement();
    this.controlsContainer = this.element.querySelector(`.${this.prefix}-filter-field-controls`)!;
    this.nullGroup = this.element.querySelector(`.${this.prefix}-filter-field-null`)!;
    this.filterNote = this.element.querySelector(`.${this.prefix}-filter-field-note`)!;

    this.createControls();
    this.syncFromState();
  }

  // =========================================
  // DOM Creation
  // =========================================

  private createElement(): HTMLElement {
    const el = document.createElement('div');
    el.className = `${this.prefix}-filter-field`;
    el.setAttribute('data-column', this.column.name);
    const id = Math.random().toString(36).slice(2, 8);

    const note = document.createElement('div');
    note.className = `${this.prefix}-filter-field-note`;
    note.id = `${this.prefix}-filter-note-${id}`;
    note.hidden = true;
    el.appendChild(note);

    // Controls container (type-specific inputs go here)
    const controls = document.createElement('div');
    controls.className = `${this.prefix}-filter-field-controls`;
    el.appendChild(controls);

    // Apply button (for non-boolean types; boolean uses immediate checkboxes)
    if (this.column.type !== 'boolean') {
      const applyBtn = document.createElement('button');
      applyBtn.className = `${this.prefix}-filter-field-apply`;
      applyBtn.type = 'button';
      applyBtn.textContent = this.messages.filters.applyButton;
      applyBtn.addEventListener('click', () => this.applyFilter());
      el.appendChild(applyBtn);
    }

    // Null toggle radio group
    const nullGroup = document.createElement('div');
    nullGroup.className = `${this.prefix}-filter-field-null`;
    nullGroup.setAttribute('role', 'radiogroup');
    nullGroup.setAttribute(
      'aria-label',
      this.messages.filters.ariaLabels.nullFilter(this.column.name),
    );

    const radioName = `null-${this.column.name}-${id}`;
    const nullOptions: { value: string; label: string }[] = [
      { value: 'any', label: this.messages.filters.nullToggle.any },
      { value: 'null', label: this.messages.filters.nullToggle.isNull },
      { value: 'not-null', label: this.messages.filters.nullToggle.isNotNull },
    ];

    for (const opt of nullOptions) {
      const label = document.createElement('label');
      label.className = `${this.prefix}-filter-null-option`;

      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = radioName;
      radio.value = opt.value;
      if (opt.value === 'any') radio.checked = true;

      radio.addEventListener('change', () => {
        if (radio.checked) {
          if (this.applyDebounceTimer) clearTimeout(this.applyDebounceTimer);
          this.applyDebounceTimer = setTimeout(() => this.applyFilter(), 150);
        }
      });

      label.appendChild(radio);
      label.appendChild(document.createTextNode(opt.label));
      nullGroup.appendChild(label);
    }

    el.appendChild(nullGroup);

    return el;
  }

  // =========================================
  // Type-Specific Controls
  // =========================================

  private createControls(): void {
    const type = this.column.type;

    if (type === 'integer' || type === 'float' || type === 'decimal') {
      this.createNumericControls();
    } else if (type === 'string' || type === 'nested') {
      // A nested value is matched by its text, as the grid shows it.
      this.createStringControls();
    } else if (type === 'boolean') {
      this.createBooleanControls();
    } else if (type === 'date') {
      this.createDateControls('date');
    } else if (type === 'timestamp') {
      this.createDateControls('datetime-local');
    } else if (type === 'time') {
      this.createTimeControls();
    } else if (type === 'uuid') {
      this.createUuidControls();
    } else if (type === 'interval') {
      this.createIntervalControls();
    }
  }

  /**
   * Make Enter in an input apply the filter, and typing in it take away what
   * the last Apply said of it.
   */
  private wireInput(input: HTMLInputElement): void {
    input.addEventListener('input', () => this.acceptInput(input));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !isCompositionKey(e)) {
        e.preventDefault();
        this.applyFilter();
      }
    });
  }

  private createNumericControls(): void {
    const c = this.controlsContainer;
    const ops = this.messages.filters.numericOperators;
    const ph = this.messages.filters.placeholders;
    const aria = this.messages.filters.ariaLabels;

    const select = document.createElement('select');
    select.className = `${this.prefix}-filter-select`;
    select.setAttribute('aria-label', aria.filterMode(this.column.name));
    const addOption = (value: string, label: string) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      select.appendChild(opt);
    };
    addOption('between', ops.between);
    addOption('eq', ops.equals);
    addOption('neq', ops.notEquals);
    addOption('gt', ops.greaterThan);
    addOption('gte', ops.greaterThanOrEqual);
    addOption('lt', ops.lessThan);
    addOption('lte', ops.lessThanOrEqual);

    const input1 = document.createElement('input');
    input1.type = 'number';
    input1.className = `${this.prefix}-filter-input`;
    input1.placeholder = ph.min;
    input1.setAttribute('step', 'any');
    input1.setAttribute('aria-label', aria.minValue(this.column.name));

    const input2 = document.createElement('input');
    input2.type = 'number';
    input2.className = `${this.prefix}-filter-input`;
    input2.placeholder = ph.max;
    input2.setAttribute('step', 'any');
    input2.setAttribute('aria-label', aria.maxValue(this.column.name));

    c.appendChild(select);
    c.appendChild(input1);
    c.appendChild(input2);

    // Toggle second input visibility based on mode
    const updateLayout = () => {
      input2.style.display = select.value === 'between' ? '' : 'none';
      input1.placeholder = select.value === 'between' ? ph.min : ph.value;
    };
    updateLayout();

    select.addEventListener('change', () => updateLayout());
    this.wireInput(input1);
    this.wireInput(input2);
  }

  private createStringControls(): void {
    const c = this.controlsContainer;
    const modes = this.messages.filters.stringModes;
    const aria = this.messages.filters.ariaLabels;

    const select = document.createElement('select');
    select.className = `${this.prefix}-filter-select`;
    select.setAttribute('aria-label', aria.filterMode(this.column.name));
    const addOption = (value: string, label: string) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      select.appendChild(opt);
    };
    addOption('contains', modes.contains);
    addOption('starts', modes.startsWith);
    addOption('ends', modes.endsWith);
    addOption('regex', modes.regex);
    addOption('exact', modes.exact);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = `${this.prefix}-filter-input`;
    input.placeholder = this.messages.filters.placeholders.stringFilter;
    input.setAttribute('aria-label', aria.filterValue(this.column.name));

    c.appendChild(select);
    c.appendChild(input);

    this.wireInput(input);
  }

  private createBooleanControls(): void {
    const c = this.controlsContainer;

    // Hide the null toggle for boolean columns — the checkboxes handle null
    this.nullGroup.style.display = 'none';

    const group = document.createElement('div');
    group.className = `${this.prefix}-filter-bool-group`;

    const options: { value: string; label: string }[] = [
      { value: 'true', label: this.messages.filters.booleanOptions.true },
      { value: 'false', label: this.messages.filters.booleanOptions.false },
      { value: 'null', label: this.messages.filters.booleanOptions.null },
    ];

    for (const opt of options) {
      const label = document.createElement('label');
      label.className = `${this.prefix}-filter-bool-option`;

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = opt.value;
      checkbox.checked = true; // All checked by default (no filter)

      // Boolean checkboxes apply immediately (debounced to coalesce rapid toggles)
      checkbox.addEventListener('change', () => {
        if (this.applyDebounceTimer) clearTimeout(this.applyDebounceTimer);
        this.applyDebounceTimer = setTimeout(() => this.applyFilter(), 150);
      });

      label.appendChild(checkbox);
      label.appendChild(document.createTextNode(opt.label));
      group.appendChild(label);
    }

    c.appendChild(group);
  }

  private createDateControls(inputType: 'date' | 'datetime-local'): void {
    const c = this.controlsContainer;
    const ops = this.messages.filters.dateOperators;
    const aria = this.messages.filters.ariaLabels;

    const select = document.createElement('select');
    select.className = `${this.prefix}-filter-select`;
    select.setAttribute('aria-label', aria.dateFilterMode(this.column.name));
    const addOption = (value: string, label: string) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      select.appendChild(opt);
    };
    addOption('between', ops.between);
    addOption('eq', ops.equals);
    addOption('before', ops.before);
    addOption('on-or-before', ops.onOrBefore);
    addOption('after', ops.after);
    addOption('on-or-after', ops.onOrAfter);

    const input1 = document.createElement('input');
    input1.type = inputType;
    input1.className = `${this.prefix}-filter-input`;
    input1.setAttribute('aria-label', aria.startDate(this.column.name));

    const input2 = document.createElement('input');
    input2.type = inputType;
    input2.className = `${this.prefix}-filter-input`;
    input2.setAttribute('aria-label', aria.endDate(this.column.name));

    c.appendChild(select);
    c.appendChild(input1);
    c.appendChild(input2);

    const updateLayout = () => {
      input2.style.display = select.value === 'between' ? '' : 'none';
    };
    updateLayout();

    select.addEventListener('change', () => updateLayout());
    this.wireInput(input1);
    this.wireInput(input2);
  }

  private createTimeControls(): void {
    const c = this.controlsContainer;
    const labels = this.messages.filters.labels;
    const aria = this.messages.filters.ariaLabels;

    const label1 = document.createElement('span');
    label1.className = `${this.prefix}-filter-field-label`;
    label1.textContent = labels.from;

    const input1 = document.createElement('input');
    input1.type = 'time';
    input1.className = `${this.prefix}-filter-input`;
    input1.setAttribute('aria-label', aria.fromTime(this.column.name));

    const label2 = document.createElement('span');
    label2.className = `${this.prefix}-filter-field-label`;
    label2.textContent = labels.to;

    const input2 = document.createElement('input');
    input2.type = 'time';
    input2.className = `${this.prefix}-filter-input`;
    input2.setAttribute('aria-label', aria.toTime(this.column.name));

    c.appendChild(label1);
    c.appendChild(input1);
    c.appendChild(label2);
    c.appendChild(input2);
    this.wireInput(input1);
    this.wireInput(input2);
  }

  private createUuidControls(): void {
    const c = this.controlsContainer;
    const modes = this.messages.filters.uuidModes;
    const aria = this.messages.filters.ariaLabels;

    const select = document.createElement('select');
    select.className = `${this.prefix}-filter-select`;
    select.setAttribute('aria-label', aria.uuidFilterMode(this.column.name));
    const addOption = (value: string, label: string) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      select.appendChild(opt);
    };
    addOption('contains', modes.contains);
    addOption('exact', modes.exact);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = `${this.prefix}-filter-input`;
    input.placeholder = this.messages.filters.placeholders.uuidFilter;
    input.setAttribute('aria-label', aria.uuidValue(this.column.name));

    c.appendChild(select);
    c.appendChild(input);

    this.wireInput(input);
  }

  private createIntervalControls(): void {
    const c = this.controlsContainer;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = `${this.prefix}-filter-input`;
    input.placeholder = this.messages.filters.placeholders.intervalFilter;
    input.setAttribute(
      'aria-label',
      this.messages.filters.ariaLabels.intervalFilter(this.column.name),
    );

    c.appendChild(input);

    this.wireInput(input);
  }

  // =========================================
  // Filter Building & Application
  // =========================================

  /**
   * Make the filter the controls say the column's filter. Does nothing while
   * they are as they were when they showed the filter in force: they may not
   * say all of it, as for two values picked on a chart, or not to the end, as
   * for a brush whose upper bound is left out.
   *
   * Empty controls remove the filter. Incomplete ones, such as "between" with
   * one bound or half a date, leave it in force, and the browser says at the
   * box what is wrong.
   */
  applyFilter(): void {
    if (this.destroyed) return;
    if (this.showsFilterInForce() && this.shown.controls === this.controlsState()) return;

    for (const input of this.controlsContainer.querySelectorAll('input')) this.acceptInput(input);

    // Check null toggle first (for non-boolean types)
    const nullValue = this.getNullToggleValue();
    if (nullValue === 'null') {
      this.setFilter({ type: 'null', column: this.column.name });
      return;
    }
    if (nullValue === 'not-null') {
      this.setFilter({ type: 'not-null', column: this.column.name });
      return;
    }

    // Build type-specific filter
    const filter = this.buildTypeFilter();
    if (filter === 'incomplete') return;
    if (filter?.type === 'pattern' && filter.mode === 'regex') {
      void this.applyRegex(filter);
    } else if (filter) {
      this.setFilter(filter);
    } else {
      this.removeFilter();
    }
  }

  /**
   * Apply a regex filter once DuckDB, which runs it, has read its pattern, or
   * say at the box what DuckDB says is wrong with it. An answer that comes
   * after the user changed a control, or after the column's filter or the
   * table changed, is no answer to what is there now, and does nothing. One
   * that comes after the panel closed or went on to another column still
   * applies the filter the user asked for.
   */
  private async applyRegex(filter: PatternFilter): Promise<void> {
    const table = () => this.state.baseTableName.get() ?? this.state.tableName.get();
    const asked = [this.controlsState(), this.filterInForce(), table()];
    const error = await this.actions.regexError(filter.pattern);

    const now = [this.controlsState(), this.filterInForce(), table()];
    if (this.actions.isDestroyed() || asked.some((was, i) => was !== now[i])) return;
    if (error === null) this.setFilter(filter);
    else if (!this.destroyed) {
      this.refuseInput(this.boxes()[0], this.regexMessage(filter.pattern, error));
    }
  }

  /** What to say of `pattern`, which DuckDB refused with `error`. */
  private regexMessage(pattern: string, error: string): string {
    const v = this.messages.filters.validation;
    const reason = /^Invalid Input Error: (.*)/.exec(error)?.[1];
    // Not about the pattern: DuckDB did not get to read it.
    if (reason === undefined) return error;
    // RE2 has none of these. Its words for them, "invalid perl operator: (?=",
    // say less, and "(?<" may also open a named group.
    const isUnsupported =
      /^invalid (?:perl operator: \(\?[=!]|escape sequence: \\[1-9])/.test(reason) ||
      (reason === 'invalid perl operator: (?<' && /\(\?<[=!]/.test(pattern));
    if (isUnsupported) return v.regexUnsupported;
    // Some reasons quote the whole pattern.
    return `${v.regexInvalid}: ${shortenText(reason, REASON_MAX_LENGTH)}`;
  }

  private setFilter(filter: Filter): void {
    this.isSelfUpdate = true;
    this.actions.addFilter(filter);
    this.remember(filter, true);
    queueMicrotask(() => {
      this.isSelfUpdate = false;
    });
  }

  private removeFilter(): void {
    this.isSelfUpdate = true;
    this.actions.removeFilter(this.column.name);
    this.remember(null, true);
    queueMicrotask(() => {
      this.isSelfUpdate = false;
    });
  }

  /**
   * Have the browser say at `input` why it makes no filter: `message`, or in
   * the browser's own words that it is empty or holds half a value.
   */
  private refuseInput(input: HTMLInputElement, message = ''): 'incomplete' {
    input.setCustomValidity(message);
    input.required = !message && !input.validity.badInput;
    input.reportValidity();
    return 'incomplete';
  }

  /** Take back what {@link refuseInput} said of `input`. */
  private acceptInput(input: HTMLInputElement): void {
    input.setCustomValidity('');
    input.required = false;
  }

  /**
   * The texts of `boxes`, `null` when all are empty, or `'incomplete'` when
   * one holds half a value or, unless `mayBeOpen`, is empty.
   */
  private readBoxes(boxes: HTMLInputElement[], mayBeOpen = false): string[] | null | 'incomplete' {
    const isHalf = (box: HTMLInputElement) => box.validity.badInput;
    if (boxes.every((box) => !box.value && !isHalf(box))) return null;
    const wrong = boxes.find((box) => isHalf(box) || (!mayBeOpen && !box.value));
    return wrong ? this.refuseInput(wrong) : boxes.map((box) => box.value);
  }

  private getNullToggleValue(): string {
    const radios = this.nullGroup.querySelectorAll(
      'input[type="radio"]',
    ) as NodeListOf<HTMLInputElement>;
    for (const radio of radios) {
      if (radio.checked) return radio.value;
    }
    return 'any';
  }

  private buildTypeFilter(): ControlsFilter {
    const type = this.column.type;

    if (type === 'integer' || type === 'float' || type === 'decimal') {
      return this.buildNumericFilter();
    } else if (type === 'string' || type === 'nested') {
      return this.buildStringFilter();
    } else if (type === 'boolean') {
      return this.buildBooleanFilter();
    } else if (type === 'date' || type === 'timestamp') {
      return this.buildDateFilter();
    } else if (type === 'time') {
      return this.buildTimeFilter();
    } else if (type === 'uuid') {
      return this.buildUuidFilter();
    } else if (type === 'interval') {
      return this.buildIntervalFilter();
    }
    return null;
  }

  private buildNumericFilter(): ControlsFilter {
    const mode = this.controlsContainer.querySelector('select')!.value;
    const texts = this.readBoxes(this.boxes().slice(0, mode === 'between' ? 2 : 1));
    if (texts === null || texts === 'incomplete') return texts;
    // Digits a number would lose stay text, where the column can hold them.
    const [num1 = 0, num2 = 0] = texts.map((text) =>
      readTypedNumber(text, this.column.originalType),
    );

    const col = this.column.name;

    switch (mode) {
      case 'between': {
        // Allow min > max — DuckDB will correctly return 0 rows
        return { type: 'range', column: col, min: num1, max: num2, maxInclusive: true };
      }
      case 'eq':
        return { type: 'point', column: col, value: num1 };
      case 'neq':
        return { type: 'not-set', column: col, values: [num1], includeNull: true };
      case 'gt':
        return { type: 'range', column: col, min: num1, max: Infinity, minExclusive: true };
      case 'gte':
        return { type: 'range', column: col, min: num1, max: Infinity };
      case 'lt':
        return { type: 'range', column: col, min: -Infinity, max: num1 };
      case 'lte':
        return { type: 'range', column: col, min: -Infinity, max: num1, maxInclusive: true };
      default:
        return null;
    }
  }

  private buildStringFilter(): ControlsFilter {
    const select = this.controlsContainer.querySelector('select') as HTMLSelectElement;
    const input = this.controlsContainer.querySelector('input[type="text"]') as HTMLInputElement;
    const mode = select.value;
    const value = input.value.trim();

    if (!value) return null;

    // Only the length is checked here, to spare DuckDB an expensive pattern:
    // what reads as a regex is for DuckDB to say, in applyRegex().
    if (mode === 'regex' && value.length > 1000) {
      return this.refuseInput(input, this.messages.filters.validation.regexTooLong);
    }

    const col = this.column.name;

    if (mode === 'exact') {
      // A nested value is matched by its DuckDB text, the text the grid
      // shows. Compared as a value, the text would have to read as a list,
      // struct or map (a Conversion Error when it does not), a UNION would
      // find only the member the text reads as, and a VARIANT would fail on
      // values of other types. A JSON value too: compared as JSON, text that
      // is not JSON is a Conversion Error, and JSON that is compares as its
      // text anyway. The pattern modes below already compare text. These are
      // the columns whose header shows a type outline.
      if (outlinedColumnType(this.column) !== null) {
        return { type: 'point', column: col, value, valueType: 'text' };
      }
      return { type: 'point', column: col, value };
    }
    return {
      type: 'pattern',
      column: col,
      pattern: value,
      mode: mode as 'contains' | 'starts' | 'ends' | 'regex',
    };
  }

  private buildBooleanFilter(): Filter | null {
    const checkboxes = this.controlsContainer.querySelectorAll(
      'input[type="checkbox"]',
    ) as NodeListOf<HTMLInputElement>;
    const trueChecked = checkboxes[0]?.checked ?? false;
    const falseChecked = checkboxes[1]?.checked ?? false;
    const nullChecked = checkboxes[2]?.checked ?? false;

    const col = this.column.name;

    // All checked or none checked = no filter
    if (
      (trueChecked && falseChecked && nullChecked) ||
      (!trueChecked && !falseChecked && !nullChecked)
    ) {
      return null;
    }

    // Single selections
    if (trueChecked && !falseChecked && !nullChecked) {
      return { type: 'point', column: col, value: true };
    }
    if (!trueChecked && falseChecked && !nullChecked) {
      return { type: 'point', column: col, value: false };
    }
    if (!trueChecked && !falseChecked && nullChecked) {
      return { type: 'null', column: col };
    }

    // Two of three selected — exclude the unselected
    if (trueChecked && falseChecked && !nullChecked) {
      return { type: 'not-null', column: col };
    }
    if (trueChecked && !falseChecked && nullChecked) {
      // Exclude false, include nulls
      return { type: 'not-set', column: col, values: [false], includeNull: true };
    }
    if (!trueChecked && falseChecked && nullChecked) {
      // Exclude true, include nulls
      return { type: 'not-set', column: col, values: [true], includeNull: true };
    }

    return null;
  }

  /**
   * What a typed time takes after it: `Z` for a TIMESTAMP WITH TIME ZONE
   * column, whose cells show UTC. DuckDB reads a time without a zone in the
   * session's, which `sourceOptions.timezone` sets, and one with a zone only
   * with its seconds.
   */
  private typedZone(): string {
    return isTimestampWithTimeZone(this.column.originalType) ? 'Z' : '';
  }

  private buildDateFilter(): ControlsFilter {
    const mode = this.controlsContainer.querySelector('select')!.value;
    const texts = this.readBoxes(this.boxes().slice(0, mode === 'between' ? 2 : 1));
    if (texts === null || texts === 'incomplete') return texts;
    const zone = this.typedZone();
    const [val1 = '', val2 = ''] = texts.map((text) =>
      zone && text.length === 16 ? `${text}:00${zone}` : text + zone,
    );

    const col = this.column.name;

    switch (mode) {
      case 'between': {
        return { type: 'range', column: col, min: val1, max: val2, maxInclusive: true };
      }
      case 'eq':
        if (this.column.type === 'timestamp') {
          // datetime-local may include seconds in some browsers; truncate to minute
          const base = texts[0]!.slice(0, 16); // YYYY-MM-DDTHH:MM
          return {
            type: 'range',
            column: col,
            min: `${base}:00${zone}`,
            max: `${base}:59.999999${zone}`,
            maxInclusive: true,
          };
        }
        return { type: 'point', column: col, value: val1 };
      case 'before':
        return { type: 'range', column: col, min: -Infinity, max: val1 };
      case 'on-or-before':
        return { type: 'range', column: col, min: -Infinity, max: val1, maxInclusive: true };
      case 'after':
        return { type: 'range', column: col, min: val1, max: Infinity, minExclusive: true };
      case 'on-or-after':
        return { type: 'range', column: col, min: val1, max: Infinity };
      default:
        return null;
    }
  }

  private buildTimeFilter(): ControlsFilter {
    const texts = this.readBoxes(this.boxes(), true);
    if (texts === null || texts === 'incomplete') return texts;
    const [val1 = '', val2 = ''] = texts;

    const col = this.column.name;
    // A TIME WITH TIME ZONE is compared by its time of day as written, as
    // its chart places it; compared as one, `'09:00'` would take the session
    // time zone's offset and rows would compare by instant.
    const timeOfDay = isTimeWithTimeZone(this.column.originalType)
      ? { valueType: 'time' as const }
      : {};

    if (val1 && val2) {
      return { type: 'range', column: col, min: val1, max: val2, maxInclusive: true, ...timeOfDay };
    }
    if (val1 && !val2) {
      return { type: 'range', column: col, min: val1, max: Infinity, ...timeOfDay };
    }
    // !val1 && val2
    return {
      type: 'range',
      column: col,
      min: -Infinity,
      max: val2,
      maxInclusive: true,
      ...timeOfDay,
    };
  }

  private buildUuidFilter(): ControlsFilter {
    const select = this.controlsContainer.querySelector('select') as HTMLSelectElement;
    const input = this.controlsContainer.querySelector('input[type="text"]') as HTMLInputElement;
    const mode = select.value;
    const value = input.value.trim();

    if (!value) return null;

    const col = this.column.name;

    if (mode === 'exact') {
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(value)) {
        return this.refuseInput(input, this.messages.filters.validation.uuidInvalid);
      }
      return { type: 'point', column: col, value };
    }
    return { type: 'pattern', column: col, pattern: value, mode: 'contains' };
  }

  private buildIntervalFilter(): Filter | null {
    const input = this.controlsContainer.querySelector('input[type="text"]') as HTMLInputElement;
    const value = input.value.trim();

    if (!value) return null;

    return { type: 'pattern', column: this.column.name, pattern: value, mode: 'contains' };
  }

  // =========================================
  // State Synchronization
  // =========================================

  /** The column's filter, `null` for none. A column has one at most. */
  private filterInForce(): Filter | null {
    return this.state.filtersByColumn.get().get(this.column.name)?.[0] ?? null;
  }

  /**
   * Whether the filter in force is the one the controls showed or applied
   * last, whatever the user has typed since.
   */
  showsFilterInForce(): boolean {
    return this.shown.filter === this.filterInForce();
  }

  /**
   * Sync control values from current filter state.
   * Called on construction and when filters change externally. What the user
   * has typed and not applied goes.
   */
  syncFromState(): void {
    const filter = this.filterInForce();
    // From blank, so that nothing of an earlier filter stays.
    this.clearControls();
    this.remember(filter, !filter || this.populateFromFilter(filter));
  }

  /**
   * Note `filter` as the one the controls show or applied. Unless they say
   * it, its chip's words stand above them: "in {a, b}", "1 day – 7 days".
   */
  private remember(filter: Filter | null, said: boolean): void {
    this.shown = { filter, controls: this.controlsState() };
    const words = (options: { maxValueLength?: number }) =>
      filter && !said ? formatFilter(filter, this.messages, options).description : '';
    this.filterNote.textContent = words({ maxValueLength: CHIP_VALUE_MAX_LENGTH });
    this.filterNote.title = words({});
    this.filterNote.hidden = said;
    // Read out with the first control.
    const first = this.controlsContainer.querySelector('select, input');
    if (said) first?.removeAttribute('aria-describedby');
    else first?.setAttribute('aria-describedby', this.filterNote.id);
  }

  /** What the controls hold, to tell whether the user changed any. */
  private controlsState(): string {
    const controls = this.element.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      'select, input',
    );
    return JSON.stringify(
      Array.from(controls, (control) =>
        control.type === 'checkbox' || control.type === 'radio'
          ? (control as HTMLInputElement).checked
          : // Half a number or half a date is no value, but is a change.
            [control.value, control.validity.badInput],
      ),
    );
  }

  /**
   * Set the controls, blank before, to what `filter` says. False when they
   * cannot say it, or only a part of it.
   */
  private populateFromFilter(filter: Filter): boolean {
    const type = this.column.type;
    if (type === 'boolean') return this.populateBooleanFromFilter(filter);

    // A point filter on NULL is written IS NULL.
    const isNull = filter.type === 'point' && (filter.value ?? null) === null;
    if (isNull || filter.type === 'null' || filter.type === 'not-null') {
      this.setNullToggle(filter.type === 'not-null' ? 'not-null' : 'null');
      return true;
    }
    if (type === 'integer' || type === 'float' || type === 'decimal') {
      return this.populateNumericFromFilter(filter);
    }
    if (type === 'date' || type === 'timestamp') return this.populateDateFromFilter(filter);
    if (type === 'time') return this.populateTimeFromFilter(filter);
    return this.populateTextFromFilter(filter);
  }

  /**
   * Format a numeric value for display in an input field.
   * Uses scientific notation for extreme values (same thresholds as Cell.ts / StatsFormatters.ts).
   * Uses full-precision toExponential() (no truncation) to preserve exact round-trip fidelity.
   */
  private formatForInput(value: unknown): string {
    if (typeof value === 'number' && Number.isFinite(value) && value !== 0) {
      const abs = Math.abs(value);
      if (abs >= 1e6 || abs < 0.01) {
        return value.toExponential();
      }
    }
    return String(value ?? '');
  }

  private setNullToggle(value: string): void {
    const radios = this.nullGroup.querySelectorAll(
      'input[type="radio"]',
    ) as NodeListOf<HTMLInputElement>;
    for (const radio of radios) {
      radio.checked = radio.value === value;
    }
  }

  /** The two boxes of a numeric, date or time column. */
  private boxes(): [HTMLInputElement, HTMLInputElement] {
    const [input1, input2] = this.controlsContainer.querySelectorAll('input');
    return [input1!, input2!];
  }

  private populateNumericFromFilter(filter: Filter): boolean {
    const [input1, input2] = this.boxes();

    if (filter.type === 'range') {
      const minIsOpen = isOpen(filter.min);
      const maxIsOpen = isOpen(filter.max);
      if (minIsOpen && maxIsOpen) return false;
      if (!minIsOpen && !maxIsOpen) {
        const hasMin = fill(input1, this.formatForInput(filter.min));
        return fill(input2, this.formatForInput(filter.max)) && hasMin;
      }
      if (maxIsOpen) this.setMode(filter.minExclusive ? 'gt' : 'gte');
      else this.setMode(filter.maxInclusive ? 'lte' : 'lt');
      return fill(input1, this.formatForInput(maxIsOpen ? filter.min : filter.max));
    }
    if (filter.type === 'point') {
      this.setMode('eq');
      return fill(input1, this.formatForInput(filter.value));
    }
    if (filter.type === 'not-set' && filter.values.length === 1) {
      this.setMode('neq');
      // The panel's "not equal" keeps the rows with no value.
      return fill(input1, this.formatForInput(filter.values[0])) && filter.includeNull === true;
    }
    return false;
  }

  /** Choose an operator, and lay the boxes out for it. */
  private setMode(mode: string): void {
    const select = this.controlsContainer.querySelector('select')!;
    select.value = mode;
    select.dispatchEvent(new Event('change'));
  }

  /** A text, UUID or interval column: one box, and for the first two a mode. */
  private populateTextFromFilter(filter: Filter): boolean {
    let mode: string;
    let text: string;
    if (filter.type === 'pattern') [mode, text] = [filter.mode, filter.pattern];
    else if (filter.type === 'point') [mode, text] = ['exact', String(filter.value)];
    else return false;

    const select = this.controlsContainer.querySelector('select');
    const input = this.controlsContainer.querySelector('input');
    const modes = select ? Array.from(select.options, (option) => option.value) : ['contains'];
    if (!input || !modes.includes(mode)) return false;
    if (select) select.value = mode;
    // The box holds no line break, and spaces at its ends are not applied.
    return fill(input, text) && input.value.trim() === text;
  }

  private populateBooleanFromFilter(filter: Filter): boolean {
    let named: string[];
    let withNull: boolean;
    if (filter.type === 'null' || filter.type === 'not-null') {
      [named, withNull] = [[], filter.type === 'null'];
    } else if (filter.type === 'point') {
      withNull = (filter.value ?? null) === null;
      named = withNull ? [] : [String(filter.value)];
    } else if (filter.type === 'set' || filter.type === 'not-set') {
      [named, withNull] = [filter.values.map(String), filter.includeNull === true];
    } else {
      return false;
    }
    // By their text: a click on the chart sends 'true' and 'false' as text.
    if (named.some((value) => value !== 'true' && value !== 'false')) return false;

    const excludes = filter.type === 'not-set' || filter.type === 'not-null';
    const ticks = [
      named.includes('true') !== excludes,
      named.includes('false') !== excludes,
      withNull,
    ];
    const checkboxes = this.controlsContainer.querySelectorAll('input');
    ticks.forEach((ticked, i) => (checkboxes[i]!.checked = ticked));
    // With none ticked the panel has no filter, and this one keeps no row.
    return ticks.includes(true);
  }

  private populateDateFromFilter(filter: Filter): boolean {
    const [input1, input2] = this.boxes();

    if (filter.type === 'range') {
      const minIsOpen = isOpen(filter.min);
      const maxIsOpen = isOpen(filter.max);
      if (minIsOpen && maxIsOpen) return false;
      if (!minIsOpen && !maxIsOpen) {
        // What the panel's own "=" makes on a timestamp: the whole minute.
        // Without its zone too, as it was written before 0.12.
        const minute = String(filter.min).slice(0, 16);
        if (
          this.column.type === 'timestamp' &&
          ['', this.typedZone()].some(
            (zone) =>
              filter.min === `${minute}:00${zone}` && filter.max === `${minute}:59.999999${zone}`,
          )
        ) {
          this.setMode('eq');
          return fill(input1, minute);
        }
        const hasMin = this.fillDate(input1, filter.min);
        return this.fillDate(input2, filter.max) && hasMin;
      }
      if (maxIsOpen) this.setMode(filter.minExclusive ? 'after' : 'on-or-after');
      else this.setMode(filter.maxInclusive ? 'on-or-before' : 'before');
      return this.fillDate(input1, maxIsOpen ? filter.min : filter.max);
    }
    if (filter.type === 'point') {
      this.setMode('eq');
      // On a timestamp the panel's "=" is the whole minute, not one instant.
      return this.fillDate(input1, filter.value) && this.column.type === 'date';
    }
    return false;
  }

  /**
   * Put a date filter's bound in `input`, cut to what it takes: the day of a
   * date, all DuckDB reads on a DATE column, or a date and time without its
   * `Z`, to the millisecond. A chart's brush sends
   * `2024-01-05T00:00:00.000Z`, and code may give a `Date`. False when the
   * input does not hold the whole of it.
   */
  private fillDate(input: HTMLInputElement, bound: unknown): boolean {
    const text =
      bound instanceof Date && !Number.isNaN(bound.getTime()) ? bound.toISOString() : String(bound);
    // A year past 9999 has a sign, `+012000-01-01`, which the input refuses.
    const [, day = '', rest = ''] = /^(?:\+0*)?(\d{4,}-\d\d-\d\d)(.*)$/.exec(text) ?? [];
    if (this.column.type === 'date') return fill(input, day);

    const time = /^(?:[T ](\d\d:\d\d(?::\d\d)?)(?:\.(\d+))?Z?)?$/.exec(rest);
    // No day, or a zone other than UTC, in which the time is not the one shown.
    if (!day || !time) return fill(input, '');
    const [, clock = '00:00', fraction = ''] = time;
    const millis = fraction.slice(0, 3);
    const filled = fill(input, `${day}T${clock}${millis && `.${millis}`}`);
    return filled && !/[1-9]/.test(fraction.slice(3));
  }

  private populateTimeFromFilter(filter: Filter): boolean {
    const [input1, input2] = this.boxes();
    if (filter.type !== 'range') return false;

    const minIsOpen = isOpen(filter.min);
    const maxIsOpen = isOpen(filter.max);
    // 24:00:00, the end of a brush to midnight, is no time the box takes.
    const hasMin = minIsOpen || fill(input1, String(filter.min));
    const hasMax = maxIsOpen || fill(input2, String(filter.max));
    return hasMin && hasMax && !(minIsOpen && maxIsOpen);
  }

  // =========================================
  // Control Reset
  // =========================================

  clearControls(): void {
    // Reset all inputs
    const inputs = this.controlsContainer.querySelectorAll('input') as NodeListOf<HTMLInputElement>;
    for (const input of inputs) {
      if (input.type === 'checkbox') {
        input.checked = true; // Boolean: all checked = no filter
      } else {
        input.value = '';
        this.acceptInput(input);
      }
    }

    // The first operator, "between" for a number or a date, with its two boxes.
    const select = this.controlsContainer.querySelector('select');
    if (select) this.setMode(select.options[0]!.value);

    // Reset null toggle to "any"
    this.setNullToggle('any');
  }

  // =========================================
  // Public API
  // =========================================

  /**
   * Clear the filter: reset controls and remove from state.
   */
  clear(): void {
    this.clearControls();
    this.removeFilter();
  }

  /**
   * Highlight this field (scroll into view + flash)
   */
  highlight(): void {
    this.element.classList.add(`${this.prefix}-filter-field--highlighted`);
    setTimeout(() => {
      this.element.classList.remove(`${this.prefix}-filter-field--highlighted`);
    }, 2000);
  }

  /**
   * Get the column name
   */
  getColumnName(): string {
    return this.column.name;
  }

  /**
   * Get the DOM element
   */
  getElement(): HTMLElement {
    return this.element;
  }

  /**
   * Destroy and clean up
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.applyDebounceTimer) {
      clearTimeout(this.applyDebounceTimer);
      this.applyDebounceTimer = null;
    }

    if (this.element.parentNode) {
      this.element.parentNode.removeChild(this.element);
    }
  }
}
