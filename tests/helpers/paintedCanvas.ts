/**
 * What a chart paints, as boxes and texts: a stand-in for the 2D context of
 * jsdom's canvas, which has none. Every `clearRect` starts a new picture, so
 * `painted` holds what the last render left on the canvas.
 *
 * A letter is 5 px wide. Needs jsdom.
 */
import { vi } from 'vitest';

export interface Box {
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** How many of its corners are round. */
  round: number;
}

export interface Text {
  text: string;
  color: string;
  font: string;
  x: number;
  y: number;
  align: string;
}

export const painted: { boxes: Box[]; texts: Text[]; frames: Box[]; lines: number[] } = {
  boxes: [],
  texts: [],
  frames: [],
  lines: [],
};

/** Give every canvas made from now on this context. */
export function paintCanvases(): void {
  let path: [number, number][] = [];
  let curves = 0;
  const methods = {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: 'left',
    measureText: (text: string) => ({ width: text.length * 5 }),
    clearRect: () => {
      painted.boxes = [];
      painted.texts = [];
      painted.frames = [];
      painted.lines = [];
      methods.font = ''; // So that a text drawn without its font shows
    },
    beginPath: () => {
      path = [];
      curves = 0;
    },
    moveTo: (x: number, y: number) => path.push([x, y]),
    lineTo: (x: number, y: number) => path.push([x, y]),
    quadraticCurveTo: (_cx: number, _cy: number, x: number, y: number) => {
      path.push([x, y]);
      curves++;
    },
    rect: (x: number, y: number, width: number, height: number) =>
      path.push([x, y], [x + width, y + height]),
    fill: () => {
      const xs = path.map(([x]) => x);
      const ys = path.map(([, y]) => y);
      const [x, y] = [Math.min(...xs), Math.min(...ys)];
      const size = { width: Math.max(...xs) - x, height: Math.max(...ys) - y };
      painted.boxes.push({ color: methods.fillStyle, x, y, ...size, round: curves });
    },
    fillRect: (x: number, y: number, width: number, height: number) =>
      painted.boxes.push({ color: methods.fillStyle, x, y, width, height, round: 0 }),
    strokeRect: (x: number, y: number, width: number, height: number) =>
      painted.frames.push({ color: methods.strokeStyle, x, y, width, height, round: 0 }),
    stroke: () => painted.lines.push(path[0]![0]),
    fillText: (text: string, x: number, y: number) =>
      painted.texts.push({
        text,
        color: methods.fillStyle,
        font: methods.font,
        x,
        y,
        align: methods.textAlign,
      }),
  };
  const context = new Proxy(methods, {
    get: (target, name) => (name in target ? target[name as keyof typeof target] : () => {}),
  });
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(context);
}

/** The colors of the charts where no `--dt-*` variable is set. */
const NAMES: Record<string, string> = {
  '#3b82f6': 'blue',
  '#2563eb': 'dark blue',
  '#93c5fd': 'pale blue',
  'rgba(59, 130, 246, 0.25)': 'faint blue',
  'rgba(59, 130, 246, 0.5)': 'faint blue',
  '#f59e0b': 'amber',
  '#d97706': 'dark amber',
  '#fcd34d': 'pale amber',
  'rgba(245, 158, 11, 0.25)': 'faint amber',
  'rgba(245, 158, 11, 0.5)': 'faint amber',
  '#94a3b8': 'gray',
  '#64748b': 'dark gray',
  '#cbd5e1': 'pale gray',
  'rgba(148, 163, 184, 0.5)': 'faint gray',
  'rgba(37, 99, 235, 0.2)': 'brush',
  '#1e293b': 'black',
  '#ffffff': 'white',
};
const name = (color: string): string => NAMES[color] ?? color;

/** The boxes painted, in order: `blue 4–68, 35 high`, in whole pixels. */
export function boxes(): string[] {
  return painted.boxes.map(
    ({ color, x, width, height }) =>
      `${name(color)} ${Math.round(x)}–${Math.round(x + width)}, ${Math.round(height)} high`,
  );
}

/** The texts painted, in order: `dark gray 1 from 4`, `… to 216`, `… at 120`. */
export function texts(): string[] {
  const sides: Record<string, string> = { left: 'from', right: 'to', center: 'at' };
  return painted.texts.map(
    ({ text, color, x, align }) => `${name(color)} ${text} ${sides[align]!} ${Math.round(x)}`,
  );
}
