// Known-answer checks for the numbers and words Loop REPORTS about a run
// (shape, peak/low, fit to data, goals, sensitivity ranking, oscillation),
// as opposed to the engine arithmetic itself (knownAnswers.test.js).
// Every expectation is worked out by hand in the comment beside it.
import { describe, test, expect } from 'vitest';
import { buildModel } from '../../src/engine/index.js';
import { shapeOf } from '../../src/engine/runShape.js';
import { compareEmpiricalData } from '../../src/engine/compareData.js';
import { overallFit, typicalGap, gapVerdict, formatGap } from '../../src/engine/fitSummary.js';
import { evaluateGoals } from '../../src/engine/goalsEvaluation.js';
import { spearmanCorrelation, rankParameterSensitivity } from '../../src/engine/sensitivityRanking.js';
import { oscillationProfile } from '../../src/engine/behaviourChecks.js';
import { seriesStats } from '../../mcp/src/tools.js';

describe('shapeOf: every label', () => {
  test.each([
    ['flat', [5, 5, 5, 5], 'flat'],
    ['rises', [0, 1, 2, 3], 'rises'],
    ['falls', [3, 2, 1, 0], 'falls'],
    ['one peak', [0, 5, 10, 5, 0], 'rises, then falls'],
    ['one trough', [10, 5, 0, 5, 10], 'falls, then recovers'],
    ['peak then trough', [0, 5, 10, 5, 0, 5, 8], 'rises, falls, then rises'],
    ['trough then peak', [10, 5, 0, 5, 10, 5, 2], 'falls, rises, then falls'],
    ['three turns', [0, 10, 0, 10, 0, 10], 'oscillates'],
    ['empty', [], '—'],
  ])('%s', (_n, vals, label) => expect(shapeOf(vals)).toBe(label));
  test('a wobble under 5% of the range is not a turn', () => {
    expect(shapeOf([0, 50, 49, 100])).toBe('rises');
  });
});

describe('seriesStats: end, peak, low and when', () => {
  test('reads times from the axis; first of equal extremes wins', () => {
    const s = seriesStats([2, 9, 9, 1, 4], [0, 10, 20, 30, 40]);
    expect(s).toEqual({ end: 4, peak: 9, peakAt: 10, low: 1, lowAt: 30 });
  });
});

// A one-variable model whose series is exactly TIME (0..4 at dt 1) with
// reference-mode points to compare against.
const fitModel = (sketchData) => ({
  id: 'm', name: 'm', stocks: [], flows: [], constants: [], tableFunctions: [], causalLinks: [], goals: [],
  auxiliaries: [{ id: 'a', name: 'a', equation: 'TIME', units: 'u' }],
  referenceModes: [{ id: 'rm', variableId: 'a', sketchData }],
  experimentDefaults: { stopTime: 4, dt: 1, integrationMethod: 'euler' },
});
const fit = (pts) => {
  const m = fitModel(pts);
  return compareEmpiricalData(m, buildModel(m).run());
};

describe('fit to data: metrics against hand calculation', () => {
  // simulated = 1,2,3 at t=1,2,3; observed 2,2,5 -> errors -1,0,-2 (sim - obs)
  test('RMSE, MAE, MAPE, R²', () => {
    const c = fit([{ time: 1, value: 2 }, { time: 2, value: 2 }, { time: 3, value: 5 }]).comparisons[0];
    expect(c.rmse).toBeCloseTo(Math.sqrt((1 + 0 + 4) / 3), 12);
    expect(c.mae).toBeCloseTo(1, 12);
    expect(c.mape).toBeCloseTo((1 / 2 + 0 + 2 / 5) / 3, 12);
    // mean obs 3; ssTot = 1+1+4 = 6; ssRes = 5; R² = 1 - 5/6
    expect(c.r2).toBeCloseTo(1 - 5 / 6, 12);
    expect(c.count).toBe(3);
  });
  test('data between recorded steps is compared with the straight line between them', () => {
    const c = fit([{ time: 1.5, value: 1.5 }, { time: 2.5, value: 3.5 }]).comparisons[0];
    expect(c.points.map(p => p.simulated)).toEqual([1.5, 2.5]);
    expect(c.rmse).toBeCloseTo(Math.sqrt(0.5), 12); // errors 0 and -1
  });
  test('a perfect fit has zero error and R² of 1', () => {
    const c = fit([{ time: 0, value: 0 }, { time: 2, value: 2 }, { time: 4, value: 4 }]).comparisons[0];
    expect(c.rmse).toBe(0);
    expect(c.r2).toBe(1);
  });
  test('MAPE leaves out zero observations rather than counting them as perfect', () => {
    // obs 0 at t=0 (sim 0), obs 4 at t=2 (sim 2): only the second has a % error: |2-4|/4 = 0.5
    const c = fit([{ time: 0, value: 0 }, { time: 2, value: 4 }]).comparisons[0];
    expect(c.mape).toBeCloseTo(0.5, 12);
  });
  test('MAPE is null when every observation is zero', () => {
    const r = fit([{ time: 1, value: 0 }, { time: 2, value: 0 }]);
    expect(r.comparisons[0].mape).toBeNull();
    expect(r.summary.mape).toBeNull();
  });
  test('data outside the run is not scored against the nearest end of the run', () => {
    // t=9 is past the end (4). Before the fix it was read as simulated 4.
    const r = fit([{ time: 2, value: 2 }, { time: 9, value: 4 }]);
    const c = r.comparisons[0];
    expect(c.count).toBe(1);
    expect(c.outsideRun).toBe(1);
    expect(c.rmse).toBe(0);
  });
  test('no data inside the run gives no comparison at all', () => {
    expect(fit([{ time: 8, value: 1 }, { time: 9, value: 2 }]).comparisons).toEqual([]);
  });
  test('summary is the plain mean of per-variable errors and the total point count', () => {
    const r = fit([{ time: 1, value: 2 }, { time: 2, value: 2 }, { time: 3, value: 5 }]);
    expect(r.summary.count).toBe(3);
    expect(r.summary.rmse).toBeCloseTo(r.comparisons[0].rmse, 12);
  });
});

describe('fit wording thresholds', () => {
  test('gap: MAPE when nothing observed is zero, else RMSE over mean size', () => {
    expect(typicalGap({ points: [{ observed: 10 }, { observed: 20 }], mape: 0.07, rmse: 5 })).toBe(0.07);
    // a zero observation: RMSE 3 over mean |obs| of (0+6)/2 = 3 -> 1
    expect(typicalGap({ points: [{ observed: 0 }, { observed: 6 }], mape: 0, rmse: 3 })).toBe(1);
    expect(typicalGap({ points: [{ observed: 0 }], mape: null, rmse: 1 })).toBeNull();
  });
  test('verdict boundaries are 10% and 25% inclusive', () => {
    expect(gapVerdict(0.1)).toBe('close');
    expect(gapVerdict(0.1001)).toBe('fair');
    expect(gapVerdict(0.25)).toBe('fair');
    expect(gapVerdict(0.2501)).toBe('far');
  });
  test('formatGap rounds as shown', () => {
    expect(formatGap(0.004)).toBe('<1%');
    expect(formatGap(0.0834)).toBe('8.3%');
    expect(formatGap(0.5)).toBe('50%');
    expect(formatGap(0.12)).toBe('12%');
  });
  test('overall gap is the mean of per-variable gaps, and counts points', () => {
    const o = overallFit([
      { points: [{ observed: 1 }], mape: 0.1, count: 2 },
      { points: [{ observed: 1 }], mape: 0.3, count: 3 },
    ]);
    expect(o.gap).toBeCloseTo(0.2, 12);
    expect(o.sentence).toContain('2 variables, 5 data points');
  });
});

describe('goals', () => {
  const result = { timeAxis: [0, 1, 2, 3], timeSeries: { s: [10, 40, 30, 20], f: [1, 2, 3, 6] } };
  const run = (g) => evaluateGoals([{ variableId: 's', ...g }], result)[0];
  test('final, peak and mean read the right number', () => {
    expect(run({ metric: 'stock final value', operator: '=', target: 20 })).toMatchObject({ actual: 20, pass: true });
    expect(run({ metric: 'stock peak', operator: '>=', target: 40 })).toMatchObject({ actual: 40, pass: true });
    // (10+40+30+20)/4 = 25
    expect(run({ metric: 'stock mean', operator: '<', target: 25 })).toMatchObject({ actual: 25, pass: false });
  });
  test('always and never name the first violating time', () => {
    expect(run({ metric: 'always', operator: '<=', target: 30 })).toMatchObject({ pass: false, violatedAt: 1, actual: 40 });
    expect(run({ metric: 'never', operator: '>', target: 40 })).toMatchObject({ pass: true });
    expect(run({ metric: 'never', operator: '=', target: 30 })).toMatchObject({ pass: false, violatedAt: 2 });
  });
  test('an unknown metric is not scored', () => {
    expect(run({ metric: 'max', operator: '>', target: 0 })).toMatchObject({ evaluated: false, pass: false });
  });
});

describe('sensitivity ranking', () => {
  test('Spearman: perfect, inverse and tied cases', () => {
    expect(spearmanCorrelation([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 12);
    expect(spearmanCorrelation([1, 2, 3, 4], [40, 30, 20, 10])).toBeCloseTo(-1, 12);
    // monotone but non-linear is still 1
    expect(spearmanCorrelation([1, 2, 3, 4], [1, 8, 27, 1000])).toBeCloseTo(1, 12);
    expect(spearmanCorrelation([1, 1, 1], [1, 2, 3])).toBe(0);
    expect(spearmanCorrelation([1], [1])).toBeNull();
    // ranks x: 1,2,3,4; y: 1,3,2,4 -> d² = 0+1+1+0 = 2; rho = 1 - 6*2/(4*15) = 0.8
    expect(spearmanCorrelation([1, 2, 3, 4], [1, 3, 2, 4])).toBeCloseTo(0.8, 12);
  });
  test('ranking orders by |rho| and uses the chosen statistic', () => {
    const runs = [1, 2, 3, 4].map(k => ({ result: { timeSeries: { out: [0, k * 10, k] } } }));
    const draws = [{ a: 1, b: 4 }, { a: 2, b: 1 }, { a: 3, b: 3 }, { a: 4, b: 2 }];
    const rows = rankParameterSensitivity([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], draws, runs, 'out', 'peak');
    expect(rows[0]).toMatchObject({ id: 'a', n: 4 });
    expect(rows[0].rho).toBeCloseTo(1, 12);
  });
});

describe('oscillation profile', () => {
  test('period and swing of a sampled sine wave', () => {
    // period 8 time units, amplitude 3 (swing 6), sampled every 0.5
    const vals = Array.from({ length: 81 }, (_, i) => 3 * Math.sin((2 * Math.PI * i * 0.5) / 8));
    const p = oscillationProfile(vals, 0.5);
    expect(p.periodTime).toBeCloseTo(8, 6);
    expect(p.amplitude).toBeCloseTo(6, 6);
  });
  test('a monotone series does not oscillate', () => {
    expect(oscillationProfile([1, 2, 3, 4, 5, 6, 7, 8], 1)).toBeNull();
  });
});
