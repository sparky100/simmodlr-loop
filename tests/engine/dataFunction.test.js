// DATA(series[, fallback]) — ADR-047 slice 1: an imported series, held in an
// evidence record, drives equations.
import { describe, test, expect } from 'vitest';
import { buildModel } from '../../src/engine/index.js';
import { validateModel } from '../../src/engine/validator.js';
import { parseEquation, getReferencedVariables, getComputeDependencies, evaluateEquation, evaluateCompiled } from '../../src/engine/equations.js';
import { buildDataSeries, readSeries, digestPoints, sha256Hex, nextDue, staleDataSeries, editedSinceImport, buildImportProvenance } from '../../src/engine/dataSeries.js';
import { syncDataBackingLinks, backfillDataBackingLinks } from '../../src/engine/dataBacking.js';
import { syncCausalLinksForEquation } from '../../src/ui/shared/equationCausalLinks.js';
import { inferUnits, parseUnitString } from '../../src/engine/units.js';

const pts = [{ time: 0, value: 10 }, { time: 10, value: 20 }, { time: 20, value: 40 }];
function model(over = {}) {
  return {
    id: 'm', name: 'm',
    stocks: [{ id: 'level', name: 'level', units: 'units', initialEquation: '0' }],
    flows: [{ id: 'inflow', name: 'inflow', units: 'units/month', equation: 'DATA(price)', sourceStockId: null, destStockId: 'level' }],
    auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [], goals: [], assumptions: [], backingLinks: [],
    evidence: [{ id: 'ev1', type: 'data', name: 'Price', seriesName: 'price', unit: 'units/month', dataPoints: pts }],
    experimentDefaults: { stopTime: 20, dt: 1, timeUnit: 'months', integrationMethod: 'euler' },
    ...over,
  };
}
const run = m => buildModel(m).run();

describe('readSeries', () => {
  const series = buildDataSeries(model()).price;
  test('interpolates linearly by default', () => {
    expect(readSeries(series, 5)).toEqual({ inside: true, value: 15 });
    expect(readSeries(series, 15).value).toBe(30);
    expect(readSeries(series, 20)).toEqual({ inside: true, value: 40 });
  });
  test('holds each value until the next in step mode', () => {
    const step = { ...series, between: 'step' };
    expect(readSeries(step, 9.9).value).toBe(10);
    expect(readSeries(step, 10).value).toBe(20);
  });
  test('reports outside the data and the end value', () => {
    expect(readSeries(series, -1)).toMatchObject({ inside: false, side: 'before', value: 10 });
    expect(readSeries(series, 25)).toMatchObject({ inside: false, side: 'after', value: 40 });
  });
  test('sorts points and keeps the later of a repeated time', () => {
    const s = buildDataSeries({ evidence: [{ id: 'a', seriesName: 'x', dataPoints: [{ time: 2, value: 5 }, { time: 1, value: 1 }, { time: 2, value: 6 }] }] }).x;
    expect(s.points).toEqual([{ time: 1, value: 1 }, { time: 2, value: 6 }]);
  });
});

describe('DATA in the engine', () => {
  test('parses a series name that is not a variable, and leaves it out of every dependency list', () => {
    const p = parseEquation('DATA(price, base * 2) + 1', new Set(['base']));
    expect(p.ok).toBe(true);
    expect([...getReferencedVariables(p.ast)]).toEqual(['base']);
    expect([...getComputeDependencies(p.ast)]).toEqual(['base']);
  });
  test('a run reads the series at the current time', () => {
    const r = run(model());
    expect(r.timeSeries.inflow[0]).toBe(10);
    expect(r.timeSeries.inflow[10]).toBe(20);
    expect(r.timeSeries.inflow[15]).toBe(30);
  });
  test('walker and compiled evaluation agree, including the fallback', () => {
    const p = parseEquation('DATA(price, 7)', new Set());
    const scope = t => ({ TIME: t, __dataSeries: buildDataSeries(model()) });
    for (const t of [-5, 0, 7, 20, 30]) {
      expect(evaluateCompiled(p.ast, scope(t))).toBe(evaluateEquation(p.ast, scope(t)));
    }
    expect(evaluateEquation(p.ast, scope(30))).toBe(7);
    expect(evaluateEquation(p.ast, scope(5))).toBe(15);
  });
  test('the fallback is only evaluated outside the data', () => {
    const p = parseEquation('DATA(price, 1 / 0)', new Set());
    expect(evaluateEquation(p.ast, { TIME: 5, __dataSeries: buildDataSeries(model()) })).toBe(15);
  });
  test('history drives the model to the end of the data, then the model takes over', () => {
    const m = model({
      constants: [{ id: 'growth', name: 'growth', units: 'units/month', value: 1 }],
      flows: [{ id: 'inflow', name: 'inflow', units: 'units/month', equation: 'DATA(price, growth)', sourceStockId: null, destStockId: 'level' }],
      experimentDefaults: { stopTime: 30, dt: 1, timeUnit: 'months', integrationMethod: 'euler' },
    });
    const r = run(m);
    expect(r.timeSeries.inflow[20]).toBe(40);
    expect(r.timeSeries.inflow[25]).toBe(1);
  });
  test('adds no feedback loop and no compute dependency, even beside a variable of the same name', () => {
    const m = model({
      auxiliaries: [{ id: 'price', name: 'price', units: 'units/month', equation: 'level' }],
      flows: [{ id: 'inflow', name: 'inflow', units: 'units/month', equation: 'DATA(price)', sourceStockId: null, destStockId: 'level' }],
    });
    // no causal arrow price -> inflow is drawn, so no loop through the stock can form
    expect(syncCausalLinksForEquation(m, 'inflow', 'DATA(price)')).toEqual([]);
    expect(() => run(m)).not.toThrow();
  });
  test('the run summary says which data it ran on', () => {
    const used = run(model({ evidence: [{ ...model().evidence[0], asOf: '2026-10-01' }] })).meta.dataSeries;
    expect(used).toHaveLength(1);
    expect(used[0]).toMatchObject({ seriesName: 'price', points: 3, asOf: '2026-10-01', from: 0, to: 20, endsBeforeRun: false });
    expect(used[0].digest).toBe(digestPoints(pts));
    expect(run(model({ flows: [{ id: 'inflow', name: 'inflow', units: 'u', equation: '1', sourceStockId: null, destStockId: 'level' }] })).meta.dataSeries).toBeUndefined();
  });
  test('a frozen snapshot reproduces the same numbers after the data is refreshed', () => {
    const before = run(model());
    const refreshed = model({ evidence: [{ ...model().evidence[0], dataPoints: pts.map(p => ({ ...p, value: p.value * 2 })) }] });
    expect(run(refreshed).timeSeries.inflow[10]).toBe(40);
    expect(run(model()).timeSeries.inflow).toEqual(before.timeSeries.inflow);
  });
  test('an unknown series stops the run with a clear message', () => {
    const m = model({ evidence: [] });
    // Stopped before the run by the validation (this used to reach the run's own
    // message only because the cached validation was stale: it ignored evidence).
    expect(() => run(m)).toThrow(/DATA: 'price' is not a data series/);
  });
});

describe('DATA in the validator', () => {
  const v = m => validateModel(m);
  test('a valid model has no errors or warnings', () => {
    const r = v(model());
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter(w => /DATA|series|Data/.test(w))).toEqual([]);
  });
  test('unknown series is an error naming the series', () => {
    expect(v(model({ evidence: [] })).errors.join('\n')).toMatch(/DATA: 'price' is not a data series/);
  });
  test('the first argument must be a name', () => {
    expect(v(model({ flows: [{ id: 'inflow', name: 'inflow', units: 'u', equation: 'DATA(1 + 2)', sourceStockId: null, destStockId: 'level' }] })).errors.join('\n')).toMatch(/DATA: first argument must be a data series name/);
  });
  test('duplicate and unwritable series names are errors', () => {
    const dup = model({ evidence: [...model().evidence, { id: 'ev2', type: 'data', name: 'Other', seriesName: 'price', dataPoints: pts }] });
    expect(v(dup).errors.join('\n')).toMatch(/series name 'price' is already used by 'Price'/);
    const bad = model({ evidence: [{ ...model().evidence[0], seriesName: 'unit rate' }] });
    expect(v(bad).errors.join('\n')).toMatch(/series name 'unit rate' can't be written in a formula/);
  });
  test('data that ends before the run, or starts after it, is flagged unless a fallback is given', () => {
    const short = model({ experimentDefaults: { stopTime: 30, dt: 1, timeUnit: 'months', integrationMethod: 'euler' } });
    expect(v(short).warnings.join('\n')).toMatch(/Data series 'price' ends at time 20 but the run goes to 30/);
    const late = model({ evidence: [{ ...model().evidence[0], dataPoints: [{ time: 5, value: 1 }, { time: 25, value: 2 }] }] });
    expect(v(late).warnings.join('\n')).toMatch(/starts at time 5 but the run starts at 0/);
    const withFallback = model({ constants: [{ id: 'g', name: 'g', units: 'units/month', value: 1 }],
      flows: [{ id: 'inflow', name: 'inflow', units: 'units/month', equation: 'DATA(price, g)', sourceStockId: null, destStockId: 'level' }],
      experimentDefaults: { stopTime: 30, dt: 1, timeUnit: 'months', integrationMethod: 'euler' } });
    expect(v(withFallback).warnings.join('\n')).not.toMatch(/Data series/);
  });
  test('a series longer than the run is not flagged by the ordinary data-point checks', () => {
    const m = model({ evidence: [{ ...model().evidence[0], dataPoints: [{ time: -5, value: 1 }, ...pts, { time: 99, value: 2 }] }], experimentDefaults: { stopTime: 20, startTime: 0, dt: 1, timeUnit: 'months', integrationMethod: 'euler' } });
    expect(v(m).warnings.join('\n')).not.toMatch(/exceeds stopTime|before startTime/);
  });
  test('a very large series is flagged', () => {
    const big = Array.from({ length: 5001 }, (_, i) => ({ time: i, value: i }));
    expect(v(model({ evidence: [{ ...model().evidence[0], dataPoints: big }] })).warnings.join('\n')).toMatch(/5001 data points is a lot/);
  });
  test("the series' unit is checked against the variable's unit", () => {
    const m = model({ flows: [{ id: 'inflow', name: 'inflow', units: 'units/month', equation: 'DATA(price)', sourceStockId: null, destStockId: 'level' }],
      evidence: [{ ...model().evidence[0], unit: 'people' }] });
    expect(v(m).warnings.join('\n')).toMatch(/Flow 'inflow'|inflow.*declared as 'units\/month' but its equation works out to 'people'/i);
  });
  test('inferUnits returns the series unit and checks the fallback against it', () => {
    const p = parseEquation('DATA(price, 3)', new Set());
    const scope = { '__data:price': parseUnitString('p/kWh') };
    expect(inferUnits(p.ast, scope).unit).toEqual(parseUnitString('p/kWh'));
    const q = parseEquation('DATA(price, cost)', new Set(['cost']));
    const bad = inferUnits(q.ast, { ...scope, cost: parseUnitString('people') });
    expect(bad.mismatches).toHaveLength(1);
  });
});

describe('provenance', () => {
  test('sha256 matches the standard test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  test('the digest ignores row order and changes with the numbers', () => {
    expect(digestPoints([...pts].reverse())).toBe(digestPoints(pts));
    expect(digestPoints([{ time: 0, value: 11 }])).not.toBe(digestPoints([{ time: 0, value: 10 }]));
  });
  test('an import block keeps the file name but never a local path', () => {
    const imp = buildImportProvenance({ fileName: 'C:\\Users\\simon\\Docs\\cap.xlsx', sheet: 'Rates', column: 'DD', points: pts, importedAt: '2026-10-31T12:00:00.000Z' });
    expect(imp).toMatchObject({ from: 'xlsx', fileName: 'cap.xlsx', sheet: 'Rates', column: 'DD', rows: 3, importedAt: '2026-10-31T12:00:00.000Z' });
    expect(imp.digest).toBe(digestPoints(pts));
    expect(JSON.stringify(imp)).not.toMatch(/Users/);
  });
  test('editedSinceImport notices a changed value', () => {
    const rec = { dataPoints: pts, import: { digest: digestPoints(pts) } };
    expect(editedSinceImport(rec)).toBe(false);
    expect(editedSinceImport({ ...rec, dataPoints: [{ time: 0, value: 1 }] })).toBe(true);
  });
  test('the validator warns when data is due an update', () => {
    const m = model({ evidence: [{ ...model().evidence[0], name: 'Ofgem cap', asOf: '2020-10-01', expectedUpdate: 'quarterly' }] });
    expect(validateModel(m).warnings.join('\n')).toMatch(/Data is due an update: 'Ofgem cap' has data to 1 Oct 2020, updated quarterly, and was due 1 Jan 2021/);
  });
  test('next due date and staleness', () => {
    expect(nextDue({ asOf: '2026-10-01', expectedUpdate: 'quarterly' })).toBe('2027-01-01');
    expect(nextDue({ asOf: '2026-10-01' })).toBeNull();
    const m = { evidence: [{ id: 'e', name: 'Cap', seriesName: 'cap', asOf: '2026-10-01', expectedUpdate: 'quarterly' }] };
    expect(staleDataSeries(m, '2026-12-19')).toEqual([]);
    expect(staleDataSeries(m, '2027-01-02')[0]).toMatchObject({ seriesName: 'cap', due: '2027-01-01' });
  });
});

describe('backing links', () => {
  test('a variable that reads a series is backed by its record, once', () => {
    const m = model();
    const once = syncDataBackingLinks(m, 'inflow', 'DATA(price)');
    expect(once).toHaveLength(1);
    expect(once[0]).toMatchObject({ recordType: 'evidence', recordId: 'ev1', targetType: 'flow', targetId: 'inflow' });
    expect(syncDataBackingLinks({ ...m, backingLinks: once }, 'inflow', 'DATA(price)')).toBe(once);
  });
  test('backfill covers whole models and ignores unknown series', () => {
    expect(backfillDataBackingLinks(model())).toHaveLength(1);
    expect(backfillDataBackingLinks(model({ evidence: [] }))).toEqual([]);
  });
});

describe('XMILE export', () => {
  test('DATA has no XMILE equivalent: it is written unchanged and listed for review', async () => {
    const { modelJsonToXmileWithReport } = await import('../../src/engine/xmile.js');
    const { xml, report } = modelJsonToXmileWithReport(model());
    expect(xml).toContain('DATA(price)');
    expect(JSON.stringify(report)).toMatch(/DATA has no XMILE equivalent/);
  });
});
