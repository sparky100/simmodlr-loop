import { describe, test, expect } from 'vitest';
import fs from 'node:fs';
import { buildModel } from '../../src/engine/index.js';
import { applyOverrides } from '../../src/engine/applyOverrides.js';
import { compareEmpiricalData } from '../../src/engine/compareData.js';
import { typicalGap } from '../../src/engine/fitSummary.js';
import { calibrateModel, defaultSearchBounds, rangeProblem, fitGapPayoff } from '../../src/engine/calibrate.js';

// The December 2026 Fit to data review: on the SIR model the search started
// at the middle of an 11x range, landed on a flat stretch, "converged" there
// and offered values that made the fit far worse.
const base = JSON.parse(fs.readFileSync(new URL('../fixtures/sir-minimal.json', import.meta.url), 'utf8'));
const cfg = { ...base.experimentDefaults, stopTime: 100, outputVariables: [] };

function withData(truth, every = 5, noise = 0.05) {
  const r = buildModel(applyOverrides(base, truth).model, cfg).run();
  let s = 1; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const dataPoints = [];
  r.timeAxis.forEach((t, i) => { if (t % every === 0) dataPoints.push({ time: t, value: r.timeSeries.infectious[i] * (1 + noise * (rnd() - 0.5) * 2) }); });
  return { ...base, evidence: [{ id: 'ev1', type: 'data', dataPoints }], backingLinks: [{ recordType: 'evidence', recordId: 'ev1', targetType: 'stock', targetId: 'infectious' }] };
}
const gapOf = (model) => typicalGap(compareEmpiricalData(model, buildModel(model, cfg).run()).comparisons[0]);

describe('defaultSearchBounds', () => {
  test('a quarter to four times the value, keeping its sign', () => {
    expect(defaultSearchBounds(0.4)).toEqual({ min: 0.1, max: 1.6 });
    expect(defaultSearchBounds(-2)).toEqual({ min: -8, max: -0.5 });
    expect(defaultSearchBounds(0)).toEqual({ min: -1, max: 1 });
  });
});

describe('rangeProblem', () => {
  test('refuses an empty, inverted or zero-width range', () => {
    expect(rangeProblem(1, 2)).toBeNull();
    expect(rangeProblem(2, 1)).toMatch(/below/);
    expect(rangeProblem(1, 1)).toMatch(/below/);
    expect(rangeProblem(NaN, 1)).toMatch(/both/);
  });
});

describe('calibrateModel on SIR with noisy data', () => {
  test('recovers beta from a wrong start with default ranges', () => {
    const model = withData({ beta: 0.35 }); // model still has beta 0.4
    const b = defaultSearchBounds(0.4);
    const out = calibrateModel(model, [{ id: 'beta', ...b }], cfg, {});
    expect(out.improved).toBe(true);
    expect(out.bestParams.beta).toBeGreaterThan(0.33);
    expect(out.bestParams.beta).toBeLessThan(0.37);
    expect(typicalGap(out.comparisons[0])).toBeLessThan(typicalGap(out.startComparisons[0]));
  });

  test('never returns something worse than the model already has, even with the old 0 to 11x range', () => {
    const model = withData({ beta: 0.4 }); // already a good fit
    const before = gapOf(model);
    const out = calibrateModel(model, [{ id: 'beta', min: 0, max: 4.4 }], cfg, {});
    const { model: after } = applyOverrides(model, out.bestParams);
    expect(gapOf(after)).toBeLessThanOrEqual(before + 1e-9);
  });

  test('says so when nothing is better, and returns the current values', () => {
    const model = withData({ beta: 0.4 }, 5, 0);
    const out = calibrateModel(model, [{ id: 'beta', min: 0.1, max: 1.6 }], cfg, {});
    expect(out.improved).toBe(false);
    expect(out.bestParams.beta).toBeCloseTo(0.4, 6);
  });

  test('two parameters, one data series, start far from the truth', () => {
    const model = withData({ beta: 0.35, gamma: 0.12 });
    const out = calibrateModel(model, [{ id: 'beta', ...defaultSearchBounds(0.4) }, { id: 'gamma', ...defaultSearchBounds(0.1) }], cfg, {});
    expect(out.improved).toBe(true);
    expect(typicalGap(out.comparisons[0])).toBeLessThan(0.1);
  });

  test('lists a parameter that ended at the edge of its range', () => {
    const model = withData({ beta: 0.9 });
    const out = calibrateModel(model, [{ id: 'beta', min: 0.1, max: 0.6 }], cfg, {});
    expect(out.atBounds).toEqual(['beta']);
  });

  test('refuses an inverted range instead of returning an arbitrary value', () => {
    const model = withData({ beta: 0.9 });
    expect(() => calibrateModel(model, [{ id: 'beta', min: 2, max: 1 }], cfg, {})).toThrow(/below the maximum/);
  });
});

describe('fitGapPayoff', () => {
  test('is the mean typical gap, and Infinity with nothing to score', () => {
    const c = { points: [{ observed: 10 }, { observed: 20 }], mape: 0.1, rmse: 2, r2: 1 };
    expect(fitGapPayoff([c, { ...c, mape: 0.3 }])).toBeCloseTo(0.2, 9);
    expect(fitGapPayoff([])).toBe(Infinity);
  });
});

describe('listFittableParameters (starting values as well as constants)', async () => {
  const { listFittableParameters } = await import('../../src/engine/calibrate.js');
  test('offers a stock whose start is a plain non-zero number, not a formula or a zero', () => {
    const names = listFittableParameters(base).map(v => v.name);
    expect(names).toContain('beta');
    expect(names).toContain('susceptible (starting value)');
    expect(names).toContain('infectious (starting value)');
    expect(names).not.toContain('recovered (starting value)'); // starts at 0
    const formula = { ...base, stocks: base.stocks.map(s => (s.id === 'infectious' ? { ...s, initialEquation: 'N * 0.0001' } : s)) };
    expect(listFittableParameters(formula).map(v => v.name)).not.toContain('infectious (starting value)');
  });

  test('can fit where a stock starts', () => {
    const model = withData({ infectious: 150 }, 5, 0.02); // the data started at 150, the model at 100
    const spec = listFittableParameters(model).find(v => v.id === 'infectious');
    const out = calibrateModel(model, [{ id: 'infectious', ...defaultSearchBounds(spec.value) }], cfg, {});
    expect(out.improved).toBe(true);
    expect(out.bestParams.infectious).toBeGreaterThan(135);
    expect(out.bestParams.infectious).toBeLessThan(165);
  });
});
