import { describe, it, expect, vi } from 'vitest';
import { SQLValidationError } from '@/core/errors';
import {
  dateToSQLLiteral,
  filterToSQL,
  filtersToWhereClause,
  formatSQLValue,
  quoteIdentifier,
} from '@/filters/FilterSQL';
import type { Filter } from '@/filters/FilterTypes';

// =========================================
// filterToSQL Tests
// =========================================

describe('filterToSQL', () => {
  describe('range filter', () => {
    it('should generate SQL for numeric range', () => {
      const filter: Filter = { type: 'range', column: 'price', min: 10, max: 100 };
      expect(filterToSQL(filter)).toBe('("price" >= 10 AND "price" < 100)');
    });

    it('should use <= for maxInclusive range', () => {
      const filter: Filter = {
        type: 'range',
        column: 'price',
        min: 10,
        max: 100,
        maxInclusive: true,
      };
      expect(filterToSQL(filter)).toBe('("price" >= 10 AND "price" <= 100)');
    });

    it('should generate SQL for string (ISO date) range', () => {
      const filter: Filter = {
        type: 'range',
        column: 'date',
        min: '2024-01-01',
        max: '2024-12-31',
      };
      expect(filterToSQL(filter)).toBe('("date" >= \'2024-01-01\' AND "date" < \'2024-12-31\')');
    });

    it('should use <= for time range with maxInclusive', () => {
      const filter: Filter = {
        type: 'range',
        column: 'start_time',
        min: '10:00',
        max: '12:00',
        maxInclusive: true,
      };
      expect(filterToSQL(filter)).toBe('("start_time" >= \'10:00\' AND "start_time" <= \'12:00\')');
    });

    it('should generate SQL for Date object range', () => {
      const min = new Date('2024-01-01T00:00:00.000Z');
      const max = new Date('2024-12-31T00:00:00.000Z');
      const filter: Filter = { type: 'range', column: 'created', min, max };
      expect(filterToSQL(filter)).toBe(
        '("created" >= \'2024-01-01T00:00:00.000Z\' AND "created" < \'2024-12-31T00:00:00.000Z\')',
      );
    });

    it('should prefix values with INTERVAL keyword when valueType is interval', () => {
      const filter: Filter = {
        type: 'range',
        column: 'duration',
        min: '1 day 02:00:00',
        max: '3 days 08:00:00',
        valueType: 'interval',
      };
      expect(filterToSQL(filter)).toBe(
        '("duration" >= INTERVAL \'1 day 02:00:00\' AND "duration" < INTERVAL \'3 days 08:00:00\')',
      );
    });

    it('should handle interval range with maxInclusive', () => {
      const filter: Filter = {
        type: 'range',
        column: 'duration',
        min: '01:00:00',
        max: '05:00:00',
        valueType: 'interval',
        maxInclusive: true,
      };
      expect(filterToSQL(filter)).toBe(
        '("duration" >= INTERVAL \'01:00:00\' AND "duration" <= INTERVAL \'05:00:00\')',
      );
    });

    it('should handle interval range with open lower bound', () => {
      const filter: Filter = {
        type: 'range',
        column: 'duration',
        min: -Infinity,
        max: '02:00:00',
        valueType: 'interval',
      };
      expect(filterToSQL(filter)).toBe('"duration" < INTERVAL \'02:00:00\'');
    });

    it('should handle interval range with open upper bound', () => {
      const filter: Filter = {
        type: 'range',
        column: 'duration',
        min: '01:00:00',
        max: Infinity,
        valueType: 'interval',
      };
      expect(filterToSQL(filter)).toBe('"duration" >= INTERVAL \'01:00:00\'');
    });

    it("compares the time of day with valueType 'time'", () => {
      expect(
        filterToSQL({
          type: 'range',
          column: 'pickup',
          min: '01:30:00',
          max: '06:00:00',
          valueType: 'time',
        }),
      ).toBe('(CAST("pickup" AS TIME) >= \'01:30:00\' AND CAST("pickup" AS TIME) < \'06:00:00\')');
      expect(
        filterToSQL({
          type: 'range',
          column: 'pickup',
          min: '23:00:00',
          max: '24:00:00',
          maxInclusive: true,
          minExclusive: true,
          valueType: 'time',
        }),
      ).toBe('(CAST("pickup" AS TIME) > \'23:00:00\' AND CAST("pickup" AS TIME) <= \'24:00:00\')');
    });

    it("compares the time of day with valueType 'time' and an open bound", () => {
      expect(
        filterToSQL({
          type: 'range',
          column: 'pickup',
          min: -Infinity,
          max: '17:00',
          maxInclusive: true,
          valueType: 'time',
        }),
      ).toBe('CAST("pickup" AS TIME) <= \'17:00\'');
      expect(
        filterToSQL({
          type: 'range',
          column: 'pickup',
          min: '09:00',
          max: Infinity,
          valueType: 'time',
        }),
      ).toBe('CAST("pickup" AS TIME) >= \'09:00\'');
      expect(
        filterToSQL({
          type: 'range',
          column: 'pickup',
          min: -Infinity,
          max: Infinity,
          valueType: 'time',
        }),
      ).toBe('TRUE');
    });
  });

  describe('point filter', () => {
    it('should generate SQL for string value', () => {
      const filter: Filter = { type: 'point', column: 'status', value: 'active' };
      expect(filterToSQL(filter)).toBe('"status" = \'active\'');
    });

    it('should generate SQL for number value', () => {
      const filter: Filter = { type: 'point', column: 'id', value: 42 };
      expect(filterToSQL(filter)).toBe('"id" = 42');
    });

    it('should generate SQL for boolean value', () => {
      const filter: Filter = { type: 'point', column: 'active', value: true };
      expect(filterToSQL(filter)).toBe('"active" = TRUE');
    });

    it('should generate IS NULL for null value', () => {
      const filter: Filter = { type: 'point', column: 'notes', value: null };
      expect(filterToSQL(filter)).toBe('"notes" IS NULL');
    });
  });

  describe('set filter', () => {
    it('should generate SQL for multiple values', () => {
      const filter: Filter = { type: 'set', column: 'category', values: ['A', 'B', 'C'] };
      expect(filterToSQL(filter)).toBe("\"category\" IN ('A', 'B', 'C')");
    });

    it('should return FALSE for empty array', () => {
      const filter: Filter = { type: 'set', column: 'category', values: [] };
      expect(filterToSQL(filter)).toBe('FALSE');
    });

    it('should generate SQL for single value', () => {
      const filter: Filter = { type: 'set', column: 'category', values: ['X'] };
      expect(filterToSQL(filter)).toBe('"category" IN (\'X\')');
    });

    it('should generate (IN OR IS NULL) when includeNull is true', () => {
      const filter: Filter = {
        type: 'set',
        column: 'status',
        values: ['active'],
        includeNull: true,
      };
      expect(filterToSQL(filter)).toBe('("status" IN (\'active\') OR "status" IS NULL)');
    });

    it('should generate IS NULL for empty set with includeNull', () => {
      const filter: Filter = { type: 'set', column: 'x', values: [], includeNull: true };
      expect(filterToSQL(filter)).toBe('"x" IS NULL');
    });
  });

  describe('not-set filter', () => {
    it('should generate SQL for multiple values', () => {
      const filter: Filter = { type: 'not-set', column: 'category', values: ['A', 'B'] };
      expect(filterToSQL(filter)).toBe("\"category\" NOT IN ('A', 'B')");
    });

    it('should return TRUE for empty array', () => {
      const filter: Filter = { type: 'not-set', column: 'category', values: [] };
      expect(filterToSQL(filter)).toBe('TRUE');
    });

    it('should generate (NOT IN OR IS NULL) when includeNull is true', () => {
      const filter: Filter = {
        type: 'not-set',
        column: 'active',
        values: [false],
        includeNull: true,
      };
      expect(filterToSQL(filter)).toBe('("active" NOT IN (FALSE) OR "active" IS NULL)');
    });

    it('should generate TRUE for empty not-set with includeNull (nothing excluded = everything)', () => {
      const filter: Filter = { type: 'not-set', column: 'x', values: [], includeNull: true };
      expect(filterToSQL(filter)).toBe('TRUE');
    });

    it('should NOT add IS NULL when includeNull is absent', () => {
      const filter: Filter = { type: 'not-set', column: 'category', values: ['A'] };
      expect(filterToSQL(filter)).toBe('"category" NOT IN (\'A\')');
    });

    it('should include NULLs for numeric != with includeNull', () => {
      const filter: Filter = { type: 'not-set', column: 'score', values: [5], includeNull: true };
      expect(filterToSQL(filter)).toBe('("score" NOT IN (5) OR "score" IS NULL)');
    });
  });

  describe('null filter', () => {
    it('should generate IS NULL', () => {
      const filter: Filter = { type: 'null', column: 'notes' };
      expect(filterToSQL(filter)).toBe('"notes" IS NULL');
    });
  });

  describe('not-null filter', () => {
    it('should generate IS NOT NULL', () => {
      const filter: Filter = { type: 'not-null', column: 'notes' };
      expect(filterToSQL(filter)).toBe('"notes" IS NOT NULL');
    });
  });

  describe('pattern filter', () => {
    it('should generate ILIKE for contains mode', () => {
      const filter: Filter = { type: 'pattern', column: 'name', pattern: 'test', mode: 'contains' };
      expect(filterToSQL(filter)).toBe("CAST(\"name\" AS VARCHAR) ILIKE '%test%' ESCAPE '\\'");
    });

    it('should generate ILIKE for starts mode', () => {
      const filter: Filter = { type: 'pattern', column: 'name', pattern: 'test', mode: 'starts' };
      expect(filterToSQL(filter)).toBe("CAST(\"name\" AS VARCHAR) ILIKE 'test%' ESCAPE '\\'");
    });

    it('should generate ILIKE for ends mode', () => {
      const filter: Filter = { type: 'pattern', column: 'name', pattern: 'test', mode: 'ends' };
      expect(filterToSQL(filter)).toBe("CAST(\"name\" AS VARCHAR) ILIKE '%test' ESCAPE '\\'");
    });

    it('should generate regexp_matches for regex mode', () => {
      const filter: Filter = {
        type: 'pattern',
        column: 'name',
        pattern: '^test.*$',
        mode: 'regex',
      };
      expect(filterToSQL(filter)).toBe('regexp_matches(CAST("name" AS VARCHAR), \'^test.*$\')');
    });

    it('should use ILIKE for contains/starts/ends but regexp_matches for regex', () => {
      const contains: Filter = {
        type: 'pattern',
        column: 'name',
        pattern: 'Test',
        mode: 'contains',
      };
      expect(filterToSQL(contains)).toContain('ILIKE');

      const starts: Filter = { type: 'pattern', column: 'name', pattern: 'Test', mode: 'starts' };
      expect(filterToSQL(starts)).toContain('ILIKE');

      const ends: Filter = { type: 'pattern', column: 'name', pattern: 'Test', mode: 'ends' };
      expect(filterToSQL(ends)).toContain('ILIKE');

      const regex: Filter = { type: 'pattern', column: 'name', pattern: '^Test$', mode: 'regex' };
      expect(filterToSQL(regex)).toContain('regexp_matches');
      expect(filterToSQL(regex)).not.toContain('ILIKE');
    });

    describe('ILIKE wildcard escaping', () => {
      it('should escape % in pattern', () => {
        const filter: Filter = {
          type: 'pattern',
          column: 'name',
          pattern: '50%',
          mode: 'contains',
        };
        expect(filterToSQL(filter)).toBe("CAST(\"name\" AS VARCHAR) ILIKE '%50\\%%' ESCAPE '\\'");
      });

      it('should escape _ in pattern', () => {
        const filter: Filter = {
          type: 'pattern',
          column: 'name',
          pattern: 'foo_bar',
          mode: 'contains',
        };
        expect(filterToSQL(filter)).toBe(
          "CAST(\"name\" AS VARCHAR) ILIKE '%foo\\_bar%' ESCAPE '\\'",
        );
      });

      it('should escape \\ in pattern', () => {
        const filter: Filter = {
          type: 'pattern',
          column: 'path',
          pattern: 'C:\\Users',
          mode: 'starts',
        };
        expect(filterToSQL(filter)).toBe(
          "CAST(\"path\" AS VARCHAR) ILIKE 'C:\\\\Users%' ESCAPE '\\'",
        );
      });

      it('should escape single quotes in pattern', () => {
        const filter: Filter = {
          type: 'pattern',
          column: 'name',
          pattern: "O'Brien",
          mode: 'contains',
        };
        expect(filterToSQL(filter)).toBe(
          "CAST(\"name\" AS VARCHAR) ILIKE '%O''Brien%' ESCAPE '\\'",
        );
      });

      it('should escape multiple special characters together', () => {
        const filter: Filter = {
          type: 'pattern',
          column: 'val',
          pattern: '50%_off\\',
          mode: 'ends',
        };
        expect(filterToSQL(filter)).toBe(
          "CAST(\"val\" AS VARCHAR) ILIKE '%50\\%\\_off\\\\' ESCAPE '\\'",
        );
      });

      it('should NOT escape ILIKE characters in regex mode', () => {
        const filter: Filter = {
          type: 'pattern',
          column: 'name',
          pattern: '50%_test',
          mode: 'regex',
        };
        expect(filterToSQL(filter)).toBe('regexp_matches(CAST("name" AS VARCHAR), \'50%_test\')');
      });
    });
  });

  describe('annotated filter', () => {
    it('keeps the rows of the base table’s annotated rows, of any severity', () => {
      const filter: Filter = { type: 'annotated', column: '__annotated__', table: 'orders' };
      expect(filterToSQL(filter)).toBe(
        '"__rowid__" IN (SELECT "__rowid__" FROM "__dt_annot_orders__")',
      );
      // Empty is any severity too, and so are all three named.
      expect(filterToSQL({ ...filter, severities: [] })).toBe(filterToSQL(filter));
      expect(filterToSQL({ ...filter, severities: ['info', 'error', 'warning'] })).toBe(
        filterToSQL(filter),
      );
    });

    it('tests the severity bits of the severities it names', () => {
      const base = { type: 'annotated', column: '__annotated__', table: 'orders' } as const;
      expect(filterToSQL({ ...base, severities: ['error'] })).toBe(
        '"__rowid__" IN (SELECT "__rowid__" FROM "__dt_annot_orders__" WHERE ("__mask__" & 1) <> 0)',
      );
      expect(filterToSQL({ ...base, severities: ['warning', 'info'] })).toBe(
        '"__rowid__" IN (SELECT "__rowid__" FROM "__dt_annot_orders__" WHERE ("__mask__" & 6) <> 0)',
      );
      // Named twice, or in any order, the same bits.
      expect(filterToSQL({ ...base, severities: ['error', 'warning', 'error'] })).toContain(
        '("__mask__" & 3) <> 0',
      );
    });

    it('quotes the table it derives the helper table’s name from', () => {
      const filter: Filter = { type: 'annotated', column: '__annotated__', table: 'my "t"' };
      expect(filterToSQL(filter)).toBe(
        '"__rowid__" IN (SELECT "__rowid__" FROM "__dt_annot_my ""t""__")',
      );
    });

    it('keeps no row without a table to read, or with no severity it knows (fail closed)', () => {
      const base = { type: 'annotated', column: '__annotated__' } as const;
      expect(filterToSQL(base)).toBe('FALSE');
      expect(filterToSQL({ ...base, table: '' })).toBe('FALSE');
      expect(filterToSQL({ ...base, table: 'a\0b' })).toBe('FALSE');
      expect(
        filterToSQL({ ...base, table: 't', severities: ['fatal'] as unknown as ['error'] }),
      ).toBe('FALSE');
    });
  });

  describe('unknown filter type', () => {
    it('should return FALSE and log error (fail closed)', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const filter = { type: 'unknown', column: 'x' } as unknown as Filter;
      expect(filterToSQL(filter)).toBe('FALSE');
      expect(errorSpy).toHaveBeenCalledWith('Unknown filter type: unknown');
      errorSpy.mockRestore();
    });
  });
});

// =========================================
// filtersToWhereClause Tests
// =========================================

describe('filtersToWhereClause', () => {
  it('should return empty string for empty array', () => {
    expect(filtersToWhereClause([])).toBe('');
  });

  it('should generate SQL for single filter', () => {
    const filters: Filter[] = [{ type: 'point', column: 'status', value: 'active' }];
    expect(filtersToWhereClause(filters)).toBe('"status" = \'active\'');
  });

  it('should AND-join multiple filters on different columns', () => {
    const filters: Filter[] = [
      { type: 'range', column: 'price', min: 10, max: 100 },
      { type: 'point', column: 'active', value: true },
      { type: 'null', column: 'deleted_at' },
    ];
    const result = filtersToWhereClause(filters);
    expect(result).toBe(
      '("price" >= 10 AND "price" < 100) AND "active" = TRUE AND "deleted_at" IS NULL',
    );
  });

  it('should exclude specified column', () => {
    const filters: Filter[] = [
      { type: 'range', column: 'price', min: 10, max: 100 },
      { type: 'point', column: 'status', value: 'active' },
    ];
    const result = filtersToWhereClause(filters, 'price');
    expect(result).toBe('"status" = \'active\'');
    expect(result).not.toContain('price');
  });

  it('should return empty string when excluding the only filter', () => {
    const filters: Filter[] = [{ type: 'range', column: 'price', min: 10, max: 100 }];
    expect(filtersToWhereClause(filters, 'price')).toBe('');
  });

  it('never excludes an annotated filter, even for a column of its key’s name', () => {
    const filters: Filter[] = [
      { type: 'annotated', column: '__annotated__', table: 't' },
      { type: 'point', column: 'status', value: 'active' },
    ];
    const annotated = '"__rowid__" IN (SELECT "__rowid__" FROM "__dt_annot_t__")';
    expect(filtersToWhereClause(filters, 'status')).toBe(annotated);
    expect(filtersToWhereClause(filters, '__annotated__')).toBe(
      `${annotated} AND "status" = 'active'`,
    );
  });
});

// =========================================
// quoteIdentifier Tests
// =========================================

describe('quoteIdentifier', () => {
  it('should wrap name in double quotes', () => {
    expect(quoteIdentifier('price')).toBe('"price"');
  });

  it('should escape embedded double quotes by doubling them', () => {
    expect(quoteIdentifier('col"name')).toBe('"col""name"');
  });

  it('should handle multiple embedded double quotes', () => {
    expect(quoteIdentifier('a"b"c')).toBe('"a""b""c"');
  });

  it('should handle name that is just a double quote', () => {
    expect(quoteIdentifier('"')).toBe('""""');
  });

  // ---- Phase 1 security hardening ----

  it('throws INVALID_IDENTIFIER on empty string', () => {
    expect(() => quoteIdentifier('')).toThrow(SQLValidationError);
    try {
      quoteIdentifier('');
    } catch (err) {
      expect(err).toBeInstanceOf(SQLValidationError);
      expect((err as SQLValidationError).code).toBe('INVALID_IDENTIFIER');
    }
  });

  it('throws INVALID_IDENTIFIER on embedded NUL byte', () => {
    expect(() => quoteIdentifier('col\0name')).toThrow(SQLValidationError);
    try {
      quoteIdentifier('col\0name');
    } catch (err) {
      expect((err as SQLValidationError).code).toBe('INVALID_IDENTIFIER');
    }
  });

  it('throws INVALID_IDENTIFIER on a NUL-only identifier', () => {
    expect(() => quoteIdentifier('\0')).toThrow(SQLValidationError);
  });

  it('preserves surrogate pairs (emoji) unchanged', () => {
    // 'a😀b' → "a😀b" — surrogate halves must not be split.
    const id = quoteIdentifier('a😀b');
    expect(id).toBe('"a😀b"');
  });

  it('preserves non-ASCII Unicode unchanged', () => {
    expect(quoteIdentifier('café')).toBe('"café"');
    expect(quoteIdentifier('значение')).toBe('"значение"');
  });

  it('preserves leading and trailing whitespace (DuckDB owns trimming)', () => {
    expect(quoteIdentifier('  col  ')).toBe('"  col  "');
  });

  it('preserves non-NUL ASCII control chars (DuckDB will reject if it dislikes them)', () => {
    // 0x01 SOH; we do not strip silently. DuckDB will throw at parse time.
    expect(quoteIdentifier('a\x01b')).toBe('"a\x01b"');
  });
});

// =========================================
// formatSQLValue Edge Cases
// =========================================

describe('formatSQLValue', () => {
  it('should return NULL for Infinity', () => {
    expect(formatSQLValue(Infinity)).toBe('NULL');
  });

  it('should return NULL for -Infinity', () => {
    expect(formatSQLValue(-Infinity)).toBe('NULL');
  });

  it('should return NULL for NaN', () => {
    expect(formatSQLValue(NaN)).toBe('NULL');
  });

  it('should return NULL for null', () => {
    expect(formatSQLValue(null)).toBe('NULL');
  });

  it('should return NULL for undefined', () => {
    expect(formatSQLValue(undefined)).toBe('NULL');
  });

  it('should format finite numbers normally', () => {
    expect(formatSQLValue(42)).toBe('42');
    expect(formatSQLValue(3.14)).toBe('3.14');
    expect(formatSQLValue(0)).toBe('0');
    expect(formatSQLValue(-7)).toBe('-7');
  });

  it('writes a fraction DuckDB would misread as a DECIMAL with an exponent', () => {
    // More than 15 significant digits: the cast to DOUBLE can be one off.
    expect(formatSQLValue(0.9998616592038773)).toBe('0.9998616592038773e0');
    expect(formatSQLValue(-1234.5678901234567)).toBe('-1234.5678901234567e0');
    // A FLOAT's value, as JavaScript reads it: so can the cast to FLOAT.
    expect(formatSQLValue(Math.fround(0.7))).toBe('0.699999988079071e0');
    expect(formatSQLValue(1.0009765625)).toBe('1.0009765625e0');
  });

  it('leaves every other number plain', () => {
    // As a DOUBLE, 0.7 is no FLOAT, and 0.5281087482 can miss a DECIMAL(38,20).
    for (const value of [0.7, 19.99, 0.5281087482, 123456789012.345, 0.000001, 0.5, 1234.5]) {
      expect(formatSQLValue(value)).toBe(String(value));
    }
    // Whole numbers, and numbers String() gives an exponent already.
    expect(formatSQLValue(1234567890123456800)).toBe('1234567890123456800');
    expect(formatSQLValue(1.2345678901234566e-9)).toBe('1.2345678901234566e-9');
    expect(formatSQLValue(1e21)).toBe('1e+21');
  });

  it('should escape single quotes in strings', () => {
    expect(formatSQLValue("O'Brien")).toBe("'O''Brien'");
  });

  it('should format booleans', () => {
    expect(formatSQLValue(true)).toBe('TRUE');
    expect(formatSQLValue(false)).toBe('FALSE');
  });

  it('should format Date objects as ISO strings', () => {
    const d = new Date('2024-06-15T12:00:00.000Z');
    expect(formatSQLValue(d)).toBe("'2024-06-15T12:00:00.000Z'");
  });

  it('writes a Date past year 9999 without the + that toISOString gives it', () => {
    // DuckDB rejects '+012000-01-01T…' (`invalid date field format`), which
    // failed every query the filter was in, and reads '12000-01-01T…'.
    const d = new Date('+012000-01-01T00:00:00.000Z');
    expect(d.toISOString()).toBe('+012000-01-01T00:00:00.000Z');
    expect(formatSQLValue(d)).toBe("'12000-01-01T00:00:00.000Z'");
    expect(formatSQLValue(new Date('+275760-09-13T00:00:00.000Z'))).toBe(
      "'275760-09-13T00:00:00.000Z'",
    );
    expect(
      filterToSQL({
        type: 'range',
        column: 'd',
        min: new Date('2024-01-01T00:00:00.000Z'),
        max: d,
        maxInclusive: true,
      }),
    ).toBe(`("d" >= '2024-01-01T00:00:00.000Z' AND "d" <= '12000-01-01T00:00:00.000Z')`);
  });

  it('writes a Date from before year 1 to 9999 as toISOString does', () => {
    // DuckDB reads these as written: '-000043-…' is 44 BC, '0000-…' 1 BC.
    for (const iso of [
      '-271821-04-20T00:00:00.000Z',
      '-000043-03-15T00:00:00.000Z',
      '0000-01-01T00:00:00.000Z',
      '0050-06-15T00:00:00.000Z',
      '2024-06-15T12:00:00.000Z',
      '9999-12-31T23:59:59.999Z',
    ]) {
      expect(dateToSQLLiteral(new Date(iso))).toBe(iso);
    }
    expect(dateToSQLLiteral(new Date('+010000-01-01T00:00:00.000Z'))).toBe(
      '10000-01-01T00:00:00.000Z',
    );
  });

  // Temporal string values (used in derived column vector insertion)
  it('should quote date strings for DuckDB DATE columns', () => {
    expect(formatSQLValue('2024-01-15')).toBe("'2024-01-15'");
    expect(formatSQLValue('1970-01-01')).toBe("'1970-01-01'");
    expect(formatSQLValue('2099-12-31')).toBe("'2099-12-31'");
  });

  it('should quote time strings for DuckDB TIME columns', () => {
    expect(formatSQLValue('14:30:00')).toBe("'14:30:00'");
    expect(formatSQLValue('00:00:00')).toBe("'00:00:00'");
    expect(formatSQLValue('23:59:59.999')).toBe("'23:59:59.999'");
  });

  it('should quote timestamp strings for DuckDB TIMESTAMP columns', () => {
    expect(formatSQLValue('2024-01-15 10:30:00')).toBe("'2024-01-15 10:30:00'");
    expect(formatSQLValue('2024-01-15T10:30:00')).toBe("'2024-01-15T10:30:00'");
    expect(formatSQLValue('2024-01-15 10:30:00.123')).toBe("'2024-01-15 10:30:00.123'");
  });

  it('should quote interval strings for DuckDB INTERVAL columns', () => {
    expect(formatSQLValue('1 day')).toBe("'1 day'");
    expect(formatSQLValue('2 hours 30 minutes')).toBe("'2 hours 30 minutes'");
    expect(formatSQLValue('1 year 6 months')).toBe("'1 year 6 months'");
  });

  it('should quote UUID strings for DuckDB UUID columns', () => {
    expect(formatSQLValue('550e8400-e29b-41d4-a716-446655440000')).toBe(
      "'550e8400-e29b-41d4-a716-446655440000'",
    );
  });

  it('should quote decimal strings for DuckDB DECIMAL columns', () => {
    expect(formatSQLValue('123.456')).toBe("'123.456'");
    expect(formatSQLValue('-0.5')).toBe("'-0.5'");
  });

  // ---- Phase 1 security hardening ----

  it('emits BIGINT as bare numeric literal (no quotes)', () => {
    expect(formatSQLValue(42n)).toBe('42');
    expect(formatSQLValue(0n)).toBe('0');
    expect(formatSQLValue(-1n)).toBe('-1');
    // BIGINT range bound — must not be quoted.
    expect(formatSQLValue(9223372036854775807n)).toBe('9223372036854775807');
  });

  it('keeps adversarial single-quote strings inside the literal', () => {
    const adversarial = "a' OR 1=1 --";
    expect(formatSQLValue(adversarial)).toBe("'a'' OR 1=1 --'");
  });

  it('keeps SQL-injection-shaped strings sandboxed', () => {
    expect(formatSQLValue("'); DROP TABLE x; --")).toBe("'''); DROP TABLE x; --'");
  });

  it('passes through HTML-shaped strings (SQL escaping does not touch HTML)', () => {
    // formatSQLValue's job is SQL-literal safety, not HTML safety. Confirms
    // the contract: payload is preserved, only single quotes are escaped.
    expect(formatSQLValue('<img src=x onerror=alert(1)>')).toBe("'<img src=x onerror=alert(1)>'");
  });
});

// =========================================
// filterToSQL Edge Cases
// =========================================

describe('filterToSQL edge cases', () => {
  describe('open-bound range filters', () => {
    it('should generate upper-bound only for open lower bound', () => {
      const filter: Filter = { type: 'range', column: 'x', min: -Infinity, max: 50 };
      expect(filterToSQL(filter)).toBe('"x" < 50');
    });

    it('should generate upper-bound with <= for maxInclusive', () => {
      const filter: Filter = {
        type: 'range',
        column: 'x',
        min: -Infinity,
        max: 50,
        maxInclusive: true,
      };
      expect(filterToSQL(filter)).toBe('"x" <= 50');
    });

    it('should generate lower-bound only for open upper bound', () => {
      const filter: Filter = { type: 'range', column: 'x', min: 10, max: Infinity };
      expect(filterToSQL(filter)).toBe('"x" >= 10');
    });

    it('should generate > for minExclusive with open upper bound', () => {
      const filter: Filter = {
        type: 'range',
        column: 'x',
        min: 10,
        max: Infinity,
        minExclusive: true,
      };
      expect(filterToSQL(filter)).toBe('"x" > 10');
    });

    it('should generate TRUE for fully open range', () => {
      const filter: Filter = { type: 'range', column: 'x', min: -Infinity, max: Infinity };
      expect(filterToSQL(filter)).toBe('TRUE');
    });
  });

  describe('regex with special characters', () => {
    it('should escape single quotes in regex pattern', () => {
      const filter: Filter = { type: 'pattern', column: 'name', pattern: "O'Brien", mode: 'regex' };
      expect(filterToSQL(filter)).toBe("regexp_matches(CAST(\"name\" AS VARCHAR), 'O''Brien')");
    });

    it('should handle regex with multiple single quotes', () => {
      const filter: Filter = {
        type: 'pattern',
        column: 'x',
        pattern: "it's a 'test'",
        mode: 'regex',
      };
      expect(filterToSQL(filter)).toBe(
        "regexp_matches(CAST(\"x\" AS VARCHAR), 'it''s a ''test''')",
      );
    });
  });

  describe('not-set edge cases', () => {
    it('should return TRUE for empty not-set without includeNull', () => {
      const filter: Filter = { type: 'not-set', column: 'x', values: [] };
      expect(filterToSQL(filter)).toBe('TRUE');
    });

    it('should return TRUE for empty not-set with includeNull explicitly false', () => {
      const filter: Filter = { type: 'not-set', column: 'x', values: [], includeNull: false };
      expect(filterToSQL(filter)).toBe('TRUE');
    });
  });

  describe('column names with special characters', () => {
    it('should safely handle column names with double quotes', () => {
      const filter: Filter = { type: 'point', column: 'col"name', value: 42 };
      expect(filterToSQL(filter)).toBe('"col""name" = 42');
    });

    it('should safely handle column names with double quotes in range filter', () => {
      const filter: Filter = { type: 'range', column: 'a"b', min: 1, max: 10 };
      expect(filterToSQL(filter)).toBe('("a""b" >= 1 AND "a""b" < 10)');
    });

    it('should safely handle column names with double quotes in set filter', () => {
      const filter: Filter = { type: 'set', column: 'col"', values: ['x'] };
      expect(filterToSQL(filter)).toBe('"col""" IN (\'x\')');
    });

    it('should safely handle column names with double quotes in pattern filter', () => {
      const filter: Filter = {
        type: 'pattern',
        column: 'col"name',
        pattern: 'test',
        mode: 'contains',
      };
      expect(filterToSQL(filter)).toBe(
        'CAST("col""name" AS VARCHAR) ILIKE \'%test%\' ESCAPE \'\\\'',
      );
    });

    it('should safely handle column names with double quotes in null filter', () => {
      const filter: Filter = { type: 'null', column: 'col"name' };
      expect(filterToSQL(filter)).toBe('"col""name" IS NULL');
    });
  });

  describe('raw-sql filter', () => {
    it('should wrap raw SQL in parentheses', () => {
      const filter: Filter = {
        type: 'raw-sql',
        column: '__raw_sql_abc__',
        sql: 'age > 30',
        id: 'abc',
      };
      expect(filterToSQL(filter)).toBe('(age > 30)');
    });

    it('should handle complex SQL with OR clauses', () => {
      const filter: Filter = {
        type: 'raw-sql',
        column: '__raw_sql_def__',
        sql: "sex = 'male' OR age <= 18",
        id: 'def',
      };
      expect(filterToSQL(filter)).toBe("(sex = 'male' OR age <= 18)");
    });

    it('should pass through SQL as-is without escaping', () => {
      const filter: Filter = {
        type: 'raw-sql',
        column: '__raw_sql_ghi__',
        sql: '"height" IS NULL OR "height" < 140',
        id: 'ghi',
      };
      expect(filterToSQL(filter)).toBe('("height" IS NULL OR "height" < 140)');
    });
  });

  describe('filtersToWhereClause with raw-sql', () => {
    it('should never exclude raw-sql filters when excludeColumn is set', () => {
      const filters: Filter[] = [
        { type: 'range', column: 'price', min: 10, max: 100 },
        { type: 'raw-sql', column: '__raw_sql_abc__', sql: 'age > 30', id: 'abc' },
      ];
      // Excluding 'price' should keep the raw-sql filter
      const result = filtersToWhereClause(filters, 'price');
      expect(result).toBe('(age > 30)');
    });

    it('should include raw-sql filters alongside other filters', () => {
      const filters: Filter[] = [
        { type: 'range', column: 'price', min: 10, max: 100 },
        { type: 'raw-sql', column: '__raw_sql_abc__', sql: 'age > 30', id: 'abc' },
      ];
      const result = filtersToWhereClause(filters);
      expect(result).toBe('("price" >= 10 AND "price" < 100) AND (age > 30)');
    });

    it('should AND multiple raw-sql filters together', () => {
      const filters: Filter[] = [
        { type: 'raw-sql', column: '__raw_sql_a__', sql: 'age > 30', id: 'a' },
        { type: 'raw-sql', column: '__raw_sql_b__', sql: 'status = 1', id: 'b' },
      ];
      const result = filtersToWhereClause(filters);
      expect(result).toBe('(age > 30) AND (status = 1)');
    });

    // Phase 5 — explicit precedence test. The exclusion predicate prefers the
    // raw-sql carve-out over the column-name match, even when the synthesised
    // raw-sql column key would be a literal collision target.
    it('does not exclude a raw-sql filter even when excludeColumn matches its synthetic key', () => {
      const filters: Filter[] = [
        { type: 'range', column: 'price', min: 10, max: 100 },
        { type: 'raw-sql', column: '__raw_sql_xyz__', sql: 'age > 30', id: 'xyz' },
      ];
      const result = filtersToWhereClause(filters, '__raw_sql_xyz__');
      // The raw-sql filter still appears alongside the kept range filter.
      expect(result).toBe('("price" >= 10 AND "price" < 100) AND (age > 30)');
    });
  });
});

// ==========================================
// Phase 5 — additional filter coverage
// ==========================================

describe('Phase 5 — filter coverage gaps', () => {
  describe('pattern filter NULL handling', () => {
    // DuckDB's ILIKE / regexp_matches return NULL when the column value is
    // NULL (3-valued logic). The library emits the predicate without an
    // explicit `IS NOT NULL` guard — NULL rows are excluded naturally by
    // the WHERE clause's NULL-as-FALSE semantics. Lock that no `IS NULL`
    // accidentally creeps into the emit (which would invert the semantics).
    it('contains mode does not emit an IS NULL guard', () => {
      const filter: Filter = {
        type: 'pattern',
        column: 'name',
        pattern: 'smith',
        mode: 'contains',
      };
      const sql = filterToSQL(filter);
      expect(sql).toContain('ILIKE');
      expect(sql).not.toMatch(/IS NULL/i);
      expect(sql).not.toMatch(/IS NOT NULL/i);
    });

    it('starts mode does not emit an IS NULL guard', () => {
      const filter: Filter = { type: 'pattern', column: 'name', pattern: 'A', mode: 'starts' };
      expect(filterToSQL(filter)).not.toMatch(/IS NULL/i);
    });

    it('ends mode does not emit an IS NULL guard', () => {
      const filter: Filter = { type: 'pattern', column: 'name', pattern: 'son', mode: 'ends' };
      expect(filterToSQL(filter)).not.toMatch(/IS NULL/i);
    });

    it('regex mode does not emit an IS NULL guard', () => {
      const filter: Filter = { type: 'pattern', column: 'name', pattern: '^a.*z$', mode: 'regex' };
      const sql = filterToSQL(filter);
      expect(sql).toContain('regexp_matches');
      expect(sql).not.toMatch(/IS NULL/i);
    });
  });

  describe('special characters in value-side payloads', () => {
    it('point with single-quoted string value escapes by doubling', () => {
      const filter: Filter = { type: 'point', column: 'name', value: "O'Brien" };
      expect(filterToSQL(filter)).toBe("\"name\" = 'O''Brien'");
    });

    it('point with backslash in string is preserved literally', () => {
      // formatSQLValue does NOT escape backslashes — DuckDB's default string
      // literal lacks E'…' interpretation, so a backslash is just a backslash.
      const filter: Filter = { type: 'point', column: 'path', value: 'C:\\Users\\name' };
      expect(filterToSQL(filter)).toBe('"path" = \'C:\\Users\\name\'');
    });

    it('point with newline in string is preserved literally', () => {
      const filter: Filter = { type: 'point', column: 'note', value: 'a\nb' };
      expect(filterToSQL(filter)).toBe('"note" = \'a\nb\'');
    });

    it('set with mixed-type values escapes quotes per element', () => {
      const filter: Filter = { type: 'set', column: 'tag', values: ["O'Brien", 42, true, null] };
      // null in `set.values` is formatted as the literal NULL token by formatSQLValue.
      expect(filterToSQL(filter)).toBe("\"tag\" IN ('O''Brien', 42, TRUE, NULL)");
    });

    it('not-set with single-quoted strings escapes per element', () => {
      const filter: Filter = { type: 'not-set', column: 'tag', values: ["it's", 'plain'] };
      expect(filterToSQL(filter)).toBe("\"tag\" NOT IN ('it''s', 'plain')");
    });

    it('formatSQLValue rejects neither a semicolon nor an embedded "--" — escapes single quotes only', () => {
      // Both are valid string contents in a SQL literal once quotes are doubled.
      // DuckDB will not re-interpret them as a statement terminator or comment
      // because they are inside the literal. Documents the trust boundary.
      const filter: Filter = { type: 'point', column: 'note', value: "x'; DROP TABLE t; --" };
      expect(filterToSQL(filter)).toBe("\"note\" = 'x''; DROP TABLE t; --'");
    });
  });

  describe('range with Date bounds and inclusive upper', () => {
    it('Date min, Date max, maxInclusive emits ISO literals with closed upper bound', () => {
      const min = new Date('2024-01-01T00:00:00.000Z');
      const max = new Date('2025-01-01T00:00:00.000Z');
      const filter: Filter = {
        type: 'range',
        column: 'created_at',
        min,
        max,
        maxInclusive: true,
      };
      expect(filterToSQL(filter)).toBe(
        '("created_at" >= \'2024-01-01T00:00:00.000Z\' AND "created_at" <= \'2025-01-01T00:00:00.000Z\')',
      );
    });

    it('Date min with Infinity max collapses to single-side predicate', () => {
      const min = new Date('2024-01-01T00:00:00.000Z');
      const filter: Filter = { type: 'range', column: 'created_at', min, max: Infinity };
      expect(filterToSQL(filter)).toBe('"created_at" >= \'2024-01-01T00:00:00.000Z\'');
    });
  });

  describe('range with bigint bounds', () => {
    it('bigint min/max emits bare numeric literals (no quotes)', () => {
      const filter: Filter = {
        type: 'range',
        column: 'rowid',
        min: 0n as unknown as number,
        max: 9007199254740993n as unknown as number,
      };
      // The discriminator types `min`/`max` as `number | string | Date` but the
      // SQL formatter accepts bigint via formatSQLValue, so this exercises the
      // formatter even though TypeScript would normally reject the input.
      expect(filterToSQL(filter)).toBe('("rowid" >= 0 AND "rowid" < 9007199254740993)');
    });
  });
});

// ==========================================
// valueType: 'text' — comparing a column's DuckDB text
// ==========================================

describe("filterToSQL with valueType: 'text'", () => {
  describe('point filter', () => {
    it('compares the column cast to VARCHAR with a text literal', () => {
      const filter: Filter = {
        type: 'point',
        column: 'tags',
        value: '[red, green]',
        valueType: 'text',
      };
      expect(filterToSQL(filter)).toBe(`CAST("tags" AS VARCHAR) = '[red, green]'`);
    });

    it('doubles every single quote in the value', () => {
      // DuckDB writes a quote inside a nested string as \' — the backslash
      // stays as it is, the quote is doubled.
      const filter: Filter = {
        type: 'point',
        column: 'point',
        value: "{'x': 1.25, 'y': 0.58, 'tier': 'it\\'s'}",
        valueType: 'text',
      };
      expect(filterToSQL(filter)).toBe(
        `CAST("point" AS VARCHAR) = '{''x'': 1.25, ''y'': 0.58, ''tier'': ''it\\''s''}'`,
      );
    });

    it('keeps IS NULL on the column itself for a null value', () => {
      const filter: Filter = { type: 'point', column: 'tags', value: null, valueType: 'text' };
      expect(filterToSQL(filter)).toBe('"tags" IS NULL');
    });

    it('takes a number, a boolean or a bigint as text, never as a bare literal', () => {
      // A bare 42 would make DuckDB cast the column's text to INTEGER, which
      // fails on any text that is not a number.
      expect(filterToSQL({ type: 'point', column: 'u', value: 42, valueType: 'text' })).toBe(
        `CAST("u" AS VARCHAR) = '42'`,
      );
      expect(filterToSQL({ type: 'point', column: 'v', value: true, valueType: 'text' })).toBe(
        `CAST("v" AS VARCHAR) = 'true'`,
      );
      const big = { type: 'point', column: 'v', value: 9007199254740993n, valueType: 'text' };
      expect(filterToSQL(big as unknown as Filter)).toBe(
        `CAST("v" AS VARCHAR) = '9007199254740993'`,
      );
    });

    it('takes a Date by its ISO string', () => {
      const value = new Date('2024-06-01T12:00:00.000Z');
      expect(filterToSQL({ type: 'point', column: 'v', value, valueType: 'text' })).toBe(
        `CAST("v" AS VARCHAR) = '2024-06-01T12:00:00.000Z'`,
      );
    });

    it('quotes an odd column name inside the cast', () => {
      const filter: Filter = { type: 'point', column: 'my "col"', value: 'x', valueType: 'text' };
      expect(filterToSQL(filter)).toBe(`CAST("my ""col""" AS VARCHAR) = 'x'`);
    });

    it('leaves a filter without valueType comparing the value', () => {
      expect(filterToSQL({ type: 'point', column: 'tags', value: '[red, green]' })).toBe(
        `"tags" = '[red, green]'`,
      );
    });
  });

  describe('set filter', () => {
    it('compares the text with IN', () => {
      const filter: Filter = {
        type: 'set',
        column: 'tier_list',
        values: ['[NULL]', "['NULL']"],
        valueType: 'text',
      };
      expect(filterToSQL(filter)).toBe(`CAST("tier_list" AS VARCHAR) IN ('[NULL]', '[''NULL'']')`);
    });

    it('adds IS NULL on the column itself with includeNull', () => {
      const filter: Filter = {
        type: 'set',
        column: 'tags',
        values: ['[]'],
        includeNull: true,
        valueType: 'text',
      };
      expect(filterToSQL(filter)).toBe(`(CAST("tags" AS VARCHAR) IN ('[]') OR "tags" IS NULL)`);
    });

    it('formats every value as text, a null one as NULL', () => {
      const filter: Filter = {
        type: 'set',
        column: 'u',
        values: [0, '0', false, null, "it's"],
        valueType: 'text',
      };
      expect(filterToSQL(filter)).toBe(
        `CAST("u" AS VARCHAR) IN ('0', '0', 'false', NULL, 'it''s')`,
      );
    });

    it('keeps the empty set as it is', () => {
      expect(filterToSQL({ type: 'set', column: 'x', values: [], valueType: 'text' })).toBe(
        'FALSE',
      );
      expect(
        filterToSQL({
          type: 'set',
          column: 'x',
          values: [],
          includeNull: true,
          valueType: 'text',
        }),
      ).toBe('"x" IS NULL');
    });
  });

  describe('not-set filter', () => {
    it('compares the text with NOT IN', () => {
      const filter: Filter = {
        type: 'not-set',
        column: 'attrs',
        values: ['{k1=1, k2=2}', '{}'],
        valueType: 'text',
      };
      expect(filterToSQL(filter)).toBe(`CAST("attrs" AS VARCHAR) NOT IN ('{k1=1, k2=2}', '{}')`);
    });

    it('adds IS NULL on the column itself with includeNull', () => {
      const filter: Filter = {
        type: 'not-set',
        column: 'v',
        values: [42],
        includeNull: true,
        valueType: 'text',
      };
      expect(filterToSQL(filter)).toBe(`(CAST("v" AS VARCHAR) NOT IN ('42') OR "v" IS NULL)`);
    });

    it('keeps the empty set as it is', () => {
      expect(filterToSQL({ type: 'not-set', column: 'x', values: [], valueType: 'text' })).toBe(
        'TRUE',
      );
    });
  });

  it('joins with other filters in a WHERE clause', () => {
    const filters: Filter[] = [
      { type: 'point', column: 'u', value: '0', valueType: 'text' },
      { type: 'range', column: 'id', min: 0, max: 10 },
    ];
    expect(filtersToWhereClause(filters)).toBe(
      `CAST("u" AS VARCHAR) = '0' AND ("id" >= 0 AND "id" < 10)`,
    );
  });
});
