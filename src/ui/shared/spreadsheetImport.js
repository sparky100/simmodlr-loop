// Turns a table of cells (from a CSV file or an Excel sheet) into the
// { time, value } points that evidence records, Fit to data, Calibrate and the
// chart overlays already read. First slice of ADR-047: nothing here touches the
// engine. Dates are converted to model time with the same fixed day-lengths
// the chart axis and the DATE variable use (calendarTime.js), so a dated point
// lands exactly where the chart would label it.
//
// The Excel parser (read-excel-file) is loaded only when someone opens an
// .xlsx file, so it costs nothing on the main bundle.

import { parseCsvTable } from './csvParse.js';
import { isCalendarModeEnabled, dayCountForTime } from '../../engine/calendarTime.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_MS = 86400000;

function utcDay(y, m, d) {
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  // Reject roll-overs such as 31 February.
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return Math.round(ms / DAY_MS);
}

// A cell as a whole-day count since 1970-01-01 (UTC), or null if it isn't a date.
// Accepts Excel date cells (Date objects), ISO text (2026-10-01, with or
// without a time), year/month/day with slashes, day-first slash dates
// (01/10/2026 is 1 October), "1 Oct 2026", and "Oct 2026" (the 1st).
// Plain numbers are never dates: a column of 2026, 2027 is a time axis.
export function cellToDay(cell, slashOrder = 'dmy') {
  if (cell instanceof Date) {
    if (Number.isNaN(cell.getTime())) return null;
    // Excel dates arrive as UTC midnight; use the UTC parts so the local
    // time zone cannot shift the day.
    return utcDay(cell.getUTCFullYear(), cell.getUTCMonth() + 1, cell.getUTCDate());
  }
  if (typeof cell !== 'string') return null;
  const s = cell.trim();
  let m;
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/.exec(s))) return utcDay(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})([/.-])(\d{1,2})[/.-](\d{4})$/.exec(s))) {
    // Only slashes can be month-first (US files); dots and dashes are day-first.
    return slashOrder === 'mdy' && m[2] === '/' ? utcDay(+m[4], +m[1], +m[3]) : utcDay(+m[4], +m[3], +m[1]);
  }
  if ((m = /^(\d{1,2})(?:st|nd|rd|th)?[ -]([A-Za-z]{3,9})[ ,-]+(\d{4})$/.exec(s))) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    return mo >= 0 ? utcDay(+m[3], mo + 1, +m[1]) : null;
  }
  if ((m = /^([A-Za-z]{3,9})[ -]+(\d{4})$/.exec(s))) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    return mo >= 0 ? utcDay(+m[2], mo + 1, 1) : null;
  }
  return null;
}

// Works out whether the slash dates in a column are day-first or month-first.
// A part above 12 settles it (13/01/2026 is day-first, 01/13/2026 month-first).
// 'ambiguous' means every slash date could be read either way, so day-first
// is assumed; 'conflict' means the column uses both orders.
export function detectSlashOrder(cells) {
  let dayFirst = false, monthFirst = false, ambiguous = false;
  for (const c of cells) {
    if (typeof c !== 'string') continue;
    const m = /^(\d{1,2})\/(\d{1,2})\/\d{4}$/.exec(c.trim());
    if (!m) continue;
    const a = +m[1], b = +m[2];
    if (a > 12 && b <= 12) dayFirst = true;
    else if (b > 12 && a <= 12) monthFirst = true;
    else if (a <= 12 && b <= 12 && a !== b) ambiguous = true;
  }
  if (dayFirst && monthFirst) return 'conflict';
  if (monthFirst) return 'mdy';
  if (dayFirst) return 'dmy';
  return ambiguous ? 'ambiguous' : 'dmy';
}

// A cell as a number, or null. Tolerates thousands commas and £ $ € signs.
export function cellToNumber(cell) {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  if (typeof cell !== 'string') return null;
  const s = cell.trim().replace(/[£$€\s]/g, '').replace(/,(?=\d{3}(\D|$))/g, '');
  if (s === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function isBlank(cell) {
  return cell == null || (typeof cell === 'string' && cell.trim() === '');
}

function columnLabel(i) {
  let n = i, s = '';
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s;
}

// Finds where the data starts (the first row with two or more date/number
// cells, which skips any title rows) and describes each column.
export function analyseTable(rows) {
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const typed = c => cellToDay(c) != null || cellToNumber(c) != null;
  const dataStart = rows.findIndex(r => r.filter(typed).length >= 2);
  if (dataStart < 0 || width < 2) return { dataStart: -1, columns: [] };
  const headerRow = dataStart > 0 && rows[dataStart - 1].some(c => !isBlank(c)) && !rows[dataStart - 1].some(typed)
    ? rows[dataStart - 1] : null;
  const body = rows.slice(dataStart);
  const columns = [];
  for (let i = 0; i < width; i++) {
    let dates = 0, numbers = 0, filled = 0;
    for (const r of body) {
      const c = r[i];
      if (isBlank(c)) continue;
      filled++;
      if (cellToDay(c) != null) dates++;
      else if (cellToNumber(c) != null) numbers++;
    }
    if (filled === 0) continue;
    const head = headerRow && !isBlank(headerRow[i]) ? String(headerRow[i]).trim() : '';
    columns.push({
      index: i,
      label: head || `Column ${columnLabel(i)}`,
      kind: dates >= numbers && dates > 0 ? 'date' : numbers > 0 ? 'number' : 'text',
    });
  }
  return { dataStart, columns };
}

// Starting suggestion: the first date column (else the first number column)
// as the time axis, and the first number column after it as the value.
export function suggestColumns(columns) {
  const time = columns.find(c => c.kind === 'date') || columns.find(c => c.kind === 'number');
  const value = time ? columns.find(c => c.kind === 'number' && c.index !== time.index) : null;
  return { timeCol: time ? time.index : null, valueCol: value ? value.index : null };
}

// Model time for a day count, given the model's start date and time unit.
// Rounded to 3 decimals so the stored points stay readable.
export function dayToModelTime(day, startDate, timeUnit) {
  const start = cellToDay(startDate) ?? cellToDay(`${startDate}`.slice(0, 10));
  const perUnit = dayCountForTime(1, timeUnit);
  if (start == null || !perUnit) return null;
  return Math.round(((day - start) / perUnit) * 1000) / 1000;
}

// Builds { points, issues } for the chosen columns.
//   issues: [{ level: 'error' | 'note', text }]  (an error means: cannot import)
export function buildPoints(rows, { timeCol, valueCol, experimentDefaults = {} }) {
  const { dataStart, columns } = analyseTable(rows);
  const issues = [];
  if (dataStart < 0) return { points: [], issues: [{ level: 'error', text: 'No rows with numbers or dates were found in this sheet.' }] };
  const tc = columns.find(c => c.index === timeCol);
  const vc = columns.find(c => c.index === valueCol);
  if (!tc || !vc) return { points: [], issues: [{ level: 'error', text: 'Choose a time column and a value column.' }] };
  if (tc.index === vc.index) return { points: [], issues: [{ level: 'error', text: 'The time and value columns must be different.' }] };

  const dated = tc.kind === 'date';
  if (dated && !isCalendarModeEnabled(experimentDefaults)) {
    return {
      points: [],
      issues: [{ level: 'error', text: 'Dates need a Start date and a Time unit (days, weeks, months, quarters or years) in Run settings, so Loop can turn each date into model time. Set those first, or pick a numeric time column.' }],
    };
  }

  let slashOrder = 'dmy';
  if (dated) {
    const order = detectSlashOrder(rows.slice(dataStart).map(r => r[tc.index]));
    if (order === 'conflict') {
      return { points: [], issues: [{ level: 'error', text: 'The dates mix day-first and month-first slash formats (for example 13/01/2026 and 01/13/2026), so Loop cannot tell which months are meant. Make them all one format, or use 2026-01-13 style dates.' }] };
    }
    if (order === 'ambiguous') {
      issues.push({ level: 'note', text: 'Dates such as 03/04/2026 were read day first (3 April). If your file is month first (March 4), reformat the dates as 2026-03-04 and import again.' });
    }
    slashOrder = order === 'mdy' ? 'mdy' : 'dmy';
  }

  const byTime = new Map();
  let skipped = 0, beforeStart = 0, duplicates = 0;
  for (const r of rows.slice(dataStart)) {
    if (isBlank(r[tc.index]) && isBlank(r[vc.index])) continue;
    const value = cellToNumber(r[vc.index]);
    let time;
    if (dated) {
      const day = cellToDay(r[tc.index], slashOrder);
      time = day == null ? null : dayToModelTime(day, experimentDefaults.startDate, experimentDefaults.timeUnit);
    } else {
      time = cellToNumber(r[tc.index]);
    }
    if (time == null || value == null) { skipped++; continue; }
    if (dated && time < 0) { beforeStart++; continue; }
    if (byTime.has(time)) duplicates++;
    byTime.set(time, value);
  }
  const points = [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }));
  if (skipped) issues.push({ level: 'note', text: `${skipped} row${skipped === 1 ? '' : 's'} skipped (the time or value was blank or not a number).` });
  if (beforeStart) issues.push({ level: 'note', text: `${beforeStart} row${beforeStart === 1 ? '' : 's'} dated before the model's start date left out.` });
  if (duplicates) issues.push({ level: 'note', text: `${duplicates} repeated date${duplicates === 1 ? '' : 's'}: the last value for each is kept.` });
  // Excel stores a date as a day count (about 36,500 to 55,000 for 2000 to 2050).
  // A date column whose cells lost their date format arrives as these plain
  // numbers and would be read as a time axis, putting every point far out.
  if (!dated && points.length >= 2 && points.every(p => Number.isInteger(p.time) && p.time >= 30000 && p.time <= 60000)) {
    issues.push({ level: 'note', text: 'The time column holds whole numbers between 30,000 and 60,000, which is how Excel stores dates that have lost their date format. If these are dates, format the column as dates in Excel (or save it as text such as 2026-01-31) and import again; otherwise they are used as model time as they stand.' });
  }
  if (points.length === 0) issues.push({ level: 'error', text: 'No usable rows for these columns.' });
  return { points, issues };
}

// CSV or tab-separated text as rows of cells.
export function rowsFromCsvText(text) {
  return parseCsvTable(text || '');
}

function readFile(file, method) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read the file'));
    reader[method](file);
  });
}

export const readFileText = file => readFile(file, 'readAsText');

// Reads every sheet of an .xlsx file: [{ name, rows }]. Date cells come back
// as Date objects. The parser is imported on first use.
export async function readWorkbook(file) {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const input = file instanceof ArrayBuffer ? file : await readFile(file, 'readAsArrayBuffer');
  const sheets = await readXlsxFile(input);
  return sheets.map(s => ({ name: s.sheet, rows: s.data }));
}

// First sheet that has a usable table, so the picker starts somewhere useful
// (workbooks often open on a "Read me" sheet).
export function firstUsableSheet(sheets) {
  const i = sheets.findIndex(s => analyseTable(s.rows).columns.length >= 2);
  return i < 0 ? 0 : i;
}

export function isExcelFile(file) {
  return /\.xlsx$/i.test(file?.name || '');
}
