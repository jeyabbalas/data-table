/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { isButtonInUse, setButtonInUse } from '@/core/buttonInUse';

describe('setButtonInUse', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const button = (parent: ParentNode = document.body) =>
    parent.appendChild(document.createElement('button'));

  it('disables a button that does not have focus', () => {
    const el = button();
    setButtonInUse(el, false);
    expect(el.disabled).toBe(true);
    expect(el.hasAttribute('aria-disabled')).toBe(false);
    expect(isButtonInUse(el)).toBe(false);
  });

  it.each(['the page', 'a shadow root'])('leaves a button with focus there in %s', (where) => {
    const host = document.body.appendChild(document.createElement('div'));
    const el = button(where === 'the page' ? host : host.attachShadow({ mode: 'open' }));
    el.focus();
    setButtonInUse(el, false);
    expect(el.disabled).toBe(false);
    expect(el.getAttribute('aria-disabled')).toBe('true');
    expect(isButtonInUse(el)).toBe(false);
  });

  it('puts either back in use', () => {
    const el = button();
    setButtonInUse(el, false);
    setButtonInUse(el, true);
    expect(isButtonInUse(el)).toBe(true);

    el.focus();
    setButtonInUse(el, false);
    setButtonInUse(el, true);
    expect(isButtonInUse(el)).toBe(true);
    expect(el.hasAttribute('aria-disabled')).toBe(false);
  });

  it('disables for real once focus has gone on', () => {
    const el = button();
    el.focus();
    setButtonInUse(el, false);
    el.blur();
    setButtonInUse(el, false);
    expect(el.disabled).toBe(true);
    expect(el.hasAttribute('aria-disabled')).toBe(false);
  });
});
