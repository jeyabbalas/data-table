/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { completionListIsOpen } from '@/sql-editor/CodeMirrorExpressionEditor';
import { intoShadowRoot } from '../helpers/shadow';

const list = (): HTMLElement => {
  const el = document.createElement('div');
  el.className = 'cm-tooltip-autocomplete';
  return el;
};

describe('completionListIsOpen', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('finds the list of an editor in the page, inside the dialog or on the body', () => {
    const dialog = document.createElement('div');
    document.body.appendChild(dialog);
    expect(completionListIsOpen(dialog)).toBe(false);
    dialog.appendChild(list());
    expect(completionListIsOpen(dialog)).toBe(true);
    dialog.innerHTML = '';
    document.body.appendChild(list());
    expect(completionListIsOpen(dialog)).toBe(true);
  });

  it('finds it for a dialog in a shadow root, there or on the body', () => {
    const dialog = document.createElement('div');
    const shadow = intoShadowRoot(dialog);
    expect(completionListIsOpen(dialog)).toBe(false);
    const inside = list();
    shadow.appendChild(inside);
    expect(completionListIsOpen(dialog)).toBe(true);
    inside.remove();
    document.body.appendChild(list());
    expect(completionListIsOpen(dialog)).toBe(true);
  });
});
