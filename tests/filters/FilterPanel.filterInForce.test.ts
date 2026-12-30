/**
 * @vitest-environment jsdom
 *
 * The filter panel opened on a filter another part of the table made: it
 * shows the filter, in its controls or in the words of its chip, and Apply
 * leaves it alone until a control changes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { __resetModalHostForTests } from '@/core/ModalHost';
import { createTableState, type TableState } from '@/core/State';
import type { ColumnSchema, Filter } from '@/core/types';
import { mapDuckDBType } from '@/data/SchemaDetector';
import { FilterPanel } from '@/filters/FilterPanel';

const bridge = {
  query: vi.fn().mockResolvedValue([]),
  initialize: vi.fn().mockResolvedValue(undefined),
  loadData: vi.fn(),
  destroy: vi.fn(),
  clearQueryCache: vi.fn(),
} as never;

let state: TableState;
let actions: StateActions;
let panel: FilterPanel;

beforeEach(() => {
  vi.useFakeTimers();
  __resetModalHostForTests();
  state = createTableState();
  actions = new StateActions(state, bridge);
  panel = new FilterPanel(state, actions);
  document.body.replaceChildren(panel.getElement());
});

afterEach(() => {
  panel.destroy();
  vi.useRealTimers();
});

/** Opens the panel of a column `c` of `type` that has `filter`. */
function open(type: string, filter: Filter): void {
  const schema: ColumnSchema = {
    name: 'c',
    type: mapDuckDBType(type),
    nullable: true,
    originalType: type,
  };
  state.schema.set([schema]);
  actions.addFilter(filter);
  const anchor = document.createElement('button');
  document.body.append(anchor);
  panel.open('c', anchor);
}

const all = <T extends HTMLElement>(selector: string) => [
  ...panel.getElement().querySelectorAll<T>(selector),
];
const boxes = () => all<HTMLInputElement>('.dt-filter-field-controls input');

/** What the panel says: the operator, the boxes in use, or the ticks, and the words above. */
function shown() {
  const operator = all<HTMLSelectElement>('select')[0]?.value;
  const values = boxes()
    .filter((box) => box.style.display !== 'none')
    .map((box) => (box.type === 'checkbox' ? (box.checked ? box.value : '-') : box.value));
  const note = all('.dt-filter-field-note')[0]!;
  const nullToggle = all<HTMLInputElement>('input[type="radio"]:checked')[0]!.value;
  return [operator, ...values, nullToggle, note.hidden ? null : note.textContent].filter(
    (part) => part !== undefined && part !== 'any' && part !== null,
  );
}

const apply = () => all<HTMLButtonElement>('.dt-filter-field-apply')[0]!.click();

const c = 'c';
const ISO = { min: '2024-01-05T00:00:00.000Z', max: '2024-02-01T00:00:00.000Z' };
const UUIDS = ['3f333df6-90a4-4fda-8dd3-9485d27cee36', '3f333df6-90a4-4fda-8dd3-9485d27cee37'];

/** [what made it, column type, filter, what the panel shows: the words last, in the chip's form]. */
const CASES: [string, string, Filter, unknown[]][] = [
  // Numbers
  [
    'a brush over inner bars',
    'DOUBLE',
    { type: 'range', column: c, min: 10, max: 20 },
    ['between', '10', '20'],
  ],
  [
    'an open end',
    'DOUBLE',
    { type: 'range', column: c, min: 10, max: Infinity, minExclusive: true },
    ['gt', '10'],
  ],
  [
    'no end at all',
    'DOUBLE',
    { type: 'range', column: c, min: -Infinity, max: Infinity },
    ['between', '', '', 'any value'],
  ],
  [
    'two bars',
    'INTEGER',
    { type: 'set', column: c, values: [1, 2] },
    ['between', '', '', 'in {1, 2}'],
  ],
  [
    'every bar but two',
    'INTEGER',
    { type: 'not-set', column: c, values: [1, 2], includeNull: true },
    ['between', '', '', 'not in {1, 2} or null'],
  ],
  [
    'a value left out, and the NULLs',
    'INTEGER',
    { type: 'not-set', column: c, values: [1] },
    ['neq', '1', 'not in {1}'],
  ],
  [
    'a pattern on a number',
    'INTEGER',
    { type: 'pattern', column: c, pattern: '12', mode: 'contains' },
    ['between', '', '', 'contains "12"'],
  ],
  [
    'a NULL value',
    'INTEGER',
    { type: 'point', column: c, value: null },
    ['between', '', '', 'null'],
  ],
  // Text
  ['one bar of text', 'VARCHAR', { type: 'point', column: c, value: 'a' }, ['exact', 'a']],
  [
    'two bars of text',
    'VARCHAR',
    { type: 'set', column: c, values: ['a', 'b'] },
    ['contains', '', 'in {a, b}'],
  ],
  [
    'the "Other" bar',
    'VARCHAR',
    { type: 'not-set', column: c, values: ['a', 'b'] },
    ['contains', '', 'not in {a, b}'],
  ],
  [
    'text with spaces around it',
    'VARCHAR',
    { type: 'point', column: c, value: ' a ' },
    ['exact', ' a ', '=  a '],
  ],
  [
    'text of two lines',
    'VARCHAR',
    { type: 'point', column: c, value: 'a\nb' },
    ['exact', 'ab', '= a\nb'],
  ],
  ['no text', 'VARCHAR', { type: 'point', column: c, value: '' }, ['exact', '', '= ']],
  [
    'a pattern with a space at its end',
    'VARCHAR',
    { type: 'pattern', column: c, pattern: 'Dr. ', mode: 'starts' },
    ['starts', 'Dr. ', 'starts with "Dr. "'],
  ],
  // UUIDs and intervals
  ['one UUID', 'UUID', { type: 'point', column: c, value: UUIDS[0]! }, ['exact', UUIDS[0]]],
  [
    'two UUIDs',
    'UUID',
    { type: 'set', column: c, values: UUIDS },
    ['contains', '', `in {${UUIDS.join(', ')}}`],
  ],
  [
    'the start of a UUID',
    'UUID',
    { type: 'pattern', column: c, pattern: '3f', mode: 'starts' },
    ['contains', '', 'starts with "3f"'],
  ],
  [
    'an interval brush',
    'INTERVAL',
    {
      type: 'range',
      column: c,
      min: '1 day',
      max: '7 days',
      maxInclusive: true,
      valueType: 'interval',
    },
    ['', '1 day \u2013 7 days'],
  ],
  // Dates
  [
    'a date brush',
    'DATE',
    { type: 'range', column: c, ...ISO },
    ['between', '2024-01-05', '2024-02-01'],
  ],
  [
    'Dates on a date column',
    'DATE',
    { type: 'range', column: c, min: new Date('2024-01-05'), max: Infinity },
    ['on-or-after', '2024-01-05'],
  ],
  [
    'a year past 9999',
    'DATE',
    { type: 'point', column: c, value: new Date('+012000-01-01T00:00:00Z') },
    ['eq', '12000-01-01'],
  ],
  [
    'a timestamp brush',
    'TIMESTAMP',
    { type: 'range', column: c, ...ISO },
    ['between', '2024-01-05T00:00', '2024-02-01T00:00'],
  ],
  [
    'Dates on a timestamp column',
    'TIMESTAMP',
    { type: 'range', column: c, min: -Infinity, max: new Date('2024-01-05T13:12:07.250Z') },
    ['before', '2024-01-05T13:12:07.25'],
  ],
  [
    'the panel\'s own "="',
    'TIMESTAMP',
    {
      type: 'range',
      column: c,
      min: '2024-01-05T13:12:00',
      max: '2024-01-05T13:12:59.999999',
      maxInclusive: true,
    },
    ['eq', '2024-01-05T13:12'],
  ],
  [
    'microseconds',
    'TIMESTAMP',
    { type: 'range', column: c, min: -Infinity, max: '2024-01-05 23:59:59.999999' },
    ['before', '2024-01-05T23:59:59.999', '< 2024-01-05 23:59:59.999999'],
  ],
  [
    'one instant',
    'TIMESTAMP',
    { type: 'point', column: c, value: '2024-06-01T12:00:00.000Z' },
    ['eq', '2024-06-01T12:00', '= 2024-06-01T12:00:00.000Z'],
  ],
  [
    'another zone',
    'TIMESTAMP WITH TIME ZONE',
    { type: 'range', column: c, min: '2024-01-05T13:00:00+05:30', max: Infinity },
    ['on-or-after', '', '\u2265 2024-01-05T13:00:00+05:30'],
  ],
  // Times
  [
    'a time brush',
    'TIME',
    { type: 'range', column: c, min: '01:00:00', max: '03:00:00' },
    ['01:00:00', '03:00:00'],
  ],
  [
    'a time brush to midnight',
    'TIME',
    { type: 'range', column: c, min: '20:00:00', max: '24:00:00' },
    ['20:00:00', '', '20:00:00 \u2013 24:00:00'],
  ],
];

describe('the filter panel opened on a filter', () => {
  it.each(CASES)('shows %s, on a %s', (_what, type, filter, expected) => {
    open(type, filter);
    expect(shown()).toEqual(expected);
  });

  it.each(CASES)('leaves %s alone when applied unchanged, on a %s', (_what, type, filter) => {
    open(type, filter);
    apply();
    expect(state.filters.get()).toEqual([filter]);
    expect(state.filters.get()[0]).toBe(filter);
  });

  it('applies what the controls say once one changes, and takes the words away', () => {
    open('INTEGER', { type: 'set', column: c, values: [1, 2] });
    const [min, max] = boxes();
    expect(all('select')[0]!.getAttribute('aria-describedby')).toBe(
      all('.dt-filter-field-note')[0]!.id,
    );
    min!.value = '5';
    max!.value = '6';
    apply();
    expect(state.filters.get()).toEqual([
      { type: 'range', column: c, min: 5, max: 6, maxInclusive: true },
    ]);
    expect(shown()).toEqual(['between', '5', '6']);
    expect(all('select')[0]!.hasAttribute('aria-describedby')).toBe(false);
  });

  it('takes the words away with the filter', () => {
    open('VARCHAR', { type: 'set', column: c, values: ['a', 'b'] });
    actions.clearFilters();
    expect(shown()).toEqual(['contains', '']);
  });

  it('cuts a long value as its chip does, with the whole of it in the title', () => {
    const long = 'x'.repeat(100);
    open('VARCHAR', { type: 'set', column: c, values: [long, 'b'] });
    const note = all('.dt-filter-field-note')[0]!;
    expect(note.textContent).toBe(`in {${'x'.repeat(59)}\u2026, b}`);
    expect(note.title).toBe(`in {${long}, b}`);
  });
});

describe('the filter panel of a boolean column', () => {
  it.each<[string, Filter, string[]]>([
    ['true', { type: 'point', column: c, value: 'true' }, ['true', '-', '-']],
    ['false', { type: 'point', column: c, value: 'false' }, ['-', 'false', '-']],
    ['a boolean', { type: 'point', column: c, value: false }, ['-', 'false', '-']],
    [
      'true and null',
      { type: 'set', column: c, values: ['true'], includeNull: true },
      ['true', '-', 'null'],
    ],
    [
      'true and false',
      { type: 'set', column: c, values: ['true', 'false'] },
      ['true', 'false', '-'],
    ],
    [
      'all but false, without null',
      { type: 'not-set', column: c, values: [false] },
      ['true', '-', '-'],
    ],
    [
      'all but false',
      { type: 'not-set', column: c, values: ['false'], includeNull: true },
      ['true', '-', 'null'],
    ],
    ['null', { type: 'point', column: c, value: null }, ['-', '-', 'null']],
    ['not null', { type: 'not-null', column: c }, ['true', 'false', '-']],
    [
      'a value it has no box for',
      { type: 'set', column: c, values: ['maybe'] },
      ['true', 'false', 'null', 'in {maybe}'],
    ],
  ])('ticks the values a filter keeps: %s', (_what, filter, expected) => {
    open('BOOLEAN', filter);
    expect(shown()).toEqual(expected);
  });

  it('goes on from the bar picked on the chart', () => {
    open('BOOLEAN', { type: 'point', column: c, value: 'false' });
    const [, , nulls] = boxes();
    nulls!.click();
    vi.runAllTimers();
    expect(state.filters.get()).toEqual([
      { type: 'not-set', column: c, values: [true], includeNull: true },
    ]);
  });
});
