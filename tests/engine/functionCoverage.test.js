// Coverage audit follow-up (Dec 2026): functions that had no value tests,
// bad delay times, LOOKUP edge tables, units rules per function, and
// subscripted use of delays and LOOKUP.
import { describe, test, expect } from 'vitest';
import { buildModel } from '../../src/engine/index.js';
import { parseEquation, evaluateEquation } from '../../src/engine/equations.js';
import { inferUnits, parseUnitString, UNKNOWN } from '../../src/engine/units.js';
import { validateModel } from '../../src/engine/validator.js';

const ev = (expr, scope = {}) => evaluateEquation(parseEquation(expr, new Set([...Object.keys(scope), 't'])).ast, scope);

function runAux(equation, { stopTime = 2, dt = 0.5, method = 'euler' } = {}) {
  const model = {
    stocks: [], flows: [], constants: [], tableFunctions: [], causalLinks: [], goals: [],
    auxiliaries: [{ id: 'a', name: 'a', units: '', equation }],
    experimentDefaults: { stopTime, dt, integrationMethod: method, warmupPeriod: 0, seed: 1, stochasticTerms: false, outputVariables: ['a'] },
  };
  return buildModel(model, model.experimentDefaults).run().timeSeries.a;
}

describe('inverse trig and FLOOR', () => {
  test('ARCSIN: known values, radians', () => {
    expect(ev('ARCSIN(0)')).toBe(0);
    expect(ev('ARCSIN(1)')).toBeCloseTo(Math.PI / 2);
    expect(ev('ARCSIN(-1)')).toBeCloseTo(-Math.PI / 2);
  });
  test('ARCCOS: known values, radians', () => {
    expect(ev('ARCCOS(1)')).toBe(0);
    expect(ev('ARCCOS(0)')).toBeCloseTo(Math.PI / 2);
    expect(ev('ARCCOS(-1)')).toBeCloseTo(Math.PI);
  });
  test('ARCTAN: known values, and it is bounded by ±π/2', () => {
    expect(ev('ARCTAN(0)')).toBe(0);
    expect(ev('ARCTAN(1)')).toBeCloseTo(Math.PI / 4);
    expect(ev('ARCTAN(1000000)')).toBeLessThan(Math.PI / 2);
  });
  test('ARCSIN / ARCCOS outside [-1, 1] are NaN, and the run says so rather than carrying on', () => {
    expect(ev('ARCSIN(2)')).toBeNaN();
    expect(ev('ARCCOS(-2)')).toBeNaN();
    expect(() => runAux('ARCSIN(2)')).toThrow(/NaN/);
  });
  test('inverse functions undo SIN / COS / TAN inside their range', () => {
    expect(ev('SIN(ARCSIN(0.3))')).toBeCloseTo(0.3);
    expect(ev('COS(ARCCOS(-0.4))')).toBeCloseTo(-0.4);
    expect(ev('TAN(ARCTAN(7))')).toBeCloseTo(7);
  });
  test('FLOOR rounds down, including negatives (unlike INTEGER, which truncates toward zero)', () => {
    expect(ev('FLOOR(2.9)')).toBe(2);
    expect(ev('FLOOR(-1.5)')).toBe(-2);
    expect(ev('INTEGER(-1.5)')).toBe(-1);
    expect(ev('FLOOR(3)')).toBe(3);
    expect(ev('FLOOR(0)')).toBe(0);
  });
  test('they work in a full run, and the compiled path agrees with the evaluator', () => {
    expect(runAux('FLOOR(TIME / 0.75) + ARCTAN(0)')).toEqual([0, 0, 1, 2, 2]);
  });
  test('a formula that uses them validates with no errors', () => {
    const m = {
      stocks: [], flows: [], constants: [], tableFunctions: [], causalLinks: [], goals: [],
      auxiliaries: [{ id: 'a', name: 'a', units: '', equation: 'ARCSIN(0.5) + ARCCOS(0.5) + ARCTAN(0.5) + FLOOR(TIME)' }],
      experimentDefaults: { stopTime: 1, dt: 1, integrationMethod: 'euler', warmupPeriod: 0, seed: 1, stochasticTerms: false, outputVariables: ['a'] },
    };
    expect(validateModel(m).errors ?? []).toEqual([]);
  });
});

describe('delay times that are zero or negative', () => {
  test.each([
    ['DELAY1(TIME, 0)', /DELAY1.*positive/],
    ['DELAY1(TIME, -1)', /DELAY1.*positive/],
    ['SMOOTH(TIME, 0)', /positive/],
    ['SMOOTH(TIME, -2)', /positive/],
    ['DELAY3(TIME, 0)', /DELAY3.*positive/],
    ['DELAY3(TIME, -1)', /DELAY3.*positive/],
    ['SMOOTH3(TIME, 0)', /positive/],
    ['DELAY_FIXED(TIME, 0)', /DELAY_FIXED.*positive/],
    ['DELAY_FIXED(TIME, -1)', /DELAY_FIXED.*positive/],
  ])('%s stops the run with a clear message, not NaN', (eq, msg) => {
    expect(() => runAux(eq)).toThrow(msg);
  });
  test('a positive time still runs', () => {
    expect(runAux('DELAY1(TIME, 1)').every(Number.isFinite)).toBe(true);
  });
});

describe('LOOKUP edge tables', () => {
  const tf = (xyData, interpolation = 'linear') => ({ __tableFunctions: { t: { xyData, interpolation } } });
  test('x below the first point clamps to the first y', () => {
    expect(ev('LOOKUP(t, -5)', tf([{ x: 0, y: 0 }, { x: 10, y: 100 }]))).toBe(0);
  });
  test('x exactly at the first and last points returns their y', () => {
    const s = tf([{ x: 0, y: 3 }, { x: 10, y: 100 }]);
    expect(ev('LOOKUP(t, 0)', s)).toBe(3);
    expect(ev('LOOKUP(t, 10)', s)).toBe(100);
  });
  test('a single-point table returns that point everywhere', () => {
    const s = tf([{ x: 0, y: 7 }]);
    expect(ev('LOOKUP(t, -3)', s)).toBe(7);
    expect(ev('LOOKUP(t, 5)', s)).toBe(7);
  });
  test('an empty table returns 0 (current behaviour, pinned)', () => {
    expect(ev('LOOKUP(t, 5)', tf([]))).toBe(0);
  });
  test('a descending table reads as if sorted by x (the validator rejects it, but a runtime config can bypass that)', () => {
    const s = tf([{ x: 10, y: 100 }, { x: 0, y: 0 }]);
    expect(ev('LOOKUP(t, 5)', s)).toBe(50);
    expect(ev('LOOKUP(t, -5)', s)).toBe(0);
    expect(ev('LOOKUP(t, 50)', s)).toBe(100);
  });
  test('a shuffled discrete table is read in x order too', () => {
    const s = tf([{ x: 100, y: 300 }, { x: 0, y: 100 }, { x: 50, y: 200 }], 'discrete');
    expect(ev('LOOKUP(t, 60)', s)).toBe(200);
  });
  test('the validator rejects a descending table with a clear error', () => {
    const m = {
      stocks: [], flows: [], constants: [], causalLinks: [], goals: [],
      auxiliaries: [{ id: 'a', name: 'a', units: '', equation: 'LOOKUP(curve, TIME)' }],
      tableFunctions: [{ id: 't', name: 'curve', xyData: [{ x: 10, y: 1 }, { x: 0, y: 0 }], interpolation: 'linear' }],
      experimentDefaults: { stopTime: 1, dt: 1, integrationMethod: 'euler', warmupPeriod: 0, seed: 1, stochasticTerms: false, outputVariables: ['a'] },
    };
    expect(validateModel(m).errors.join(' ')).toMatch(/increasing order/);
  });
  test('negative y values interpolate normally', () => {
    expect(ev('LOOKUP(t, 5)', tf([{ x: 0, y: -10 }, { x: 10, y: 10 }]))).toBe(0);
  });
});

describe('units inference per function (pins the current rules)', () => {
  const u = parseUnitString('people');
  const infer = (expr) => {
    const ast = parseEquation(expr, new Set(['x', 'y'])).ast;
    return inferUnits(ast, { x: u, y: u });
  };
  test.each(['ABS(x)', 'ROUND(x)', 'INTEGER(x)', 'DELAY1(x, 2)', 'DELAY3(x, 2)', 'SMOOTH(x, 2)', 'SMOOTH3(x, 2)',
    'DELAY_FIXED(x, 2)', 'DELAY_N(x, 2, 3)', 'SMOOTH_N(x, 2, 3)', 'INITIAL(x)', 'SUM(x)', 'MEAN(x)', 'VMAX(x)', 'VMIN(x)',
    'STEP(x, 3)', 'PULSE(x, 3, 1)'])('%s keeps the input units', (expr) => {
    const r = infer(expr);
    expect(r.unit).toEqual(u);
    expect(r.mismatches).toEqual([]);
  });
  test.each(['SQRT(x)', 'EXP(x)', 'LN(x)', 'LOG(x)', 'SIN(x)', 'COS(x)', 'TAN(x)', 'ARCSIN(x)', 'ARCCOS(x)', 'ARCTAN(x)',
    'MODULO(x, 3)', 'RAMP(x, 1)', 'LOOKUP(t, x)'])('%s has no unit rule: UNKNOWN, never a mismatch', (expr) => {
    const ast = parseEquation(expr, new Set(['x', 'y', 't'])).ast;
    const r = inferUnits(ast, { x: u, y: u });
    expect(r.unit).toBe(UNKNOWN);
    expect(r.mismatches).toEqual([]);
  });
  test('FLOOR keeps the input units, like INTEGER and ROUND', () => {
    expect(infer('FLOOR(x)').unit).toEqual(u);
    expect(infer('FLOOR(x)').mismatches).toEqual([]);
    expect(infer('FLOOR(x) + y').mismatches).toEqual([]);
    const gbp = inferUnits(parseEquation('FLOOR(x) + y', new Set(['x', 'y'])).ast, { x: u, y: parseUnitString('GBP') });
    expect(gbp.mismatches).toHaveLength(1);
  });
  test('MAX/MIN of different units is a mismatch', () => {
    const r = inferUnits(parseEquation('MAX(x, y)', new Set(['x', 'y'])).ast, { x: u, y: parseUnitString('GBP') });
    expect(r.mismatches).toHaveLength(1);
  });
});

describe('subscripted use of delays and LOOKUP', () => {
  const base = {
    subscriptRanges: [{ id: 'region', name: 'Region', elements: ['East', 'West'] }],
    stocks: [], flows: [], causalLinks: [], goals: [],
    constants: [{ id: 'c1', name: 'Demand', units: '', value: { East: 10, West: 20 }, subscript: 'region' }],
    tableFunctions: [{ id: 't1', name: 'Curve', xyData: [{ x: 0, y: 0 }, { x: 40, y: 400 }], interpolation: 'linear' }],
  };
  const run = (auxEquation) => {
    const model = { ...base, auxiliaries: [{ id: 'a1', name: 'Out', units: '', equation: auxEquation, subscript: 'region' }] };
    return buildModel(model, { stopTime: 20, dt: 0.5, integrationMethod: 'euler', warmupPeriod: 0, seed: 1, stochasticTerms: false, outputVariables: ['a1'] }).run().timeSeries.a1;
  };
  test('LOOKUP is applied per element', () => {
    const series = run('LOOKUP(Curve, Demand)');
    expect(series[0]).toEqual({ East: 100, West: 200 });
  });
  test('DELAY1 on a subscripted input keeps each element on its own trajectory', () => {
    const series = run('DELAY1(Demand, 2, 0)');
    const last = series.at(-1);
    expect(series[0]).toEqual({ East: 0, West: 0 });
    expect(last.East).toBeGreaterThan(9.9);
    expect(last.West).toBeGreaterThan(19.9);
    expect(last.West / last.East).toBeCloseTo(2, 6);
  });
  test('SMOOTH on a subscripted input does the same', () => {
    const last = run('SMOOTH(Demand, 2, 0)').at(-1);
    expect(last.East).toBeGreaterThan(9.9);
    expect(last.West).toBeGreaterThan(19.9);
  });
});
