/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FilterPanelField } from '@/filters/FilterPanelField';
import { createTableState } from '@/core/State';
import { StateActions } from '@/core/Actions';
import type { TableState } from '@/core/State';
import type { ColumnSchema, Filter } from '@/core/types';

// Mock WorkerBridge
const mockBridge = {
  query: vi.fn().mockResolvedValue([]),
  initialize: vi.fn().mockResolvedValue(undefined),
  loadData: vi.fn().mockResolvedValue({ schema: [], rowCount: 0 }),
  destroy: vi.fn(),
  clearQueryCache: vi.fn(),
} as any;

// Helper to create a field and attach it to the document
function createField(
  column: ColumnSchema,
  state: TableState,
  actions: StateActions,
): FilterPanelField {
  const field = new FilterPanelField(column, state, actions);
  document.body.appendChild(field.getElement());
  return field;
}

describe('FilterPanelField', () => {
  let state: TableState;
  let actions: StateActions;

  beforeEach(() => {
    state = createTableState();
    actions = new StateActions(state, mockBridge);
    document.body.innerHTML = '';
  });

  // =========================================
  // Numeric Filters
  // =========================================

  describe('numeric filters', () => {
    const intColumn: ColumnSchema = {
      name: 'price',
      type: 'integer',
      nullable: true,
      originalType: 'INTEGER',
    };

    it('should build a range filter for "between" mode', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'between';
      inputs[0].value = '10';
      inputs[1].value = '100';

      field.applyFilter();

      const filters = state.filters.get();
      expect(filters).toHaveLength(1);
      expect(filters[0]).toEqual({
        type: 'range',
        column: 'price',
        min: 10,
        max: 100,
        maxInclusive: true,
      });

      field.destroy();
    });

    it('should build a point filter for "=" mode', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'eq';
      inputs[0].value = '42';

      field.applyFilter();

      const filters = state.filters.get();
      expect(filters).toHaveLength(1);
      expect(filters[0]).toEqual({ type: 'point', column: 'price', value: 42 });

      field.destroy();
    });

    it('should build a not-set filter for "!=" mode', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'neq';
      inputs[0].value = '5';

      field.applyFilter();

      const filters = state.filters.get();
      expect(filters).toHaveLength(1);
      expect(filters[0]).toEqual({
        type: 'not-set',
        column: 'price',
        values: [5],
        includeNull: true,
      });

      field.destroy();
    });

    it('should build range filter for ">" mode', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'gt';
      inputs[0].value = '10';

      field.applyFilter();

      const filters = state.filters.get();
      expect(filters[0]).toEqual({
        type: 'range',
        column: 'price',
        min: 10,
        max: Infinity,
        minExclusive: true,
      });

      field.destroy();
    });

    it('should build range filter for ">=" mode', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'gte';
      inputs[0].value = '10';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'price',
        min: 10,
        max: Infinity,
      });

      field.destroy();
    });

    it('should build range filter for "<" mode', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'lt';
      inputs[0].value = '50';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'price',
        min: -Infinity,
        max: 50,
      });

      field.destroy();
    });

    it('should build range filter for "<=" mode', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'lte';
      inputs[0].value = '50';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'price',
        min: -Infinity,
        max: 50,
        maxInclusive: true,
      });

      field.destroy();
    });

    // As numbers, 1790000000000000350 is 1790000000000000300: another row.
    describe('a number longer than a JavaScript number', () => {
      const ID = '1790000000000000350';
      const NEXT = '1790000000000000351';
      const idColumn: ColumnSchema = {
        name: 'id',
        type: 'integer',
        nullable: true,
        originalType: 'BIGINT',
      };

      /** Types into the panel of `column`, applies, and returns the filter in force. */
      function apply(column: ColumnSchema, mode: string, ...typed: string[]): Filter | undefined {
        const field = createField(column, state, actions);
        const el = field.getElement();
        el.querySelector('select')!.value = mode;
        const inputs = el.querySelectorAll<HTMLInputElement>('input[type="number"]');
        typed.forEach((text, i) => (inputs[i]!.value = text));
        field.applyFilter();
        field.destroy();
        return state.filters.get()[0];
      }

      it.each<[string, string[], Filter]>([
        ['eq', [ID], { type: 'point', column: 'id', value: ID }],
        ['neq', [ID], { type: 'not-set', column: 'id', values: [ID], includeNull: true }],
        ['gt', [ID], { type: 'range', column: 'id', min: ID, max: Infinity, minExclusive: true }],
        ['gte', [ID], { type: 'range', column: 'id', min: ID, max: Infinity }],
        ['lt', [ID], { type: 'range', column: 'id', min: -Infinity, max: ID }],
        ['lte', [ID], { type: 'range', column: 'id', min: -Infinity, max: ID, maxInclusive: true }],
        [
          'between',
          [ID, NEXT],
          { type: 'range', column: 'id', min: ID, max: NEXT, maxInclusive: true },
        ],
        [
          'between',
          ['5', ID],
          { type: 'range', column: 'id', min: 5, max: ID, maxInclusive: true },
        ],
      ])('keeps its digits: %s %j', (mode, typed, expected) => {
        expect(apply(idColumn, mode, ...typed)).toEqual(expected);
      });

      it('stays a number where the column cannot hold it, which would fail every query', () => {
        const small = { ...idColumn, originalType: 'INTEGER' };
        expect(apply(small, 'eq', ID)).toEqual({ type: 'point', column: 'id', value: Number(ID) });
      });

      it('is shown as typed when the panel opens again, and applied unchanged', () => {
        const filter: Filter = {
          type: 'range',
          column: 'id',
          min: ID,
          max: NEXT,
          maxInclusive: true,
        };
        actions.addFilter(filter);
        const field = createField(idColumn, state, actions);
        const inputs = field
          .getElement()
          .querySelectorAll<HTMLInputElement>('input[type="number"]');
        expect([...inputs].map((input) => input.value)).toEqual([ID, NEXT]);
        field.applyFilter();
        expect(state.filters.get()).toEqual([filter]);
        field.destroy();
      });
    });

    it('should not apply filter when input is empty', () => {
      const field = createField(intColumn, state, actions);

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });

    it('should not apply filter when input is NaN', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      inputs[0].value = 'abc';

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });
  });

  // =========================================
  // String Filters
  // =========================================

  describe('nested columns', () => {
    const listColumn: ColumnSchema = {
      name: 'tags',
      type: 'nested',
      nullable: true,
      originalType: 'VARCHAR[]',
    };

    it('get the text controls, matching the text the grid shows', () => {
      const field = createField(listColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      expect(select).not.toBeNull();
      expect(input).not.toBeNull();
      expect(el.querySelector('input[type="number"]')).toBeNull();

      select.value = 'contains';
      input.value = 'red';
      field.applyFilter();
      expect(state.filters.get()[0]).toEqual({
        type: 'pattern',
        column: 'tags',
        pattern: 'red',
        mode: 'contains',
      });
      field.destroy();
    });

    it.each([
      ['VARCHAR[]', '[red, green]'],
      ['INTEGER[3]', '[1, 2, 3]'],
      ['STRUCT(x DOUBLE, y DOUBLE, tier VARCHAR)', "{'x': 1.25, 'y': 0.58, 'tier': bronze}"],
      ['MAP(VARCHAR, INTEGER)', '{k1=1, k2=2}'],
      ['UNION(i INTEGER, s VARCHAR)', '0'],
      ['VARIANT', '42'],
    ])('"exact" on a %s column compares the text', (originalType, text) => {
      // Compared as a value, text that does not read as the column's type is
      // a Conversion Error, a UNION finds only one member, and a VARIANT
      // fails on values of other types.
      const field = createField({ ...listColumn, originalType }, state, actions);
      const el = field.getElement();
      (el.querySelector('select') as HTMLSelectElement).value = 'exact';
      (el.querySelector('input[type="text"]') as HTMLInputElement).value = text;
      field.applyFilter();

      expect(state.filters.get()).toStrictEqual([
        { type: 'point', column: 'tags', value: text, valueType: 'text' },
      ]);
      field.destroy();
    });

    it('shows a text filter as "exact" and applies it again unchanged', () => {
      const field = createField(listColumn, state, actions);
      const filter = {
        type: 'point',
        column: 'tags',
        value: "['it\\'s', NULL]",
        valueType: 'text',
      } as const;
      actions.addFilter(filter);
      field.syncFromState();

      const el = field.getElement();
      expect((el.querySelector('select') as HTMLSelectElement).value).toBe('exact');
      expect((el.querySelector('input[type="text"]') as HTMLInputElement).value).toBe(filter.value);

      field.applyFilter();
      expect(state.filters.get()).toStrictEqual([filter]);
      field.destroy();
    });

    it('"exact" on a JSON column compares the text', () => {
      // Compared as JSON, text that is not JSON is a Conversion Error, which
      // fails every grid query; JSON that is compares as its text anyway.
      const field = createField(
        { name: 'doc', type: 'string', nullable: true, originalType: 'JSON' },
        state,
        actions,
      );
      const el = field.getElement();
      (el.querySelector('select') as HTMLSelectElement).value = 'exact';
      (el.querySelector('input[type="text"]') as HTMLInputElement).value = 'abc';
      field.applyFilter();

      expect(state.filters.get()).toStrictEqual([
        { type: 'point', column: 'doc', value: 'abc', valueType: 'text' },
      ]);
      field.destroy();
    });

    it('keeps a string column\'s "exact" a value comparison', () => {
      const field = createField(
        { name: 'name', type: 'string', nullable: true, originalType: 'VARCHAR' },
        state,
        actions,
      );
      const el = field.getElement();
      (el.querySelector('select') as HTMLSelectElement).value = 'exact';
      (el.querySelector('input[type="text"]') as HTMLInputElement).value = '[red, green]';
      field.applyFilter();

      expect(state.filters.get()).toStrictEqual([
        { type: 'point', column: 'name', value: '[red, green]' },
      ]);
      field.destroy();
    });
  });

  describe('string filters', () => {
    const strColumn: ColumnSchema = {
      name: 'name',
      type: 'string',
      nullable: true,
      originalType: 'VARCHAR',
    };

    it('applies on Enter, but not on the one that accepts a composed word', () => {
      const field = createField(strColumn, state, actions);
      const input = field.getElement().querySelector<HTMLInputElement>('input[type="text"]')!;
      input.value = '東京';
      const enter = (init: KeyboardEventInit) => {
        const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...init });
        input.dispatchEvent(event);
        return event;
      };
      expect(enter({ isComposing: true }).defaultPrevented).toBe(false);
      // Safari's, which comes after the composition has ended.
      expect(enter({ keyCode: 229 }).defaultPrevented).toBe(false);
      expect(state.filters.get()).toEqual([]);

      expect(enter({ keyCode: 13 }).defaultPrevented).toBe(true);
      expect(state.filters.get()).toHaveLength(1);
      field.destroy();
    });

    it('should build pattern filter for "contains" mode', () => {
      const field = createField(strColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'contains';
      input.value = 'hello';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'pattern',
        column: 'name',
        pattern: 'hello',
        mode: 'contains',
      });

      field.destroy();
    });

    it('should build pattern filter for "starts" mode', () => {
      const field = createField(strColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'starts';
      input.value = 'hello';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'pattern',
        column: 'name',
        pattern: 'hello',
        mode: 'starts',
      });

      field.destroy();
    });

    it('should build pattern filter for "ends" mode', () => {
      const field = createField(strColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'ends';
      input.value = 'hello';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'pattern',
        column: 'name',
        pattern: 'hello',
        mode: 'ends',
      });

      field.destroy();
    });

    describe('regex', () => {
      /** Each check DuckDB was asked for, to answer in any order: an error's text, or none. */
      let checks: { sql: string; answer: (error?: string) => Promise<void> }[];

      beforeEach(() => {
        checks = [];
        mockBridge.query.mockImplementation(
          (sql: string) =>
            new Promise((resolve, reject) => {
              const answer = async (error?: string) => {
                if (error === undefined) resolve([{}]);
                else reject(new Error(error));
                await new Promise((done) => setTimeout(done));
              };
              checks.push({ sql, answer });
            }),
        );
        return () => mockBridge.query.mockReset().mockResolvedValue([]);
      });

      function regexField(pattern: string) {
        const field = createField(strColumn, state, actions);
        const select = field.getElement().querySelector('select')!;
        const input = field.getElement().querySelector<HTMLInputElement>('input[type="text"]')!;
        select.value = 'regex';
        input.value = pattern;
        const type = (text: string) => {
          input.value = text;
          input.dispatchEvent(new Event('input'));
        };
        return { field, select, input, type };
      }

      const regex = (pattern: string): Filter => ({
        type: 'pattern',
        column: 'name',
        pattern,
        mode: 'regex',
      });

      it('applies once DuckDB has taken the pattern, which goes to it quoted', async () => {
        const { field, input } = regexField("^(?i)o'brien$");
        field.applyFilter();
        expect(checks.map((check) => check.sql)).toEqual([
          "SELECT regexp_matches('', '^(?i)o''brien$')",
        ]);
        expect(state.filters.get()).toEqual([]);

        await checks[0]!.answer();
        expect(state.filters.get()).toEqual([regex("^(?i)o'brien$")]);
        expect(input.validationMessage).toBe('');
        // The controls show the filter in force: Apply again asks nothing.
        field.applyFilter();
        expect(checks).toHaveLength(1);
        field.destroy();
      });

      it.each([
        ['(abc', 'missing ): (abc', 'Invalid regular expression: missing ): (abc'],
        ['a**', 'bad repetition operator: **', /: bad repetition operator: \*\*$/],
        // A named group in JavaScript's spelling is no lookbehind.
        ['(?<n>a)', 'invalid perl operator: (?<', /: invalid perl operator: \(\?<$/],
        ['a(?=b)', 'invalid perl operator: (?=', /^Lookahead, lookbehind/],
        ['a(?!b)', 'invalid perl operator: (?!', /^Lookahead, lookbehind/],
        ['(?<=a)b', 'invalid perl operator: (?<', /^Lookahead, lookbehind/],
        ['(?<!a)b', 'invalid perl operator: (?<', /^Lookahead, lookbehind/],
        ['(a)\\1', 'invalid escape sequence: \\1', /^Lookahead, lookbehind/],
      ])('says at the box why DuckDB refuses %s', async (pattern, reason, message) => {
        const { field, input } = regexField(pattern);
        field.applyFilter();
        await checks[0]!.answer(`Invalid Input Error: ${reason}`);
        expect(state.filters.get()).toEqual([]);
        expect(input.validationMessage).toEqual(
          typeof message === 'string' ? message : expect.stringMatching(message),
        );
        field.destroy();
      });

      it('cuts a reason that quotes a long pattern', async () => {
        const pattern = `(${'a'.repeat(900)}`;
        const { field, input } = regexField(pattern);
        field.applyFilter();
        await checks[0]!.answer(`Invalid Input Error: missing ): ${pattern}`);
        expect(input.validationMessage).toMatch(
          /^Invalid regular expression: missing \): \(a{50,120}…$/,
        );
        field.destroy();
      });

      it('says what went wrong when DuckDB could not read the pattern at all', async () => {
        const { field, input } = regexField('a');
        field.applyFilter();
        await checks[0]!.answer('Worker is not initialized');
        expect(state.filters.get()).toEqual([]);
        expect(input.validationMessage).toBe('Worker is not initialized');
        field.destroy();
      });

      it('asks nothing for a pattern that is too long', () => {
        const { field, input } = regexField('a'.repeat(1001));
        field.applyFilter();
        expect(checks).toEqual([]);
        expect(input.validationMessage).toMatch(/too long/);
        field.destroy();
      });

      it.each([undefined, 'Invalid Input Error: missing ): (a'])(
        'ignores an answer that comes after the text, the operator or the filter changed (%s)',
        async (error) => {
          for (const change of ['text', 'operator', 'filter', 'table'] as const) {
            checks = [];
            state.filters.set([]);
            const { field, select, input, type } = regexField('(a');
            field.applyFilter();
            const other: Filter = { type: 'point', column: 'name', value: 'x' };
            if (change === 'text') type('(ab');
            else if (change === 'operator') select.value = 'contains';
            else if (change === 'filter') actions.addFilter(other);
            else state.tableName.set('another');

            await checks[0]!.answer(error);
            expect(state.filters.get(), change).toEqual(change === 'filter' ? [other] : []);
            expect(input.validationMessage, change).toBe('');
            field.destroy();
          }
        },
      );

      it('applies the last text when the answers come in the wrong order', async () => {
        const { field, type } = regexField('a');
        field.applyFilter();
        type('ab');
        field.applyFilter();
        await checks[1]!.answer();
        await checks[0]!.answer();
        expect(state.filters.get()).toEqual([regex('ab')]);
        field.destroy();
      });

      it('applies it once for two presses of Enter, as one undo step', async () => {
        const { field } = regexField('a');
        const added = vi.spyOn(actions, 'addFilter');
        field.applyFilter();
        field.applyFilter();
        for (const check of checks) await check.answer();
        expect(added).toHaveBeenCalledOnce();
        field.destroy();
      });

      it('still applies it when the panel went on to another column first', async () => {
        const { field } = regexField('a');
        field.applyFilter();
        field.destroy();
        await checks[0]!.answer();
        expect(state.filters.get()).toEqual([regex('a')]);
      });

      it('does nothing once the table is destroyed', async () => {
        for (const error of [undefined, 'Worker terminated']) {
          checks = [];
          const table = createTableState();
          const own = new StateActions(table, mockBridge);
          const field = createField(strColumn, table, own);
          field.getElement().querySelector('select')!.value = 'regex';
          field.getElement().querySelector<HTMLInputElement>('input[type="text"]')!.value = 'a';
          field.applyFilter();
          field.destroy();
          own.markDestroyed();
          await checks[0]!.answer(error);
          expect(table.filters.get()).toEqual([]);
        }
      });
    });

    it('should build point filter for "exact" mode', () => {
      const field = createField(strColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'exact';
      input.value = 'hello world';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'point',
        column: 'name',
        value: 'hello world',
      });

      field.destroy();
    });

    it('should not apply filter when input is empty', () => {
      const field = createField(strColumn, state, actions);

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });
  });

  // =========================================
  // Boolean Filters
  // =========================================

  describe('boolean filters', () => {
    const boolColumn: ColumnSchema = {
      name: 'active',
      type: 'boolean',
      nullable: true,
      originalType: 'BOOLEAN',
    };

    function getCheckboxes(field: FilterPanelField): HTMLInputElement[] {
      return Array.from(
        field.getElement().querySelectorAll('input[type="checkbox"]'),
      ) as HTMLInputElement[];
    }

    it('should return no filter when all checked (default)', () => {
      const field = createField(boolColumn, state, actions);
      const checkboxes = getCheckboxes(field);

      expect(checkboxes[0].checked).toBe(true); // True
      expect(checkboxes[1].checked).toBe(true); // False
      expect(checkboxes[2].checked).toBe(true); // Null

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });

    it('should build point filter for true-only', () => {
      const field = createField(boolColumn, state, actions);
      const checkboxes = getCheckboxes(field);

      checkboxes[1].checked = false; // Uncheck False
      checkboxes[2].checked = false; // Uncheck Null

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'point',
        column: 'active',
        value: true,
      });

      field.destroy();
    });

    it('should build point filter for false-only', () => {
      const field = createField(boolColumn, state, actions);
      const checkboxes = getCheckboxes(field);

      checkboxes[0].checked = false; // Uncheck True
      checkboxes[2].checked = false; // Uncheck Null

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'point',
        column: 'active',
        value: false,
      });

      field.destroy();
    });

    it('should build null filter for null-only', () => {
      const field = createField(boolColumn, state, actions);
      const checkboxes = getCheckboxes(field);

      checkboxes[0].checked = false; // Uncheck True
      checkboxes[1].checked = false; // Uncheck False

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'null',
        column: 'active',
      });

      field.destroy();
    });

    it('should build not-null filter for true+false (exclude null)', () => {
      const field = createField(boolColumn, state, actions);
      const checkboxes = getCheckboxes(field);

      checkboxes[2].checked = false; // Uncheck Null

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'not-null',
        column: 'active',
      });

      field.destroy();
    });

    it('should build not-set filter for true+null (exclude false)', () => {
      const field = createField(boolColumn, state, actions);
      const checkboxes = getCheckboxes(field);

      checkboxes[1].checked = false; // Uncheck False

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'not-set',
        column: 'active',
        values: [false],
        includeNull: true,
      });

      field.destroy();
    });

    it('should build not-set filter for false+null (exclude true)', () => {
      const field = createField(boolColumn, state, actions);
      const checkboxes = getCheckboxes(field);

      checkboxes[0].checked = false; // Uncheck True

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'not-set',
        column: 'active',
        values: [true],
        includeNull: true,
      });

      field.destroy();
    });

    it('should return no filter when none checked', () => {
      const field = createField(boolColumn, state, actions);
      const checkboxes = getCheckboxes(field);

      checkboxes[0].checked = false;
      checkboxes[1].checked = false;
      checkboxes[2].checked = false;

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });

    it('should hide the null toggle radio group', () => {
      const field = createField(boolColumn, state, actions);
      const nullGroup = field.getElement().querySelector('.dt-filter-field-null') as HTMLElement;

      expect(nullGroup.style.display).toBe('none');

      field.destroy();
    });
  });

  // =========================================
  // Date Filters
  // =========================================

  describe('date filters', () => {
    const dateColumn: ColumnSchema = {
      name: 'created',
      type: 'date',
      nullable: true,
      originalType: 'DATE',
    };

    it('should build range filter for "between" mode', () => {
      const field = createField(dateColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="date"]') as NodeListOf<HTMLInputElement>;
      select.value = 'between';
      inputs[0].value = '2024-01-01';
      inputs[1].value = '2024-12-31';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'created',
        min: '2024-01-01',
        max: '2024-12-31',
        maxInclusive: true,
      });

      field.destroy();
    });

    it('should build point filter for "=" mode', () => {
      const field = createField(dateColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="date"]') as NodeListOf<HTMLInputElement>;
      select.value = 'eq';
      inputs[0].value = '2024-06-15';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'point',
        column: 'created',
        value: '2024-06-15',
      });

      field.destroy();
    });

    it('should build range filter for "before" mode', () => {
      const field = createField(dateColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="date"]') as NodeListOf<HTMLInputElement>;
      select.value = 'before';
      inputs[0].value = '2024-06-15';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'created',
        min: -Infinity,
        max: '2024-06-15',
      });

      field.destroy();
    });

    it('should build range filter for "after" mode', () => {
      const field = createField(dateColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="date"]') as NodeListOf<HTMLInputElement>;
      select.value = 'after';
      inputs[0].value = '2024-06-15';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'created',
        min: '2024-06-15',
        max: Infinity,
        minExclusive: true,
      });

      field.destroy();
    });

    it('should not apply filter when input is empty', () => {
      const field = createField(dateColumn, state, actions);

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });
  });

  // =========================================
  // Timestamp Filters
  // =========================================

  describe('timestamp filters', () => {
    const tsColumn: ColumnSchema = {
      name: 'created_at',
      type: 'timestamp',
      nullable: true,
      originalType: 'TIMESTAMP',
    };

    it('should expand "=" mode to a 1-minute range for timestamp columns', () => {
      const field = createField(tsColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll(
        'input[type="datetime-local"]',
      ) as NodeListOf<HTMLInputElement>;
      select.value = 'eq';
      inputs[0].value = '2024-06-15T10:30';

      field.applyFilter();

      const filters = state.filters.get();
      expect(filters).toHaveLength(1);
      expect(filters[0]).toEqual({
        type: 'range',
        column: 'created_at',
        min: '2024-06-15T10:30:00',
        max: '2024-06-15T10:30:59.999999',
        maxInclusive: true,
      });

      field.destroy();
    });

    it('should use point filter for "=" mode on date (not timestamp) columns', () => {
      const dateCol: ColumnSchema = {
        name: 'birthday',
        type: 'date',
        nullable: true,
        originalType: 'DATE',
      };
      const field = createField(dateCol, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="date"]') as NodeListOf<HTMLInputElement>;
      select.value = 'eq';
      inputs[0].value = '2024-06-15';

      field.applyFilter();

      const filters = state.filters.get();
      expect(filters).toHaveLength(1);
      expect(filters[0]).toEqual({
        type: 'point',
        column: 'birthday',
        value: '2024-06-15',
      });

      field.destroy();
    });
  });

  // =========================================
  // Time Filters
  // =========================================

  describe('time filters', () => {
    const timeColumn: ColumnSchema = {
      name: 'start_time',
      type: 'time',
      nullable: true,
      originalType: 'TIME',
    };

    it('should build range filter with both inputs', () => {
      const field = createField(timeColumn, state, actions);
      const el = field.getElement();

      const inputs = el.querySelectorAll('input[type="time"]') as NodeListOf<HTMLInputElement>;
      inputs[0].value = '09:00';
      inputs[1].value = '17:00';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'start_time',
        min: '09:00',
        max: '17:00',
        maxInclusive: true,
      });

      field.destroy();
    });

    it('should build range filter with from-only', () => {
      const field = createField(timeColumn, state, actions);
      const el = field.getElement();

      const inputs = el.querySelectorAll('input[type="time"]') as NodeListOf<HTMLInputElement>;
      inputs[0].value = '09:00';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'start_time',
        min: '09:00',
        max: Infinity,
      });

      field.destroy();
    });

    it('should build range filter with to-only', () => {
      const field = createField(timeColumn, state, actions);
      const el = field.getElement();

      const inputs = el.querySelectorAll('input[type="time"]') as NodeListOf<HTMLInputElement>;
      inputs[1].value = '17:00';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'range',
        column: 'start_time',
        min: -Infinity,
        max: '17:00',
        maxInclusive: true,
      });

      field.destroy();
    });

    it('should not apply filter when both inputs are empty', () => {
      const field = createField(timeColumn, state, actions);

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });

    // A TIME WITH TIME ZONE compares its time of day as written, as its chart
    // places it; compared as one, '09:00' would take the session's offset.
    it.each([
      ['09:00', '17:00', { min: '09:00', max: '17:00', maxInclusive: true }],
      ['09:00', '', { min: '09:00', max: Infinity }],
      ['', '17:00', { min: -Infinity, max: '17:00', maxInclusive: true }],
    ])(
      'compares a TIME WITH TIME ZONE column by time of day (from %j, to %j)',
      (from, to, bounds) => {
        const tzColumn: ColumnSchema = {
          name: 'pickup',
          type: 'time',
          nullable: true,
          originalType: 'TIME WITH TIME ZONE',
        };
        const field = createField(tzColumn, state, actions);
        const inputs = field
          .getElement()
          .querySelectorAll('input[type="time"]') as NodeListOf<HTMLInputElement>;
        inputs[0].value = from;
        inputs[1].value = to;

        field.applyFilter();

        expect(state.filters.get()).toEqual([
          { type: 'range', column: 'pickup', ...bounds, valueType: 'time' },
        ]);
        field.destroy();
      },
    );

    it('leaves a TIME_NS column compared as it is', () => {
      const nsColumn: ColumnSchema = {
        name: 'at',
        type: 'time',
        nullable: true,
        originalType: 'TIME_NS',
      };
      const field = createField(nsColumn, state, actions);
      const inputs = field
        .getElement()
        .querySelectorAll('input[type="time"]') as NodeListOf<HTMLInputElement>;
      inputs[0].value = '09:00';
      inputs[1].value = '17:00';

      field.applyFilter();

      expect(state.filters.get()).toEqual([
        { type: 'range', column: 'at', min: '09:00', max: '17:00', maxInclusive: true },
      ]);
      field.destroy();
    });
  });

  // =========================================
  // UUID Filters
  // =========================================

  describe('uuid filters', () => {
    const uuidColumn: ColumnSchema = {
      name: 'id',
      type: 'uuid',
      nullable: false,
      originalType: 'UUID',
    };

    it('should build pattern filter for "contains" mode', () => {
      const field = createField(uuidColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'contains';
      input.value = 'abc-123';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'pattern',
        column: 'id',
        pattern: 'abc-123',
        mode: 'contains',
      });

      field.destroy();
    });

    it('should build point filter for "exact" mode with valid UUID', () => {
      const field = createField(uuidColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'exact';
      input.value = '550e8400-e29b-41d4-a716-446655440000';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'point',
        column: 'id',
        value: '550e8400-e29b-41d4-a716-446655440000',
      });

      field.destroy();
    });

    it('should reject invalid UUID format in "exact" mode', () => {
      const field = createField(uuidColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'exact';
      input.value = 'not-a-uuid';

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });

    it('should reject UUID with wrong segment lengths in "exact" mode', () => {
      const field = createField(uuidColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'exact';
      input.value = '550e8400-e29b-41d4-a716';

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);

      field.destroy();
    });

    it('should allow partial UUID in "contains" mode without validation', () => {
      const field = createField(uuidColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      select.value = 'contains';
      input.value = '550e';

      field.applyFilter();

      expect(state.filters.get()).toHaveLength(1);
      expect(state.filters.get()[0]).toEqual({
        type: 'pattern',
        column: 'id',
        pattern: '550e',
        mode: 'contains',
      });

      field.destroy();
    });
  });

  // =========================================
  // Interval Filters
  // =========================================

  describe('interval filters', () => {
    const intervalColumn: ColumnSchema = {
      name: 'duration',
      type: 'interval',
      nullable: true,
      originalType: 'INTERVAL',
    };

    it('should build pattern filter', () => {
      const field = createField(intervalColumn, state, actions);
      const el = field.getElement();

      const input = el.querySelector('input[type="text"]') as HTMLInputElement;
      input.value = '1 hour';

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'pattern',
        column: 'duration',
        pattern: '1 hour',
        mode: 'contains',
      });

      field.destroy();
    });
  });

  // =========================================
  // Null Toggle
  // =========================================

  describe('null toggle', () => {
    const intColumn: ColumnSchema = {
      name: 'price',
      type: 'integer',
      nullable: true,
      originalType: 'INTEGER',
    };

    it('should apply null filter when "Is null" radio is selected', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const radios = el.querySelectorAll(
        '.dt-filter-field-null input[type="radio"]',
      ) as NodeListOf<HTMLInputElement>;
      // radios: [any, null, not-null]
      radios[1].checked = true;

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'null',
        column: 'price',
      });

      field.destroy();
    });

    it('should apply not-null filter when "Is not null" radio is selected', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      const radios = el.querySelectorAll(
        '.dt-filter-field-null input[type="radio"]',
      ) as NodeListOf<HTMLInputElement>;
      radios[2].checked = true;

      field.applyFilter();

      expect(state.filters.get()[0]).toEqual({
        type: 'not-null',
        column: 'price',
      });

      field.destroy();
    });

    it('should apply value filter when "Any" radio is selected', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      // Set a numeric value with "Any" null toggle (default)
      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'eq';
      inputs[0].value = '42';

      field.applyFilter();

      // Should produce a value-based filter, not a null filter
      expect(state.filters.get()[0].type).not.toBe('null');
      expect(state.filters.get()[0].type).not.toBe('not-null');

      field.destroy();
    });
  });

  // =========================================
  // clear() public method
  // =========================================

  describe('clear()', () => {
    const intColumn: ColumnSchema = {
      name: 'price',
      type: 'integer',
      nullable: true,
      originalType: 'INTEGER',
    };

    it('should remove filter and reset controls', () => {
      const field = createField(intColumn, state, actions);
      const el = field.getElement();

      // Apply a filter first
      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      select.value = 'eq';
      inputs[0].value = '42';
      field.applyFilter();
      expect(state.filters.get()).toHaveLength(1);

      // Call clear
      field.clear();

      expect(state.filters.get()).toHaveLength(0);
      expect(inputs[0].value).toBe('');

      field.destroy();
    });
  });

  // =========================================
  // syncFromState
  // =========================================

  describe('syncFromState', () => {
    it('should populate numeric controls from external range filter', () => {
      const col: ColumnSchema = {
        name: 'price',
        type: 'integer',
        nullable: true,
        originalType: 'INTEGER',
      };
      const field = createField(col, state, actions);

      // Add filter externally
      actions.addFilter({ type: 'range', column: 'price', min: 10, max: 100, maxInclusive: true });

      // syncFromState is called by subscription - trigger it manually
      field.syncFromState();

      const el = field.getElement();
      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;

      expect(select.value).toBe('between');
      expect(inputs[0].value).toBe('10');
      expect(inputs[1].value).toBe('100');

      field.destroy();
    });

    it('should populate string controls from external pattern filter', () => {
      const col: ColumnSchema = {
        name: 'name',
        type: 'string',
        nullable: true,
        originalType: 'VARCHAR',
      };
      const field = createField(col, state, actions);

      actions.addFilter({ type: 'pattern', column: 'name', pattern: 'hello', mode: 'contains' });
      field.syncFromState();

      const el = field.getElement();
      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;

      expect(select.value).toBe('contains');
      expect(input.value).toBe('hello');

      field.destroy();
    });

    it('should populate boolean controls from external point filter', () => {
      const col: ColumnSchema = {
        name: 'active',
        type: 'boolean',
        nullable: true,
        originalType: 'BOOLEAN',
      };
      const field = createField(col, state, actions);

      actions.addFilter({ type: 'point', column: 'active', value: true });
      field.syncFromState();

      const checkboxes = field
        .getElement()
        .querySelectorAll('input[type="checkbox"]') as NodeListOf<HTMLInputElement>;
      expect(checkboxes[0].checked).toBe(true); // True
      expect(checkboxes[1].checked).toBe(false); // False
      expect(checkboxes[2].checked).toBe(false); // Null

      field.destroy();
    });

    it('should set null toggle for external null filter', () => {
      const col: ColumnSchema = {
        name: 'price',
        type: 'integer',
        nullable: true,
        originalType: 'INTEGER',
      };
      const field = createField(col, state, actions);

      actions.addFilter({ type: 'null', column: 'price' });
      field.syncFromState();

      const radios = field
        .getElement()
        .querySelectorAll(
          '.dt-filter-field-null input[type="radio"]',
        ) as NodeListOf<HTMLInputElement>;
      expect(radios[0].checked).toBe(false); // Any
      expect(radios[1].checked).toBe(true); // Is null
      expect(radios[2].checked).toBe(false); // Is not null

      field.destroy();
    });

    it('should clear controls when filter is removed externally', () => {
      const col: ColumnSchema = {
        name: 'price',
        type: 'integer',
        nullable: true,
        originalType: 'INTEGER',
      };
      const field = createField(col, state, actions);

      // Add and then remove filter
      actions.addFilter({ type: 'point', column: 'price', value: 42 });
      field.syncFromState();
      actions.removeFilter('price');
      field.syncFromState();

      const el = field.getElement();
      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      expect(inputs[0].value).toBe('');
      expect(inputs[1].value).toBe('');

      field.destroy();
    });
  });

  // =========================================
  // Destroy
  // =========================================

  describe('destroy', () => {
    it('should remove element from DOM', () => {
      const col: ColumnSchema = {
        name: 'price',
        type: 'integer',
        nullable: true,
        originalType: 'INTEGER',
      };
      const field = createField(col, state, actions);

      expect(document.body.contains(field.getElement())).toBe(true);

      field.destroy();

      expect(document.body.contains(field.getElement())).toBe(false);
    });

    it('should not apply filter after destroy', () => {
      const col: ColumnSchema = {
        name: 'price',
        type: 'integer',
        nullable: true,
        originalType: 'INTEGER',
      };
      const field = createField(col, state, actions);
      const el = field.getElement();

      const inputs = el.querySelectorAll('input[type="number"]') as NodeListOf<HTMLInputElement>;
      inputs[0].value = '42';

      field.destroy();
      field.applyFilter();

      expect(state.filters.get()).toHaveLength(0);
    });
  });

  // =========================================
  // Column Name and Element
  // =========================================

  describe('public API', () => {
    it('should return the column name', () => {
      const col: ColumnSchema = {
        name: 'price',
        type: 'integer',
        nullable: true,
        originalType: 'INTEGER',
      };
      const field = createField(col, state, actions);

      expect(field.getColumnName()).toBe('price');

      field.destroy();
    });

    it('should return the element with data-column attribute', () => {
      const col: ColumnSchema = {
        name: 'price',
        type: 'integer',
        nullable: true,
        originalType: 'INTEGER',
      };
      const field = createField(col, state, actions);

      expect(field.getElement().getAttribute('data-column')).toBe('price');

      field.destroy();
    });

    it('should have an Apply button for non-boolean types', () => {
      const col: ColumnSchema = {
        name: 'price',
        type: 'integer',
        nullable: true,
        originalType: 'INTEGER',
      };
      const field = createField(col, state, actions);

      const applyBtn = field.getElement().querySelector('.dt-filter-field-apply');
      expect(applyBtn).toBeTruthy();

      field.destroy();
    });

    it('should NOT have an Apply button for boolean type', () => {
      const col: ColumnSchema = {
        name: 'active',
        type: 'boolean',
        nullable: true,
        originalType: 'BOOLEAN',
      };
      const field = createField(col, state, actions);

      const applyBtn = field.getElement().querySelector('.dt-filter-field-apply');
      expect(applyBtn).toBeFalsy();

      field.destroy();
    });
  });

  // =========================================
  // Bug Fix: Timestamp equality with seconds in input
  // =========================================

  describe('timestamp equality with seconds in input', () => {
    const tsColumn: ColumnSchema = {
      name: 'created_at',
      type: 'timestamp',
      nullable: true,
      originalType: 'TIMESTAMP',
    };

    it('should truncate to minute when browser provides seconds', () => {
      const field = createField(tsColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll(
        'input[type="datetime-local"]',
      ) as NodeListOf<HTMLInputElement>;
      select.value = 'eq';
      // Some browsers return seconds in datetime-local value
      inputs[0].value = '2024-06-15T10:30:00';

      field.applyFilter();

      const filters = state.filters.get();
      expect(filters).toHaveLength(1);
      expect(filters[0]).toEqual({
        type: 'range',
        column: 'created_at',
        min: '2024-06-15T10:30:00',
        max: '2024-06-15T10:30:59.999999',
        maxInclusive: true,
      });

      field.destroy();
    });

    it('should handle datetime-local with fractional seconds', () => {
      const field = createField(tsColumn, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll(
        'input[type="datetime-local"]',
      ) as NodeListOf<HTMLInputElement>;
      select.value = 'eq';
      inputs[0].value = '2024-06-15T10:30:45.123';

      field.applyFilter();

      const filters = state.filters.get();
      // Should still truncate to minute level
      expect(filters[0]).toEqual({
        type: 'range',
        column: 'created_at',
        min: '2024-06-15T10:30:00',
        max: '2024-06-15T10:30:59.999999',
        maxInclusive: true,
      });

      field.destroy();
    });
  });

  // =========================================
  // Bug Fix: Timestamp "=" round-trip via populateDateFromFilter
  // =========================================

  describe('timestamp equality round-trip', () => {
    const tsColumn: ColumnSchema = {
      name: 'created_at',
      type: 'timestamp',
      nullable: true,
      originalType: 'TIMESTAMP',
    };

    it('should restore "eq" mode when syncing a minute-range timestamp filter', () => {
      const field = createField(tsColumn, state, actions);

      // Simulate an externally applied timestamp equality filter (as produced by buildDateFilter)
      actions.addFilter({
        type: 'range',
        column: 'created_at',
        min: '2024-06-15T10:30:00',
        max: '2024-06-15T10:30:59.999999',
        maxInclusive: true,
      });
      field.syncFromState();

      const el = field.getElement();
      const select = el.querySelector('select') as HTMLSelectElement;
      const inputs = el.querySelectorAll(
        'input[type="datetime-local"]',
      ) as NodeListOf<HTMLInputElement>;

      expect(select.value).toBe('eq');
      expect(inputs[0].value).toBe('2024-06-15T10:30');
      expect(inputs[1].style.display).toBe('none');

      field.destroy();
    });

    it('should show "between" for a genuine two-bound timestamp range', () => {
      const field = createField(tsColumn, state, actions);

      actions.addFilter({
        type: 'range',
        column: 'created_at',
        min: '2024-01-01T00:00',
        max: '2024-12-31T23:59',
        maxInclusive: true,
      });
      field.syncFromState();

      const el = field.getElement();
      const select = el.querySelector('select') as HTMLSelectElement;

      expect(select.value).toBe('between');

      field.destroy();
    });
  });

  // =========================================
  // Bug Fix: clearControls() resets custom validity
  // =========================================

  describe('clearControls resets custom validity', () => {
    it('should clear custom validity on text inputs after regex validation failure', async () => {
      mockBridge.query.mockRejectedValueOnce(new Error('Invalid Input Error: missing ]: ['));
      const col: ColumnSchema = {
        name: 'name',
        type: 'string',
        nullable: true,
        originalType: 'VARCHAR',
      };
      const field = createField(col, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;

      // Trigger a regex validation error
      select.value = 'regex';
      input.value = '(invalid[';
      field.applyFilter();
      await vi.waitFor(() => expect(input.validationMessage).not.toBe(''));

      // Custom validity should be set (validation error)
      expect(input.validity.valid).toBe(false);

      // Now clear
      field.clear();

      // Custom validity should be cleared
      expect(input.validationMessage).toBe('');
      expect(input.validity.valid).toBe(true);

      field.destroy();
    });

    it('should clear custom validity on UUID validation failure', () => {
      const col: ColumnSchema = { name: 'id', type: 'uuid', nullable: true, originalType: 'UUID' };
      const field = createField(col, state, actions);
      const el = field.getElement();

      const select = el.querySelector('select') as HTMLSelectElement;
      const input = el.querySelector('input[type="text"]') as HTMLInputElement;

      // Trigger UUID validation error
      select.value = 'exact';
      input.value = 'not-a-uuid';
      field.applyFilter();

      expect(input.validity.valid).toBe(false);

      field.clear();

      expect(input.validationMessage).toBe('');
      expect(input.validity.valid).toBe(true);

      field.destroy();
    });
  });
});
