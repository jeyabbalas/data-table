/**
 * InteractionManager - LIFO interaction stack with Escape key handling
 *
 * Maintains a stack of active brush/selection interactions across all visualizations.
 * Pressing Escape clears the most recent interaction (LIFO order).
 *
 * The managers of a page share one `keydown` listener, which picks the one an
 * Escape belongs to: a listener each cleared one interaction per table.
 *
 * Previously lived in demo code — now part of the library so consumers
 * don't have to reimplement it.
 *
 * @example
 * import { InteractionManager } from '@jeyabbalas/data-table/advanced';
 *
 * const im = new InteractionManager(tableElement);
 * im.pushBrush('age', ageHistogram);
 * // Escape clears most recent; or manually:
 * im.clearLast();
 *
 * @see CrossfilterCoordinator
 */

import { isModalDialog } from '../core/portal';

/**
 * Capability marker — visualizations that expose `clearBrush()` for
 * brush-style range selection. Combined with {@link SelectionCapable} into
 * {@link InteractiveVisualization}; subclass implementers picking one or both
 * capabilities should reference this from their `implements` clause.
 */
export interface BrushCapable {
  clearBrush(): void;
}

/**
 * Capability marker — visualizations that expose `clearSelection()` for
 * discrete-value selection. See {@link BrushCapable}.
 */
export interface SelectionCapable {
  clearSelection(): void;
}

/** A visualization that supports at least one of brush or selection clearing */
export type InteractiveVisualization = (BrushCapable | SelectionCapable) & {
  isDestroyed(): boolean;
};

/** An active interaction on the stack */
interface ActiveInteraction {
  type: 'brush' | 'selection';
  columnName: string;
  visualization: InteractiveVisualization;
  /** Counts up over every manager on the page, so the latest can be told. */
  order: number;
}

const DIALOG_SELECTOR = 'dialog, [role="dialog"], [role="alertdialog"]';

/** Whether `ancestor` holds `el`, also in a shadow root somewhere inside it. */
function holds(ancestor: Element, el: Element): boolean {
  for (let node: Element | null = el; node;) {
    if (ancestor.contains(node)) return true;
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return false;
}

/**
 * LIFO interaction stack for per-column brush / selection state across all
 * mounted visualizations. Listens on the document so pressing Escape clears
 * the most recent interaction: with focus in the table the manager was made
 * for, that table's; with focus in no table, the most recent on the page. An
 * Escape that something has used (`defaultPrevented`), or that belongs to a
 * dialog the table is not in, clears nothing. Composed by the facade; reach
 * for it directly only when wiring custom visualization shells.
 */
export class InteractionManager {
  /** Every manager on the page not yet destroyed, in no order that matters. */
  private static readonly all = new Set<InteractionManager>();
  private static made = 0;

  private stack: ActiveInteraction[] = [];
  private readonly root: HTMLElement | null;

  /**
   * @param root The element that holds the table and its charts. Without it
   * the manager cannot tell focus in its own table, or a dialog around it,
   * from others, and answers each Escape that no table with focus takes.
   */
  constructor(root?: HTMLElement) {
    this.root = root ?? null;
    if (InteractionManager.all.size === 0) {
      document.addEventListener('keydown', InteractionManager.onKeydown);
    }
    InteractionManager.all.add(this);
  }

  private static readonly onKeydown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (!InteractionManager.answering(e)?.clearLast()) return;
    e.stopPropagation();
    e.preventDefault();
  };

  /** The manager whose interaction an Escape clears, if there is one. */
  private static answering(e: KeyboardEvent): InteractionManager | null {
    const path = e.composedPath();
    // The dialogs it may be for: those around focus, and any that is modal,
    // as a click on plain text in one leaves focus on the body.
    const dialogs = [
      ...path.filter((n): n is Element => n instanceof Element && n.matches(DIALOG_SELECTOR)),
      ...Array.from(document.querySelectorAll('dialog')).filter(isModalDialog),
    ];
    let latest: InteractionManager | null = null;
    let latestOrder = 0;
    for (const manager of InteractionManager.all) {
      const { root } = manager;
      const mayAnswer = !root || dialogs.every((dialog) => holds(dialog, root));
      if (root && path.includes(root)) return mayAnswer ? manager : null;
      const order = mayAnswer ? manager.lastOrder() : 0;
      if (order > latestOrder) {
        latest = manager;
        latestOrder = order;
      }
    }
    return latest;
  }

  /** When the interaction `clearLast` would clear was made; 0 for none. */
  private lastOrder(): number {
    return this.stack.filter((i) => !i.visualization.isDestroyed()).at(-1)?.order ?? 0;
  }

  /**
   * Push a brush interaction onto the stack.
   * Removes any existing interaction for the same column first.
   */
  pushBrush(columnName: string, viz: InteractiveVisualization): void {
    this.removeColumn(columnName);
    this.push({ type: 'brush', columnName, visualization: viz });
  }

  /**
   * Push a selection interaction onto the stack.
   * Removes any existing interaction for the same column first.
   */
  pushSelection(columnName: string, viz: InteractiveVisualization): void {
    this.removeColumn(columnName);
    this.push({ type: 'selection', columnName, visualization: viz });
  }

  private push(interaction: Omit<ActiveInteraction, 'order'>): void {
    this.stack.push({ ...interaction, order: ++InteractionManager.made });
  }

  /**
   * Remove all interactions for a given column (does not clear the visualizations).
   */
  removeColumn(columnName: string): void {
    this.stack = this.stack.filter((i) => i.columnName !== columnName);
  }

  /**
   * Point a column's interactions at another visualization without moving
   * them on the stack. The facade uses it when a column's chart is destroyed
   * and later re-created, as the column scrolls out of view and back, so
   * Escape still clears interactions in the order they were made.
   *
   * @returns whether the column had an interaction on the stack.
   */
  replaceVisualization(columnName: string, viz: InteractiveVisualization): boolean {
    let found = false;
    for (const interaction of this.stack) {
      if (interaction.columnName !== columnName) continue;
      interaction.visualization = viz;
      found = true;
    }
    return found;
  }

  /**
   * Clear and remove all interactions for a given column.
   * Unlike removeColumn(), this also calls clearBrush/clearSelection on the visualization.
   */
  clearColumn(columnName: string): void {
    const remaining: ActiveInteraction[] = [];
    for (const interaction of this.stack) {
      if (interaction.columnName === columnName && !interaction.visualization.isDestroyed()) {
        if (interaction.type === 'brush' && 'clearBrush' in interaction.visualization) {
          interaction.visualization.clearBrush();
        } else if ('clearSelection' in interaction.visualization) {
          interaction.visualization.clearSelection();
        }
      } else if (interaction.columnName !== columnName) {
        remaining.push(interaction);
      }
    }
    this.stack = remaining;
  }

  /**
   * Clear the most recent interaction (LIFO).
   * Returns true if an interaction was cleared, false if the stack was empty.
   */
  clearLast(): boolean {
    // Prune destroyed visualizations from the top of the stack
    while (this.stack.length > 0) {
      const last = this.stack[this.stack.length - 1]!;
      if (last.visualization.isDestroyed()) {
        this.stack.pop();
        continue;
      }

      this.stack.pop();
      if (last.type === 'brush' && 'clearBrush' in last.visualization) {
        last.visualization.clearBrush();
      } else if ('clearSelection' in last.visualization) {
        last.visualization.clearSelection();
      }
      return true;
    }
    return false;
  }

  /** Get the number of active interactions */
  get size(): number {
    return this.stack.length;
  }

  /** Clear all interactions from the stack (does not clear the visualizations) */
  clear(): void {
    this.stack.length = 0;
  }

  /** Destroy the manager, removing the keyboard listener */
  destroy(): void {
    this.stack.length = 0;
    if (!InteractionManager.all.delete(this) || InteractionManager.all.size > 0) return;
    document.removeEventListener('keydown', InteractionManager.onKeydown);
  }
}
