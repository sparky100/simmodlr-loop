import { describe, test, expect } from 'vitest';
import {
  cellToDay, cellToNumber, analyseTable, suggestColumns, buildPoints,
  dayToModelTime, rowsFromCsvText, firstUsableSheet,
} from '../../src/ui/shared/spreadsheetImport.js';

const monthly = { startDate: '2024-01-01', timeUnit: 'months' };

describe('cellToDay', () => {
  const day = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;
  test('reads Excel date cells by their UTC parts', () => {
    expect(cellToDay(new Date(Date.UTC(2026, 9, 1)))).toBe(day(2026, 10, 1));
  });
  test('reads ISO, year-first slash, day-first slash, "1 Oct 2026" and "Oct 2026"', () => {
    const want = day(2026, 10, 1);
    for (const s of ['2026-10-01', '2026-10-01T00:00:00Z', '2026/10/01', '01/10/2026', '1 Oct 2026', '1st October 2026', 'Oct 2026']) {
      expect(cellToDay(s), s).toBe(want);
    }
  });
  test('slash dates are day first (13/01/2026 is 13 January)', () => {
    expect(cellToDay('13/01/2026')).toBe(day(2026, 1, 13));
  });
  test('plain numbers, impossible dates and text are not dates', () => {
    expect(cellToDay(2026)).toBeNull();
    expect(cellToDay('2026')).toBeNull();
    expect(cellToDay('31/02/2026')).toBeNull();
    expect(cellToDay('hello')).toBeNull();
    expect(cellToDay(null)).toBeNull();
  });
});

describe('cellToNumber', () => {
  test('numbers, numeric text, thousands commas and currency signs', () => {
    expect(cellToNumber(3.5)).toBe(3.5);
    expect(cellToNumber('1,234.5')).toBe(1234.5);
    expect(cellToNumber('£27.69')).toBe(27.69);
    expect(cellToNumber(' -2e3 ')).toBe(-2000);
  });
  test('rejects blanks, text and non-finite values', () => {
    for (const v of ['', '  ', 'n/a', NaN, Infinity, undefined, true]) expect(cellToNumber(v)).toBeNull();
  });
});

describe('analyseTable and suggestColumns', () => {
  const rows = [
    ['Energy price cap, quarterly'],
    [],
    ['Quarter start', 'Unit rate', 'Standing charge', 'Note'],
    [new Date(Date.UTC(2025, 9, 1)), 26.35, 53.5, 'a'],
    [new Date(Date.UTC(2026, 0, 1)), 27.69, 54.1, 'b'],
  ];
  test('skips title rows, finds the header and types the columns', () => {
    const { dataStart, columns } = analyseTable(rows);
    expect(dataStart).toBe(3);
    expect(columns.map(c => [c.label, c.kind])).toEqual([
      ['Quarter start', 'date'], ['Unit rate', 'number'], ['Standing charge', 'number'], ['Note', 'text'],
    ]);
  });
  test('suggests the date column, then the first number column', () => {
    expect(suggestColumns(analyseTable(rows).columns)).toEqual({ timeCol: 0, valueCol: 1 });
  });
  test('a headerless two-number table gets Column A / Column B', () => {
    const { columns } = analyseTable([[0, 1], [1, 2]]);
    expect(columns.map(c => c.label)).toEqual(['Column A', 'Column B']);
  });
  test('a sheet with no table has no columns', () => {
    expect(analyseTable([['Read me'], ['Nothing here']]).columns).toEqual([]);
  });
  test('firstUsableSheet skips a notes sheet', () => {
    expect(firstUsableSheet([{ name: 'Read me', rows: [['hi']] }, { name: 'Data', rows }])).toBe(1);
  });
});

describe('dayToModelTime', () => {
  const day = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;
  test('uses the same day lengths as the chart axis', () => {
    expect(dayToModelTime(day(2024, 1, 1), '2024-01-01', 'months')).toBe(0);
    expect(dayToModelTime(day(2025, 1, 1), '2024-01-01', 'days')).toBe(366);
    expect(dayToModelTime(day(2024, 1, 8), '2024-01-01', 'weeks')).toBe(1);
    expect(dayToModelTime(day(2024, 2, 1), '2024-01-01', 'months')).toBeCloseTo(31 / 30.4368, 3);
  });
  test('no calendar meaning gives null', () => {
    expect(dayToModelTime(day(2024, 2, 1), '2024-01-01', 'unitless')).toBeNull();
  });
});

describe('buildPoints', () => {
  const rows = [
    ['Month', 'Value'],
    ['2024-01-01', 10],
    ['2024-02-01', 20],
    ['2023-12-01', 5],
    ['2024-02-01', 22],
    ['2024-03-01', 'n/a'],
    ['', ''],
  ];
  test('converts dates, sorts, drops pre-start rows, keeps the last of a repeated date', () => {
    const { points, issues } = buildPoints(rows, { timeCol: 0, valueCol: 1, experimentDefaults: monthly });
    expect(points.map(p => p.value)).toEqual([10, 22]);
    expect(points[0].time).toBe(0);
    expect(points[1].time).toBeCloseTo(1.019, 3);
    expect(issues.map(i => i.text).join(' ')).toMatch(/1 row skipped/);
    expect(issues.map(i => i.text).join(' ')).toMatch(/dated before the model's start date/);
    expect(issues.map(i => i.text).join(' ')).toMatch(/1 repeated date/);
  });
  test('dates without calendar mode is a clear error, not a guess', () => {
    for (const ed of [{}, { startDate: '2024-01-01', timeUnit: 'unitless' }, { timeUnit: 'months' }]) {
      const { points, issues } = buildPoints(rows, { timeCol: 0, valueCol: 1, experimentDefaults: ed });
      expect(points).toEqual([]);
      expect(issues[0]).toMatchObject({ level: 'error' });
      expect(issues[0].text).toMatch(/Start date/);
    }
  });
  test('a numeric time column needs no calendar and imports as before', () => {
    const csv = rowsFromCsvText('time,value\n0,1\n1,2\n2,5');
    const { points } = buildPoints(csv, { timeCol: 0, valueCol: 1, experimentDefaults: {} });
    expect(points).toEqual([{ time: 0, value: 1 }, { time: 1, value: 2 }, { time: 2, value: 5 }]);
  });
  test('a tab-separated paste from Excel works', () => {
    const { points } = buildPoints(rowsFromCsvText('1\t10\n2\t20'), { timeCol: 0, valueCol: 1, experimentDefaults: {} });
    expect(points).toEqual([{ time: 1, value: 10 }, { time: 2, value: 20 }]);
  });
  test('same column twice, missing column and no usable rows are errors', () => {
    expect(buildPoints(rows, { timeCol: 1, valueCol: 1, experimentDefaults: monthly }).issues[0].level).toBe('error');
    expect(buildPoints(rows, { timeCol: null, valueCol: 1, experimentDefaults: monthly }).issues[0].level).toBe('error');
    expect(buildPoints([['a', 'b']], { timeCol: 0, valueCol: 1, experimentDefaults: monthly }).issues[0].level).toBe('error');
  });
  test('a different value column of the same sheet gives its own series', () => {
    const wide = [['Date', 'A', 'B'], ['2024-01-01', 1, 100], ['2024-02-01', 2, 200]];
    expect(buildPoints(wide, { timeCol: 0, valueCol: 2, experimentDefaults: monthly }).points.map(p => p.value)).toEqual([100, 200]);
  });
});

describe('slash date order', () => {
  const table = (dates) => [['Date', 'Value'], ...dates.map((d, i) => [d, i + 1])];
  const opts = { timeCol: 0, valueCol: 1, experimentDefaults: { startDate: '2026-01-01', timeUnit: 'days' } };
  test('a month-first column (a part above 12 in second place) is read month first', () => {
    const { points } = buildPoints(table(['01/05/2026', '01/13/2026']), opts);
    expect(points.map(p => p.time)).toEqual([4, 12]);
    // 01/05 is 5 January, not 1 May.
  });
  test('a day-first column is read day first', () => {
    const { points } = buildPoints(table(['05/01/2026', '13/01/2026']), opts);
    expect(points.map(p => p.time)).toEqual([4, 12]);
  });
  test('an all-ambiguous column is read day first, with a note', () => {
    const { points, issues } = buildPoints(table(['03/04/2026', '04/04/2026']), opts);
    expect(points[0].time).toBe(92);
    expect(issues.some(i => /day first/.test(i.text))).toBe(true);
  });
  test('a column mixing both orders is refused', () => {
    const { points, issues } = buildPoints(table(['13/01/2026', '01/13/2026']), opts);
    expect(points).toEqual([]);
    expect(issues[0].level).toBe('error');
  });
});

describe('Excel day numbers', () => {
  test('a time column of day numbers gets a note rather than a guess', () => {
    const rows = [['Day', 'Value'], [46023, 1], [46054, 2], [46082, 3]];
    const { points, issues } = buildPoints(rows, { timeCol: 0, valueCol: 1, experimentDefaults: {} });
    expect(points.map(p => p.time)).toEqual([46023, 46054, 46082]);
    expect(issues.some(i => /Excel stores dates/.test(i.text) || /Excel/.test(i.text))).toBe(true);
  });
  test('years and small times are not flagged', () => {
    const { issues } = buildPoints([['Year', 'V'], [2026, 1], [2027, 2]], { timeCol: 0, valueCol: 1, experimentDefaults: {} });
    expect(issues.filter(i => /Excel/.test(i.text))).toHaveLength(0);
  });
});
