/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  InteractionManager,
  type InteractiveVisualization,
} from '@/visualizations/InteractionManager';
import { intoShadowRoot } from '../helpers/shadow';

describe('InteractionManager — Escape', () => {
  /** Charts whose brush was cleared, in order. */
  let cleared: string[] = [];
  let managers: InteractionManager[] = [];

  beforeEach(() => {
    cleared = [];
    managers = [];
  });

  afterEach(() => {
    for (const manager of managers) manager.destroy();
    document.body.innerHTML = '';
  });

  const chart = (name: string, destroyed = false): InteractiveVisualization => ({
    isDestroyed: () => destroyed,
    clearBrush: () => cleared.push(name),
  });

  function manage(root?: HTMLElement): InteractionManager {
    const manager = new InteractionManager(root);
    managers.push(manager);
    return manager;
  }

  /** A table's root with a field in it, on the page, and its manager. */
  function table(): { root: HTMLElement; field: HTMLElement; manager: InteractionManager } {
    const root = document.createElement('div');
    const field = document.createElement('input');
    root.appendChild(field);
    document.body.appendChild(root);
    return { root, field, manager: manage(root) };
  }

  function escape(target: EventTarget = document.body): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  }

  it('clears the most recent brush, one a press, and takes only the presses it uses', () => {
    const { manager } = table();
    manager.pushBrush('a', chart('a'));
    manager.pushBrush('b', chart('b'));
    expect(escape().defaultPrevented).toBe(true);
    expect(cleared).toEqual(['b']);
    escape();
    expect(cleared).toEqual(['b', 'a']);
    expect(escape().defaultPrevented).toBe(false);
  });

  it('clears one brush on the page: the latest, whichever table was made first', () => {
    const first = table();
    const second = table();
    first.manager.pushBrush('a', chart('first a'));
    second.manager.pushBrush('a', chart('second a'));
    first.manager.pushBrush('b', chart('first b'));
    for (let i = 0; i < 3; i++) escape();
    expect(cleared).toEqual(['first b', 'second a', 'first a']);
  });

  it('counts a brush from when it was made, not from when its chart came back', () => {
    const first = table();
    const second = table();
    first.manager.pushBrush('a', chart('first'));
    second.manager.pushBrush('a', chart('second'));
    first.manager.replaceVisualization('a', chart('first, rebuilt'));
    escape();
    escape();
    expect(cleared).toEqual(['second', 'first, rebuilt']);
  });

  it('passes over a table whose brushes are gone', () => {
    const first = table();
    const second = table();
    first.manager.pushBrush('a', chart('first'));
    second.manager.pushBrush('a', chart('second', true));
    escape();
    expect(cleared).toEqual(['first']);
  });

  it('leaves the other tables alone while focus is in one', () => {
    const first = table();
    const second = table();
    first.manager.pushBrush('a', chart('first'));
    expect(escape(second.field).defaultPrevented).toBe(false);
    expect(cleared).toEqual([]);

    second.manager.pushBrush('a', chart('second'));
    escape(first.field);
    expect(cleared).toEqual(['first']);
  });

  it('knows its table in a shadow root', () => {
    const first = table();
    const second = table();
    intoShadowRoot(first.root);
    second.manager.pushBrush('a', chart('second'));
    escape(first.field);
    expect(cleared).toEqual([]);
    first.manager.pushBrush('a', chart('first'));
    escape(first.field);
    expect(cleared).toEqual(['first']);
  });

  it('leaves an Escape the page has used alone', () => {
    const { manager, field } = table();
    manager.pushBrush('a', chart('a'));
    field.addEventListener('keydown', (e) => e.preventDefault());
    escape(field);
    expect(cleared).toEqual([]);
  });

  it.each([
    ['dialog', null],
    ['div', 'dialog'],
    ['div', 'alertdialog'],
  ])(
    'leaves its Escape to a dialog beside the table, and not to one around it: <%s>, role %s',
    (tag, role) => {
      const { manager, root } = table();
      manager.pushBrush('a', chart('a'));
      const dialog = document.createElement(tag);
      if (role) dialog.setAttribute('role', role);
      const field = document.createElement('input');
      dialog.appendChild(field);
      document.body.appendChild(dialog);
      expect(escape(field).defaultPrevented).toBe(false);
      expect(cleared).toEqual([]);

      dialog.appendChild(intoShadowRoot(root).host);
      escape(field);
      expect(cleared).toEqual(['a']);
    },
  );

  // A click on plain text in a modal dialog leaves focus on the body.
  it('leaves an Escape to a modal dialog of the page that has no focus', () => {
    const { manager, root } = table();
    manager.pushBrush('a', chart('a'));
    const dialog = document.createElement('dialog');
    dialog.open = true;
    // jsdom has no `showModal()`.
    dialog.matches = (selector) => selector === ':modal';
    document.body.appendChild(dialog);
    escape();
    expect(cleared).toEqual([]);
    dialog.appendChild(root);
    escape();
    expect(cleared).toEqual(['a']);
  });

  it('works without a root, as an app from `/advanced` may make one', () => {
    const manager = manage();
    const { manager: other } = table();
    other.pushBrush('a', chart('table'));
    manager.pushBrush('a', chart('app'));
    escape();
    expect(cleared).toEqual(['app']);
    escape();
    expect(cleared).toEqual(['app', 'table']);
  });

  it('listens while there is a manager, and no longer', () => {
    const first = table();
    const second = table();
    second.manager.pushBrush('a', chart('second'));
    first.manager.destroy();
    first.manager.destroy();
    escape();
    expect(cleared).toEqual(['second']);
    second.manager.pushBrush('a', chart('second'));
    second.manager.destroy();
    expect(escape().defaultPrevented).toBe(false);
    expect(cleared).toEqual(['second']);
  });
});
