/**
 * Every function the SQL editors offer, run once in DuckDB, with what its
 * description says of it. `duckdbFunctionDetails.test.ts` checks the shape of
 * the list; this one would have caught a function DuckDB does not have, and
 * `even()` described as a test for even numbers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DUCKDB_FUNCTION_DETAILS } from '@/sql-editor/duckdbFunctionDetails';
import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';

/**
 * An expression and its value, as DuckDB casts it to text; `null` for NULL.
 * An aggregate reads {@link ROWS}; a window function gives the values of its
 * rows in order.
 */
const EXAMPLES: Record<string, [expression: string, value: string | null]> = {
  // ---- Aggregate ----
  avg: ['avg(x)', '3.0'],
  count: ['(count(x), count(*))', '(3, 4)'],
  count_star: ['count_star()', '4'],
  // The row with the NULL comes first, then last.
  first: ['first(x ORDER BY abs(id - 3))', null],
  last: ['last(x ORDER BY -abs(id - 3))', null],
  max: ['max(x)', '4.0'],
  min: ['min(x)', '1.0'],
  sum: ['sum(x)', '9.0'],
  string_agg: [`string_agg(s, '-' ORDER BY id)`, 'a-b-b'],
  group_concat: [`group_concat(s ORDER BY id)`, 'a,b,b'],
  approx_count_distinct: ['approx_count_distinct(s)', '2'],
  approx_quantile: ['approx_quantile(x, 0.5)', '4.0'],
  median: ['median(x)', '4.0'],
  mode: ['mode(s)', 'b'],
  stddev: ['stddev(x) = stddev_samp(x)', 'true'],
  stddev_pop: ['round(stddev_pop(x), 4)', '1.4142'],
  stddev_samp: ['round(stddev_samp(x), 4)', '1.7321'],
  variance: ['variance(x) = var_samp(x)', 'true'],
  var_pop: ['round(var_pop(x), 4)', '2.0'],
  var_samp: ['round(var_samp(x), 4)', '3.0'],
  corr: ['round(corr(x, x * 2), 4)', '1.0'],
  covar_pop: ['round(covar_pop(x, x), 4)', '2.0'],
  covar_samp: ['round(covar_samp(x, x), 4)', '3.0'],
  entropy: ['round(entropy(s), 4)', '0.9183'],
  kurtosis: ['round(kurtosis(id), 4)', '-1.2'],
  skewness: ['round(skewness(id), 4)', '0.0'],
  bit_and: ['bit_and(id + 3)', '4'],
  bit_or: ['bit_or(id)', '7'],
  bit_xor: ['bit_xor(id)', '4'],
  bool_and: ["bool_and(s <> 'c')", 'true'],
  bool_or: [`bool_or(s = 'a')`, 'true'],
  histogram: ['histogram(s)', '{a=1, b=2}'],
  list: ['list(x ORDER BY id)', '[1.0, 4.0, NULL, 4.0]'],
  array_agg: ['array_agg(x ORDER BY id)', '[1.0, 4.0, NULL, 4.0]'],

  // ---- Numeric / Math ----
  abs: ['abs(-3)', '3'],
  acos: ['round(acos(0), 4)', '1.5708'],
  asin: ['round(asin(1), 4)', '1.5708'],
  atan: ['round(atan(1), 4)', '0.7854'],
  atan2: ['round(atan2(1, -1), 4)', '2.3562'],
  cbrt: ['cbrt(27)', '3.0'],
  ceil: ['ceil(1.2)', '2'],
  ceiling: ['ceiling(1.2)', '2'],
  cos: ['cos(0)', '1.0'],
  cot: ['round(cot(pi() / 4), 4)', '1.0'],
  degrees: ['degrees(pi())', '180.0'],
  exp: ['round(exp(1), 4)', '2.7183'],
  floor: ['floor(-1.2)', '-2'],
  greatest: ['greatest(1, NULL, 3)', '3'],
  least: ['least(3, NULL, 1)', '1'],
  ln: ['ln(exp(2))', '2.0'],
  log: ['log(1000)', '3.0'],
  log2: ['log2(8)', '3.0'],
  log10: ['log10(1000)', '3.0'],
  pi: ['round(pi(), 4)', '3.1416'],
  pow: ['pow(2, 3)', '8.0'],
  power: ['power(2, 3)', '8.0'],
  radians: ['radians(180) = pi()', 'true'],
  random: ['random() >= 0 AND random() < 1', 'true'],
  round: ['round(3.14159, 2)', '3.14'],
  sign: ['[sign(-5), sign(0), sign(5)]', '[-1, 0, 1]'],
  sin: ['sin(0)', '0.0'],
  sqrt: ['sqrt(9)', '3.0'],
  tan: ['round(tan(pi() / 4), 4)', '1.0'],
  trunc: ['[trunc(-1.79), trunc(-1.79, 1)]', '[-1.0, -1.7]'],
  factorial: ['factorial(5)', '120'],
  even: ['[even(2), even(3), even(-2.1)]', '[2.0, 4.0, -4.0]'],
  isnan: [`isnan('nan'::DOUBLE)`, 'true'],
  isinf: [`isinf('-inf'::DOUBLE)`, 'true'],
  isfinite: [
    `[isfinite(1.0), isfinite('nan'::DOUBLE), isfinite('inf'::DOUBLE)]`,
    '[true, false, false]',
  ],

  // ---- String ----
  ascii: [`ascii('é')`, '233'],
  chr: ['chr(233)', 'é'],
  concat: [`concat('a', NULL, 'b')`, 'ab'],
  concat_ws: [`concat_ws('-', 'a', NULL, 'b')`, 'a-b'],
  contains: [`contains('haystack', 'st')`, 'true'],
  format: [`format('{} of {}', 1, 2)`, '1 of 2'],
  left: [`left('abcd', 2)`, 'ab'],
  length: [`length('grün')`, '4'],
  lower: [`lower('ÀB')`, 'àb'],
  lpad: [`lpad('7', 3, '0')`, '007'],
  ltrim: [`[ltrim('  a '), ltrim('xxa', 'x')]`, `['a ', a]`],
  md5: [`md5('')`, 'd41d8cd98f00b204e9800998ecf8427e'],
  position: [`[position('b' IN 'abc'), position('z' IN 'abc')]`, '[2, 0]'],
  prefix: [`prefix('abc', 'ab')`, 'true'],
  printf: [`printf('%03d', 7)`, '007'],
  regexp_extract: [
    `[regexp_extract('a12b3', '[0-9]+'), regexp_extract('a12b3', 'a([0-9])', 1)]`,
    '[12, 1]',
  ],
  regexp_full_match: [
    `[regexp_full_match('ab', 'a'), regexp_full_match('ab', 'a.')]`,
    '[false, true]',
  ],
  regexp_matches: [`regexp_matches('ab', 'b')`, 'true'],
  regexp_replace: [
    `[regexp_replace('aa', 'a', 'b'), regexp_replace('aa', 'a', 'b', 'g')]`,
    '[ba, bb]',
  ],
  repeat: [`repeat('ab', 2)`, 'abab'],
  replace: [`replace('aXbX', 'X', '-')`, 'a-b-'],
  reverse: [`reverse('abc')`, 'cba'],
  right: [`right('abcd', 2)`, 'cd'],
  rpad: [`rpad('7', 3, '0')`, '700'],
  rtrim: [`rtrim('axx', 'x')`, 'a'],
  split_part: [`split_part('a,b,c', ',', 2)`, 'b'],
  starts_with: [`starts_with('abc', 'ab')`, 'true'],
  string_split: [`string_split('a,b', ',')`, '[a, b]'],
  strip_accents: [`strip_accents('mühle')`, 'muhle'],
  strlen: [`strlen('grün')`, '5'],
  substr: [`substr('abcd', 2, 2)`, 'bc'],
  substring: [`substring('abcd', 2, 2)`, 'bc'],
  suffix: [`suffix('abc', 'bc')`, 'true'],
  trim: [`trim('xax', 'x')`, 'a'],
  unicode: [`unicode('é')`, '233'],
  upper: [`upper('àb')`, 'ÀB'],
  levenshtein: [`levenshtein('kitten', 'sitting')`, '3'],
  jaccard: [`jaccard('abcd', 'cdef')`, '0.3333333333333333'],
  jaro_winkler_similarity: [`jaro_winkler_similarity('duck', 'duck')`, '1.0'],

  // ---- Date / Time ----
  age: [`age(TIMESTAMP '2024-03-01', TIMESTAMP '2024-01-31')`, '1 month 1 day'],
  current_date: ['typeof(current_date)', 'DATE'],
  current_time: ['typeof(current_time)', 'TIME WITH TIME ZONE'],
  current_timestamp: ['current_timestamp = now()', 'true'],
  // A month begins between the two days, though no whole month lies there.
  date_diff: [`date_diff('month', DATE '2024-01-31', DATE '2024-02-01')`, '1'],
  datediff: [`datediff('month', DATE '2024-01-31', DATE '2024-02-01')`, '1'],
  date_part: [`date_part('month', DATE '2024-02-01')`, '2'],
  datepart: [`datepart('month', DATE '2024-02-01')`, '2'],
  date_sub: [
    `[date_sub('month', DATE '2024-01-31', DATE '2024-02-01'), date_sub('month', DATE '2024-01-31', DATE '2024-03-31')]`,
    '[0, 2]',
  ],
  date_trunc: [`date_trunc('month', DATE '2024-02-17')`, '2024-02-01 00:00:00'],
  datetrunc: [`datetrunc('month', DATE '2024-02-17')`, '2024-02-01 00:00:00'],
  dayname: [`dayname(DATE '2024-01-07')`, 'Sunday'],
  epoch: [`epoch(TIMESTAMP '1970-01-01 00:01:00.5')`, '60.5'],
  epoch_ms: [`epoch_ms(TIMESTAMP '1970-01-01 00:00:01')`, '1000'],
  epoch_us: [`epoch_us(TIMESTAMP '1970-01-01 00:00:01')`, '1000000'],
  epoch_ns: [`epoch_ns(TIMESTAMP '1970-01-01 00:00:01')`, '1000000000'],
  extract: [`extract(year FROM DATE '2024-02-17')`, '2024'],
  last_day: [`last_day(DATE '2024-02-17')`, '2024-02-29'],
  make_date: ['make_date(2024, 2, 17)', '2024-02-17'],
  make_time: ['make_time(1, 2, 3.5)', '01:02:03.5'],
  make_timestamp: [
    '[make_timestamp(2024, 2, 17, 1, 2, 3), make_timestamp(1000000)]',
    `['2024-02-17 01:02:03', '1970-01-01 00:00:01']`,
  ],
  monthname: [`monthname(DATE '2024-02-17')`, 'February'],
  now: ['typeof(now())', 'TIMESTAMP WITH TIME ZONE'],
  strftime: [`strftime(DATE '2024-02-17', '%d/%m/%Y')`, '17/02/2024'],
  strptime: [`strptime('17/02/2024', '%d/%m/%Y')`, '2024-02-17 00:00:00'],
  time_bucket: [
    `time_bucket(INTERVAL 15 MINUTE, TIMESTAMP '2024-02-17 01:20:00')`,
    '2024-02-17 01:15:00',
  ],
  today: ['today() = current_date', 'true'],
  year: [`year(DATE '2024-02-17')`, '2024'],
  month: [`month(DATE '2024-02-17')`, '2'],
  day: [`day(DATE '2024-02-17')`, '17'],
  hour: [`hour(TIME '23:59:58')`, '23'],
  minute: [`minute(TIME '23:59:58')`, '59'],
  second: [`second(TIME '23:59:58.9')`, '58'],
  millennium: [`millennium(DATE '2024-02-17')`, '3'],
  century: [`century(DATE '2024-02-17')`, '21'],
  decade: [`decade(DATE '2024-02-17')`, '202'],
  quarter: [`quarter(DATE '2024-04-01')`, '2'],
  dayofweek: [`[dayofweek(DATE '2024-01-07'), dayofweek(DATE '2024-01-13')]`, '[0, 6]'],
  dayofyear: [`dayofyear(DATE '2024-12-31')`, '366'],
  // 2021-01-01 is in the last ISO week of 2020.
  week: [`week(DATE '2021-01-01')`, '53'],
  weekday: [`[weekday(DATE '2024-01-07'), weekday(DATE '2024-01-13')]`, '[0, 6]'],
  weekofyear: [`weekofyear(DATE '2021-01-01')`, '53'],
  yearweek: [`yearweek(DATE '2021-01-01')`, '202053'],

  // ---- Casting / Type ----
  cast: [`cast('12' AS INTEGER) + 1`, '13'],
  try_cast: [`try_cast('x' AS INTEGER)`, null],
  typeof: ['typeof(1.5)', 'DECIMAL(2,1)'],

  // ---- Conditional ----
  coalesce: ['coalesce(NULL, 2, 3)', '2'],
  ifnull: ['ifnull(NULL, 2)', '2'],
  nullif: ['nullif(1, 1)', null],

  // ---- List / Array ----
  list_value: ['list_value(1, 2)', '[1, 2]'],
  list_aggregate: [`list_aggregate([1, 2], 'sum')`, '3'],
  list_any_value: ['list_any_value([NULL, 2])', '2'],
  list_append: ['list_append([1], 2)', '[1, 2]'],
  list_concat: ['list_concat([1], [2])', '[1, 2]'],
  list_contains: ['list_contains([1, 2], 2)', 'true'],
  list_distinct: ['list_sort(list_distinct([1, 1, NULL, 2]))', '[1, 2]'],
  list_filter: ['list_filter([1, 2, 3], lambda x: x > 1)', '[2, 3]'],
  list_position: ['[list_position([5, 6], 6), list_position([5, 6], 7)]', '[2, NULL]'],
  list_reduce: ['list_reduce([1, 2, 3], lambda a, b: a + b)', '6'],
  list_reverse_sort: ['list_reverse_sort([1, 3, 2])', '[3, 2, 1]'],
  list_slice: ['list_slice([1, 2, 3, 4], 2, 3)', '[2, 3]'],
  list_sort: ['list_sort([1, 3, 2])', '[1, 2, 3]'],
  list_transform: ['list_transform([1, 2], lambda x: x * 2)', '[2, 4]'],
  list_unique: ['list_unique([1, 1, NULL, 2])', '2'],
  flatten: ['flatten([[1], [2, 3]])', '[1, 2, 3]'],
  generate_series: ['generate_series(1, 3)', '[1, 2, 3]'],
  range: ['range(1, 3)', '[1, 2]'],
  unnest: ['(SELECT sum(v) FROM (SELECT unnest([1, 2]) AS v))', '3'],
  array_length: ['array_length([1, 2])', '2'],
  len: [`[len([1, 2]), len('abc')]`, '[2, 3]'],

  // ---- Struct / Map ----
  struct_pack: ['struct_pack(a := 1, b := 2)', `{'a': 1, 'b': 2}`],
  struct_extract: [`struct_extract({'a': 1}, 'a')`, '1'],
  struct_insert: [`struct_insert({'a': 1}, b := 2)`, `{'a': 1, 'b': 2}`],
  map: [`map(['a', 'b'], [1, 2])`, '{a=1, b=2}'],
  map_from_entries: [`map_from_entries([('a', 1)])`, '{a=1}'],
  map_entries: [`map_entries(MAP {'a': 1})`, `[{'key': a, 'value': 1}]`],
  map_extract: [`[map_extract(MAP {'a': 1}, 'a'), map_extract(MAP {'a': 1}, 'z')]`, '[[1], []]'],
  map_keys: [`map_keys(MAP {'a': 1})`, '[a]'],
  map_values: [`map_values(MAP {'a': 1})`, '[1]'],
  element_at: [`[element_at(MAP {'a': 1}, 'a'), element_at(MAP {'a': 1}, 'z')]`, '[[1], []]'],
  cardinality: [`cardinality(MAP {'a': 1, 'b': 2})`, '2'],

  // ---- Window ----
  row_number: ['row_number() OVER (ORDER BY id)', '1,2,3,4'],
  rank: ['rank() OVER (ORDER BY x NULLS LAST)', '1,2,4,2'],
  dense_rank: ['dense_rank() OVER (ORDER BY x NULLS LAST)', '1,2,3,2'],
  percent_rank: [
    'percent_rank() OVER (ORDER BY id < 3)',
    '0.6666666666666666,0.6666666666666666,0.0,0.0',
  ],
  cume_dist: ['cume_dist() OVER (ORDER BY id)', '0.25,0.5,0.75,1.0'],
  ntile: ['ntile(2) OVER (ORDER BY id)', '1,1,2,2'],
  lag: ['lag(id) OVER (ORDER BY id)', 'NULL,1,2,3'],
  lead: ['lead(id) OVER (ORDER BY id)', '2,3,4,NULL'],
  first_value: ['first_value(id) OVER (ORDER BY id)', '1,1,1,1'],
  last_value: ['last_value(id) OVER (ORDER BY id)', '1,2,3,4'],
  nth_value: ['nth_value(id, 2) OVER (ORDER BY id)', 'NULL,2,2,2'],

  // ---- Utility ----
  hash: ['typeof(hash(1))', 'UBIGINT'],
  sha256: [`sha256('')`, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  uuid: [`regexp_full_match(uuid()::VARCHAR, '.{14}4.{21}')`, 'true'],
  gen_random_uuid: [`regexp_full_match(gen_random_uuid()::VARCHAR, '.{14}4.{21}')`, 'true'],
  version: [`starts_with(version(), 'v')`, 'true'],
};

const ROWS = `(VALUES (1, 1.0::DOUBLE, 'a'), (2, 4.0, 'b'), (3, NULL, NULL), (4, 4.0, 'b')) t(id, x, s)`;

describe('DUCKDB_FUNCTION_DETAILS in DuckDB', () => {
  let duck: NodeDuckDBHarness;
  beforeAll(async () => {
    duck = await createNodeDuckDB();
  });
  afterAll(() => duck.cleanup());

  it('has an example for every function', () => {
    expect(Object.keys(EXAMPLES).sort()).toEqual(DUCKDB_FUNCTION_DETAILS.map((f) => f.name).sort());
  });

  it.each(DUCKDB_FUNCTION_DETAILS.map((f) => [f.name, f.category, f.description] as const))(
    '%s (%s): %s',
    async (name, category) => {
      const [expression, value] = EXAMPLES[name]!;
      expect(expression).toMatch(new RegExp(`\\b${name}\\b`));
      const sql =
        category === 'window'
          ? `SELECT string_agg(coalesce(v, 'NULL'), ',' ORDER BY id) AS v
             FROM (SELECT id, CAST(${expression} AS VARCHAR) AS v FROM ${ROWS})`
          : `SELECT CAST(${expression} AS VARCHAR) AS v ${category === 'aggregate' ? `FROM ${ROWS}` : ''}`;
      const [row] = (await duck.conn.query(sql)).toArray() as { v: string | null }[];
      expect(row!.v).toBe(value);
    },
  );
});
