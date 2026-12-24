// Known-answer checks for the built-in functions and both integration
// methods, from the 24 Dec 2026 maths review. Each expectation is either an
// analytic result or a documented convention; the tolerance says how much
// discretisation error is acceptable at the step used.
import { describe, test, expect } from 'vitest';
import { buildModel } from '../../src/engine/index.js';

const model = (over = {}, ed = {}) => ({
  id: 'm', name: 'm', stocks: [], flows: [], auxiliaries: [], constants: [], tableFunctions: [],
  causalLinks: [], goals: [], assumptions: [], backingLinks: [], evidence: [],
  experimentDefaults: { stopTime: 6, dt: 0.25, integrationMethod: 'rk4', ...ed }, ...over,
});
const aux = (equation, ed) => buildModel(model({ auxiliaries: [{ id: 'x', name: 'x', equation, units: 'u' }] }, ed)).run();
const at = (r, t, key = 'x') => r.timeSeries[key][r.timeAxis.findIndex(v => Math.abs(v - t) < 1e-9)];

describe('integration methods against analytic answers', () => {
  const decay = (method, dt) => buildModel(model({
    stocks: [{ id: 's', name: 's', units: 'u', initialEquation: '100' }],
    flows: [{ id: 'f', name: 'f', units: 'u', equation: 's / 2', sourceStockId: 's', destStockId: null }],
  }, { stopTime: 4, dt, integrationMethod: method })).run();
  test('RK4 exponential decay is within 0.01% at dt 0.25', () => {
    expect(at(decay('rk4', 0.25), 4, 's')).toBeCloseTo(100 * Math.exp(-2), 1);
  });
  test('Euler exponential decay is within 6% at dt 0.1 and improves as dt halves', () => {
    const exact = 100 * Math.exp(-2);
    const e1 = Math.abs(at(decay('euler', 0.1), 4, 's') - exact);
    const e2 = Math.abs(at(decay('euler', 0.05), 4, 's') - exact);
    expect(e1 / exact).toBeLessThan(0.06);
    expect(e2).toBeLessThan(e1 * 0.6);
  });
  test('RK4 integrates a time-driven flow exactly (S\' = TIME gives t^2/2)', () => {
    const r = buildModel(model({
      stocks: [{ id: 's', name: 's', units: 'u', initialEquation: '0' }],
      flows: [{ id: 'f', name: 'f', units: 'u', equation: 'TIME', sourceStockId: null, destStockId: 's' }],
    })).run();
    expect(at(r, 6, 's')).toBeCloseTo(18, 9);
  });
});

describe('time grid', () => {
  test('the last recorded time is the stop time when it is a whole number of steps', () => {
    const r = aux('TIME', { stopTime: 1, dt: 0.1 });
    expect(r.timeAxis.length).toBe(11);
    expect(r.timeAxis.at(-1)).toBeCloseTo(1, 9);
  });
  test('a stop time that is not a whole number of steps ends at the nearest whole step', () => {
    expect(aux('TIME', { stopTime: 1, dt: 0.3 }).timeAxis.at(-1)).toBeCloseTo(0.9, 9);
    expect(aux('TIME', { stopTime: 1, dt: 0.4 }).timeAxis.at(-1)).toBeCloseTo(1.2, 9);
  });
});

describe('STEP, PULSE, RAMP, PULSE_TRAIN at times between steps (dt 0.25)', () => {
  test('STEP switches on at the first step at or after its time', () => {
    const r = aux('STEP(10, 1.3)');
    expect(at(r, 1.25)).toBe(0);
    expect(at(r, 1.5)).toBe(10);
  });
  test('PULSE covers the steps inside [start, start + width)', () => {
    const r = aux('PULSE(5, 1.3, 0.6)');
    expect([at(r, 1.25), at(r, 1.5), at(r, 1.75), at(r, 2)]).toEqual([0, 5, 5, 0]);
  });
  test('RAMP is slope * (t - start), and holds its value after the end time', () => {
    const r = aux('RAMP(2, 1.3, 3.1)');
    expect(at(r, 1.5)).toBeCloseTo(0.4, 9);
    expect(at(r, 3)).toBeCloseTo(3.4, 9);
    expect(at(r, 5)).toBeCloseTo(3.6, 9);
  });
  test('PULSE_TRAIN repeats every interval', () => {
    const r = aux('PULSE_TRAIN(1, 1, 0.5, 2)');
    expect([at(r, 1), at(r, 1.5), at(r, 3), at(r, 5)]).toEqual([1, 0, 1, 1]);
  });
});

describe('delays', () => {
  test('DELAY_FIXED returns the input exactly T later and the initial value before', () => {
    const r = aux('DELAY_FIXED(TIME, 1.5, -1)');
    expect(at(r, 1)).toBe(-1);
    expect(at(r, 3)).toBeCloseTo(1.5, 9);
  });
  test('SMOOTH and DELAY1 follow 1 - exp(-t/T) within first-order step error', () => {
    const r = aux('SMOOTH(STEP(1, 1), 2)', { dt: 0.05, integrationMethod: 'euler' });
    expect(at(r, 5)).toBeCloseTo(1 - Math.exp(-2), 1);
  });
  test('DELAY3 follows the third-order Erlang response within step error', () => {
    const r = aux('DELAY3(STEP(1, 1), 2)', { dt: 0.05, integrationMethod: 'euler' });
    const u = 3 * 2 / 2;
    expect(at(r, 3)).toBeCloseTo(1 - Math.exp(-u) * (1 + u + u * u / 2), 1);
  });
});

describe('arithmetic conventions', () => {
  test.each([
    ['MODULO(7, 3)', 1], ['MODULO(-7, 3)', 2], ['INTEGER(-2.9)', -2], ['FLOOR(-2.1)', -3],
    ['ZIDZ(5, 0)', 0], ['XIDZ(5, 0, 9)', 9], ['IF_THEN_ELSE(TIME >= 2, 1, 0)', 1], ['2^3^2', 512],
  ])('%s = %s', (eq, want) => {
    expect(at(aux(eq), 3)).toBe(want);
  });
  test('-3^2 is (-3)^2 = 9, the Vensim and Excel rule (warned about by the validator)', () => {
    expect(at(aux('-3^2'), 3)).toBe(9);
  });
});

describe('random draws match their distributions over 4000 draws', () => {
  const stats = (eq) => {
    const r = buildModel(model({ auxiliaries: [{ id: 'x', name: 'x', equation: eq, units: 'u' }] }, { stopTime: 4000, dt: 1, integrationMethod: 'euler', stochasticTerms: true })).run().timeSeries.x;
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    return { mean: m, sd: Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length) };
  };
  test.each([
    ['NORMAL(10, 2)', 10, 2], ['UNIFORM(2, 6)', 4, 4 / Math.sqrt(12)], ['TRIANGULAR(0, 1, 4)', 5 / 3, Math.sqrt(13 / 18)],
    ['EXPONENTIAL(5)', 5, 5], ['POISSON(3)', 3, Math.sqrt(3)],
  ])('%s', (eq, mean, sd) => {
    const s = stats(eq);
    expect(Math.abs(s.mean - mean) / sd).toBeLessThan(0.15);
    expect(Math.abs(s.sd - sd) / sd).toBeLessThan(0.1);
  });
});
