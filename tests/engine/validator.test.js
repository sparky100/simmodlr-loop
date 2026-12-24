import { describe, test, expect } from 'vitest';
import { validateModel } from '../../src/engine/validator.js';
import { shapeFindings } from '../../src/engine/formulaShape.js';
import { detectLoops } from '../../src/engine/loops.js';

function minimal() {
  return {
    stocks: [{ id: 's1', name: 'S', units: 'units', initialEquation: '100', nonNegative: false }],
    flows: [{ id: 'f1', name: 'outflow', units: 'units/year', equation: '0.1 * S', sourceStockId: 's1', destStockId: null, biflow: false }],
    auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [], goals: [],
    experimentDefaults: { stopTime: 100, dt: 0.25, integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false },
  };
}

describe('validateModel', () => {
  test('valid minimal model: 0 errors, 0 warnings', () => {
    const { errors, warnings } = validateModel(minimal());
    expect(errors).toHaveLength(0);
    expect(warnings).toHaveLength(0);
  });

  test('E1: stock with empty equation → error', () => {
    const m = minimal();
    m.stocks[0].initialEquation = '';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('missing initial equation'))).toBe(true);
  });

  test('E2: auxiliary with broken equation syntax → error', () => {
    const m = minimal();
    m.auxiliaries.push({ id: 'a1', name: 'A', units: 'u', equation: '2 + * 3' });
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('parse error'))).toBe(true);
  });

  test('E4: two auxiliaries in a cycle → error', () => {
    const m = minimal();
    m.auxiliaries = [
      { id: 'a1', name: 'X', units: '', equation: 'Y' },
      { id: 'a2', name: 'Y', units: '', equation: 'X' },
    ];
    const { errors } = validateModel(m);
    expect(errors.some(e => e.toLowerCase().includes('circular'))).toBe(true);
  });

  test('E4: the error shows the loop path and the stock hint, and only loop members', () => {
    const m = minimal();
    m.auxiliaries = [
      { id: 'a1', name: 'X', units: '', equation: 'Y' },
      { id: 'a2', name: 'Y', units: '', equation: 'SMOOTH(X, 2)' },
      { id: 'a3', name: 'Z', units: '', equation: 'X + 1' },
    ];
    const { errors } = validateModel(m);
    const e = errors.find(x => x.startsWith('Circular dependency among auxiliaries, flows, or table functions: '));
    expect(e).toBeTruthy();
    expect(e).toMatch(/X → Y → X|Y → X → Y/);
    expect(e).not.toMatch(/\bZ\b/);
    expect(e).toContain('pass through a stock');
  });

  test('E5: stock initial equation references another stock → error', () => {
    const m = minimal();
    m.stocks.push({ id: 's2', name: 'T', units: 'units', initialEquation: 'S', nonNegative: false });
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('must not reference another stock'))).toBe(true);
  });

  // Regression (CR-03), semantics widened by 3G (FN-06): a stock initial
  // may now reference an auxiliary computed purely from constants (the
  // integrator's initial-time pass evaluates those), but an auxiliary
  // that depends on a stock/flow/delay still has no value before the
  // first step — referencing THAT stays a validation error, not a
  // runtime crash.
  test('E5/3G: stock initial referencing a STOCK-dependent auxiliary → error, not a runtime crash', () => {
    const m = minimal();
    m.auxiliaries.push({ id: 'a1', name: 'A', units: '', equation: '2 * S' });
    m.stocks[0].initialEquation = 'A * 2';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes("initial value can't use auxiliary 'A'"))).toBe(true);
  });

  test('E5/3G: stock initial referencing a constants-only auxiliary → no error', () => {
    const m = minimal();
    m.constants.push({ id: 'c1', name: 'target', units: '', value: 50 });
    m.auxiliaries.push({ id: 'a1', name: 'desired', units: '', equation: 'target * 2' });
    m.stocks[0].initialEquation = 'desired';
    const { errors } = validateModel(m);
    expect(errors).toHaveLength(0);
  });

  test('E5: a subscripted helper built from constants is valid in a stock initial', () => {
    const m = minimal();
    m.flows = [];
    m.subscriptRanges = [{ id: 'r1', name: 'Region', elements: ['East', 'West'] }];
    m.constants.push({ id: 'c1', name: 'start', units: 'u', value: { East: 1, West: 2 }, subscripts: ['r1'] });
    m.auxiliaries.push({ id: 'a1', name: 'expected', units: 'u', equation: 'start * 2', subscripts: ['r1'] });
    m.stocks[0].subscripts = ['r1'];
    m.stocks[0].initialEquation = 'expected';
    const { errors } = validateModel(m);
    expect(errors).toEqual([]);
  });

  test('E5: a subscripted helper that depends on a stock is refused with the real reason', () => {
    const m = minimal();
    m.flows = [];
    m.subscriptRanges = [{ id: 'r1', name: 'Region', elements: ['East', 'West'] }];
    m.auxiliaries.push({ id: 'a1', name: 'expected', units: 'u', equation: 'S * 2', subscripts: ['r1'] });
    m.stocks[0].subscripts = ['r1'];
    m.stocks[0].initialEquation = 'expected';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes("can't use subscripted auxiliary 'expected'"))).toBe(true);
    expect(errors.some(e => e.includes('must depend only on constants'))).toBe(true);
  });

  test('E5: stock initial equation references a flow → error, not a runtime crash', () => {
    const m = minimal();
    m.stocks[0].initialEquation = 'outflow * 2';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes("initial value must not reference a flow ('outflow')"))).toBe(true);
  });

  test('E5: stock initial equation referencing a constant or table function is still valid', () => {
    const m = minimal();
    m.constants.push({ id: 'c1', name: 'K', units: '', value: 5 });
    m.tableFunctions.push({ id: 'tf1', name: 'lookup', inputVariableId: null, xyData: [{ x: 0, y: 0 }, { x: 1, y: 1 }], interpolation: 'linear' });
    m.stocks[0].initialEquation = 'K + LOOKUP(lookup, 0.5)';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('initial value must not reference'))).toBe(false);
  });

  test('E6: DT=0 → error', () => {
    const m = minimal();
    m.experimentDefaults.dt = 0;
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('DT'))).toBe(true);
  });

  test('E12: flow equation references DATE without a Start Date set → error', () => {
    const m = minimal();
    m.flows[0].equation = '0.1 * S + DATE';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('references DATE') && e.includes('no Start Date is set'))).toBe(true);
  });

  test('E12: DATE reference is allowed once startDate AND a calendar time unit are both set', () => {
    const m = minimal();
    m.flows[0].equation = '0.1 * S + DATE';
    m.experimentDefaults.startDate = '2026-01-01';
    m.experimentDefaults.timeUnit = 'days';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('references DATE'))).toBe(false);
  });

  // Regression: the model's default Time unit is 'unitless', and nothing in
  // the UI stops a Start Date from being set while it's left there. Before
  // this fix, E12 only checked startDate, so this exact combination passed
  // validation clean — and then DATE silently evaluated to 0 in every
  // equation at run time (Number(null), since wholeDayCountForTime returns
  // null for a non-calendar time unit), with no warning anywhere.
  test("E12: DATE reference is still an error when startDate is set but Time unit is 'unitless'", () => {
    const m = minimal();
    m.flows[0].equation = '0.1 * S + DATE';
    m.experimentDefaults.startDate = '2026-01-01';
    m.experimentDefaults.timeUnit = 'unitless';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('references DATE') && e.includes("isn't a calendar unit"))).toBe(true);
  });

  test('E12: DATE reference is still an error when startDate is set but Time unit is missing entirely', () => {
    const m = minimal();
    m.flows[0].equation = '0.1 * S + DATE';
    m.experimentDefaults.startDate = '2026-01-01';
    // experimentDefaults.timeUnit intentionally left unset here.
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('references DATE'))).toBe(true);
  });

  test('TIME/DATE are exempt from E5 (stock initial cross-reference check)', () => {
    const m = minimal();
    m.experimentDefaults.startDate = '2026-01-01';
    m.experimentDefaults.timeUnit = 'days';
    m.stocks[0].initialEquation = 'TIME + DATE';
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('must not reference another'))).toBe(false);
  });

  test('W1: variable with empty units → warning', () => {
    const m = minimal();
    m.stocks[0].units = '';
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('no units'))).toBe(true);
  });

  test('W3: auxiliary referenced by no equation and not an output → warning', () => {
    const m = minimal();
    m.auxiliaries.push({ id: 'a1', name: 'Lonely', units: 'u', equation: '10' });
    m.experimentDefaults.outputVariables = [];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('Lonely') && w.includes('not referenced'))).toBe(true);
  });

  test('W3: auxiliary declared as an output → no warning', () => {
    const m = minimal();
    m.auxiliaries.push({ id: 'a1', name: 'Tracked', units: 'u', equation: '10' });
    m.experimentDefaults.outputVariables = ['a1'];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('Tracked') && w.includes('not referenced'))).toBe(false);
  });

  test('W3: auxiliary referenced by another equation → no warning', () => {
    const m = minimal();
    m.auxiliaries.push(
      { id: 'a1', name: 'Used', units: 'u', equation: '10' },
      { id: 'a2', name: 'Consumer', units: 'u', equation: 'Used * 2' },
    );
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('Used') && w.includes('not referenced'))).toBe(false);
  });

  test('W3: auxiliary used only as a table-function lookup input → no warning', () => {
    // Regression: the orphaned check scanned equation text only, but a
    // table function's lookup input is stored as inputVariableId (an id),
    // not as text — so an aux that only feeds a table function was falsely
    // flagged as unreferenced (e.g. the Population Collapse reference
    // model's "Ratio of Actual to Initial Resource Base").
    const m = minimal();
    m.auxiliaries.push({ id: 'ratio', name: 'Ratio of Actual to Initial Resource Base', units: '1', equation: '1' });
    m.tableFunctions = [{ id: 'tf1', name: 'Effect of Resources', inputVariableId: 'ratio', outputUnits: '1', interpolation: 'linear', xyData: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('Ratio of Actual to Initial Resource Base') && w.includes('not referenced'))).toBe(false);
  });

  test('W7: equation adds two variables with different units → warning', () => {
    const m = minimal();
    m.auxiliaries.push(
      { id: 'a1', name: 'A', units: 'people', equation: '10' },
      { id: 'a2', name: 'B', units: 'month', equation: '5' },
      { id: 'a3', name: 'C', units: 'people', equation: 'A + B' },
    );
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /incompatible units 'people' and 'month'/.test(w))).toBe(true);
  });

  test('W7: equation units that differ from the declared units → warning', () => {
    const m = minimal();
    m.auxiliaries.push(
      { id: 'a1', name: 'Rate', units: 'people/month', equation: '10' },
      { id: 'a2', name: 'Stock like', units: 'people', equation: 'Rate * Rate' },
    );
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /'Stock like': declared as 'people' but its equation works out to/.test(w))).toBe(true);
  });

  test('W7: equation units that match the declared units, a bare number, or unknown units → no warning', () => {
    const m = minimal();
    m.auxiliaries.push(
      { id: 'a1', name: 'Rate', units: 'people/month', equation: '10' },
      { id: 'a2', name: 'Same', units: 'people/month', equation: 'Rate' },
      { id: 'a6', name: 'Implicit rate', units: 'people/month', equation: '0.1 * Rate' },
      { id: 'a3', name: 'Bare', units: 'people', equation: '5' },
      { id: 'a4', name: 'Unlabelled', units: '', equation: 'Rate * Rate' },
      { id: 'a5', name: 'Looks wrong but unknown input', units: 'people', equation: 'Unlabelled' },
    );
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /declared as '.*' but its equation/.test(w))).toBe(false);
  });

  test('W7: matching units added together → no warning', () => {
    const m = minimal();
    m.auxiliaries.push(
      { id: 'a1', name: 'A', units: 'people', equation: '10' },
      { id: 'a2', name: 'B', units: 'people', equation: '5' },
      { id: 'a3', name: 'C', units: 'people', equation: 'A + B' },
    );
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /incompatible units/.test(w))).toBe(false);
  });

  test('W7: a variable with blank units never triggers a mismatch (unknown, not guessed)', () => {
    const m = minimal();
    m.auxiliaries.push(
      { id: 'a1', name: 'A', units: 'people', equation: '10' },
      { id: 'a2', name: 'B', units: '', equation: '5' },
      { id: 'a3', name: 'C', units: '', equation: 'A + B' },
    );
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /incompatible units/.test(w))).toBe(false);
  });

  // Regression: the equation editor's Insert Function menu inserts
  // "IF_THEN_ELSE()" with the caret inside the parens, so validation runs on
  // a formula whose arguments do not exist yet. The units pass used to throw
  // out of validateModel on exactly that input, which unmounted the app.
  test('W7: a function call with a missing argument does not throw', () => {
    for (const equation of ['IF_THEN_ELSE()', 'IF_THEN_ELSE(S)', 'MAX(S)', 'MIN(S)', 'NORMAL(S)', 'UNIFORM(S)', 'XIDZ(S)', 'ZIDZ(S)']) {
      const m = minimal();
      m.auxiliaries.push({ id: 'a1', name: 'A', units: 'people', equation });
      expect(() => validateModel(m), equation).not.toThrow();
    }
  });

  test('W8: a variable referencing a deleted sub-model → warning (legacy sectors/sectorId fixture)', () => {
    // Exercises the legacy-field fallback (see ADR-024) — a raw fixture
    // using the pre-migration field names must still be validated correctly.
    const m = minimal();
    m.sectors = [{ id: 'sec1', name: 'Production', color: '#3498DB' }];
    m.stocks[0].sectorId = 'sec_gone';
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /references a sub-model that no longer exists/.test(w))).toBe(true);
  });

  test('W8: a valid sub-model reference produces no warning', () => {
    const m = minimal();
    m.subModels = [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: null }];
    m.stocks[0].subModelId = 'sm1';
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /sub-model/.test(w))).toBe(false);
  });

  test('W8b: a sub-model with a headline variable pointing at a deleted variable → warning', () => {
    const m = minimal();
    m.subModels = [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: 'gone' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /headline variable no longer exists/.test(w))).toBe(true);
  });

  test('W8b: a sub-model with a headline variable that has moved out of it → warning', () => {
    const m = minimal();
    m.subModels = [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: 's1' }];
    m.stocks[0].subModelId = 'sm2'; // s1 is no longer a member of sm1
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /no longer a member of this sub-model/.test(w))).toBe(true);
  });

  test('W8b: a valid headline variable produces no warning', () => {
    const m = minimal();
    m.subModels = [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: 's1' }];
    m.stocks[0].subModelId = 'sm1';
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /headline/.test(w))).toBe(false);
  });

  test("W9: a constant named 'AND' → reserved-word warning", () => {
    const m = minimal();
    m.constants.push({ id: 'c1', name: 'AND', units: '', value: 1 });
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /reserved word/.test(w) && w.includes("'AND'"))).toBe(true);
  });

  test('W4: stock with no flows → warning', () => {
    const m = minimal();
    m.stocks.push({ id: 's2', name: 'Isolated', units: 'units', initialEquation: '50', nonNegative: false });
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('Isolated') && w.includes('no flows'))).toBe(true);
  });

  test('LOOKUP referencing a real table function → no error', () => {
    const m = minimal();
    m.tableFunctions = [{ id: 'tf1', name: 'revenueTable', inputVariableId: null, xyData: [{x:0,y:0},{x:100,y:1000}], interpolation: 'linear' }];
    m.auxiliaries = [{ id: 'a1', name: 'revenue', units: 'dollars', equation: 'LOOKUP(revenueTable, S)' }];
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('LOOKUP'))).toBe(false);
  });

  test('LOOKUP with first arg not a Var → error', () => {
    const m = minimal();
    m.tableFunctions = [{ id: 'tf1', name: 't', inputVariableId: null, xyData: [{x:0,y:0},{x:1,y:1}], interpolation: 'linear' }];
    m.auxiliaries = [{ id: 'a1', name: 'bad', units: '', equation: 'LOOKUP(1+2, S)' }];
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('first argument must be a table function name'))).toBe(true);
  });

  test('LOOKUP with a non-table-function variable → error', () => {
    const m = minimal();
    m.constants = [{ id: 'c1', name: 'growthRate', units: '', value: 1 }];
    m.auxiliaries = [{ id: 'a1', name: 'bad', units: '', equation: 'LOOKUP(growthRate, S)' }];
    const { errors } = validateModel(m);
    expect(errors.some(e => e.includes('is not a table function'))).toBe(true);
  });

  // ── W10: backing-link referential integrity ───────────────────────────────────

  test('W10: backing link referencing an unknown evidence record → warning', () => {
    const m = minimal();
    m.causalLinks = [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }];
    m.backingLinks = [{ id: 'bl1', recordType: 'evidence', recordId: 'ev-missing', targetType: 'causal_link', targetId: 'cl1' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('bl1') && w.includes('unknown evidence record'))).toBe(true);
  });

  test('W10: backing link referencing a real evidence record and target → no warning', () => {
    const m = minimal();
    m.causalLinks = [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }];
    m.evidence = [{ id: 'ev1', type: 'data', description: 'sales report', source: 'internal', strength: 0.8, dateCaptured: new Date().toISOString() }];
    m.backingLinks = [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'causal_link', targetId: 'cl1' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('bl1'))).toBe(false);
  });

  test('W10: backing link with unknown targetType → warning', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: new Date().toISOString() }];
    m.backingLinks = [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'policy', targetId: 'p1' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('bl1') && w.includes('unknown targetType'))).toBe(true);
  });

  test('W10: backing link targetId not matching any real element of that targetType → warning', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: new Date().toISOString() }];
    m.backingLinks = [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'stock', targetId: 'nonexistent' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('bl1') && w.includes('does not match any stock'))).toBe(true);
  });

  // ── W11: reference mode variableId ────────────────────────────────────────────

  test('W11: reference mode variableId not matching any variable → warning', () => {
    const m = minimal();
    m.referenceModes = [{ id: 'rm1', variableId: 'nonexistent', description: 'rises then plateaus', trendSketch: '' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('rm1') && w.includes('does not match'))).toBe(true);
  });

  // ── W12: high-centrality unbacked causal link ─────────────────────────────────

  function multiLoopModel() {
    const m = minimal();
    m.stocks = [
      { id: 's1', name: 'A', units: 'u', initialEquation: '10', nonNegative: false },
      { id: 's2', name: 'B', units: 'u', initialEquation: '10', nonNegative: false },
      { id: 's3', name: 'C', units: 'u', initialEquation: '10', nonNegative: false },
    ];
    m.flows = [];
    // cl1 (s1→s2) is shared by two distinct cycles — the 2-node loop
    // s1→s2→s1 (cl1,cl2) and the 3-node loop s1→s2→s3→s1 (cl1,cl4,cl5).
    m.causalLinks = [
      { id: 'cl1', fromId: 's1', toId: 's2', polarity: '+' },
      { id: 'cl2', fromId: 's2', toId: 's1', polarity: '+' },
      { id: 'cl4', fromId: 's2', toId: 's3', polarity: '+' },
      { id: 'cl5', fromId: 's3', toId: 's1', polarity: '+' },
    ];
    return m;
  }

  test('W12: causal link in 2+ feedback loops with no backing link → warning', () => {
    const m = multiLoopModel();
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes("Causal link 'A' → 'B'") && w.includes('feedback loops') && w.includes('no evidence or assumption'))).toBe(true);
  });

  // Validation runs for every library card, so its loop search is capped.
  // The cap must not remove the warning, and must say when the count is a floor.
  test('W12 on a densely coupled model: still warns, says "at least", and returns promptly', () => {
    const N = 14; // every stock feeds every other: far more loops than the validation cap
    const m = minimal();
    m.stocks = Array.from({ length: N }, (_, i) => ({ id: `s${i}`, name: `S${i}`, units: 'u', initialEquation: '10', nonNegative: false }));
    m.flows = [];
    m.causalLinks = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i !== j) m.causalLinks.push({ id: `c${i}_${j}`, fromId: `s${i}`, toId: `s${j}`, polarity: '+' });
    const { warnings } = validateModel(m);
    const w12 = warnings.filter(w => w.includes('feedback loops but has no evidence'));
    expect(w12.length).toBeGreaterThan(0);
    expect(w12[0]).toMatch(/participates in at least \d+ feedback loops/);
  });

  test('a backing link on a feedback loop still resolves (a reference to a specific loop gets the full search, not the cap)', () => {
    const m = multiLoopModel();
    const { reinforcing, balancing } = detectLoops(m);
    const loop = [...reinforcing, ...balancing][0];
    m.evidence = [{ id: 'e1', title: 't', type: 'other' }];
    m.backingLinks = [{ id: 'b1', recordType: 'evidence', recordId: 'e1', targetType: 'feedback_loop', targetId: loop.stableId }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('b1') && w.includes('does not match'))).toBe(false);
  });

  test('W12: a link in only 1 loop → no warning even when unbacked', () => {
    const m = minimal();
    m.stocks = [
      { id: 's1', name: 'A', units: 'u', initialEquation: '10', nonNegative: false },
      { id: 's2', name: 'B', units: 'u', initialEquation: '10', nonNegative: false },
    ];
    m.flows = [];
    m.causalLinks = [
      { id: 'cl1', fromId: 's1', toId: 's2', polarity: '+' },
      { id: 'cl2', fromId: 's2', toId: 's1', polarity: '+' },
    ];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('feedback loops') && w.includes('no evidence'))).toBe(false);
  });

  test('W12: a link in 2+ loops WITH a backing link → no warning', () => {
    const m = multiLoopModel();
    m.assumptions = [{ id: 'as1', text: 'A drives B', contested: false, confidence: 0.6 }];
    m.backingLinks = [{ id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'cl1' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('cl1') && w.includes('no evidence or assumption'))).toBe(false);
  });

  // A flow's edge into its own stock is accounting, not a causal claim.
  function stockFlowLoopsModel() {
    const m = minimal();
    m.stocks = [{ id: 's1', name: 'Customers', units: 'u', initialEquation: '100', nonNegative: false }];
    // churn_rate → departures sits in two loops: via pressure and directly.
    m.auxiliaries = [
      { id: 'a1', name: 'pressure', units: '1/year', equation: 'Customers / 500' },
      { id: 'a2', name: 'churn_rate', units: 'u/year', equation: 'Customers / 10 + pressure' },
    ];
    m.constants = [];
    m.flows = [
      { id: 'f1', name: 'departures', units: 'u/year', sourceStockId: 's1', destStockId: null, equation: 'churn_rate' },
    ];
    m.causalLinks = [];
    return m;
  }

  test('W12: implicit flow → stock edges are never asked for backing', () => {
    const m = stockFlowLoopsModel();
    const { reinforcing, balancing } = detectLoops(m);
    const loops = [...reinforcing, ...balancing];
    // The outflow's edge back into Customers sits in both loops.
    expect(loops.filter(l => l.linkIds.includes('__pipe__f1__feedback')).length).toBeGreaterThanOrEqual(2);
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes("'departures' → 'Customers'"))).toBe(false);
  });

  test('W12: the dependencies driving a flow are still checked', () => {
    const m = stockFlowLoopsModel();
    const { warnings } = validateModel(m);
    const w12 = warnings.filter(w => w.includes('feedback loops but has no evidence'));
    expect(w12.some(w => w.includes("'churn_rate' → 'departures'"))).toBe(true);
    expect(w12.every(w => !w.includes("→ 'Customers'"))).toBe(true);
  });

  test('a backing link on an implicit flow → stock edge still resolves', () => {
    const m = stockFlowLoopsModel();
    m.assumptions = [{ id: 'as1', text: 'churn drains customers', contested: false, confidence: 0.6 }];
    m.backingLinks = [{ id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: '__pipe__f1__feedback' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('bl1'))).toBe(false);
  });

  // ── W13: contested assumption spanning multiple loops ─────────────────────────

  test('W13: contested assumption spanning 2+ loops via a causal_link target → warning', () => {
    const m = multiLoopModel();
    m.assumptions = [{ id: 'as1', text: 'A drives B', contested: true, confidence: 0.4 }];
    m.backingLinks = [{ id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'cl1' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('as1') && w.includes('contested') && w.includes('feedback loops'))).toBe(true);
  });

  test('W13: contested assumption spanning 2+ loops via direct feedback_loop targets → warning', () => {
    const m = multiLoopModel();
    const { reinforcing } = detectLoops(m);
    expect(reinforcing.length).toBeGreaterThanOrEqual(2);
    m.assumptions = [{ id: 'as1', text: 'these loops interact', contested: true, confidence: 0.4 }];
    m.backingLinks = [
      { id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'feedback_loop', targetId: reinforcing[0].stableId },
      { id: 'bl2', recordType: 'assumption', recordId: 'as1', targetType: 'feedback_loop', targetId: reinforcing[1].stableId },
    ];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('as1') && w.includes('feedback loops'))).toBe(true);
  });

  test('W13: uncontested assumption spanning 2+ loops → no warning', () => {
    const m = multiLoopModel();
    m.assumptions = [{ id: 'as1', text: 'A drives B', contested: false, confidence: 0.9 }];
    m.backingLinks = [{ id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'cl1' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('as1') && w.includes('feedback loops'))).toBe(false);
  });

  // ── W14: orphaned evidence/assumption record ──────────────────────────────────

  test('W14: evidence record with zero backing links → warning', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: new Date().toISOString() }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('orphaned'))).toBe(true);
  });

  test('W14: evidence record attached via a backing link → no warning', () => {
    const m = minimal();
    m.causalLinks = [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }];
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: new Date().toISOString() }];
    m.backingLinks = [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'causal_link', targetId: 'cl1' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('orphaned'))).toBe(false);
  });

  test('W14: assumption record with zero backing links → warning', () => {
    const m = minimal();
    m.assumptions = [{ id: 'as1', text: 'x', contested: false, confidence: 0.5 }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('as1') && w.includes('orphaned'))).toBe(true);
  });

  // ── W15: stale evidence ────────────────────────────────────────────────────────

  test('W15: evidence last verified long ago → warning', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: '2000-01-01', lastVerified: '2000-01-01' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('more than 12 month'))).toBe(true);
  });

  test('W15: evidence with no lastVerified falls back to dateCaptured', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: '2000-01-01' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('more than 12 month'))).toBe(true);
  });

  test('W15: recently verified evidence → no staleness warning', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: '2000-01-01', lastVerified: new Date().toISOString() }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('more than'))).toBe(false);
  });

  test('W15: per-model backingLinkSettings.staleEvidenceMonths threshold is respected', () => {
    const m = minimal();
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: sixMonthsAgo.toISOString(), lastVerified: sixMonthsAgo.toISOString() }];
    m.backingLinkSettings = { staleEvidenceMonths: 3 };
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('more than 3 month'))).toBe(true);
  });

  test('assumptions are never flagged stale, regardless of age', () => {
    const m = minimal();
    m.assumptions = [{ id: 'as1', text: 'old assumption', contested: false, confidence: 0.5 }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('as1') && w.includes('stale'))).toBe(false);
  });

  test('W13 uses the assumption name when present, otherwise its id', () => {
    const m = multiLoopModel();
    m.assumptions = [{ id: 'as1', name: 'Named assumption', text: 'A drives B', contested: true, confidence: 0.4 }];
    m.backingLinks = [{ id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'cl1' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes("'Named assumption'") && w.includes('contested'))).toBe(true);
    expect(warnings.some(w => w.includes('as1') && w.includes('contested'))).toBe(false);
  });

  test('W14 uses the record name when present, otherwise its id', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', name: 'Named evidence', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: new Date().toISOString() }];
    m.assumptions = [{ id: 'as1', name: 'Named assumption', text: 'x', contested: false, confidence: 0.5 }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes("'Named evidence'") && w.includes('orphaned'))).toBe(true);
    expect(warnings.some(w => w.includes("'Named assumption'") && w.includes('orphaned'))).toBe(true);
  });

  test('W15 uses the evidence name when present, otherwise its id', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', name: 'Stale evidence', type: 'data', description: 'x', source: 'x', strength: 0.5, dateCaptured: '2000-01-01' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes("'Stale evidence'") && w.includes('more than 12 month'))).toBe(true);
    expect(warnings.some(w => w.includes('ev1') && w.includes('more than 12 month'))).toBe(false);
  });

  // ── W16-W20: empirical data / reference-mode sketch validation ────────────────

  test('W16: evidence dataPoints with non-numeric time/value → warning', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', dataPoints: [{ time: 'bad', value: 1 }] }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('non-numeric time'))).toBe(true);
  });

  test('W17: duplicate time in evidence dataPoints → warning', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', dataPoints: [{ time: 1, value: 2 }, { time: 1, value: 3 }] }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('duplicate time'))).toBe(true);
  });

  test('W18: dataPoints time exceeding stopTime → warning', () => {
    const m = minimal();
    m.experimentDefaults.stopTime = 10;
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', dataPoints: [{ time: 15, value: 1 }] }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes('exceeds stopTime'))).toBe(true);
  });

  test('W19: evidence with dataPoints but non-data type → warning', () => {
    const m = minimal();
    m.evidence = [{ id: 'ev1', type: 'literature', description: 'x', dataPoints: [{ time: 1, value: 2 }] }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('ev1') && w.includes("type is 'literature'"))).toBe(true);
  });

  test('W20: reference mode evidenceId not matching any evidence → warning', () => {
    const m = minimal();
    m.referenceModes = [{ id: 'rm1', variableId: 's1', description: 'x', evidenceId: 'missing' }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes('rm1') && w.includes('evidenceId'))).toBe(true);
  });

  test('valid empirical data and reference-mode sketch → no W16-W20 warnings', () => {
    const m = minimal();
    m.experimentDefaults.stopTime = 10;
    m.evidence = [{ id: 'ev1', type: 'data', description: 'x', dataPoints: [{ time: 0, value: 1 }, { time: 5, value: 2 }] }];
    m.referenceModes = [{ id: 'rm1', variableId: 's1', description: 'x', evidenceId: 'ev1', sketchData: [{ time: 0, value: 1 }, { time: 5, value: 2 }] }];
    const { warnings } = validateModel(m);
    expect(warnings.some(w => /W1[6-9]|W20/.test(w) && (w.includes('ev1') || w.includes('rm1')))).toBe(false);
  });

  test('W21: two variables sharing a name → warning', () => {
    const m = minimal();
    m.auxiliaries.push({ id: 'a1', name: 'S', units: 'u', equation: '1' }); // collides with stock 'S'
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes("'S' is used by 2 variables"))).toBe(true);
  });

  test('W21: a three-way name collision reports the correct count', () => {
    const m = minimal();
    m.auxiliaries.push({ id: 'a1', name: 'dup', units: 'u', equation: '1' });
    m.constants.push({ id: 'c1', name: 'dup', value: 1 });
    m.tableFunctions.push({ id: 'tf1', name: 'dup', inputVariableId: null, xyData: [{ x: 0, y: 0 }, { x: 1, y: 1 }] });
    const { warnings } = validateModel(m);
    expect(warnings.some(w => w.includes("'dup' is used by 3 variables"))).toBe(true);
  });

  test('no duplicate names → no W21 warning', () => {
    const { warnings } = validateModel(minimal());
    expect(warnings.some(w => w.includes('is used by') && w.includes('variables'))).toBe(false);
  });
});

// 3A (CR-08): table-function xyData is now validated at model build —
// a duplicate x used to reach interpolateTable at run time and divide by
// zero, killing the run with an unrelated-looking non-finite error.
describe('table-function xyData validation (CR-08)', () => {
  function withTable(xyData) {
    const m = minimal();
    m.auxiliaries.push({ id: 'a1', name: 'driver', units: '', equation: 'TIME' });
    m.tableFunctions = [{ id: 'tf1', name: 'curve', units: '', inputVariableId: 'a1', xyData, interpolation: 'linear' }];
    return m;
  }

  test('well-formed increasing points → no table errors', () => {
    const { errors } = validateModel(withTable([{ x: 0, y: 1 }, { x: 5, y: 2 }, { x: 10, y: 3 }]));
    expect(errors.filter(e => e.includes("Table function 'curve'"))).toHaveLength(0);
  });

  test('duplicate x → error naming the value', () => {
    const { errors } = validateModel(withTable([{ x: 0, y: 1 }, { x: 5, y: 2 }, { x: 5, y: 7 }]));
    expect(errors.some(e => e.includes('duplicate x value 5'))).toBe(true);
  });

  test('out-of-order x → error', () => {
    const { errors } = validateModel(withTable([{ x: 0, y: 1 }, { x: 10, y: 2 }, { x: 5, y: 3 }]));
    expect(errors.some(e => e.includes('increasing order'))).toBe(true);
  });

  test('non-numeric point → error', () => {
    const { errors } = validateModel(withTable([{ x: 0, y: 1 }, { x: 'five', y: 2 }]));
    expect(errors.some(e => e.includes('non-numeric'))).toBe(true);
  });

  test('empty xyData stays legal (interpolates to 0 by design)', () => {
    const { errors } = validateModel(withTable([]));
    expect(errors.filter(e => e.includes("Table function 'curve'"))).toHaveLength(0);
  });
});

// 3H (FN-10): the flow-vs-stock/time invariant + delay time-constant units.
describe('units — flow/stock/time invariant (3H)', () => {
  function timedModel(flowUnits, { timeUnit = 'weeks', stockUnits = 'people', delayConstUnits = null, flowEquation = '10' } = {}) {
    const constants = [{ id: 'c1', name: 'k', units: '', value: 10 }];
    if (delayConstUnits !== null) constants.push({ id: 'c2', name: 'adjTime', units: delayConstUnits, value: 4 });
    return {
      stocks: [{ id: 's1', name: 'Population', units: stockUnits, initialEquation: '100', nonNegative: false }],
      flows: [{ id: 'f1', name: 'births', units: flowUnits, equation: flowEquation, sourceStockId: null, destStockId: 's1', biflow: false }],
      auxiliaries: [], constants, tableFunctions: [], causalLinks: [], goals: [],
      experimentDefaults: { stopTime: 100, dt: 0.25, integrationMethod: 'rk4', warmupPeriod: 0, seed: null, stochasticTerms: false, timeUnit },
    };
  }

  test('a flow in stock-units per time unit passes, synonyms included', () => {
    expect(validateModel(timedModel('people/week')).warnings.filter(w => w.includes('per time unit'))).toHaveLength(0);
    expect(validateModel(timedModel('Persons/Weeks')).warnings.filter(w => w.includes('per time unit'))).toHaveLength(0);
  });

  test('a flow in bare stock units (missing the /time) warns with the expected units named', () => {
    const { warnings } = validateModel(timedModel('people'));
    const w = warnings.find(x => x.includes("'births'") && x.includes('per time unit'));
    expect(w).toBeTruthy();
    expect(w).toContain('people·week^-1');
  });

  test('unitless time skips the check entirely', () => {
    const { warnings } = validateModel(timedModel('people', { timeUnit: 'unitless' }));
    expect(warnings.filter(w => w.includes('per time unit'))).toHaveLength(0);
  });

  test('blank flow or stock units skip the check (advisory only, never guess)', () => {
    expect(validateModel(timedModel('')).warnings.filter(w => w.includes('per time unit'))).toHaveLength(0);
    expect(validateModel(timedModel('people/week', { stockUnits: '' })).warnings.filter(w => w.includes('per time unit'))).toHaveLength(0);
  });

  test('a delay time constant not carrying the time unit warns; one carrying it does not', () => {
    const bad = validateModel(timedModel('people/week', { delayConstUnits: 'people', flowEquation: 'SMOOTH(k, adjTime)' }));
    expect(bad.warnings.some(w => w.includes("time constant 'adjTime'") && w.includes('week'))).toBe(true);
    const good = validateModel(timedModel('people/week', { delayConstUnits: 'weeks', flowEquation: 'SMOOTH(k, adjTime)' }));
    expect(good.warnings.some(w => w.includes("time constant 'adjTime'"))).toBe(false);
  });

  // ADR-038: the unit registry turns "these units are incompatible" into
  // two distinguishable findings — a *dimensional* error, and a *scale*
  // error, where the second names the factor the modeller needs to fix
  // their model.
  test('a flow on the right dimension but the wrong time scale warns with the factor', () => {
    const { warnings } = validateModel(timedModel('people/year', { timeUnit: 'months' }));
    const w = warnings.find(x => x.includes("'births'") && x.includes('different scale'));
    expect(w).toBeTruthy();
    expect(w).toContain('factor of 12');
  });

  test('a flow in a dimension that makes no sense with the stock still warns as incompatible', () => {
    const { warnings } = validateModel(timedModel('GW/week', { timeUnit: 'weeks' }));
    const w = warnings.find(x => x.includes("'births'") && x.includes('per time unit'));
    expect(w).toBeTruthy();
    expect(w).not.toContain('different scale');
  });

  test('adding two rates on the same dimension but different scales says so, with the factor', () => {
    const m = minimal();
    m.auxiliaries.push(
      { id: 'a1', name: 'A', units: 'people/month', equation: '10' },
      { id: 'a2', name: 'B', units: 'people/year', equation: '5' },
      { id: 'a3', name: 'C', units: 'people/month', equation: 'A + B' },
    );
    const { warnings } = validateModel(m);
    const w = warnings.find(x => x.includes('same dimension but different scale'));
    expect(w).toBeTruthy();
    expect(w).toContain('factor of 12');
  });

  test('a delay time constant on the right dimension but the wrong scale says so', () => {
    const { warnings } = validateModel(timedModel('people/week', { delayConstUnits: 'years', flowEquation: 'SMOOTH(k, adjTime)' }));
    const w = warnings.find(x => x.includes("time constant 'adjTime'") && x.includes('wrong scale'));
    expect(w).toBeTruthy();
  });
});

// A shared "count" dimension silenced this warning (October 2026 review):
// a flow of cars/year into a stock of people compared as "equal".
describe('units: counted nouns are not interchangeable', () => {
  test('a flow in cars/year into a stock of people warns', () => {
    const model = {
      stocks: [{ id: 's', name: 'Population', units: 'people', initialEquation: '10' }],
      flows: [{ id: 'f', name: 'Births', units: 'car/year', equation: '1', destStockId: 's' }],
      auxiliaries: [], constants: [], tableFunctions: [],
      experimentDefaults: { timeUnit: 'year', stopTime: 10, dt: 1 },
    };
    expect(validateModel(model).warnings.some(w => w.includes("'Births'") && w.includes('per time unit'))).toBe(true);
  });
});

// Per-element slider bounds are presentation only, but a typo in the element
// key would silently do nothing — the validator says so where the modeller
// can see it.
describe('elementBounds', () => {
  test('names an element that does not exist, and a reversed range', () => {
    const m = {
      stocks: [{ id: 's', name: 'S', units: 'u', initialEquation: '1' }],
      flows: [], auxiliaries: [],
      constants: [{
        id: 'c', name: 'rate', units: '1/year', value: { East: 1, West: 2 }, subscripts: ['r'],
        elementBounds: { North: { min: 0, max: 1 }, East: { min: 5, max: 2 } },
        elementDescriptions: { South: 'Nowhere', East: 7 },
      }],
      tableFunctions: [], subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      experimentDefaults: {},
    };
    const warnings = validateModel(m).warnings;
    expect(warnings.some(w => w.includes("bounds for 'North'"))).toBe(true);
    expect(warnings.some(w => w.includes("'rate' [East]: min is greater than max"))).toBe(true);
    expect(warnings.some(w => w.includes("description for 'South'"))).toBe(true);
    expect(warnings.some(w => w.includes("'rate' [East]: description must be text"))).toBe(true);
  });
});

// W24/W25 — readability notes from src/engine/formulaShape.js. Advisory by
// design: a 27-variable formula must still save, and a model that runs must
// keep running. The text comes from `findingWarning`, so the panel and the
// validator cannot describe the same finding two ways.
describe('readability warnings (W24/W25)', () => {
  const constants = ['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ id: `co_${n}`, name: n, units: 'units', value: 1 }));

  function withAuxiliaries(auxiliaries) {
    return {
      stocks: [], flows: [], auxiliaries, constants,
      tableFunctions: [], causalLinks: [], goals: [],
      experimentDefaults: { stopTime: 10, dt: 1, integrationMethod: 'rk4', timeUnit: 'year' },
    };
  }

  test('a formula nesting past the budget warns, and the model still has no errors', () => {
    const model = withAuxiliaries([
      { id: 'a1', name: 'y', units: 'units', equation: '(a + b) * (c + d * (e + f))', description: 'A value.' },
    ]);
    const { errors, warnings } = validateModel(model);
    expect(errors).toEqual([]);
    expect(warnings.some(w => w.startsWith("Auxiliary 'y': nests 4 levels deep"))).toBe(true);
  });

  test('a long flat sum is not warned about', () => {
    const terms = Array.from({ length: 20 }, (_, i) => `k${i}`);
    const model = {
      stocks: [], flows: [], goals: [], tableFunctions: [], causalLinks: [],
      constants: terms.map(n => ({ id: `co_${n}`, name: n, units: 'units', value: 1 })),
      auxiliaries: [{ id: 'a1', name: 'total', units: 'units', equation: terms.join(' + '), description: 'The total.' }],
      experimentDefaults: { stopTime: 10, dt: 1, timeUnit: 'year' },
    };
    expect(validateModel(model).warnings.some(w => w.includes('nests'))).toBe(false);
  });

  test('an undescribed pass-through warns; a described one does not', () => {
    const plain = withAuxiliaries([{ id: 'a1', name: 'alias', units: 'units', equation: 'a' }]);
    expect(validateModel(plain).warnings.some(w => w.includes("Auxiliary 'alias': only restates 'a'"))).toBe(true);

    const described = withAuxiliaries([
      { id: 'a1', name: 'alias', units: 'units', equation: 'a', description: 'The price the customer actually pays.' },
    ]);
    expect(validateModel(described).warnings.some(w => w.includes('only restates'))).toBe(false);
  });

  test('flows are checked too, and the warning is the finding worded once', () => {
    const model = {
      stocks: [{ id: 's1', name: 'stock', units: 'units', initialEquation: '10' }],
      flows: [{
        id: 'f1', name: 'flow', units: 'units/year',
        equation: '(a + b) * (c + d * (e + f))', sourceStockId: 's1', destStockId: null,
      }],
      auxiliaries: [], constants, goals: [], tableFunctions: [], causalLinks: [],
      experimentDefaults: { stopTime: 10, dt: 1, timeUnit: 'year' },
    };
    const { warnings } = validateModel(model);
    const [finding] = shapeFindings(model);
    expect(finding.scope.kind).toBe('flow');
    expect(warnings).toContain(`Flow 'flow': ${finding.detail.sentence}`);
  });
});

describe('W2: DT against named time constants', () => {
  const base = (extra = {}) => ({
    stocks: [{ id: 's', name: 'stock', units: 'units', initialEquation: 'start', nonNegative: true }],
    flows: [{ id: 'f', name: 'drain', units: 'units/month', equation: 'stock / adjustment_time', sourceStockId: 's', destStockId: null }],
    auxiliaries: [],
    constants: [
      { id: 'c1', name: 'start', units: 'units', value: 100 },
      { id: 'c2', name: 'adjustment_time', units: 'months', value: 2 },
    ],
    experimentDefaults: { dt: 1, startTime: 0, stopTime: 10, timeUnit: 'months', ...extra },
  });
  test('warns when DT is large against a named first-order time constant', () => {
    const { warnings } = validateModel(base());
    expect(warnings.some(w => /DT=1 may be too large for delay time 2/.test(w))).toBe(true);
  });
  test('warns for a named delay time argument', () => {
    const model = base();
    model.flows[0].equation = 'DELAY3(stock, adjustment_time)';
    expect(validateModel(model).warnings.some(w => /DT=1 may be too large for delay time 2/.test(w))).toBe(true);
  });
  test('stays quiet when DT is small enough', () => {
    const { warnings } = validateModel(base({ dt: 0.25 }));
    expect(warnings.some(w => /may be too large for delay time/.test(w))).toBe(false);
  });
  test('judges a multi-stage delay against one stage, not the whole delay time', () => {
    // DELAY_N(x, 2, 20) is 20 lags of 0.1; at DT 0.25 an explicit Euler step is unstable
    // (it diverged to 1e23 in a run) although DT is well under a quarter of T=2.
    const model = base({ dt: 0.25 });
    model.flows[0].equation = 'DELAY_N(stock, 2, 20)';
    const warning = validateModel(model).warnings.find(w => /may be too large for delay time/.test(w));
    expect(warning).toMatch(/DT=0.25 may be too large for delay time 2 \(it runs as 20 stages of 0.1 each\)\. Consider DT ≤ 0.025\..*unstable/);
  });
  test('DELAY3 is three stages of T/3', () => {
    const model = base({ dt: 0.25 });
    model.flows[0].equation = 'DELAY3(stock, 2)';
    expect(validateModel(model).warnings.some(w => /delay time 2 \(it runs as 3 stages of 0.667 each\)\. Consider DT ≤ 0.167\./.test(w))).toBe(true);
  });
  test('a delay with comfortable stages stays quiet', () => {
    const model = base({ dt: 0.25 });
    model.flows[0].equation = 'DELAY_N(stock, 8, 4)';
    expect(validateModel(model).warnings.some(w => /may be too large for delay time/.test(w))).toBe(false);
  });
  test('ignores a divisor whose units are not the time unit', () => {
    const model = base();
    model.constants[1].units = 'units';
    expect(validateModel(model).warnings.some(w => /may be too large for delay time/.test(w))).toBe(false);
  });
});
