/**
 * What a column action makes of the columns' arrangement, without the state:
 * the pure functions behind hiding, showing, ordering, pinning, renaming and
 * removing columns.
 */
import { describe, expect, it } from 'vitest';
import {
  placeAfterSource,
  withHidden,
  withOrder,
  withoutColumns,
  withoutNeighbors,
  withPinToggled,
  withRenamed,
  withShown,
  type ColumnArrangement,
} from '@/core/columnArrangement';
import type { HiddenColumnInfo } from '@/core/State';

type Rest = Partial<Pick<ColumnArrangement, 'hidden' | 'widths' | 'tooltips'>>;

/** The columns named by `order`'s letters, all visible unless `visible` says which are. */
function columns(
  order: string,
  { visible = order, pinned = '', ...rest }: { visible?: string; pinned?: string } & Rest = {},
): ColumnArrangement {
  return {
    order: [...order],
    visible: [...visible],
    pinned: [...pinned],
    hidden: new Map(),
    widths: new Map(),
    tooltips: new Map(),
    ...rest,
  };
}

/** The notes on hidden columns, each written `b: 'ac'`, with `-` for no neighbor. */
function notes(neighbors: Record<string, string>): Map<string, HiddenColumnInfo> {
  const name = (letter: string | undefined) => (letter === '-' ? null : letter!);
  return new Map(
    Object.entries(neighbors).map(([column, [left, right]]) => [
      column,
      { column, leftNeighbor: name(left), rightNeighbor: name(right) },
    ]),
  );
}

/** Lists of columns as text, and the notes as `notes` takes them. */
const text = (list: readonly string[] | undefined) => list?.join('');
const noted = (hidden: ReadonlyMap<string, HiddenColumnInfo> | undefined) =>
  [...(hidden ?? [])].map(
    ([column, info]) =>
      `${column}: ${info.leftNeighbor ?? '-'}${info.rightNeighbor ?? '-'}` +
      (info.column === column ? '' : ` (of ${info.column})`),
  );

describe('withHidden', () => {
  it('notes the neighbors each column has as it is hidden', () => {
    const next = withHidden(columns('abcd'), ['a', 'c', 'b']);
    expect(text(next?.visible)).toBe('d');
    expect(noted(next?.hidden)).toEqual(['a: -b', 'c: bd', 'b: -d']);
  });

  it('keeps one column visible', () => {
    expect(text(withHidden(columns('abc'), ['c', 'a', 'b'])?.visible)).toBe('b');
    expect(withHidden(columns('abc', { visible: 'b' }), ['b'])).toBeNull();
  });

  it('is null when it hides none, for a hidden column or a name the table lacks', () => {
    const hidden = notes({ b: 'ac' });
    expect(withHidden(columns('abc', { visible: 'ac', hidden }), ['b', 'z'])).toBeNull();
    expect(noted(hidden)).toEqual(['b: ac']);
  });
});

describe('withShown', () => {
  /** What showing `shown` gives: the visible columns, and the order when it changed. */
  const show = (from: ColumnArrangement, ...shown: string[]) => {
    const next = withShown(from, shown);
    return next && [text(next.visible), next.order === from.order ? null : text(next.order)];
  };

  it('puts a column between its neighbors, or beside the one that is left', () => {
    const hidden = notes({ c: 'bd' });
    expect(show(columns('abcde', { visible: 'abde', hidden }), 'c')).toEqual(['abcde', null]);
    expect(show(columns('abcde', { visible: 'abe', hidden }), 'c')).toEqual(['abce', null]);
    expect(show(columns('abcde', { visible: 'ade', hidden }), 'c')).toEqual(['acde', null]);
  });

  it('puts it beside the nearer neighbor in the order when they have come apart, the left one first', () => {
    const hidden = notes({ c: 'be' });
    // b is next to c, e two away
    expect(show(columns('abcde', { visible: 'abde', hidden }), 'c')).toEqual(['abcde', null]);
    // e is next to c, b two away
    expect(show(columns('badce', { visible: 'bade', hidden }), 'c')).toEqual(['badce', null]);
    // No left neighbor: before the right one, however far
    expect(show(columns('abcd', { visible: 'bcd', hidden: notes({ a: '-d' }) }), 'a')).toEqual([
      'bcad',
      'bcad',
    ]);
    // As far from one as from the other
    expect(show(columns('abxcye', { visible: 'abxye', hidden }), 'c')).toEqual([
      'abcxye',
      'abcxye',
    ]);
  });

  it('looks outward from its place in the order when both neighbors are hidden, to the right first', () => {
    const hidden = notes({ c: 'bd' });
    expect(show(columns('abcde', { visible: 'ae', hidden }), 'c')).toEqual(['ace', null]);
    expect(show(columns('xabcde', { visible: 'xa', hidden }), 'c')).toEqual(['xac', null]);
    expect(show(columns('abcdef', { visible: 'af', hidden }), 'c')).toEqual(['acf', null]);
    expect(show(columns('bacxd', { visible: 'ax', hidden }), 'c')).toEqual(['acx', null]);
  });

  it('goes by the order for a column nothing was noted of', () => {
    expect(show(columns('abcde', { visible: 'abe' }), 'd')).toEqual(['abde', null]);
    expect(show(columns('abcd', { visible: 'bcd' }), 'a')).toEqual(['abcd', null]);
  });

  it('keeps an unpinned column after the pinned ones, and a pinned one in their order', () => {
    const hidden = notes({ c: '-a', b: 'cd' });
    expect(show(columns('abcd', { visible: 'abd', pinned: 'ab', hidden }), 'c')).toEqual([
      'abcd',
      null,
    ]);
    expect(show(columns('abcd', { visible: 'acd', pinned: 'abc', hidden }), 'b')).toEqual([
      'abcd',
      null,
    ]);
    expect(show(columns('abcd', { visible: 'bd', pinned: 'ab' }), 'a')).toEqual(['abd', null]);
    expect(show(columns('abcd', { visible: 'ad', pinned: 'ab' }), 'b')).toEqual(['abd', null]);
  });

  it('moves the column in the order too, when it is shown where the order does not have it', () => {
    // Before its right neighbor
    expect(show(columns('bcda', { visible: 'bcd', hidden: notes({ a: '-b' }) }), 'a')).toEqual([
      'abcd',
      'abcd',
    ]);
    // Shown last: after its left neighbor, and past the pinned columns that follow that one
    expect(show(columns('dabc', { visible: 'ab', hidden: notes({ d: 'b-' }) }), 'd')).toEqual([
      'abd',
      'abdc',
    ]);
    expect(show(columns('dabc', { visible: 'abc', hidden: notes({ d: 'c-' }) }), 'd')).toEqual([
      'abcd',
      'abcd',
    ]);
    expect(
      show(columns('abdc', { visible: 'a', pinned: 'ab', hidden: notes({ c: 'a-' }) }), 'c'),
    ).toEqual(['ac', null]);
    expect(
      show(columns('cabd', { visible: 'a', pinned: 'ab', hidden: notes({ c: 'a-' }) }), 'c'),
    ).toEqual(['ac', 'abcd']);
  });

  it('leaves the order alone when it lacks a neighbor', () => {
    expect(show(columns('abc', { visible: 'zbc' }), 'a')).toEqual(['azbc', null]);
    expect(show(columns('abc', { visible: 'zab', hidden: notes({ c: 'za' }) }), 'c')).toEqual([
      'zcab',
      null,
    ]);
  });

  it('shows several one after the other, the last hidden first, whatever order they are named in', () => {
    // Hidden b first, then a: b's left neighbor is back before b is.
    const from = columns('abc', { visible: 'c', hidden: notes({ b: 'ac', a: '-c' }) });
    expect(show(from, 'a', 'b')).toEqual(['abc', null]);
    expect(show(from, 'b', 'a', 'b')).toEqual(['abc', null]);
    expect(noted(withShown(from, ['a', 'b'])?.hidden)).toEqual([]);
  });

  it('is null when it shows none, and keeps the notes of the others', () => {
    const from = columns('abcd', { visible: 'ad', hidden: notes({ b: 'ac', c: 'ad' }) });
    expect(withShown(from, ['a', 'z'])).toBeNull();
    expect(noted(withShown(from, ['c'])?.hidden)).toEqual(['b: ac']);
    const unnoted = columns('abc', { visible: 'ac' });
    expect(withShown(unnoted, ['b'])?.hidden).toBe(unnoted.hidden);
  });
});

describe('withOrder', () => {
  /** What the order `given` gives: the order, the visible columns, and the pinned ones when they changed. */
  const order = (from: ColumnArrangement, given: string) => {
    const next = withOrder(from, [...given]);
    return [
      text(next.order),
      text(next.visible),
      next.pinned === from.pinned ? null : text(next.pinned),
    ];
  };

  it('puts the visible columns in the order too', () => {
    expect(order(columns('abcd', { visible: 'acd' }), 'dcba')).toEqual(['dcba', 'dca', null]);
  });

  it('leaves out a name given twice or that the table lacks, and keeps the columns left out', () => {
    expect(order(columns('abcd'), 'dzdb')).toEqual(['cdab', 'cdab', null]);
  });

  it('keeps the pinned columns first, in the order given', () => {
    expect(order(columns('abcd', { pinned: 'ab' }), 'dbca')).toEqual(['badc', 'badc', 'ba']);
    expect(order(columns('abcd', { pinned: 'ab' }), 'dcab')).toEqual(['abdc', 'abdc', null]);
  });

  it('keeps a pinned name the order lacks, last', () => {
    expect(order(columns('abc', { pinned: 'zab' }), 'bac')).toEqual(['bac', 'bac', 'baz']);
  });
});

describe('withPinToggled', () => {
  const toggle = (from: ColumnArrangement, column: string) => {
    const next = withPinToggled(from, column);
    return [text(next.pinned), text(next.order), text(next.visible)];
  };

  it('pins a column after those pinned before it', () => {
    expect(toggle(columns('abcd', { pinned: 'a' }), 'd')).toEqual(['ad', 'adbc', 'adbc']);
    expect(toggle(columns('abcd', { visible: 'abc', pinned: 'a' }), 'd')).toEqual([
      'ad',
      'adbc',
      'abc',
    ]);
  });

  it('puts an unpinned column first after the pinned ones', () => {
    expect(toggle(columns('abcd', { pinned: 'abc' }), 'a')).toEqual(['bc', 'bcad', 'bcad']);
    expect(toggle(columns('abcd', { pinned: 'a' }), 'a')).toEqual(['', 'abcd', 'abcd']);
    expect(toggle(columns('abcd', { pinned: 'c' }), 'c')).toEqual(['', 'cabd', 'cabd']);
  });
});

describe('withoutColumns', () => {
  it('takes the columns out of everything, and leaves them in the notes of the others', () => {
    const next = withoutColumns(
      columns('abcdef', {
        visible: 'abc',
        pinned: 'ab',
        hidden: notes({ d: 'cb', e: '-c', f: 'ba' }),
        widths: new Map([
          ['b', 90],
          ['c', 120],
        ]),
        tooltips: new Map([
          ['b', { title: 'B' }],
          ['d', { title: 'D' }],
        ]),
      }),
      new Set(['b', 'e']),
    );
    expect(text(next.order)).toBe('acdf');
    expect(text(next.visible)).toBe('ac');
    expect(text(next.pinned)).toBe('a');
    expect(noted(next.hidden)).toEqual(['d: cb', 'f: ba']);
    expect([...next.widths]).toEqual([['c', 120]]);
    expect([...next.tooltips.keys()]).toEqual(['d']);
    expect(noted(withoutNeighbors(next.hidden, new Set(['b', 'e'])))).toEqual(['d: c-', 'f: -a']);
  });

  it('gives the same tooltips back when it takes none', () => {
    const from = columns('ab', { tooltips: new Map([['a', { title: 'A' }]]) });
    expect(withoutColumns(from, new Set(['b'])).tooltips).toBe(from.tooltips);
  });
});

describe('withRenamed', () => {
  it('calls the column by its new name everywhere, in the notes of the others too', () => {
    const next = withRenamed(
      columns('abcd', {
        visible: 'ab',
        pinned: 'ba',
        hidden: notes({ c: 'bd', d: '-b' }),
        widths: new Map([
          ['b', 90],
          ['a', 120],
        ]),
        tooltips: new Map([['b', { title: 'B' }]]),
      }),
      'b',
      'x',
    );
    expect(text(next.order)).toBe('axcd');
    expect(text(next.visible)).toBe('ax');
    expect(text(next.pinned)).toBe('xa');
    expect(noted(next.hidden)).toEqual(['c: xd', 'd: -x']);
    expect([...next.widths]).toEqual([
      ['a', 120],
      ['x', 90],
    ]);
    expect([...next.tooltips]).toEqual([['x', { title: 'B' }]]);
  });

  it('renames a hidden column with its own note', () => {
    const next = withRenamed(
      columns('abc', { visible: 'a', hidden: notes({ b: 'ac', c: 'a-' }) }),
      'b',
      'x',
    );
    expect(noted(next.hidden)).toEqual(['c: a-', 'x: ac']);
  });

  it('gives the same tooltips back when the column has none', () => {
    const from = columns('ab', { tooltips: new Map([['a', { title: 'A' }]]) });
    expect(withRenamed(from, 'b', 'x').tooltips).toBe(from.tooltips);
  });
});

describe('placeAfterSource', () => {
  const place = (from: ColumnArrangement, source: string, reads = '') => {
    const next = placeAfterSource('N', source, from.order, from.visible, from.pinned, (c) =>
      reads.includes(c),
    );
    return [text(next.columnOrder), text(next.visibleColumns)];
  };

  it('puts the column after its source, and after those that read it already', () => {
    expect(place(columns('abcd'), 'b')).toEqual(['abNcd', 'abNcd']);
    expect(place(columns('abcd'), 'b', 'cd')).toEqual(['abcdN', 'abcdN']);
    expect(place(columns('abcd', { visible: 'ad' }), 'b')).toEqual(['abNcd', 'aNd']);
    expect(place(columns('abcd', { visible: 'cd' }), 'b')).toEqual(['abNcd', 'Ncd']);
  });

  it('puts it after the pinned columns, and last when the order lacks the source', () => {
    expect(place(columns('abcd', { pinned: 'abc' }), 'a')).toEqual(['abcNd', 'abcNd']);
    expect(place(columns('abcd', { visible: 'ab' }), 'z')).toEqual(['abcdN', 'abN']);
  });
});

describe('any sequence of them', () => {
  /** A small deterministic generator, so a failure names its seed. */
  function random(seed: number): () => number {
    let s = seed;
    return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  }

  it('keeps the pinned columns first and the visible ones in the order, and changes nothing it is given', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = random(seed);
      let now = columns('abcdefgh'.slice(0, 2 + Math.floor(r() * 7)));
      for (let step = 0; step < 25; step++) {
        const some = () => now.order.filter(() => r() < 0.3).sort(() => r() - 0.5);
        const one = now.order[Math.floor(r() * now.order.length)]!;
        const given = structuredClone(now);
        const actions: [string, () => Partial<ColumnArrangement> | null][] = [
          ['hide', () => withHidden(now, some())],
          ['show', () => withShown(now, some())],
          ['order', () => withOrder(now, some())],
          ['pin', () => withPinToggled(now, one)],
          ['rename', () => withRenamed(now, one, `${one}'`)],
          ['remove', () => (now.visible.length > 1 ? withoutColumns(now, new Set([one])) : null)],
        ];
        // Columns are removed less often, so that some are left.
        const [name, act] = actions[Math.floor(r() * (r() < 0.2 ? 6 : 5))]!;
        const next = { ...now, ...act() };
        const at = `seed ${seed}, step ${step}, ${name}`;
        expect(now, at).toEqual(given);
        now = next;

        const pinned = new Set(now.pinned);
        const shown = new Set(now.visible);
        expect(now.order.slice(0, pinned.size), at).toEqual(now.pinned);
        expect(now.visible, at).toEqual(now.order.filter((c) => shown.has(c)));
        expect(new Set([...now.visible, ...now.hidden.keys()]), at).toEqual(new Set(now.order));
        expect(new Set(now.order).size, at).toBe(now.order.length);
        if (now.order.length < 2) break;
      }
    }
  });
});
