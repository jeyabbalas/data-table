/**
 * The DuckDB types an app may give a column, as `types` of `sourceOptions.csv`
 * and `sourceOptions.json`. A type goes into SQL, so it is one of this list.
 */

const COLUMN_TYPES = [
  'VARCHAR',
  'BOOLEAN',
  'TINYINT',
  'SMALLINT',
  'INTEGER',
  'BIGINT',
  'HUGEINT',
  'UTINYINT',
  'USMALLINT',
  'UINTEGER',
  'UBIGINT',
  'UHUGEINT',
  'FLOAT',
  'DOUBLE',
  'DATE',
  'TIME',
  'TIMESTAMP',
  'TIMESTAMPTZ',
];

/**
 * `value` as DuckDB's name for the type, in capitals, or `undefined` if it is
 * not one an app may give.
 */
export function columnType(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const type = value.trim().toUpperCase();
  if (type === 'TIMESTAMP WITH TIME ZONE') return 'TIMESTAMPTZ';
  if (COLUMN_TYPES.includes(type)) return type;
  const decimal = /^DECIMAL\(\s*(\d{1,2})\s*,\s*(\d{1,2})\s*\)$/.exec(type);
  const width = Number(decimal?.[1]);
  const scale = Number(decimal?.[2]);
  return width >= 1 && width <= 38 && scale <= width ? `DECIMAL(${width},${scale})` : undefined;
}

/** What is wrong with the type given for `column`, for an error's message. */
export function columnTypeMessage(column: string, value: unknown): string {
  const given = typeof value === 'string' ? `"${value}"` : String(value);
  return `${given} is not a type a column can have ("${column}"); expected one of ${COLUMN_TYPES.join(', ')}, or DECIMAL(width, scale) with a width up to 38`;
}
