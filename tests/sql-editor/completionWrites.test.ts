/**
 * @vitest-environment jsdom
 *
 * What the completion list of a SQL editor offers, and what an entry writes
 * into the text, in an editor that is typed into and picked from.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  currentCompletions,
  setSelectedCompletion,
  startCompletion,
} from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { createSqlExtensions } from '@/sql-editor/extensions';

const NAMES = [
  'price',
  'Order Total',
  'order',
  'Left',
  'unit-price',
  '2024',
  'größe',
  'élan',
  'नाम',
  'say "hi"',
];

// CodeMirror measures the text a frame after it changes, and jsdom has no rects.
beforeAll(() => {
  document.createRange = () =>
    ({
      setStart: () => {},
      setEnd: () => {},
      commonAncestorContainer: document.body,
      getBoundingClientRect: () => new DOMRect(),
      getClientRects: () => [],
    }) as unknown as Range;
});

let view: EditorView | undefined;
afterEach(() => {
  view?.destroy();
  view = undefined;
  document.body.innerHTML = '';
});

/** An editor holding `text`, in which `|` is the cursor; its last key was just typed. */
function editor(text: string, names: readonly string[] = NAMES): EditorView {
  const at = text.indexOf('|');
  const doc = text.replace('|', '');
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: doc.slice(0, at - 1) + doc.slice(at),
      selection: { anchor: at - 1 },
      extensions: [
        createSqlExtensions({
          columns: names.map((name) => ({ name, type: '', isDerived: false })),
        }),
        autocompletion({ interactionDelay: 0, activateOnTypingDelay: 0 }),
      ],
    }),
  });
  view.dispatch({
    changes: { from: at - 1, insert: doc[at - 1]! },
    selection: { anchor: at },
    userEvent: 'input.type',
  });
  return view;
}

/** What the list offers, `[]` if it does not open. */
async function offered(text: string, explicit = false): Promise<string[]> {
  const v = editor(text);
  if (explicit) startCompletion(v);
  // Long enough for a source to be asked, and the list to open.
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(completionStatus(v.state)).not.toBe('pending');
  return currentCompletions(v.state).map((c) => c.label);
}

/** The text once the entry `label` is picked, with the cursor as `|`. */
async function pick(text: string, label: string, explicit = false): Promise<string> {
  const v = editor(text);
  if (explicit) startCompletion(v);
  await vi.waitFor(() => expect(completionStatus(v.state)).toBe('active'));
  const index = currentCompletions(v.state).findIndex((c) => c.label === label);
  expect(index, `${label} is offered`).toBeGreaterThanOrEqual(0);
  v.dispatch({ effects: setSelectedCompletion(index) });
  expect(acceptCompletion(v)).toBe(true);
  const doc = v.state.doc.toString();
  const { head } = v.state.selection.main;
  return `${doc.slice(0, head)}|${doc.slice(head)}`;
}

describe('a column picked from the list', () => {
  it.each([
    ['pri|', 'price', 'price|'],
    ['Ord|', 'Order Total', '"Order Total"|'],
    ['ord|', 'order', '"order"|'],
    ['lef|', 'Left', '"Left"|'],
    ['uni| > 5', 'unit-price', '"unit-price"| > 5'],
    ['say|', 'say "hi"', '"say ""hi"""|'],
    ['grö|', 'größe', 'größe|'],
    ['éla|', 'élan', 'élan|'],
    ['ना|', 'नाम', 'नाम|'],
  ])('%s, %s: writes %s', async (text, label, written) => {
    expect(await pick(text, label)).toBe(written);
  });

  it.each([
    ['"Ord|', 'Order Total', '"Order Total"|'],
    ['"Order T|', 'Order Total', '"Order Total"|'],
    ['1 + "pri|', 'price', '1 + "price"|'],
    ['"20|', '2024', '"2024"|'],
    // An editor that closes brackets wrote the second quote.
    ['"Ord|"', 'Order Total', '"Order Total"|'],
    ['"Ord|" > 5', 'Order Total', '"Order Total"| > 5'],
    ['"Ord| > 5 AND price < 3', 'Order Total', '"Order Total"| > 5 AND price < 3'],
  ])('%s, %s, after a quote: writes %s', async (text, label, written) => {
    expect(await pick(text, label)).toBe(written);
  });

  it('is offered for a lone quote when asked for', async () => {
    expect(await offered('"|')).toEqual([]);
    expect([...(await offered('"|', true))].sort()).toEqual([...NAMES].sort());
  });

  it('is offered alone after a quote', async () => {
    expect(await offered('"o|')).toEqual(expect.arrayContaining(['order', 'Order Total']));
    expect(await offered('"abs|')).toEqual([]);
  });

  it('is written as it is in a string and in a comment', async () => {
    expect(await pick(`'Ord|'`, 'Order Total')).toBe(`'Order Total|'`);
    expect(await pick('-- Ord|', 'Order Total')).toBe('-- Order Total|');
  });
});

describe('what the list offers', () => {
  it.each(['price > 64|', 'price > 10|', 'price > 2|', 'price > 1.5|', 'price > 1e5|', '8a|'])(
    'nothing after a number: %s',
    async (text) => {
      expect(await offered(text)).toEqual([]);
      expect(await offered(text, true)).toEqual([]);
    },
  );

  it('functions whose name holds a number, for their first letter', async () => {
    expect(await offered('log1|')).toContain('log10');
    expect(await offered('log1|')).not.toContain('price');
  });

  it('no keyword for the end of a word with other letters than a to z', async () => {
    // lang-sql sees "er" in "größer", and would write "größERROR".
    expect(await offered('größer|')).toEqual([]);
    expect(await offered('er|')).toContain('ERROR');
  });

  it('keywords and functions as before for a plain word', async () => {
    const labels = await offered('ab|');
    expect(labels).toEqual(expect.arrayContaining(['abs', 'ABS']));
  });

  it.each(['1 + |', '64 |'])('everything on request where no word is: %s', async (text) => {
    const labels = await offered(text, true);
    expect(labels).toEqual(expect.arrayContaining(['price', 'Order Total', 'abs']));
  });
});
