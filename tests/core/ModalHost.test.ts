/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ModalHost, __resetModalHostForTests, onAnyModalOpened } from '@/core/ModalHost';

function makeModalPair(): { backdrop: HTMLElement; dialog: HTMLElement } {
  const backdrop = document.createElement('div');
  backdrop.className = 'bd';
  const dialog = document.createElement('div');
  dialog.className = 'dg';
  const btn1 = document.createElement('button');
  btn1.textContent = 'one';
  const btn2 = document.createElement('button');
  btn2.textContent = 'two';
  const btn3 = document.createElement('button');
  btn3.textContent = 'three';
  dialog.appendChild(btn1);
  dialog.appendChild(btn2);
  dialog.appendChild(btn3);
  backdrop.appendChild(dialog);
  document.body.appendChild(backdrop);
  return { backdrop, dialog };
}

function makePanel(): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'pn';
  const input = document.createElement('input');
  input.type = 'text';
  panel.appendChild(input);
  document.body.appendChild(panel);
  return panel;
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.body.style.cssText = '';
  __resetModalHostForTests();
});

afterEach(() => {
  __resetModalHostForTests();
  document.body.innerHTML = '';
  document.body.style.cssText = '';
});

describe('ModalHost — ARIA', () => {
  it('sets role="dialog" and aria-modal on modal open; clears aria-modal on close', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({
      mode: 'modal',
      element: backdrop,
      dialog,
      labelledBy: 'title-id',
    });
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('title-id');

    host.close();
    expect(dialog.getAttribute('aria-modal')).toBeNull();
    // role persists — components set it once at construction.
  });

  it('omits aria-modal on panel open', () => {
    const panel = makePanel();
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel });
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBeNull();
    host.close();
  });
});

describe('ModalHost — stacking', () => {
  it('assigns increasing z-index to subsequently opened hosts', () => {
    const a = makeModalPair();
    const b = makeModalPair();
    const ha = new ModalHost();
    const hb = new ModalHost();
    ha.open({ mode: 'modal', element: a.backdrop, dialog: a.dialog });
    hb.open({ mode: 'modal', element: b.backdrop, dialog: b.dialog });
    const za = parseInt(a.backdrop.style.zIndex, 10);
    const zb = parseInt(b.backdrop.style.zIndex, 10);
    expect(za).toBeLessThan(zb);
  });

  it('clears inline z-index on close', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    expect(backdrop.style.zIndex).not.toBe('');
    host.close();
    expect(backdrop.style.zIndex).toBe('');
  });
});

describe('ModalHost — scroll lock', () => {
  // Dispatch a cancelable wheel event on `document` and report whether any
  // listener called preventDefault. We use dispatchEvent rather than trigger
  // helpers so we can inspect the `defaultPrevented` flag directly.
  function wheelWasBlocked(target: EventTarget): boolean {
    const ev = new Event('wheel', { bubbles: true, cancelable: true });
    target.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  it('does not mutate body.padding-right or body.overflow across modal open/close', () => {
    // Simulate scrollbar presence so any stale "compensation" code would trigger.
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
    Object.defineProperty(document.documentElement, 'clientWidth', {
      configurable: true,
      value: 1009,
    });

    const a = makeModalPair();
    const b = makeModalPair();
    const ha = new ModalHost();
    const hb = new ModalHost();

    expect(document.body.style.paddingRight).toBe('');
    expect(document.body.style.overflow).toBe('');

    ha.open({ mode: 'modal', element: a.backdrop, dialog: a.dialog });
    expect(document.body.style.paddingRight).toBe('');
    expect(document.body.style.overflow).toBe('');

    hb.open({ mode: 'modal', element: b.backdrop, dialog: b.dialog });
    expect(document.body.style.paddingRight).toBe('');
    expect(document.body.style.overflow).toBe('');

    hb.close();
    ha.close();
    expect(document.body.style.paddingRight).toBe('');
    expect(document.body.style.overflow).toBe('');
  });

  it('installs wheel/touchmove scroll prevention on first modal open and removes on last close', () => {
    const a = makeModalPair();
    const b = makeModalPair();
    const ha = new ModalHost();
    const hb = new ModalHost();

    // Before any modal opens, a wheel event outside the dialog is not blocked.
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    expect(wheelWasBlocked(outside)).toBe(false);

    ha.open({ mode: 'modal', element: a.backdrop, dialog: a.dialog });
    // Wheel outside any open dialog is now blocked.
    expect(wheelWasBlocked(outside)).toBe(true);
    // Wheel inside the open dialog is allowed (not prevented).
    expect(wheelWasBlocked(a.dialog)).toBe(false);

    hb.open({ mode: 'modal', element: b.backdrop, dialog: b.dialog });
    expect(wheelWasBlocked(outside)).toBe(true);
    expect(wheelWasBlocked(b.dialog)).toBe(false);

    hb.close();
    // One modal still open — prevention stays installed.
    expect(wheelWasBlocked(outside)).toBe(true);

    ha.close();
    // Last close — prevention removed.
    expect(wheelWasBlocked(outside)).toBe(false);
  });

  it('does not apply scroll lock in panel mode', () => {
    const panel = makePanel();
    const host = new ModalHost();

    const outside = document.createElement('div');
    document.body.appendChild(outside);

    host.open({ mode: 'panel', element: panel });
    expect(document.body.style.paddingRight).toBe('');
    expect(wheelWasBlocked(outside)).toBe(false);
    host.close();
  });
});

describe('ModalHost — Escape', () => {
  it('closes on Escape by default', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    const onClose = vi.fn();
    host.open({ mode: 'modal', element: backdrop, dialog, onClose });
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(host.isOpen).toBe(false);
  });

  // The browser closes a page's native `<dialog>` around the table on an
  // Escape that nothing prevented.
  it('keeps the browser from acting on the Escape it closes on, and only on that', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    const escape = (): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      dialog.dispatchEvent(event);
      return event;
    };
    host.open({ mode: 'modal', element: backdrop, dialog, closeOnEscape: false });
    expect(escape().defaultPrevented).toBe(false);
    host.close();
    host.open({ mode: 'modal', element: backdrop, dialog });
    expect(escape().defaultPrevented).toBe(true);
    expect(host.isOpen).toBe(false);
    expect(escape().defaultPrevented).toBe(false);
  });

  it('respects escapeGuard (returns true → skip close)', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    const onClose = vi.fn();
    host.open({
      mode: 'modal',
      element: backdrop,
      dialog,
      onClose,
      escapeGuard: () => true,
    });
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();
    expect(host.isOpen).toBe(true);
    host.close();
  });

  it('respects closeOnEscape: false', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog, closeOnEscape: false });
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.isOpen).toBe(true);
    host.close();
  });
});

describe('ModalHost — focus trap', () => {
  it('wraps Tab from last focusable to first', () => {
    const { backdrop, dialog } = makeModalPair();
    const buttons = Array.from(dialog.querySelectorAll('button'));
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    buttons[2].focus();
    expect(document.activeElement).toBe(buttons[2]);

    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true });
    dialog.dispatchEvent(ev);
    expect(document.activeElement).toBe(buttons[0]);
    host.close();
  });

  it('wraps Shift+Tab from first focusable to last', () => {
    const { backdrop, dialog } = makeModalPair();
    const buttons = Array.from(dialog.querySelectorAll('button'));
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    buttons[0].focus();
    const ev = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
    });
    dialog.dispatchEvent(ev);
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    host.close();
  });
});

describe('ModalHost — focus trap where Tab passes over buttons', () => {
  const tab = (target: Element, shiftKey = false): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  };

  // Safari's Tab stops on a button, radio or checkbox only when it has a
  // `tabindex` of its own, so without one it never lands on the last control.
  it('gives the controls Tab should stop on a tabindex, also those added later', () => {
    const { backdrop, dialog } = makeModalPair();
    dialog.insertAdjacentHTML(
      'beforeend',
      '<input type="checkbox"><input type="text"><button tabindex="-1">roving</button>' +
        '<button disabled>off</button><button hidden>gone</button>',
    );
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    const buttons = Array.from(dialog.querySelectorAll('button'));
    buttons[0]!.focus();
    expect(tab(buttons[0]!).defaultPrevented).toBe(false);
    const stops = (): string[] =>
      Array.from(
        dialog.querySelectorAll('[tabindex="0"]'),
        (el) => el.textContent || el.getAttribute('type')!,
      );
    const before = stops();
    expect(before.slice(-2)).toEqual(['checkbox', 'text']);
    expect(before).toHaveLength(5);

    const late = document.createElement('button');
    late.textContent = 'late';
    dialog.appendChild(late);
    tab(buttons[0]!);
    expect(stops()).toEqual([...before, 'late']);
    host.close();
  });

  // A click on the dialog's title, or on a gap in it, focuses the dialog.
  it('wraps Shift+Tab from the dialog itself, and leaves Tab there to the browser', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    expect(tab(dialog).defaultPrevented).toBe(false);
    expect(tab(dialog, true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dialog.querySelectorAll('button')[2]);
    host.close();
  });
});

describe('ModalHost — focus restore', () => {
  it('restores focus to the opener on close', () => {
    const opener = document.createElement('button');
    opener.textContent = 'opener';
    document.body.appendChild(opener);
    opener.focus();
    expect(document.activeElement).toBe(opener);

    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    host.close();
    expect(document.activeElement).toBe(opener);
  });

  it('gives focus back to `returnFocus`, and to the one given when opened again while open', () => {
    const [focused, first, second] = ['focused', 'first', 'second'].map((text) => {
      const button = document.createElement('button');
      button.textContent = text;
      document.body.appendChild(button);
      return button;
    });
    focused!.focus();
    const panel = makePanel();
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel, returnFocus: first });
    // A panel switched to another column opens its host again.
    host.open({ mode: 'panel', element: panel, returnFocus: second });
    expect(host.isOpen).toBe(true);

    host.close();
    expect(document.activeElement).toBe(second);
  });

  it('scrolls to the element it gives focus back to, unless told not to', () => {
    const target = document.createElement('div');
    target.tabIndex = 0;
    document.body.appendChild(target);
    const focus = vi.spyOn(target, 'focus');
    const host = new ModalHost();

    host.open({ mode: 'panel', element: makePanel(), returnFocus: target });
    host.close();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: false });

    // The grid, say, which is taller than the window: the page stays put.
    host.open({
      mode: 'panel',
      element: makePanel(),
      returnFocus: target,
      restoreFocusPreventScroll: true,
    });
    host.close();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(target);
  });

  it('falls back gracefully when opener is removed from the DOM', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    opener.remove();
    // Must not throw.
    expect(() => host.close()).not.toThrow();
  });
});

describe('ModalHost — outsideClickIgnore (panel mode)', () => {
  it('ignores clicks matching a selector', () => {
    const panel = makePanel();
    const anchor = document.createElement('button');
    anchor.className = 'my-anchor';
    document.body.appendChild(anchor);
    const host = new ModalHost();
    const onClose = vi.fn();
    host.open({
      mode: 'panel',
      element: panel,
      onClose,
      outsideClickIgnore: ['.my-anchor'],
    });

    // Flush the deferred-register so the outside-click listener is active.
    return new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        anchor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        expect(onClose).not.toHaveBeenCalled();

        // A click truly outside both the panel and the anchor closes the panel.
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        expect(onClose).toHaveBeenCalledOnce();
        resolve();
      });
    });
  });

  // CodeMirror takes its completion list away on the press that picks from it,
  // so by the time the press reaches the document its target is in no panel.
  it('ignores a press inside whose target has left the panel meanwhile', async () => {
    const panel = makePanel();
    const option = document.createElement('li');
    panel.appendChild(option);
    option.addEventListener('mousedown', () => option.remove());
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel });
    await new Promise((resolve) => requestAnimationFrame(resolve));

    option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(option.isConnected).toBe(false);
    expect(host.isOpen).toBe(true);
    host.close();
  });

  it('ignores clicks matching an element ref', () => {
    const panel = makePanel();
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    const host = new ModalHost();
    const onClose = vi.fn();
    host.open({
      mode: 'panel',
      element: panel,
      onClose,
      outsideClickIgnore: [anchor],
    });
    return new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        anchor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        expect(onClose).not.toHaveBeenCalled();
        host.close();
        resolve();
      });
    });
  });
});

describe('ModalHost — backdrop click (modal mode)', () => {
  it('closes when the backdrop element itself is clicked', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    const onClose = vi.fn();
    host.open({ mode: 'modal', element: backdrop, dialog, onClose });

    // Synthesize an event whose target is the backdrop (not the dialog).
    const ev = new MouseEvent('mousedown', { bubbles: true });
    Object.defineProperty(ev, 'target', { value: backdrop });
    backdrop.dispatchEvent(ev);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not close when a child of the dialog is clicked', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    const onClose = vi.fn();
    host.open({ mode: 'modal', element: backdrop, dialog, onClose });

    const inner = dialog.querySelector('button')!;
    const ev = new MouseEvent('mousedown', { bubbles: true });
    Object.defineProperty(ev, 'target', { value: inner });
    backdrop.dispatchEvent(ev);
    expect(onClose).not.toHaveBeenCalled();
    host.close();
  });
});

describe('ModalHost — destroy', () => {
  it('no-ops on open/close after destroy', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.destroy();
    expect(() => host.open({ mode: 'modal', element: backdrop, dialog })).not.toThrow();
    expect(host.isOpen).toBe(false);
    expect(() => host.close()).not.toThrow();
  });

  it('closing while open is safe', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    expect(() => host.destroy()).not.toThrow();
    expect(host.isOpen).toBe(false);
  });
});

describe('ModalHost — events', () => {
  it('emits opened and closed with correct payloads', () => {
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    const opened = vi.fn();
    const closed = vi.fn();
    host.events.on('opened', opened);
    host.events.on('closed', closed);
    host.open({ mode: 'modal', element: backdrop, dialog });
    expect(opened).toHaveBeenCalledWith({ stackIndex: 0 });
    host.close();
    expect(closed).toHaveBeenCalledOnce();
    expect(closed.mock.calls[0][0]).toHaveProperty('restoredFocus');
  });
});

describe('ModalHost — onAnyModalOpened', () => {
  it('fires the handler when any host opens (modal mode)', () => {
    const handler = vi.fn();
    const unsubscribe = onAnyModalOpened(handler);
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    expect(handler).toHaveBeenCalledOnce();
    host.close();
    unsubscribe();
  });

  it('fires the handler for panel mode opens too', () => {
    const handler = vi.fn();
    const unsubscribe = onAnyModalOpened(handler);
    const panel = makePanel();
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel });
    expect(handler).toHaveBeenCalledOnce();
    host.close();
    unsubscribe();
  });

  it('fires every subscribed handler on each open', () => {
    const a = vi.fn();
    const b = vi.fn();
    const unA = onAnyModalOpened(a);
    const unB = onAnyModalOpened(b);
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
    host.close();
    unA();
    unB();
  });

  it('unsubscribed handler does not fire on subsequent opens', () => {
    const handler = vi.fn();
    const unsubscribe = onAnyModalOpened(handler);
    unsubscribe();
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    expect(handler).not.toHaveBeenCalled();
    host.close();
  });

  it('a throwing handler does not block other handlers', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const thrower = vi.fn(() => {
      throw new Error('boom');
    });
    const ok = vi.fn();
    const unA = onAnyModalOpened(thrower);
    const unB = onAnyModalOpened(ok);
    const { backdrop, dialog } = makeModalPair();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    expect(thrower).toHaveBeenCalledOnce();
    expect(ok).toHaveBeenCalledOnce();
    expect(errorSpy).toHaveBeenCalled();
    host.close();
    unA();
    unB();
    errorSpy.mockRestore();
  });
});

describe('ModalHost — controls hidden by a stylesheet', () => {
  /**
   * What a browser reports for an element a stylesheet hides. jsdom applies
   * no stylesheet and has no `checkVisibility`, so the test supplies it.
   */
  function hideByStylesheet(el: HTMLElement): void {
    Object.defineProperty(el, 'checkVisibility', { configurable: true, value: () => false });
  }

  it('gives initial focus to the first control no stylesheet hides', async () => {
    const { backdrop, dialog } = makeModalPair();
    const buttons = Array.from(dialog.querySelectorAll('button'));
    hideByStylesheet(buttons[0]!);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(document.activeElement).toBe(buttons[1]);
    host.close();
  });

  it('wraps Shift+Tab from the first control no stylesheet hides', () => {
    const { backdrop, dialog } = makeModalPair();
    const buttons = Array.from(dialog.querySelectorAll('button'));
    hideByStylesheet(buttons[0]!);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    buttons[1]!.focus();
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }),
    );
    expect(document.activeElement).toBe(buttons[2]);
    host.close();
  });
});

describe('ModalHost — focus put in the dialog as it opens', () => {
  // The host gives the dialog focus a frame after it opened.
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

  it('stays on the control the caller gave it to', async () => {
    const { backdrop, dialog } = makeModalPair();
    const [first, second, third] = Array.from(dialog.querySelectorAll('button'));
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    third!.focus();
    await nextFrame();
    expect(document.activeElement).toBe(third);
    host.close();

    // An `initialFocus` too: the user may have clicked another field by then.
    host.open({ mode: 'modal', element: backdrop, dialog, initialFocus: first! });
    second!.focus();
    await nextFrame();
    expect(document.activeElement).toBe(second);
    host.close();
  });

  it('goes on from the dialog itself, and from outside it', async () => {
    const { backdrop, dialog } = makeModalPair();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    const host = new ModalHost();
    for (const el of [dialog, outside]) {
      host.open({ mode: 'modal', element: backdrop, dialog });
      el.focus();
      expect(document.activeElement).toBe(el);
      await nextFrame();
      expect(document.activeElement).toBe(dialog.querySelector('button'));
      host.close();
    }
  });

  it('stays in a control that keeps its fields in a shadow root', async () => {
    const { backdrop, dialog } = makeModalPair();
    const editor = document.createElement('div');
    dialog.appendChild(editor);
    const field = document.createElement('textarea');
    editor.attachShadow({ mode: 'open' }).appendChild(field);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    field.focus();
    await nextFrame();
    expect(document.activeElement).toBe(editor);
    expect(editor.shadowRoot!.activeElement).toBe(field);
    host.close();
  });
});

describe('ModalHost — a radio group at the end of the dialog', () => {
  function dialogEndingInRadios(checked: number | null) {
    const { backdrop, dialog } = makeModalPair();
    const radios = ['any', 'null', 'not-null'].map((value, i) => {
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'nulls';
      radio.value = value;
      radio.checked = i === checked;
      dialog.appendChild(radio);
      return radio;
    });
    return { backdrop, dialog, buttons: Array.from(dialog.querySelectorAll('button')), radios };
  }

  it.each([
    ['the checked radio', 1],
    ['the first radio when none is checked', null],
  ] as const)('wraps Tab to the first control from %s', (_label, checked) => {
    const { backdrop, dialog, buttons, radios } = dialogEndingInRadios(checked);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    // The group's one tab stop: where Tab into the group lands.
    radios[checked ?? 0]!.focus();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(buttons[0]);
    host.close();
  });

  it("wraps Shift+Tab from the first control to the group's stop", () => {
    // Checked in the middle: the last radio is not the stop.
    const { backdrop, dialog, buttons, radios } = dialogEndingInRadios(1);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    buttons[0]!.focus();
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }),
    );
    expect(document.activeElement).toBe(radios[1]);
    host.close();
  });

  it('gives no stop to a group whose checked radio is outside the dialog', () => {
    const { backdrop, dialog, buttons } = dialogEndingInRadios(null);
    const outside = document.createElement('input');
    outside.type = 'radio';
    outside.name = 'nulls';
    outside.checked = true;
    document.body.appendChild(outside);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    // Tab passes over the dialog's radios, so the last button is the end.
    buttons[2]!.focus();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(buttons[0]);
    host.close();
  });
});

describe('ModalHost — a radio group at the start of the dialog', () => {
  it('wraps Shift+Tab from whichever radio of the group has focus', () => {
    const { backdrop, dialog } = makeModalPair();
    const buttons = Array.from(dialog.querySelectorAll('button'));
    const radios = ['a', 'b', 'c'].map((value) => {
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'mode';
      radio.value = value;
      return radio;
    });
    dialog.prepend(...radios);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    // Shift+Tab into a group with nothing checked lands on its last radio.
    radios[2]!.focus();
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }),
    );
    expect(document.activeElement).toBe(buttons[2]);
    host.close();
  });
});

describe('ModalHost — controls the browser skips', () => {
  it('skips controls in a disabled fieldset', () => {
    const { backdrop, dialog } = makeModalPair();
    const buttons = Array.from(dialog.querySelectorAll('button'));
    const fieldset = document.createElement('fieldset');
    fieldset.disabled = true;
    fieldset.appendChild(document.createElement('input'));
    dialog.appendChild(fieldset);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });

    buttons[2]!.focus();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(buttons[0]);
    host.close();
  });

  it('reads a stylesheet where there is no checkVisibility', async () => {
    const style = document.createElement('style');
    style.textContent = '.gone { display: none; }';
    document.head.appendChild(style);
    const { backdrop, dialog } = makeModalPair();
    const buttons = Array.from(dialog.querySelectorAll('button'));
    const wrapper = document.createElement('div');
    wrapper.className = 'gone';
    dialog.insertBefore(wrapper, buttons[0]!);
    wrapper.appendChild(buttons[0]!);
    const host = new ModalHost();
    host.open({ mode: 'modal', element: backdrop, dialog });
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(document.activeElement).toBe(buttons[1]);
    host.close();
    style.remove();
  });
});

describe('ModalHost — inside a shadow root', () => {
  /** A panel with three buttons, and the button that opens it, in a shadow root. */
  function shadowPanel(): { shadow: ShadowRoot; opener: HTMLButtonElement; panel: HTMLElement } {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const opener = document.createElement('button');
    opener.textContent = 'open';
    const panel = document.createElement('div');
    for (const text of ['one', 'two', 'three']) {
      const button = document.createElement('button');
      button.textContent = text;
      panel.appendChild(button);
    }
    shadow.append(opener, panel);
    return { shadow, opener, panel };
  }
  const buttonsOf = (panel: HTMLElement): HTMLButtonElement[] =>
    Array.from(panel.querySelectorAll('button'));
  const tab = (target: Element, shiftKey = false): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event;
  };

  it('leaves Tab between controls to the browser, and wraps at the ends', () => {
    const { shadow, panel } = shadowPanel();
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel });
    const [first, second, last] = buttonsOf(panel);

    first!.focus();
    expect(tab(first!).defaultPrevented).toBe(false);
    second!.focus();
    expect(tab(second!, true).defaultPrevented).toBe(false);

    last!.focus();
    expect(tab(last!).defaultPrevented).toBe(true);
    expect(shadow.activeElement).toBe(first);
    expect(tab(first!, true).defaultPrevented).toBe(true);
    expect(shadow.activeElement).toBe(last);
    host.close();
  });

  it('gives focus back to the control that opened it', () => {
    const { shadow, opener, panel } = shadowPanel();
    opener.focus();
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel });
    buttonsOf(panel)[1]!.focus();
    host.close();
    expect(shadow.activeElement).toBe(opener);
  });

  it('leaves focus on the control the caller gave it to', async () => {
    const { shadow, opener, panel } = shadowPanel();
    opener.focus();
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel });
    const last = buttonsOf(panel)[2]!;
    last.focus();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(shadow.activeElement).toBe(last);
    host.close();
  });

  // The browser's own mouse events cross the shadow root's edge; at the
  // document their target is the root's host.
  const press = (target: EventTarget): void => {
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
  };
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

  it('stays open for a press inside it, and closes for one beside it in the root', async () => {
    const { shadow, panel } = shadowPanel();
    const beside = document.createElement('div');
    shadow.appendChild(beside);
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel });
    await nextFrame();
    press(buttonsOf(panel)[1]!);
    expect(host.isOpen).toBe(true);
    press(beside);
    expect(host.isOpen).toBe(false);

    host.open({ mode: 'panel', element: panel });
    await nextFrame();
    press(document.body);
    expect(host.isOpen).toBe(false);
  });

  it.each(['selector', 'element'] as const)(
    'leaves a press on the button that opened it to the button, ignored by %s',
    async (by) => {
      const { opener, panel } = shadowPanel();
      opener.className = 'opener';
      const icon = document.createElement('span');
      opener.appendChild(icon);
      const host = new ModalHost();
      host.open({
        mode: 'panel',
        element: panel,
        outsideClickIgnore: [by === 'selector' ? '.opener' : opener],
      });
      await nextFrame();
      press(icon);
      expect(host.isOpen).toBe(true);
      host.close();
    },
  );

  it('lets the wheel scroll the dialog, and nothing around it', () => {
    const { opener, panel } = shadowPanel();
    const host = new ModalHost();
    host.open({ mode: 'modal', element: panel });
    const blocked = (target: EventTarget): boolean => {
      const event = new Event('wheel', { bubbles: true, composed: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(blocked(buttonsOf(panel)[0]!)).toBe(false);
    expect(blocked(opener)).toBe(true);
    host.close();
  });

  it('gives focus back to `returnFocus` in the shadow root', () => {
    const { shadow, opener, panel } = shadowPanel();
    const host = new ModalHost();
    host.open({ mode: 'panel', element: panel, returnFocus: opener });
    buttonsOf(panel)[0]!.focus();
    host.close();
    expect(shadow.activeElement).toBe(opener);
  });
});
