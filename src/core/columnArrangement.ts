/**
 * Column arrangement
 *
 * What the state keeps of each column: whether it is shown, its place, its
 * pin, its width, its header tooltip. The functions here say what a column
 * action makes of it. They read and write no state: `StateActions` gives them
 * the arrangement as it is, and sets the signals to the one they return, in
 * the order the subscribers need.
 *
 * A part missing from the answer has not changed. Nor has one that is the
 * object given, and a signal set to what it holds tells no one.
 */

import type { HiddenColumnInfo } from './State';
import { mergeMissingColumns, pinnedColumnsFirst } from './State';
import type { ColumnHeaderTooltipContent } from './types';

/** The column signals of `TableState`. None of them is changed in place. */
export interface ColumnArrangement {
  /** `visibleColumns`, in the order of `order`. */
  visible: string[];
  /** `columnOrder`: every column, the hidden ones too, the pinned ones first. */
  order: string[];
  /** `pinnedColumns`, in the order they are shown. */
  pinned: string[];
  /** `hiddenColumnInfo`: the neighbors each hidden column had, the last hidden last. */
  hidden: Map<string, HiddenColumnInfo>;
  /** `columnWidths`: those that are not the default. */
  widths: Map<string, number>;
  /** `columnHeaderTooltips` */
  tooltips: Map<string, ColumnHeaderTooltipContent>;
}

/**
 * `columns` hidden, in the order given, or `null` when that hides none. One
 * column stays visible: when `columns` names all of those shown, the last of
 * them.
 */
export function withHidden(
  arrangement: Pick<ColumnArrangement, 'visible' | 'hidden'>,
  columns: readonly string[],
): Pick<ColumnArrangement, 'visible' | 'hidden'> | null {
  const visible = [...arrangement.visible];
  const hidden = new Map(arrangement.hidden);
  const shown = new Set(visible);
  for (const column of columns) {
    // Don't allow hiding the last visible column
    if (visible.length <= 1) break;
    if (!shown.delete(column)) continue;
    const at = visible.indexOf(column);
    // Record neighbor info before hiding
    hidden.set(column, {
      column,
      leftNeighbor: visible[at - 1] ?? null,
      rightNeighbor: visible[at + 1] ?? null,
    });
    visible.splice(at, 1);
  }
  return visible.length === arrangement.visible.length ? null : { visible, hidden };
}

/**
 * The hidden ones of `columns` shown, each where it was, whatever the order
 * of `columns`, or `null` when that shows none.
 */
export function withShown(
  arrangement: Pick<ColumnArrangement, 'visible' | 'order' | 'pinned' | 'hidden'>,
  columns: readonly string[],
): Pick<ColumnArrangement, 'visible' | 'order' | 'hidden'> | null {
  const { pinned } = arrangement;
  let { visible, order } = arrangement;
  const hidden = new Map(arrangement.hidden);

  const asked = new Set(columns);
  for (const column of visible) asked.delete(column);
  const known = new Set(order);
  // The last hidden first: its neighbors are those it was hidden between.
  const places = new Map([...hidden.keys()].map((column, i) => [column, i]));
  const toShow = [...asked]
    .filter((column) => known.has(column))
    .sort((a, b) => (places.get(b) ?? -1) - (places.get(a) ?? -1));
  if (toShow.length === 0) return null;

  for (const column of toShow) {
    const at = restoreIndex(visible, order, column, hidden.get(column), pinned);
    visible = [...visible.slice(0, at), column, ...visible.slice(at)];
    order = alignOrderWithVisible(order, visible, column, pinned);
    hidden.delete(column);
  }
  const noted = hidden.size !== arrangement.hidden.size;
  return { visible, order, hidden: noted ? hidden : arrangement.hidden };
}

/**
 * The columns in the order `columns` gives, which can lack some and name
 * others twice or that the table does not have: see
 * `StateActions.setColumnOrder`.
 */
export function withOrder(
  { visible, order, pinned }: Pick<ColumnArrangement, 'visible' | 'order' | 'pinned'>,
  columns: readonly string[],
): Pick<ColumnArrangement, 'visible' | 'order' | 'pinned'> {
  // The header row leaves out a name the table does not have, and the rows
  // do not: once shown, it would move the cells after it off their headers.
  const known = new Set(order);
  const given = [...new Set(columns)].filter((c) => known.has(c));
  // Hidden columns go back at their relative positions.
  const newOrder = pinnedColumnsFirst(mergeMissingColumns(given, order), pinned);
  const pinnedSet = new Set(pinned);
  const newPinned = [
    ...newOrder.filter((c) => pinnedSet.has(c)),
    ...pinned.filter((c) => !newOrder.includes(c)),
  ];
  const shown = new Set(visible);
  return {
    visible: newOrder.filter((c) => shown.has(c)),
    order: newOrder,
    pinned: newPinned.some((c, i) => c !== pinned[i]) ? newPinned : pinned,
  };
}

/**
 * `column` pinned, last of the pinned columns, or, when it is pinned,
 * unpinned, first after them. It is one of `order`.
 */
export function withPinToggled(
  arrangement: Pick<ColumnArrangement, 'visible' | 'order' | 'pinned'>,
  column: string,
): Pick<ColumnArrangement, 'visible' | 'order' | 'pinned'> {
  const { order, pinned } = arrangement;
  const others = pinned.filter((c) => c !== column);
  const newOrder = order.filter((c) => c !== column);
  newOrder.splice(others.length, 0, column);
  return withOrder(
    { ...arrangement, pinned: pinned.includes(column) ? others : [...pinned, column] },
    newOrder,
  );
}

/**
 * Everything but the columns `gone`. A hidden column next to one of them
 * keeps its name as a neighbor: see {@link withoutNeighbors}.
 */
export function withoutColumns(
  { visible, order, pinned, hidden, widths, tooltips }: ColumnArrangement,
  gone: ReadonlySet<string>,
): ColumnArrangement {
  const stays = (column: string): boolean => !gone.has(column);
  const without = <T>(map: Map<string, T>): Map<string, T> =>
    new Map([...map].filter(([column]) => stays(column)));
  const keptTooltips = without(tooltips);
  return {
    visible: visible.filter(stays),
    order: order.filter(stays),
    pinned: pinned.filter(stays),
    hidden: without(hidden),
    widths: without(widths),
    tooltips: keptTooltips.size === tooltips.size ? tooltips : keptTooltips,
  };
}

/** `hidden` with the columns `gone` no longer the neighbors of any. */
export function withoutNeighbors(
  hidden: ReadonlyMap<string, HiddenColumnInfo>,
  gone: ReadonlySet<string>,
): Map<string, HiddenColumnInfo> {
  const unlessGone = (neighbor: string | null): string | null =>
    neighbor !== null && gone.has(neighbor) ? null : neighbor;
  return new Map(
    [...hidden].map(([column, info]) => [
      column,
      {
        ...info,
        leftNeighbor: unlessGone(info.leftNeighbor),
        rightNeighbor: unlessGone(info.rightNeighbor),
      },
    ]),
  );
}

/** Everything as it was, with the column `from` called `to`. */
export function withRenamed(
  { visible, order, pinned, hidden, widths, tooltips }: ColumnArrangement,
  from: string,
  to: string,
): ColumnArrangement {
  const named = (column: string): string => (column === from ? to : column);
  const neighbor = (column: string | null): string | null => column && named(column);
  const renamed = <T>(map: Map<string, T>): Map<string, T> => {
    const copy = new Map(map);
    if (copy.has(from)) {
      copy.set(to, copy.get(from)!);
      copy.delete(from);
    }
    return copy;
  };
  return {
    visible: visible.map(named),
    order: order.map(named),
    pinned: pinned.map(named),
    hidden: new Map(
      [...renamed(hidden)].map(([column, info]) => [
        column,
        {
          column: named(info.column),
          leftNeighbor: neighbor(info.leftNeighbor),
          rightNeighbor: neighbor(info.rightNeighbor),
        },
      ]),
    ),
    widths: renamed(widths),
    tooltips: tooltips.has(from) ? renamed(tooltips) : tooltips,
  };
}

/**
 * `order` (`columnOrder`) and `visible` (`visibleColumns`) with a new column
 * `name` placed after the column `source`: right after it, past the run of
 * columns right after it that `readsSource` (the derived columns that read
 * it), so that extracts of a column stay in the order they were made,
 * `point, point_x, point_y`. The run is taken in `order`, hidden columns
 * included; any other column, hidden or not, ends it.
 *
 * A pinned source's column goes after the pinned block instead, and past
 * the run there: `columnOrder` keeps every pinned column first, and the new
 * column is not pinned. So does an unpinned source found inside the block,
 * which only an out-of-step state has.
 *
 * In `visible`, the column goes right after the last column before it in the
 * new order that is shown (first when none is), which keeps `visible` in
 * `order`'s order and a hidden source's column where the source would show.
 * A source missing from `order` puts the column last in both, as
 * `addDerivedColumn` does.
 */
export function placeAfterSource(
  name: string,
  source: string,
  order: readonly string[],
  visible: readonly string[],
  pinned: readonly string[],
  readsSource: (column: string) => boolean,
): { columnOrder: string[]; visibleColumns: string[] } {
  const at = order.indexOf(source);
  if (at < 0) return { columnOrder: [...order, name], visibleColumns: [...visible, name] };
  let insertAt = Math.max(at + 1, leadingPinnedCount(order, pinned));
  while (insertAt < order.length && readsSource(order[insertAt]!)) insertAt++;

  const shown = new Set(visible);
  let before = insertAt - 1;
  while (before >= 0 && !shown.has(order[before]!)) before--;
  const visibleAt = before < 0 ? 0 : visible.indexOf(order[before]!) + 1;
  return {
    columnOrder: [...order.slice(0, insertAt), name, ...order.slice(insertAt)],
    visibleColumns: [...visible.slice(0, visibleAt), name, ...visible.slice(visibleAt)],
  };
}

/** Where in `visible` to put the hidden `column`, `info` being what was recorded as it was hidden. */
function restoreIndex(
  visible: string[],
  order: string[],
  column: string,
  info: HiddenColumnInfo | undefined,
  pinned: readonly string[],
): number {
  // Pinned columns lead the row, in pin order, and their sticky offsets are
  // summed on that assumption. The neighbours recorded at hide time know
  // nothing of a pin made since, so an unpinned column is kept after the
  // pinned block, and a pinned column goes back to its place in pin order
  // within it, whatever its neighbours were.
  const pinnedLead = leadingPinnedCount(visible, pinned);
  const rank = pinned.indexOf(column);
  if (rank >= 0) {
    let index = 0;
    while (index < pinnedLead && pinned.indexOf(visible[index]!) < rank) index++;
    return index;
  }
  const index = info
    ? computeRestoreIndex(visible, order, info)
    : computeOrderBasedIndex(visible, order, column);
  return Math.max(index, pinnedLead);
}

/**
 * Compute restore index using columnOrder-based positioning (fallback)
 */
function computeOrderBasedIndex(visible: string[], order: string[], column: string): number {
  const orderIndex = order.indexOf(column);
  let insertIndex = 0;
  for (let i = 0; i < orderIndex; i++) {
    // i < orderIndex < order.length, so order[i] is defined.
    if (visible.includes(order[i]!)) {
      insertIndex++;
    }
  }
  return insertIndex;
}

/**
 * Compute restore index using neighbor-aware logic
 */
function computeRestoreIndex(visible: string[], order: string[], info: HiddenColumnInfo): number {
  const { leftNeighbor, rightNeighbor } = info;
  const leftIdx = leftNeighbor !== null ? visible.indexOf(leftNeighbor) : -1;
  const rightIdx = rightNeighbor !== null ? visible.indexOf(rightNeighbor) : -1;
  const leftVisible = leftIdx !== -1;
  const rightVisible = rightIdx !== -1;

  if (leftVisible && rightVisible) {
    // Both neighbors visible
    if (rightIdx === leftIdx + 1) {
      // Still adjacent — insert between them
      return rightIdx;
    }
    // Not adjacent — pick neighbor closest in columnOrder
    const colOrderIdx = order.indexOf(info.column);
    const leftOrderIdx = order.indexOf(leftNeighbor!);
    const rightOrderIdx = order.indexOf(rightNeighbor!);
    const leftDist = Math.abs(colOrderIdx - leftOrderIdx);
    const rightDist = Math.abs(colOrderIdx - rightOrderIdx);
    if (leftDist <= rightDist) {
      return leftIdx + 1; // Insert after left neighbor
    } else {
      return rightIdx; // Insert before right neighbor
    }
  }

  if (leftVisible) {
    return leftIdx + 1; // Insert after left neighbor
  }

  if (rightVisible) {
    return rightIdx; // Insert before right neighbor
  }

  // Both neighbors hidden — walk outward from columnOrder position
  const colOrderIdx = order.indexOf(info.column);
  for (let dist = 1; dist < order.length; dist++) {
    // Check right
    if (colOrderIdx + dist < order.length) {
      const candidate = order[colOrderIdx + dist]!;
      const candidateIdx = visible.indexOf(candidate);
      if (candidateIdx !== -1) {
        return candidateIdx; // Insert before this visible column
      }
    }
    // Check left
    if (colOrderIdx - dist >= 0) {
      const candidate = order[colOrderIdx - dist]!;
      const candidateIdx = visible.indexOf(candidate);
      if (candidateIdx !== -1) {
        return candidateIdx + 1; // Insert after this visible column
      }
    }
  }

  // Ultimate fallback: append at end
  return visible.length;
}

/** How many of `visible`'s leading columns are pinned. */
function leadingPinnedCount(visible: readonly string[], pinned: readonly string[]): number {
  const pinnedSet = new Set(pinned);
  let count = 0;
  while (count < visible.length && pinnedSet.has(visible[count]!)) count++;
  return count;
}

/**
 * `order` with `column` moved, only if it has to be, so that `visible` stays
 * a subsequence of it.
 *
 * `aria-colindex` numbers columns by their place in `columnOrder` and has to
 * ascend along a row, so a column shown between two neighbours must sit
 * between them in `columnOrder` too. The restore position `showColumn` picks
 * is where the column was when it was hidden, which a later reorder or pin
 * may have moved in `columnOrder`. Returns `order` itself when nothing moves.
 *
 * A moved column goes straight before its new right neighbour. Only a column
 * shown last goes after its left neighbour, and then past any pinned columns
 * that follow it: `columnOrder` keeps every pinned column, hidden ones too,
 * ahead of the rest, which `toggleColumnPin` and `showAllColumns` rely on.
 */
function alignOrderWithVisible(
  order: string[],
  visible: readonly string[],
  column: string,
  pinned: readonly string[],
): string[] {
  const at = visible.indexOf(column);
  const prev = at > 0 ? visible[at - 1] : undefined;
  const next = at >= 0 && at < visible.length - 1 ? visible[at + 1] : undefined;
  const position = order.indexOf(column);
  const prevPosition = prev === undefined ? -1 : order.indexOf(prev);
  const nextPosition = next === undefined ? order.length : order.indexOf(next);
  // A neighbour missing from `order` means the state was already out of
  // step; moving `column` would not repair it.
  if (position < 0 || (prev !== undefined && prevPosition < 0) || nextPosition < 0) return order;
  if (prevPosition < position && position < nextPosition) return order;

  const moved = order.filter((c) => c !== column);
  let insertAt: number;
  if (next !== undefined) {
    insertAt = moved.indexOf(next);
  } else {
    insertAt = moved.indexOf(prev!) + 1;
    if (!pinned.includes(column)) {
      while (insertAt < moved.length && pinned.includes(moved[insertAt]!)) insertAt++;
    }
  }
  moved.splice(insertAt, 0, column);
  return moved;
}
