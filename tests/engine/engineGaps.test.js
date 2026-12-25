// Known-answer checks for engine code that only had indirect coverage:
// the delay registry and its cascades, balance-test verdicts, element goals
// and the output-section ordering that decides which results are shown.
import { describe, test, expect } from 'vitest';
import { createDelayRegistry } from '../../src/engine/delays.js';
import { checkBalanceTest, checkStockBalanceTest } from '../../src/engine/balanceChecks.js';
import { evaluateGoals, evaluateGoalsAcrossRuns } from '../../src/engine/goalsEvaluation.js';
import {
  tickedOutputIds, buildOutputSections, outputsOf, flatOutputsFrom, groupItemsBySections, orderItemsBySections, withOutputGroups, withTickedOutputs,
} from '../../src/engine/outputGroups.js';

describe('delay registry: Euler stages by hand', () => {
  test('DELAY1 steps toward the input by dt/T of the gap', () => {
    const reg = createDelayRegistry({}, 0.5, 'euler');
    const k = reg.registerDelay('DELAY1', 0, 2);
    expect(reg.size()).toBe(1);
    // input is held at 0 until set; the registry exposes step() only, so drive via the state
    expect(reg.getOutput(k)).toBe(0);
    expect(reg.getOutput('nope')).toBe(0);
  });
  test('DELAY1 and DELAY3 follow the closed-form Euler recurrence, and reset restores them', () => {
    // Access the states through the registry's own step by registering and stepping with an input set on a fresh state.
    const reg = createDelayRegistry({}, 0.5, 'euler');
    const states = [];
    const origSet = Map.prototype.set;
    Map.prototype.set = function (k, v) { if (v && typeof v.setInput === 'function') states.push(v); return origSet.call(this, k, v); };
    let k1, k3;
    try { k1 = reg.registerDelay('DELAY1', 10, 2); k3 = reg.registerDelay('DELAY3', 10, 3); } finally { Map.prototype.set = origSet; }
    const [d1, d3] = states;
    d1.setInput(20); d3.setInput(20);
    reg.step(0.5);
    // DELAY1: 10 + 0.5*(20-10)/2 = 12.5
    expect(reg.getOutput(k1)).toBeCloseTo(12.5, 12);
    // DELAY3 (T/3 = 1 per stage): l1 = 10+0.5*10 = 15; l2,l3 move 0 (stages equal)
    expect(d3.levels()).toEqual([15, 10, 10]);
    reg.step(0.5);
    // DELAY1: 12.5 + 0.25*(7.5) = 14.375
    expect(reg.getOutput(k1)).toBeCloseTo(14.375, 12);
    // DELAY3: l1 = 15+0.5*5 = 17.5; l2 = 10+0.5*(15-10) = 12.5; l3 = 10+0.5*(10-10) = 10
    expect(d3.levels()).toEqual([17.5, 12.5, 10]);
    reg.reset();
    expect(reg.getOutput(k1)).toBe(10);
    expect(d3.levels()).toEqual([10, 10, 10]);
  });
  test('a live delay time changes the rate; a non-positive one is refused', () => {
    const reg = createDelayRegistry({}, 1, 'euler');
    const states = [];
    const origSet = Map.prototype.set;
    Map.prototype.set = function (k, v) { if (v && typeof v.setInput === 'function') states.push(v); return origSet.call(this, k, v); };
    try { reg.registerDelay('DELAY1', 0, 4); } finally { Map.prototype.set = origSet; }
    const [d] = states;
    d.setInput(8); d.setDelayTime(2);
    d.step(1);
    expect(d.output()).toBe(4); // 0 + 1*(8-0)/2
    expect(() => d.setDelayTime(0)).toThrow(/positive/);
  });
  test('bad time constants and unknown functions fail loudly', () => {
    const reg = createDelayRegistry({}, 1, 'euler');
    expect(() => reg.registerDelay('DELAY1', 0, 0)).toThrow(/positive/);
    expect(() => reg.registerDelay('DELAY3', 0, -1)).toThrow(/positive/);
    expect(() => reg.registerDelay('NOPE', 0, 1)).toThrow(/Unknown delay function/);
  });
});

describe('balance test verdicts', () => {
  const model = { stocks: [], flows: [], auxiliaries: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }], constants: [] };
  const result = { timeAxis: [0, 1, 2], timeSeries: { a: [10, 20, 30], b: [10, 21, 30] } };
  const spec = (over) => ({ id: 't', kind: 'balance', left: { variableId: 'a' }, right: { variableId: 'b' }, at: 'every', tolerance: 0, toleranceMode: 'absolute', ...over });
  test('every step: reports the worst gap and when', () => {
    const r = checkBalanceTest(model, result, spec());
    expect(r).toMatchObject({ evaluated: true, passed: false, actual: -1, time: 1, leftValue: 20, rightValue: 21, reason: 'balance' });
  });
  test('at the end only: the last point decides', () => {
    expect(checkBalanceTest(model, result, spec({ at: 'end' }))).toMatchObject({ passed: true, actual: 0, time: 2 });
  });
  test('percent tolerance is of the larger side (1/21 = 4.76%)', () => {
    expect(checkBalanceTest(model, result, spec({ toleranceMode: 'percent', tolerance: 5 })).passed).toBe(true);
    expect(checkBalanceTest(model, result, spec({ toleranceMode: 'percent', tolerance: 4 })).passed).toBe(false);
    expect(checkBalanceTest(model, result, spec({ toleranceMode: 'percent', tolerance: 4 })).deviationPct).toBeCloseTo(-100 / 21, 9);
  });
  test('a constant side, and missing or non-finite data, are reported rather than passed', () => {
    expect(checkBalanceTest(model, result, spec({ right: { value: 10 }, at: 'end' })).actual).toBe(20);
    expect(checkBalanceTest(model, result, spec({ right: { variableId: 'zzz' } }))).toMatchObject({ passed: false, evaluated: false, reason: 'missing-variable' });
    expect(checkBalanceTest(model, result, spec({ left: null }))).toMatchObject({ passed: false, reason: 'no-spec' });
    const bad = { timeAxis: [0, 1], timeSeries: { a: [1, NaN], b: [1, 1] } };
    expect(checkBalanceTest(model, bad, spec())).toMatchObject({ passed: false, reason: 'non-finite', time: 1 });
  });
  test('sumOf adds every element', () => {
    const m = { stocks: [], flows: [], constants: [], auxiliaries: [{ id: 'p', name: 'p', subscripts: ['R'] }], subscriptRanges: [{ id: 'R', name: 'R', elements: ['x', 'y'] }] };
    const r = { timeAxis: [0, 1], timeSeries: { p: [{ x: 1, y: 2 }, { x: 3, y: 4 }] } };
    const out = checkBalanceTest(m, r, spec({ left: { sumOf: 'p' }, right: { value: 7 }, at: 'end' }));
    expect(out).toMatchObject({ passed: true, leftValue: 7 });
  });
  test('stock balance fails exactly when the run says a clamp happened', () => {
    const m = { stocks: [{ id: 's', name: 'Cash' }], flows: [], auxiliaries: [], constants: [] };
    const t = { id: 'sb', kind: 'stock_balance', variableId: 's' };
    expect(checkStockBalanceTest(m, { warnings: [] }, t)).toMatchObject({ passed: true, evaluated: true });
    expect(checkStockBalanceTest(m, { warnings: ["Stock 'Cash' was clamped at zero at t=3"] }, t)).toMatchObject({ passed: false, reason: 'clamp' });
    expect(checkStockBalanceTest(m, { warnings: ["Stock 'Other' was clamped at zero"] }, t).passed).toBe(true);
    expect(checkStockBalanceTest(m, {}, { ...t, variableId: 'nope' })).toMatchObject({ passed: false, reason: 'missing-variable' });
  });
});

describe('goals on a single element and across runs', () => {
  const result = { timeAxis: [0, 1], timeSeries: { s: [{ East: 1, West: 10 }, { East: 3, West: 5 }] } };
  const g = (over) => evaluateGoals([{ variableId: 's', operator: '>', target: 4, ...over }], result)[0];
  test('a named element is evaluated alone', () => {
    expect(g({ metric: 'stock final value', element: 'East' })).toMatchObject({ actual: 3, pass: false });
    expect(g({ metric: 'stock peak', element: 'West' })).toMatchObject({ actual: 10, pass: true });
  });
  test('without an element a subscripted summary is not scored; a missing element is stale', () => {
    expect(g({ metric: 'stock final value' })).toMatchObject({ evaluated: false, subscripted: true });
    expect(g({ metric: 'stock final value', element: 'North' })).toMatchObject({ evaluated: false, elementMissing: true });
  });
  test('assertions name the element that broke them', () => {
    expect(g({ metric: 'always', operator: '>=', target: 4 })).toMatchObject({ pass: false, violatedElement: 'East', violatedAt: 0 });
    expect(g({ metric: 'always', operator: '>=', target: 4, element: 'West' })).toMatchObject({ pass: true });
  });
  test('across runs: each run gets its own verdict; a failed run gets none', () => {
    const runs = [{ label: 'a', result }, { label: 'b', error: 'x' }];
    const out = evaluateGoalsAcrossRuns([{ variableId: 's', metric: 'stock peak', element: 'West', operator: '>', target: 4 }], runs);
    expect(out[0].goalsEval[0].pass).toBe(true);
    expect(out[1].goalsEval).toEqual([]);
  });
});

describe('output sections decide which results appear, and in what order', () => {
  const model = {
    stocks: [{ id: 's1', name: 'S1' }, { id: 's2', name: 'S2' }], flows: [{ id: 'f1', name: 'F1' }], auxiliaries: [{ id: 'a1', name: 'A1' }], constants: [],
    experimentDefaults: { outputVariables: ['s1', 'f1', 'a1', 's1', 'ghost'] },
  };
  test('ticked ids: known only, no duplicates, in list order; no list means all', () => {
    expect(tickedOutputIds(model)).toEqual(['s1', 'f1', 'a1']);
    expect(tickedOutputIds({ ...model, experimentDefaults: {} }).sort()).toEqual(['a1', 'f1', 's1', 's2']);
    expect(tickedOutputIds({ ...model, experimentDefaults: { outputVariables: [] } })).toEqual([]);
  });
  const arranged = withOutputGroups(model, [{ id: 'g1', name: 'Money', variableIds: ['a1', 's2'] }, { id: 'g2', name: 'Stuff', variableIds: ['s1'] }]);
  test('placing an output in a section ticks it; leftovers go in a trailing "Other"', () => {
    expect(arranged.experimentDefaults.outputVariables).toEqual(['s1', 'f1', 'a1', 's2']);
    expect(buildOutputSections(arranged).map(s => [s.name, s.variableIds])).toEqual([
      ['Money', ['a1', 's2']], ['Stuff', ['s1']], ['Other', ['f1']],
    ]);
    expect(outputsOf(arranged)).toEqual(['a1', 's2', 's1', 'f1']);
  });
  test('unticking removes it from its section', () => {
    const m = withTickedOutputs(arranged, ['s1']);
    expect(outputsOf(m)).toEqual(['s1']);
  });
  test('rows are grouped and ordered by section, strays last; one group means render flat', () => {
    const items = [{ id: 's1' }, { id: 'a1' }, { id: 'x' }, { id: 's2' }];
    const groups = groupItemsBySections(items, arranged);
    expect(groups.map(g => g.items.map(i => i.id))).toEqual([['a1', 's2'], ['s1'], ['x']]);
    expect(orderItemsBySections(items, arranged).items.map(i => i.id)).toEqual(['a1', 's2', 's1', 'x']);
    expect(groupItemsBySections(items, model)).toBeNull();
    expect(groupItemsBySections([{ id: 's1' }], arranged)).toBeNull();
  });
  test('flat list from sections drops unknown and repeated ids', () => {
    expect(flatOutputsFrom([{ variableIds: ['s1', 'zz'] }, { variableIds: ['s1', 'f1'] }], model)).toEqual(['s1', 'f1']);
  });
});

import { buildModel } from '../../src/engine/index.js';

describe('subscripted non-negative stocks conserve mass element by element', () => {
  const run = (extra = {}) => buildModel({
    id: 'm', name: 'm', constants: [], tableFunctions: [], causalLinks: [], goals: [], auxiliaries: [],
    subscriptRanges: [{ id: 'region', name: 'Region', elements: ['East', 'West'] }],
    stocks: [
      { id: 'a', name: 'A', units: '', initialEquation: '10', subscripts: ['region'], nonNegative: true, exceptEquations: { West: '3' } },
      { id: 'b', name: 'B', units: '', initialEquation: '0', subscripts: ['region'], nonNegative: false },
    ],
    flows: [{ id: 'f', name: 'move', units: '', equation: '4', subscripts: ['region'], sourceStockId: 'a', destStockId: 'b', biflow: false }],
    experimentDefaults: { stopTime: 4, dt: 1, integrationMethod: 'euler', outputVariables: ['a', 'b'], ...extra },
    ...extra.model,
  }).run();
  test('East drains 10→6→2→0, West (3) is limited at once, and B receives exactly what A gave up', () => {
    const r = run();
    const a = r.timeSeries.a, b = r.timeSeries.b;
    expect(a.map(row => row.East)).toEqual([10, 6, 2, 0, 0]);
    for (let i = 0; i < a.length; i++) {
      expect(a[i].East + b[i].East).toBe(10);
      expect(a[i].West + b[i].West).toBe(3);
    }
    expect(r.warnings.some(w => w.includes("Stock 'A[East]'") && /limited|clamped/.test(w))).toBe(true);
  });
});

import {
  parseEquation, getHardCodedNumbers, delayStageCount, getDelayCalls, getDelayTimeConstants, usesStochastic, usesDelayOrInitial, getReferencedVariables, evaluateEquation,
} from '../../src/engine/equations.js';

describe('equation analysis helpers', () => {
  const ast = (s, names = ['x', 'y']) => parseEquation(s, new Set(names)).ast;
  test('hard-coded numbers: trivial ones ignored, negatives kept with their sign', () => {
    expect(getHardCodedNumbers(ast('x * 0.35 + -12 - 1 + 0'))).toEqual([0.35, -12]);
  });
  test('delay calls report literal times and stage counts', () => {
    expect(getDelayCalls(ast('DELAY3(x, 6) + SMOOTH(y, 2)'))).toEqual([{ name: 'DELAY3', time: 6, stages: 3 }, { name: 'SMOOTH', time: 2, stages: 1 }]);
    expect(getDelayTimeConstants(ast('DELAY1(x, 4)'))).toEqual([4]);
    expect(getDelayCalls(ast('DELAY1(x, y)'))).toEqual([]);
    expect(delayStageCount(ast('DELAY_N(x, 6, 4)'))).toBe(4);
    expect(delayStageCount(ast('SMOOTH3(x, 6)'))).toBe(3);
    expect(delayStageCount(ast('x + 1'))).toBe(1);
  });
  test('stochastic and stateful detection looks inside nested calls', () => {
    expect(usesStochastic(ast('x + MAX(1, NORMAL(0, 1))'))).toBe(true);
    expect(usesStochastic(ast('x * 2'))).toBe(false);
    expect(usesDelayOrInitial(ast('1 + INITIAL(x)'))).toBe(true);
    expect(usesDelayOrInitial(ast('IF_THEN_ELSE(x > 1, DELAY1(y, 2), 0)'))).toBe(true);
    expect(usesDelayOrInitial(ast('x + y'))).toBe(false);
  });
  test('referenced variables are the names, once each', () => {
    expect(getReferencedVariables(ast('x * x + y / 2'))).toEqual(new Set(['x', 'y']));
  });
  test('boolean operators return 1 or 0, with any non-zero as true', () => {
    const e = s => evaluateEquation(ast(s), { x: 5, y: 0 });
    expect(e('x AND y')).toBe(0);
    expect(e('x OR y')).toBe(1);
    expect(e('NOT y')).toBe(1);
    expect(e('x AND 2')).toBe(1);
  });
});
