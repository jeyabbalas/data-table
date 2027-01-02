/**
 * @vitest-environment jsdom
 *
 * Validate in the three dialogs that hold a SQL editor: what it does while
 * DuckDB has not answered yet, and what becomes of an answer that comes after
 * the text changed, the dialog closed, or it opened again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StateActions } from '@/core/Actions';
import { __resetModalHostForTests } from '@/core/ModalHost';
import { createTableState, type TableState } from '@/core/State';
import { DefaultExpressionEditor } from '@/derived/DefaultExpressionEditor';
import { DerivedColumnEditPanel } from '@/derived/DerivedColumnEditPanel';
import { DerivedColumnModal } from '@/derived/DerivedColumnModal';
import { SQLFilterModal } from '@/filters/SQLFilterModal';

/** DuckDB's answer, in the words of the action that asked. */
type Answer = { ok: true } | { ok: false; error: string };

/** A dialog, by the few things the tests do with it. */
interface Dialog {
  root: HTMLElement;
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

interface Case {
  name: string;
  make: (state: TableState, actions: StateActions) => Dialog;
  validate: string;
  output: string;
  /** The button that a successful check brings into use. */
  submit: string;
  /** What the dialog says of a successful check. */
  says: string;
}

const editorFactory: NonNullable<
  ConstructorParameters<typeof SQLFilterModal>[2]
>['editorFactory'] = (container, context) => new DefaultExpressionEditor(container, context);

const CASES: Case[] = [
  {
    name: 'SQL filter',
    make: (state, actions) => {
      const modal = new SQLFilterModal(state, actions, { editorFactory });
      return {
        root: modal.getElement(),
        open: () => modal.open(),
        close: () => modal.close(),
        isOpen: () => modal.getIsOpen(),
        destroy: () => modal.destroy(),
      };
    },
    validate: '.dt-sql-filter-modal-validate',
    output: '.dt-sql-filter-modal-preview',
    submit: '.dt-sql-filter-modal-apply',
    says: '7 rows match',
  },
  {
    name: 'New Derived Column',
    make: (state, actions) => {
      const modal = new DerivedColumnModal(state, actions, { editorFactory });
      return {
        root: modal.getElement(),
        open: () => {
          modal.open();
          const name = modal.getElement().querySelector<HTMLInputElement>('input[type=text]')!;
          name.value = 'fresh';
          name.dispatchEvent(new Event('input', { bubbles: true }));
        },
        close: () => modal.close(),
        isOpen: () => modal.getIsOpen(),
        destroy: () => modal.destroy(),
      };
    },
    validate: '.dt-derived-modal-validate',
    output: '.dt-derived-modal-type-preview',
    submit: '.dt-derived-modal-create',
    says: 'Type: float (DOUBLE)',
  },
  {
    name: 'Edit panel',
    make: (state, actions) => {
      const anchor = document.body.appendChild(document.createElement('button'));
      const panel = new DerivedColumnEditPanel(state, actions, { editorFactory });
      return {
        root: panel.getElement(),
        open: () => panel.open('twice', anchor),
        close: () => panel.close(),
        isOpen: () => panel.getIsOpen(),
        destroy: () => panel.destroy(),
      };
    },
    validate: '.dt-derived-edit-validate',
    output: '.dt-derived-edit-type-preview',
    submit: '.dt-derived-edit-update',
    says: 'Type: float (DOUBLE)',
  },
];

/** Every promise callback that is due, and those they schedule. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe.each(CASES)('Validate in $name', ({ make, validate, output, submit, says }) => {
  let dialog: Dialog;
  /** The checks sent, in order, each waiting for its answer. */
  let sent: { sql: string; answer: (answer: Answer) => void; fail: (error: Error) => void }[];
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);

  const button = (selector: string) => dialog.root.querySelector<HTMLButtonElement>(selector)!;
  const shown = () => dialog.root.querySelector<HTMLElement>(output)!;
  const inUse = (selector: string) =>
    !button(selector).disabled && button(selector).getAttribute('aria-disabled') !== 'true';
  const type = (text: string) => {
    const textarea = dialog.root.querySelector<HTMLTextAreaElement>('.dt-expr-editor-input')!;
    textarea.value = text;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };
  /** Press Validate as a keyboard does: with focus on it. */
  const press = () => {
    button(validate).focus();
    button(validate).click();
  };

  beforeEach(() => {
    __resetModalHostForTests();
    rejections.length = 0;
    process.on('unhandledRejection', onRejection);
    sent = [];
    const ask = <T>(sql: string, read: (answer: Answer) => T) =>
      new Promise<T>((resolve, reject) => {
        sent.push({ sql, answer: (answer) => resolve(read(answer)), fail: reject });
      });
    const actions = {
      getCompletionContext: () => ({ columns: [] }),
      validateSQLFilter: (sql: string) =>
        ask(sql, (a) => (a.ok ? { valid: true, matchCount: 7 } : { valid: false, error: a.error })),
      validateExpression: (sql: string) =>
        ask(sql, (a) =>
          a.ok
            ? { valid: true, type: 'float', originalType: 'DOUBLE' }
            : { valid: false, error: a.error },
        ),
    } as unknown as StateActions;

    const state = createTableState();
    state.schema.set([
      { name: 'price', type: 'float', nullable: false, originalType: 'DOUBLE' },
      { name: 'twice', type: 'float', nullable: true, originalType: 'DOUBLE', isDerived: true },
    ]);
    state.derivedColumns.set([{ kind: 'expression', name: 'twice', expression: 'price * 2' }]);
    dialog = make(state, actions);
    document.body.appendChild(dialog.root);
    dialog.open();
    type('price * 5');
  });

  afterEach(async () => {
    dialog.destroy();
    document.body.innerHTML = '';
    await settled();
    process.off('unhandledRejection', onRejection);
    expect(rejections).toEqual([]);
  });

  it('keeps focus while it runs, takes no second press, and is back in use after', async () => {
    press();
    expect(button(validate).textContent).toBe('Validating…');
    expect(button(validate).disabled).toBe(false);
    expect(button(validate).getAttribute('aria-disabled')).toBe('true');
    button(validate).click();
    expect(sent.map((s) => s.sql)).toEqual(['price * 5']);
    expect(inUse(submit)).toBe(false);

    sent[0]!.answer({ ok: true });
    await settled();
    expect(shown().textContent).toBe(says);
    expect(button(validate).textContent).toBe('Validate');
    expect(inUse(validate)).toBe(true);
    expect(inUse(submit)).toBe(true);
    expect(document.activeElement).toBe(button(validate));
  });

  it('is back in use when the text changes while it runs, and drops that answer', async () => {
    press();
    type('price * 6');
    expect(button(validate).textContent).toBe('Validate');
    expect(inUse(validate)).toBe(true);

    sent[0]!.answer({ ok: true });
    await settled();
    expect(shown().textContent).toBe('');
    expect(inUse(submit)).toBe(false);

    press();
    sent[1]!.answer({ ok: true });
    await settled();
    expect(sent.map((s) => s.sql)).toEqual(['price * 5', 'price * 6']);
    expect(shown().textContent).toBe(says);
    expect(inUse(submit)).toBe(true);
  });

  it('drops the answer of an older check that comes after that of a newer one', async () => {
    press();
    type('price *');
    press();
    sent[1]!.answer({ ok: false, error: 'Parser Error: end of input' });
    await settled();
    sent[0]!.answer({ ok: true });
    await settled();
    expect(shown().textContent).toBe('Parser Error: end of input');
    expect(inUse(submit)).toBe(false);
  });

  it('drops an answer that comes once the dialog is closed', async () => {
    press();
    dialog.close();
    sent[0]!.answer({ ok: true });
    await settled();

    dialog.open();
    expect(shown().textContent).toBe('');
    expect(button(validate).textContent).toBe('Validate');
    expect(inUse(validate)).toBe(true);
    expect(inUse(submit)).toBe(false);
  });

  it('drops an answer that comes once the dialog is open again', async () => {
    press();
    dialog.close();
    dialog.open();
    expect(button(validate).textContent).toBe('Validate');
    expect(inUse(validate)).toBe(true);

    sent[0]!.answer({ ok: true });
    await settled();
    expect(shown().textContent).toBe('');
    expect(inUse(submit)).toBe(false);
  });

  it('shows the error of a check that is refused, or that throws', async () => {
    press();
    sent[0]!.answer({ ok: false, error: 'Binder Error: no column' });
    await settled();
    expect(shown().textContent).toBe('Binder Error: no column');
    expect(shown().style.color).toBe('var(--dt-error)');
    expect(inUse(submit)).toBe(false);

    press();
    sent[1]!.fail(new Error('the worker is gone'));
    await settled();
    expect(shown().textContent).toBe('the worker is gone');
    expect(inUse(validate)).toBe(true);
    expect(inUse(submit)).toBe(false);
  });

  it("takes the editor's error away when a check starts, and when the text changes", async () => {
    const error = () =>
      dialog.root.querySelector<HTMLElement>('.dt-expr-editor-error')!.textContent;
    press();
    sent[0]!.answer({ ok: false, error: 'Binder Error: no column' });
    await settled();
    expect(error()).toBe('Binder Error: no column');
    press();
    expect(error()).toBe('');

    sent[1]!.answer({ ok: false, error: 'Binder Error: no column' });
    await settled();
    expect(error()).toBe('Binder Error: no column');
    type('price * 6');
    expect(error()).toBe('');
  });

  it('says the answer in a live region, and says the same answer again', async () => {
    expect(shown().getAttribute('role')).toBe('status');
    press();
    sent[0]!.answer({ ok: false, error: 'Binder Error: no column' });
    await settled();

    // A screen reader passes over a live region whose text does not change,
    // so the region is empty for a frame in between.
    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(shown().textContent ?? ''));
    observer.observe(shown(), { childList: true, characterData: true, subtree: true });
    press();
    sent[1]!.answer({ ok: false, error: 'Binder Error: no column' });
    await vi.waitFor(() => {
      expect(texts).toEqual(['', 'Binder Error: no column']);
    });
    observer.disconnect();
  });
});

describe('Validate and the two forms of a derived column', () => {
  const answer = { valid: true, type: 'float', originalType: 'DOUBLE' };

  afterEach(() => {
    document.body.innerHTML = '';
    __resetModalHostForTests();
  });

  function setup() {
    const state = createTableState();
    state.totalRows.set(2);
    state.schema.set(
      ['price', 'twice', 'thrice'].map((name) => ({
        name,
        type: 'float' as const,
        nullable: true,
        originalType: 'DOUBLE',
      })),
    );
    state.derivedColumns.set([
      { kind: 'expression', name: 'twice', expression: 'price * 2' },
      { kind: 'expression', name: 'thrice', expression: 'price * 3' },
    ]);
    const pending: ((value: typeof answer) => void)[] = [];
    const actions = {
      getCompletionContext: () => ({ columns: [] }),
      validateExpression: () => new Promise((resolve) => pending.push(resolve)),
    } as unknown as StateActions;
    return { state, actions, pending };
  }

  it('drops the answer for one column once the panel shows another', async () => {
    const { state, actions, pending } = setup();
    const panel = new DerivedColumnEditPanel(state, actions, { editorFactory });
    document.body.appendChild(panel.getElement());
    const anchor = document.body.appendChild(document.createElement('button'));
    panel.open('twice', anchor);
    panel.getElement().querySelector<HTMLButtonElement>('.dt-derived-edit-validate')!.click();
    panel.open('thrice', anchor);
    pending[0]!(answer);
    await settled();

    const find = <T extends HTMLElement>(name: string) =>
      panel.getElement().querySelector<T>(`.dt-derived-edit-${name}`)!;
    expect(find('type-preview').textContent).toBe('');
    expect(find('validate').textContent).toBe('Validate');
    expect(find<HTMLButtonElement>('update').disabled).toBe(true);
    panel.destroy();
  });

  it('drops the answer once the dialog is switched to a vector', async () => {
    const { state, actions, pending } = setup();
    const modal = new DerivedColumnModal(state, actions, { editorFactory });
    const root = modal.getElement();
    document.body.appendChild(root);
    modal.open();
    const textarea = root.querySelector<HTMLTextAreaElement>('.dt-expr-editor-input')!;
    textarea.value = 'price * 5';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    const validate = root.querySelector<HTMLButtonElement>('.dt-derived-modal-validate')!;
    validate.click();
    const pick = (value: string) => {
      const radio = root.querySelector<HTMLInputElement>(`input[type=radio][value=${value}]`)!;
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    };
    pick('vector');
    pending[0]!(answer);
    await settled();
    pick('expression');
    expect(validate.textContent).toBe('Validate');
    expect(validate.disabled).toBe(false);
    expect(root.querySelector('.dt-derived-modal-type-preview')!.textContent).toBe('');
    modal.destroy();
  });
});
