/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mountOver, portalTargetFor } from '@/core/portal';
import { intoShadowRoot } from '../helpers/shadow';

/** A `<dialog>`; jsdom has no `showModal()`, so what `:modal` says is set by hand. */
function makeDialog(modal: boolean): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.matches = (selector) => (selector === ':modal' ? modal : false);
  document.body.appendChild(dialog);
  return dialog;
}

describe('portalTargetFor', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is the body for a table in the page, in no document, or in a dialog that is not modal', () => {
    const table = document.createElement('div');
    expect(portalTargetFor(table)).toBe(document.body);
    document.body.appendChild(table);
    expect(portalTargetFor(table)).toBe(document.body);
    makeDialog(false).appendChild(table);
    expect(portalTargetFor(table)).toBe(document.body);
  });

  it('is the closest modal dialog around the table', () => {
    const outer = makeDialog(true);
    const inner = makeDialog(true);
    const open = makeDialog(false);
    const table = document.createElement('div');
    outer.appendChild(inner);
    inner.appendChild(open);
    open.appendChild(table);
    expect(portalTargetFor(table)).toBe(inner);
  });

  it('is the modal dialog around the shadow root the table is in', () => {
    const dialog = makeDialog(true);
    const table = document.createElement('div');
    dialog.appendChild(intoShadowRoot(table).host);
    expect(portalTargetFor(table)).toBe(dialog);
  });

  it('takes an open dialog for a modal one where the browser has no `:modal`', () => {
    const dialog = makeDialog(true);
    dialog.matches = () => {
      throw new SyntaxError('unknown pseudo-class');
    };
    const table = document.createElement('div');
    dialog.appendChild(table);
    expect(portalTargetFor(table)).toBe(dialog);
    dialog.open = false;
    expect(portalTargetFor(table)).toBe(document.body);
  });
});

describe('mountOver', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('follows the table into a modal dialog and out of it, and stays put otherwise', () => {
    const dialog = makeDialog(true);
    const table = document.createElement('div');
    const panel = document.createElement('div');
    document.body.appendChild(table);
    mountOver(table, panel);
    expect(panel.parentNode).toBe(document.body);

    // Appending it again would drop its focus and scroll position.
    const after = document.createElement('div');
    document.body.appendChild(after);
    mountOver(table, panel);
    expect(panel.nextSibling).toBe(after);

    dialog.appendChild(table);
    mountOver(table, panel);
    expect(panel.parentNode).toBe(dialog);
    document.body.appendChild(table);
    mountOver(table, panel);
    expect(panel.parentNode).toBe(document.body);
  });

  it('mounts in the target it is given, wherever the table is', () => {
    const target = document.createElement('div');
    const table = document.createElement('div');
    makeDialog(true).appendChild(table);
    const panel = document.createElement('div');
    mountOver(table, panel, target);
    expect(panel.parentNode).toBe(target);
  });
});
