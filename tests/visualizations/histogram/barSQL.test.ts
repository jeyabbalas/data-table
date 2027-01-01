import { describe, expect, it } from 'vitest';

import { barIndexSQL } from '@/visualizations/histogram/barSQL';

describe('barIndexSQL', () => {
  it('is 0 for a single bar, which asks nothing of the value', () => {
    expect(barIndexSQL('"v"', [])).toBe('0');
  });

  it('asks whether the value is before the start of the second of two bars', () => {
    expect(barIndexSQL('"v"', ['10'])).toBe('CASE WHEN "v" < 10 THEN 0 ELSE 1 END');
  });

  it('asks four times at most for 15 bars', () => {
    const sql = barIndexSQL(
      '"v"',
      Array.from({ length: 14 }, (_, i) => String(i + 1)),
    );
    let depth = 0;
    let deepest = 0;
    for (const word of sql.match(/CASE|END/g)!) {
      depth += word === 'CASE' ? 1 : -1;
      deepest = Math.max(deepest, depth);
    }
    expect(deepest).toBe(4);
    expect(sql.match(/CASE/g)).toHaveLength(14);
  });
});
