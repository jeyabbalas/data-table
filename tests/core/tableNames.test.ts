import { describe, expect, it } from 'vitest';

import { sameTableName } from '@/core/tableNames';

describe('sameTableName', () => {
  it('ignores the case of ASCII letters, as DuckDB does', () => {
    expect(sameTableName('orders', 'orders')).toBe(true);
    expect(sameTableName('Orders', 'oRDERS')).toBe(true);
    expect(sameTableName('orders', 'order')).toBe(false);
    expect(sameTableName('É', 'é')).toBe(false);
  });

  it('is false when a name is missing', () => {
    expect(sameTableName(null, null)).toBe(false);
    expect(sameTableName(undefined, undefined)).toBe(false);
    expect(sameTableName('orders', null)).toBe(false);
  });
});
