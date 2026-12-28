// The local Loop MCP server's tool logic (mcp/src/tools.js). The server
// itself is exercised end to end over MCP stdio by mcp/test/e2e.test.mjs.
import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normaliseModelInput, resolveInFolder, safeFileName, nonFinitePaths, runConfig, formatGuide,
  validationReport, validate, hardCodedNumbers, save, run, calibrate, ToolError, MAX_STEPS,
  resolveSet, scenariosForFile, compareScenarios, checkApproach, explain, sensitivity, shapeOf, seriesStats, fmtIn, changeText,
  checkFit, loopDominance, assertModel, statement, chartData, MAX_CHART_POINTS, outputElements, seriesEntries,
} from '../../mcp/src/tools.js';
import { splitImportedScenarios } from '../../src/db/scenarioTransfer.js';
import { referenceModels } from '../../src/data/referenceModels.js';
import { validateModel } from '../../src/engine/validator.js';
import { parseEquation } from '../../src/engine/equations.js';
import { formulaSize } from '../../src/engine/formulaOutline.js';
import { prepareNewModelJson } from '../../src/ui/shared/prepareNewModelJson.js';

const bass = referenceModels.find(m => m.id === 'ref-bass-diffusion');
const walkthrough = referenceModels.find(m => m.id === 'ref-fit-to-data-walkthrough');

describe('model input', () => {
  test('accepts a Loop export, a { model_json } envelope, or either as a JSON string', () => {
    const exported = { ...bass, is_public: false, is_locked: false };
    const m = normaliseModelInput(exported);
    expect(m.stocks).toHaveLength(bass.stocks.length);
    expect(m).not.toHaveProperty('id');
    expect(m).not.toHaveProperty('is_public');
    const { id: _id, name, description, ...modelJson } = bass;
    const fromEnvelope = normaliseModelInput(JSON.stringify({ name, description, model_json: modelJson }));
    expect(fromEnvelope.name).toBe(name);
    expect(fromEnvelope.flows).toHaveLength(bass.flows.length);
  });
  test('missing list fields become empty lists, so the validator never meets undefined', () => {
    const m = normaliseModelInput({ name: 'x' });
    for (const f of ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions', 'causalLinks', 'goals', 'evidence', 'backingLinks']) expect(m[f]).toEqual([]);
    expect(m.experimentDefaults).toEqual({});
    expect(() => validateModel(m)).not.toThrow();
  });
  test('bad input is a readable error', () => {
    expect(() => normaliseModelInput('{oops')).toThrow(ToolError);
    expect(() => normaliseModelInput([1])).toThrow(/Loop model JSON object/);
  });
});

describe('files', () => {
  test('only files inside the models folder', () => {
    expect(resolveInFolder('/m', 'A model')).toBe(path.resolve('/m/A model.json'));
    expect(() => resolveInFolder('/m', '../etc/passwd')).toThrow(/inside your Loop models folder/);
    expect(() => resolveInFolder('/m', '')).toThrow(ToolError);
  });
  test('file names drop characters no OS allows', () => {
    expect(safeFileName('Bass / v2: "final"')).toBe('Bass v2 final');
    expect(safeFileName('  ')).toBe('Untitled model');
  });
  test('non-finite numbers are found with their path', () => {
    expect(nonFinitePaths({ constants: [{ value: NaN }], x: 1 })).toEqual(['constants[0].value']);
  });
});

describe('format and runs', () => {
  test('the format guide is the prompt pack\'s rules without its chat response format', () => {
    const g = formatGuide('none');
    expect(g).toMatch(/Required schema:/);
    expect(g).not.toMatch(/RESPONSE FORMAT:/);
    expect(g).not.toMatch(/EXAMPLE/);
  });
  test('the example models in the guide are valid', () => {
    for (const ex of ['basic', 'with-data']) {
      const json = formatGuide(ex).split(/EXAMPLE — [^\n]*\n/)[1];
      expect(validateModel(normaliseModelInput(json)).errors).toEqual([]);
    }
  });
  // The example is the teaching device: an assistant imitates it far more
  // reliably than it follows the prose. So it must obey the two rules the
  // prompt states — a formula is only too complex when it nests, and every
  // variable says what it is — or it teaches the opposite of what it says.
  test('the basic example obeys the shape and description rules it teaches', () => {
    const json = formatGuide('basic').split(/EXAMPLE — [^\n]*\n/)[1];
    const example = normaliseModelInput(json);
    const variables = [
      ...(example.stocks || []), ...(example.flows || []),
      ...(example.auxiliaries || []), ...(example.constants || []),
    ];
    const names = new Set([
      ...variables.map(v => v.name),
      // LOOKUP() names a table function by its name, and the validator's own
      // name set includes them, so the shape check must too.
      ...(example.tableFunctions || []).map(t => t.name),
    ]);

    const tooComplex = [];
    for (const v of [...(example.auxiliaries || []), ...(example.flows || [])]) {
      const parsed = parseEquation(v.equation, names);
      if (!parsed.ok) {
        tooComplex.push(`${v.name}: unparseable (${parsed.error})`);
        continue;
      }
      const size = formulaSize(parsed.ast);
      // The prompt's budget is 8 references / 3 levels; the example should sit
      // comfortably inside it, not on the edge of it.
      if (size.depth > 3 || size.references > 5) {
        tooComplex.push(`${v.name}: depth ${size.depth}, ${size.references} references`);
      }
    }
    expect(tooComplex).toEqual([]);

    expect(variables.filter(v => !v.description).map(v => v.name)).toEqual([]);

    // The prompt forbids hard-coded numbers in equations; the example must not
    // model the habit it forbids.
    expect(hardCodedNumbers(example)).toEqual([]);

    // The named steps the prompt's illustration uses are the ones in the model,
    // so the prose and the example cannot drift apart.
    for (const name of ['Blended energy', 'Energy cost', 'Volume after losses', 'Unit rate']) {
      expect(names.has(name)).toBe(true);
    }
  });
  test('the basic example runs cleanly', async () => {
    const json = formatGuide('basic').split(/EXAMPLE — [^\n]*\n/)[1];
    const text = await run({ model: normaliseModelInput(json) });
    expect(text).toMatch(/Ran "Electricity tariff"/);
    expect(text).not.toMatch(/NaN|Infinity|infinite/i);
  });
  test('run settings: overrides apply, and runs over the step limit are refused', () => {
    expect(runConfig(bass, { stopTime: 50 })).toEqual({ stopTime: 50 });
    expect(runConfig(bass)).toEqual({});
    expect(() => runConfig(bass, { stopTime: MAX_STEPS, dt: 0.5 })).toThrow(/step limit/);
    expect(() => runConfig(bass, { dt: 0 })).toThrow(ToolError);
  });
  test('validation report counts errors and keeps the warnings', () => {
    const r = validationReport(normaliseModelInput({ stocks: [{ id: 's', name: 'S', initialEquation: 'foo' }] }));
    expect(r.errors).toHaveLength(1);
    expect(r.text).toMatch(/^1 error — Loop won't run this model/);
  });
});

describe('Excel or Loop?', () => {
  test('Bass is a Loop model, checked with a run', async () => {
    const text = await checkApproach({ model: bass });
    expect(text).toMatch(/^Loop is the better fit\./);
    expect(text).not.toMatch(/structure only/);
    expect(text).toMatch(/- Points to Loop: 2 stocks drive each other/);
  });
  test('a running total would do in a spreadsheet; a model with errors is judged on structure', async () => {
    const total = { name: 'Savings', stocks: [{ id: 's', name: 'savings', initialEquation: '0' }], flows: [{ id: 'f', name: 'deposits', equation: '10', destStockId: 's' }] };
    expect(await checkApproach({ model: total })).toMatch(/^A spreadsheet would do\./);
    const broken = { ...total, flows: [{ id: 'f', name: 'deposits', equation: 'nope', destStockId: 's' }] };
    expect(await checkApproach({ model: broken })).toMatch(/Not run \(the model has errors\)/);
  });
});

describe('explaining the model', () => {
  const model = {
    name: 'Small model',
    stocks: [{ id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10', subModelId: 'sm1' }],
    flows: [{ id: 'f1', name: 'Build rate', units: 'GW/yr', equation: '"Base rate"', sourceStockId: 's1', destStockId: 's1', subModelId: 'sm1' }],
    auxiliaries: [{ id: 'a1', name: 'Utilisation', units: '1', equation: 'Capacity / 10' }],
    constants: [{ id: 'c1', name: 'Base rate', units: 'GW/yr', value: 2 }],
    subModels: [{ id: 'sm1', name: 'Supply' }],
    experimentDefaults: { stopTime: 10, dt: 0.25, integrationMethod: 'rk4' },
  };

  test('explains a variable: the formula, the tree, and what it depends on', async () => {
    const text = await explain({ model, element: 'Utilisation' });
    expect(text).toMatch(/^Utilisation - auxiliary, 1\./);
    expect(text).toContain('How it is calculated:');
    expect(text).toContain('Capacity');
  });

  test('the tree expands a formula into the values it is built from', async () => {
    const text = await explain({ model, element: 'Capacity' });
    expect(text).toContain('Base rate');
  });

  test('explains a sub-model: its members and its boundary', async () => {
    const text = await explain({ model, element: 'Supply' });
    expect(text).toMatch(/^Supply - a sub-model with 2 members\./);
    expect(text).toContain('What it takes in from outside:');
    expect(text).toContain('What it feeds to the outside:');
  });

  test('an unknown name says so, and lists what there is', async () => {
    const text = await explain({ model, element: 'Nonesuch' });
    expect(text).toMatch(/^No element called "Nonesuch"/);
    expect(text).toContain('Capacity');
  });

  test('a name matching two elements is reported, not guessed at', async () => {
    const ambiguous = { ...model, auxiliaries: [...model.auxiliaries, { id: 'a2', name: 'Utilisation', units: '1', equation: '1' }] };
    const text = await explain({ model: ambiguous, element: 'Utilisation' });
    expect(text).toMatch(/^More than one element is called "Utilisation"/);
  });

  test('the name is matched case-insensitively', async () => {
    expect(await explain({ model, element: 'utilisation' })).toMatch(/^Utilisation/);
  });

  test('JSON output carries the same findings', async () => {
    const raw = await explain({ model, element: 'Utilisation', format: 'json' });
    const parsed = JSON.parse(raw);
    expect(parsed.ok).toBe(true);
    expect(parsed.name).toBe('Utilisation');
    expect(parsed.derivation).toBeTruthy();
  });
});

// The model's own test suite: stored expected values, checked against
// the run. A goal says what must be true; a test says what the model
// did, so a change that moves its behaviour is visible rather than
// discovered later.
describe("the model's own tests", () => {
  const model = {
    name: 'Test model',
    stocks: [{ id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' }],
    flows: [],
    auxiliaries: [],
    constants: [],
    experimentDefaults: { stopTime: 10, dt: 0.25, integrationMethod: 'rk4' },
  };

  test('a model with no tests says so, rather than reporting a clean run', async () => {
    const text = await assertModel({ model });
    expect(text).toContain('no tests yet');
  });

  test('a passing test is reported as passing', async () => {
    const withTest = {
      ...model,
      tests: [{ id: 't1', label: 'Capacity', variableId: 's1', metric: 'final', expected: 10, tolerance: 1, toleranceMode: 'percent' }],
    };
    const text = await assertModel({ model: withTest });
    expect(text).toContain('All 1 assertions passed');
    expect(text).toContain('✓ Capacity');
  });

  test('a failing test is reported with the deviation', async () => {
    const withTest = {
      ...model,
      tests: [{ id: 't1', label: 'Capacity', variableId: 's1', metric: 'final', expected: 20, tolerance: 1, toleranceMode: 'percent' }],
    };
    const text = await assertModel({ model: withTest });
    expect(text).toContain('1 of 1 assertions failed');
    expect(text).toContain('✗ Capacity');
    expect(text).toMatch(/expected 20.*got 10/);
  });

  test('a goal assertion is reported with the others', async () => {
    const withGoal = {
      ...model,
      goals: [{ id: 'g1', label: 'Never negative', variableId: 's1', metric: 'never', operator: '<', target: 0 }],
    };
    const text = await assertModel({ model: withGoal });
    expect(text).toContain('Never negative');
  });

  test('JSON output carries the verdicts as data', async () => {
    const withTest = {
      ...model,
      tests: [{ id: 't1', label: 'Capacity', variableId: 's1', metric: 'final', expected: 20, tolerance: 1, toleranceMode: 'percent' }],
    };
    const parsed = JSON.parse(await assertModel({ model: withTest, format: 'json' }));
    expect(parsed.ok).toBe(true);
    expect(parsed.failed).toBe(1);
    expect(parsed.total).toBe(1);
    expect(parsed.tests[0].passed).toBe(false);
    expect(parsed.tests[0].actual).toBe(10);
    expect(parsed.tests[0].expected).toBe(20);
  });

  test('a conservation check is reported as balanced', async () => {
    const segmented = {
      name: 'Segments',
      subscriptRanges: [{ id: 'r1', name: 'Region', elements: ['East', 'West'] }],
      stocks: [{ id: 'customers', name: 'Customers', units: 'people', initialEquation: 'initial_customers', subscripts: ['r1'], nonNegative: true }],
      flows: [],
      auxiliaries: [{ id: 'total', name: 'Total customers', units: 'people', equation: 'SUM(Customers)' }],
      constants: [{ id: 'start', name: 'initial_customers', units: 'people', value: { East: 10, West: 20 }, subscripts: ['r1'] }],
      tableFunctions: [], causalLinks: [], subModels: [], goals: [], evidence: [], assumptions: [], backingLinks: [],
      graph: { nodes: {}, edges: [] },
      experimentDefaults: { startTime: 0, stopTime: 1, dt: 0.5, savePer: 0.5, integrationMethod: 'euler', outputVariables: ['customers', 'total'] },
      tests: [{
        id: 'c1', kind: 'balance', label: 'Total equals segments',
        left: { variableId: 'total' }, right: { sumOf: 'customers' },
        tolerance: 0.01, toleranceMode: 'absolute', at: 'every',
      }],
    };
    const text = await assertModel({ model: segmented });
    expect(text).toContain('All 1 assertions passed');
    expect(text).toContain('✓ Total equals segments: balanced');
    const parsed = JSON.parse(await assertModel({ model: segmented, format: 'json' }));
    expect(parsed.tests[0]).toMatchObject({ kind: 'balance', passed: true, evaluated: true });
  });
});

describe('saving and calibrating', () => {
  let folder;
  beforeEach(async () => { folder = await mkdtemp(path.join(os.tmpdir(), 'loop-mcp-unit-')); });
  afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

  test('a saved model imports through Loop\'s own Import JSON path', async () => {
    const msg = await save({ name: 'Bass test', model: bass }, folder);
    expect(msg).toMatch(/Model Library → \+ New Model → Import JSON/);
    // What ModelLibrary's handleFileImport does with the file.
    const parsed = JSON.parse(await readFile(path.join(folder, 'Bass test.json'), 'utf8'));
    expect(validateModel(parsed).errors).toEqual([]);
    expect(parsed.name).toBe('Bass test');
    expect(parsed).not.toHaveProperty('id');
    const prepared = prepareNewModelJson(parsed);
    expect(prepared.stocks).toHaveLength(bass.stocks.length);
    expect(await run({ file: 'Bass test' }, folder)).toMatch(/Ran "Bass test"/);
  });

  test('saving refuses NaN rather than writing null', async () => {
    const broken = structuredClone(bass);
    broken.constants[0].value = NaN;
    expect(await save({ name: 'NaN', model: broken }, folder)).toMatch(/aren't real numbers.*constants\[0\]\.value/);
  });

  test('calibration reproduces the in-app Fit to data walkthrough without changing the model', async () => {
    const out = await calibrate({ model: walkthrough, constants: ['advertising_effect', 'word_of_mouth'] }, folder);
    expect(out).toMatch(/advertising_effect: 0\.015 → 0\.004/);
    expect(out).toMatch(/customers: 52% → [12](\.\d)?%/);
    expect(out).toMatch(/has not been changed/);
    await expect(calibrate({ model: walkthrough, constants: [] }, folder)).rejects.toThrow(/Name the constants/);
    expect(await calibrate({ model: bass, constants: ['x'] }, folder)).toMatch(/No data is attached/);
  });
});

// A small model whose ids differ from its names, so name → id handling is
// actually exercised (in Bass they happen to coincide).
const growth = {
  name: 'Growth',
  stocks: [{ id: 's_pop', name: 'population', units: 'people', initialEquation: '100' }],
  flows: [{ id: 'f_births', name: 'births', units: 'people/year', equation: 'population * birth_rate', sourceStockId: null, destStockId: 's_pop' },
    { id: 'f_deaths', name: 'deaths', units: 'people/year', equation: 'population * population / capacity * birth_rate', sourceStockId: 's_pop', destStockId: null }],
  auxiliaries: [],
  constants: [{ id: 'c_rate', name: 'birth_rate', units: '1/year', value: 0.1, min: 0, max: 0.5 }, { id: 'c_cap', name: 'capacity', units: 'people', value: 1000 }],
  goals: [{ id: 'g1', label: 'Population above 500', variableId: 's_pop', metric: 'stock final value', operator: '>', target: 500 }],
  experimentDefaults: { startTime: 0, stopTime: 50, dt: 0.25, timeUnit: 'years' },
};

describe('trying other values', () => {
  test('set resolves names (or ids) to the engine\'s override keys and describes the change', () => {
    expect(resolveSet(normaliseModelInput(growth), { birth_rate: 0.2, s_pop: 50 })).toEqual({
      overrides: { c_rate: 0.2, s_pop: 50 },
      changes: ['birth_rate 0.1 → 0.2', 'population (starting value) 100 → 50'],
    });
    expect(() => resolveSet(normaliseModelInput(growth), { nope: 1 })).toThrow(/You can set: birth_rate, capacity, population/);
    expect(() => resolveSet(normaliseModelInput(growth), { birth_rate: 'x' })).toThrow(/must be a number/);
  });

  test('run with set reports the change and leaves the model alone', async () => {
    const out = await run({ model: growth, set: { birth_rate: 0.3 } });
    expect(out).toMatch(/With: birth_rate 0\.1 → 0\.3 \(the model file is unchanged\)/);
    expect(growth.constants[0].value).toBe(0.1);
  });

  test('shapes and number formatting', () => {
    expect(shapeOf([0, 1, 2, 3])).toBe('rises');
    // a billionth of a person of drift on a million is flat, not oscillating
    expect(shapeOf(Array.from({ length: 40 }, (_, i) => 1e6 + (i % 2 ? 1e-9 : 0)))).toBe('flat');
    expect(shapeOf(Array.from({ length: 40 }, (_, i) => 1e6 * (1 + 0.01 * Math.sin(i))))).toBe('oscillates');
    expect(shapeOf([0, 5, 10, 5, 1])).toBe('rises, then falls');
    expect(shapeOf([0, 10, 0, 10, 0, 10, 0])).toBe('oscillates');
    expect(shapeOf([3, 3, 3])).toBe('flat');
    expect(seriesStats([1, 5, 2], [0, 1, 2])).toMatchObject({ end: 2, peak: 5, peakAt: 1, low: 1 });
    expect(fmtIn(1e-8, 2650)).toBe('≈0');
    expect(fmtIn(122, 2650)).toBe('122');
    expect(changeText(100, 150, 150)).toBe('+50 (+50%)');
    expect(changeText(10000, 10000.5, 10000)).toBe('same');
  });
});

describe('comparing scenarios', () => {
  test('compares inline scenarios with the model as it is, including goals', async () => {
    const out = await compareScenarios({ model: growth, scenarios: [{ name: 'Low births', set: { birth_rate: 0.02 } }], outputs: ['population'] });
    expect(out).toMatch(/Compared 2 runs of "Growth"/);
    expect(out).toMatch(/- Low births: birth_rate 0\.1 → 0\.02/);
    expect(out).toMatch(/population \(people\):/);
    expect(out).toMatch(/Low births\s+[\d,.]+\s+−[\d,.]+ \(−\d+%\)/);
    expect(out).toMatch(/Population above 500\s+✓\s+✗/);
  });

  test('runs the scenarios saved with the model, by name or "all"', async () => {
    const model = { ...growth, scenarios: [{ name: 'Crowded', description: 'Half the capacity', overrides: { c_cap: 500 } }] };
    const out = await compareScenarios({ model, saved: 'all' });
    expect(out).toMatch(/- Crowded: capacity 1,000 → 500 — Half the capacity/);
    await expect(compareScenarios({ model, saved: ['Nope'] })).rejects.toThrow(/Saved scenarios: Crowded/);
    await expect(compareScenarios({ model: growth, saved: 'all' })).rejects.toThrow(/Give at least one scenario/);
  });
});

describe('sensitivity', () => {
  test('one-way: a row per value, behaviour changes, ranking and goals', async () => {
    const out = await sensitivity({ model: growth, parameter: 'birth_rate', steps: 3, outputs: ['population', 'births'] });
    expect(out).toMatch(/Varied birth_rate from 0 to 0\.5 in 3 steps \(model's own value 0\.1\)/);
    expect(out).toMatch(/Behaviour changes between birth_rate = 0 and 0\.25: flat → rises/);
    expect(out).toMatch(/Most affected by birth_rate/);
    expect(out).toMatch(/Goals:\nbirth_rate\s+Population above 500/);
  });

  test('two-way: a grid of end values', async () => {
    const out = await sensitivity({ model: growth, parameter: 'birth_rate', range: [0.05, 0.2], steps: 2, parameter2: 'capacity', range2: [400, 1600], steps2: 2, outputs: ['population'] });
    expect(out).toMatch(/4 runs/);
    expect(out).toMatch(/population at the end \(people\) — rows capacity, columns birth_rate:/);
    expect(out).toMatch(/Goals met \(of 1\)/);
  });

  test('limits and bad ranges are readable errors', async () => {
    await expect(sensitivity({ model: growth, parameter: 'birth_rate', range: [1, 0] })).rejects.toThrow(/lowest first/);
    await expect(sensitivity({ model: growth, parameter: 'birth_rate', steps: 10, parameter2: 'capacity', steps2: 10 })).rejects.toThrow(/up to 49/);
    await expect(sensitivity({ model: growth })).rejects.toThrow(/Name the `parameter`/);
  });
});

// A segmented model with one scalar parameter to sweep, so a subscripted
// OUTPUT meets a scalar INPUT: the case that used to report "failed".
const segmentedModel = () => ({
  name: 'Segments',
  subscriptRanges: [{ id: 'reg', name: 'Region', elements: ['North', 'South'] }],
  stocks: [{ id: 's_cust', name: 'customers', units: 'people', initialEquation: 'opening', subscripts: ['reg'] }],
  flows: [{ id: 'f_new', name: 'new_customers', units: 'people/year', equation: 'customers * rate * boost', sourceStockId: null, destStockId: 's_cust', subscripts: ['reg'] }],
  auxiliaries: [{ id: 'a_total', name: 'total', units: 'people', equation: 'SUM(customers)' }],
  constants: [
    { id: 'c_open', name: 'opening', units: 'people', value: { North: 100, South: 50 }, subscripts: ['reg'] },
    { id: 'c_rate', name: 'rate', units: '1/year', value: 0.1, min: 0, max: 0.2 },
    { id: 'c_cap', name: 'cap', units: 'people', value: 2000 },
    { id: 'c_boost', name: 'boost', units: '1', value: { North: 1, South: 1.5 }, subscripts: ['reg'] },
  ],
  experimentDefaults: { startTime: 0, stopTime: 10, dt: 0.5, timeUnit: 'years' },
});

describe('subscripted outputs', () => {
  const seg = segmentedModel;
  const parsed = text => JSON.parse(text);

  test('a sweep reports one block per element, with a scalar output in the same call unchanged', async () => {
    const out = await sensitivity({ model: seg(), parameter: 'rate', steps: 3, outputs: ['customers', 'total'] });
    expect(out).toMatch(/customers\[North\] \(people\):/);
    expect(out).toMatch(/customers\[South\] \(people\):/);
    // Each element's own behaviour line names the element.
    expect(out).toMatch(/customers\[North\]: Behaviour changes between rate = 0 and 0\.1/);
    // The scalar is still one block, with no element named or invented.
    expect(out).toMatch(/\ntotal \(people\):/);
    expect(out).not.toMatch(/total\[/);
    expect(out).not.toMatch(/failed/);
  });

  test('a subscripted output carries per-element statistics in JSON', async () => {
    const out = parsed(await sensitivity({ model: seg(), parameter: 'rate', steps: 2, outputs: ['customers', 'total'], format: 'json' }));
    const cust = out.outputs.find(o => o.id === 's_cust');
    expect(cust).toMatchObject({ name: 'customers', subscripted: true, byValue: [], behaviourChanges: [], spread: null });
    expect(cust.elements.map(e => e.label)).toEqual(['customers[North]', 'customers[South]']);
    expect(cust.elements[0].byValue[0]).toMatchObject({ value: 0, end: 100, failed: false });
    expect(cust.elements[1].byValue[1].end).toBeGreaterThan(cust.elements[0].byValue[1].end);
    expect(cust.elementsNotShown).toBe(0);
    // The ranking is per element, labelled as the text labels it.
    expect(out.mostAffected.map(m => m.name)).toEqual(expect.arrayContaining(['customers[North]', 'customers[South]']));
    // And a scalar in the same answer keeps its old shape.
    const total = out.outputs.find(o => o.id === 'a_total');
    expect(total.subscripted).toBeUndefined();
    expect(total.byValue).toHaveLength(2);
    expect(total.spread).toEqual(expect.any(Number));
  });

  test('a two-way grid is one grid per element', async () => {
    const out = await sensitivity({ model: seg(), parameter: 'rate', range: [0.05, 0.1], steps: 2, parameter2: 'cap', range2: [1000, 2000], steps2: 2, outputs: ['customers'] });
    expect(out).toMatch(/customers\[North\] at the end \(people\) — rows cap, columns rate:/);
    expect(out).toMatch(/customers\[South\] at the end \(people\) — rows cap, columns rate:/);
  });

  test('a comparison gives each element its own end value and change against the base', async () => {
    const text = await compareScenarios({ model: seg(), scenarios: [{ name: 'Fast', set: { rate: 0.2 } }], outputs: ['customers'] });
    expect(text).toMatch(/customers\[North\] \(people\):/);
    expect(text).toMatch(/customers\[South\] \(people\):/);
    expect(text).toMatch(/Fast\s+[\d,]+\s+\+[\d,.]+ \(\+\d+%\)/);
    expect(text).not.toMatch(/failed/);

    const json = parsed(await compareScenarios({ model: seg(), scenarios: [{ name: 'Fast', set: { rate: 0.2 } }], outputs: ['customers'], format: 'json' }));
    const cust = json.outputs[0];
    expect(cust).toMatchObject({ name: 'customers', subscripted: true, scale: null, base: null, byScenario: [] });
    expect(cust.elements.map(e => e.element)).toEqual(['North', 'South']);
    const fast = cust.elements[0].byScenario[0];
    expect(fast.name).toBe('Fast');
    expect(fast.vsBase.absolute).toBeGreaterThan(0);
    expect(fast.vsBase.text).toMatch(/^\+/);
  });

  test('the element blocks are capped, and the rest counted', async () => {
    const wide = { ...seg(), subscriptRanges: [{ id: 'reg', name: 'Region', elements: Array.from({ length: 15 }, (_, i) => `R${i + 1}`) }] };
    const value = Object.fromEntries(wide.subscriptRanges[0].elements.map(e => [e, 10]));
    wide.constants = wide.constants.map(c => (c.subscripts ? { ...c, value } : c));
    const text = await sensitivity({ model: wide, parameter: 'rate', range: [0.05, 0.2], steps: 2, outputs: ['customers'] });
    expect(text).toMatch(/customers\[R12\] \(people\):/);
    expect(text).not.toMatch(/customers\[R13\] \(people\):/);
    expect(text).toMatch(/\(3 more elements of customers not shown\.\)/);
    const json = parsed(await sensitivity({ model: wide, parameter: 'rate', range: [0.05, 0.2], steps: 2, outputs: ['customers'], format: 'json' }));
    expect(json.outputs[0].elements).toHaveLength(12);
    expect(json.outputs[0].elementsNotShown).toBe(3);
  });

  test('a variable the run did not record is absent, not zeroes', () => {
    const result = { timeAxis: [0, 1], timeSeries: { total: [1, 2] } };
    expect(outputElements(seg(), [{ result }], 'customers')).toEqual([]);
    expect(outputElements(seg(), [{ result }], 'total')[0]).toMatchObject({ element: null, label: 'total' });
  });
});

describe('scenarios saved with a model', () => {
  test('names become ids, and Loop\'s import turns them into saved scenarios', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'loop-mcp-sc-'));
    try {
      const model = { ...growth, scenarios: [{ name: 'Fast', description: 'Higher births', overrides: { birth_rate: 0.3 } }] };
      await save({ name: 'Growth', model }, folder);
      const parsed = JSON.parse(await readFile(path.join(folder, 'Growth.json'), 'utf8'));
      expect(parsed.scenarios).toEqual([{ name: 'Fast', description: 'Higher births', overrides: { c_rate: 0.3 } }]);
      const { modelJson, scenarios } = splitImportedScenarios(parsed);
      expect(modelJson).not.toHaveProperty('scenarios');
      expect(scenarios).toEqual(parsed.scenarios);
    } finally { await rm(folder, { recursive: true, force: true }); }
  });

  test('a scenario that changes nothing, or names an unknown variable, is refused', () => {
    expect(() => scenariosForFile(normaliseModelInput(growth), [{ name: 'Empty', overrides: {} }])).toThrow(/doesn't change anything/);
    expect(() => scenariosForFile(normaliseModelInput(growth), [{ name: 'Bad', overrides: { nope: 1 } }])).toThrow(/isn't a constant or a stock/);
  });
});

describe('structured JSON output', () => {
  const parsed = text => JSON.parse(text);

  test('run returns series, goals, negatives and changes as data', async () => {
    const out = parsed(await run({ model: growth, format: 'json' }));
    expect(out.ok).toBe(true);
    expect(out.model.name).toBe('Growth');
    expect(out.range).toEqual({ start: 0, end: 50, timeUnit: 'years' });
    const pop = out.series.find(s => s.name === 'population');
    expect(pop).toMatchObject({ id: 's_pop', units: 'people', start: 100, shape: expect.any(String) });
    expect(pop.end).toEqual(expect.any(Number));
    expect(out.goals[0]).toMatchObject({ label: 'Population above 500', evaluated: true, pass: true });
    expect(out.negativeStocks).toEqual([]);
  });

  test('run with set carries the change as data', async () => {
    const out = parsed(await run({ model: growth, set: { birth_rate: 0.3 }, format: 'json' }));
    expect(out.changes).toEqual(['birth_rate 0.1 → 0.3']);
  });

  // experimentDefaults.stopWhen: the model's own rule ends the run, and an
  // assistant must not describe or compare the rest of the horizon.
  const stopping = {
    ...growth,
    experimentDefaults: {
      ...growth.experimentDefaults,
      stopWhen: { variableId: 's_pop', operator: '>=', threshold: 500 },
    },
  };

  test('a run stopped by the model rule says so in text', async () => {
    const out = await run({ model: stopping });
    expect(out).toMatch(/The run stopped at/);
    expect(out).toMatch(/population reached/);
    expect(out).toMatch(/Nothing after that point is simulated/);
  });

  test('a stopped run carries why and when as data', async () => {
    const out = parsed(await run({ model: stopping, format: 'json' }));
    expect(out.stopped).toMatchObject({ variable: 'population', operator: '>=', threshold: 500 });
    expect(out.stopped.time).toBe(out.range.end);
    expect(out.range.end).toBeLessThan(50);
    expect(out.stopped.value).toBeGreaterThanOrEqual(500);
  });

  test('a completed run reports stopped: null', async () => {
    const out = parsed(await run({ model: growth, format: 'json' }));
    expect(out.stopped).toBeNull();
  });

  test('compare scenarios returns the base, each scenario and goals per run', async () => {
    const out = parsed(await compareScenarios({ model: growth, scenarios: [{ name: 'Low births', set: { birth_rate: 0.02 } }], outputs: ['population'], format: 'json' }));
    expect(out.ok).toBe(true);
    expect(out.runs.map(r => r.name)).toEqual(['As is', 'Low births']);
    expect(out.runs[1].overrides).toEqual({ c_rate: 0.02 });
    expect(out.summary).toEqual({ totalRuns: 2, scenarios: 1, baseName: 'As is' });
    const pop = out.outputs.find(o => o.name === 'population');
    expect(pop.base.end).toBeGreaterThan(pop.byScenario[0].end);
    expect(pop.byScenario[0].vsBase.text).toMatch(/−/);
    expect(out.goals[0].byRun.map(g => g.pass)).toEqual([true, false]);
  });

  test('sensitivity one-way returns values, behaviour changes and the ranking', async () => {
    const out = parsed(await sensitivity({ model: growth, parameter: 'birth_rate', steps: 3, outputs: ['population'], format: 'json' }));
    expect(out.kind).toBe('one-way');
    expect(out.parameter).toMatchObject({ id: 'c_rate', name: 'birth_rate', swept: [0, 0.25, 0.5] });
    const pop = out.outputs.find(o => o.name === 'population');
    expect(pop.byValue.map(v => v.value)).toEqual([0, 0.25, 0.5]);
    expect(pop.behaviourChanges[0]).toMatchObject({ fromShape: 'flat', toShape: 'rises' });
    expect(out.mostAffected[0].name).toBe('population');
    expect(out.goals[0].byValue.map(g => g.pass)).toEqual([false, true, true]);
  });

  test('sensitivity two-way returns a grid and goal counts', async () => {
    const out = parsed(await sensitivity({ model: growth, parameter: 'birth_rate', range: [0.05, 0.2], steps: 2, parameter2: 'capacity', range2: [400, 1600], steps2: 2, outputs: ['population'], format: 'json' }));
    expect(out.kind).toBe('two-way');
    expect(out.parameter2.name).toBe('capacity');
    expect(out.outputs[0].grid).toHaveLength(2);
    expect(out.outputs[0].grid[0].byParameter1).toHaveLength(2);
    expect(out.goalsMet[0].byParameter1).toHaveLength(2);
  });

  test('check fit returns the overall verdict and per-variable metrics', async () => {
    const out = parsed(await checkFit({ model: walkthrough, format: 'json' }));
    expect(out.ok).toBe(true);
    expect(out.hasData).toBe(true);
    expect(out.overall.verdict).toBe('far');
    expect(out.comparisons[0]).toMatchObject({ name: expect.any(String), rmse: expect.any(Number), gap: expect.any(Number) });
    const none = parsed(await checkFit({ model: bass, format: 'json' }));
    expect(none).toMatchObject({ ok: true, hasData: false, overall: null, comparisons: [] });
  });

  test('check fit scores each element of the segmented template', async () => {
    const segmented = referenceModels.find(m => m.id === 'ref-two-segment-customers');
    const out = parsed(await checkFit({ model: segmented, format: 'json' }));
    expect(out.ok).toBe(true);
    expect(out.comparisons.map(c => c.label).sort()).toEqual(['customers[East]', 'customers[West]']);
    expect(out.comparisons.every(c => c.element)).toBe(true);
  });

  test('calibrate returns values and before/after gaps, and only saves when asked', async () => {
    const out = parsed(await calibrate({ model: walkthrough, constants: ['advertising_effect', 'word_of_mouth'], format: 'json' }));
    expect(out.ok).toBe(true);
    expect(out.constants.find(c => c.name === 'advertising_effect')).toMatchObject({ was: 0.015, now: expect.any(Number) });
    expect(out.gaps[0].afterText).toMatch(/^[12](\.\d)?%$/);
    expect(out.savedAs).toBeNull();
    expect(out.modelChanged).toBe(false);
  });

  test('loop dominance returns phases and ranked loops as data', async () => {
    const out = parsed(await loopDominance({ model: bass, format: 'json' }));
    expect(out.ok).toBe(true);
    expect(out.dominance.phases.length).toBeGreaterThan(0);
    expect(out.dominance.loops[0]).toMatchObject({ id: expect.any(String), name: expect.any(String) });
  });

  test('loop dominance lists the loops that matter and counts the minor ones (same rule as the app)', async () => {
    const covid = JSON.parse(readFileSync(new URL('../fixtures/covid-seir-distancing.json', import.meta.url), 'utf8'));
    const out = parsed(await loopDominance({ model: covid, format: 'json' }));
    const { loops, minorLoops, loopCount } = out.dominance;
    expect(loopCount.total).toBe(37);
    expect(loops.length).toBeGreaterThan(1);
    expect(loops.length + minorLoops.count).toBe(37);
    expect(minorLoops.count).toBeGreaterThan(0);
    expect(minorLoops.rule).toMatch(/5%/);
    const text = await loopDominance({ model: covid });
    expect(text).toMatch(/Loops that matter, most influential first:/);
    expect(text).toMatch(new RegExp(`${minorLoops.count} minor loops not listed`));
  });

  test('a segmented model is ranked even when only its segment copies pass the loop limit', async () => {
    // Seven stocks, each inflow reading every stock: 2,372 genuine loops.
    // Five segments of that is 11,860 element loops — past the quick
    // analysis's limit when copies were counted as mechanisms (ADR-041).
    const elements = ['S0', 'S1', 'S2', 'S3', 'S4'];
    const stocks = [], flows = [];
    for (let i = 0; i < 7; i++) {
      stocks.push({ id: `s${i}`, name: `Stock_${i}`, initialEquation: '100', subscripts: ['seg'] });
      const sum = Array.from({ length: 7 }, (_, j) => `Stock_${j}`).join(' + ');
      flows.push({ id: `f${i}`, name: `Flow_${i}`, equation: `0.001 * (${sum}) - 0.01 * Stock_${i} + 0.05`, sourceStockId: null, destStockId: `s${i}`, subscripts: ['seg'] });
    }
    const farm = {
      name: 'farm', subscriptRanges: [{ id: 'seg', name: 'Segment', elements }],
      stocks, flows, auxiliaries: [], constants: [], causalLinks: [], tableFunctions: [],
      experimentDefaults: { stopTime: 3, dt: 1, integrationMethod: 'euler' },
    };
    const out = parsed(await loopDominance({ model: farm, format: 'json' }));
    expect(out.ok).toBe(true);
    expect(out.dominance.loopCount.total).toBe(2372 * elements.length);
    expect(out.dominance.loops.length).toBeGreaterThan(0);
  });

  test('the full analysis scores a loop through a delay that the quick one can\'t', async () => {
    const m = {
      name: 'smoothed', stocks: [{ id: 's_x', name: 'x', initialEquation: '10' }],
      flows: [{ id: 'f_adj', name: 'adjust', equation: '(100 - perceived) / 2', sourceStockId: null, destStockId: 's_x', biflow: true }],
      auxiliaries: [{ id: 'a_p', name: 'perceived', equation: 'SMOOTH(x, 3)' }],
      constants: [], causalLinks: [], tableFunctions: [],
      experimentDefaults: { stopTime: 20, dt: 0.25, integrationMethod: 'euler' },
    };
    expect(await loopDominance({ model: m })).toMatch(/analysis: "full"/);
    const out = parsed(await loopDominance({ model: m, analysis: 'full', format: 'json' }));
    expect(out).toMatchObject({ ok: true, analysis: 'full', about: { loopsFound: 1, delaysScored: 1, fullResolution: true } });
    expect(out.dominance.loops[0].through).toEqual(['SMOOTH in perceived']);
    const text = await loopDominance({ model: m, analysis: 'full' });
    expect(text).toMatch(/^Full loop analysis/);
    expect(text).toMatch(/through SMOOTH in perceived/);
  });

  test('loops can be ranked for one output, which runs the full analysis', async () => {
    const m = {
      name: 'two', stocks: [{ id: 's_a', name: 'a', initialEquation: '0' }, { id: 's_b', name: 'b', initialEquation: '50' }],
      flows: [
        { id: 'f_a', name: 'fill', equation: '(100 - a) / 3', sourceStockId: null, destStockId: 's_a', biflow: true },
        { id: 'f_b', name: 'drain', equation: 'b / 2', sourceStockId: 's_b', destStockId: null },
      ],
      auxiliaries: [{ id: 'a_y', name: 'y', equation: '2 * a' }],
      constants: [], causalLinks: [], tableFunctions: [],
      experimentDefaults: { stopTime: 20, dt: 0.25, integrationMethod: 'euler' },
    };
    const out = parsed(await loopDominance({ model: m, output: 'y', format: 'json' }));
    expect(out).toMatchObject({ ok: true, analysis: 'full', about: { output: { name: 'y', loopsReaching: 1 } } });
    expect(await loopDominance({ model: m, output: 'y' })).toMatch(/Ranked for y: 1 of the loops found reach it/);
    await expect(loopDominance({ model: m, output: 'nope' })).rejects.toThrow(/no stock, flow or auxiliary called "nope"/);
  });

  test('a subscripted model is analysed per element, quick and full (ADR-041)', async () => {
    const m = {
      name: 'regions',
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['N', 'S'] }],
      stocks: [{ id: 's_p', name: 'pop', initialEquation: '10', subscripts: ['r'] }],
      flows: [{ id: 'f_g', name: 'growth', equation: 'pop * 0.3 * (1 - total / 500)', sourceStockId: null, destStockId: 's_p', subscripts: ['r'] }],
      auxiliaries: [{ id: 'a_t', name: 'total', equation: 'SUM(pop)' }],
      constants: [], causalLinks: [], tableFunctions: [],
      experimentDefaults: { stopTime: 20, dt: 0.25, integrationMethod: 'euler' },
    };
    const quick = parsed(await loopDominance({ model: m, format: 'json' }));
    expect(quick.ok).toBe(true);
    expect(quick.dominance.loops.map(l => l.name).join(' ')).toMatch(/pop\[N\] → growth\[N\]/);
    expect(await loopDominance({ model: m, output: 'pop[S]' })).toMatch(/Ranked for pop\[S\]/);
    expect(await loopDominance({ model: m, output: 'pop' })).toMatch(/Ranked for pop:/);
  });

  test('a model with errors returns validation data, not prose', async () => {
    const out = parsed(await run({ model: { name: 'bad', stocks: [{ id: 's', name: 'S', initialEquation: 'foo' }] }, format: 'json' }));
    expect(out.ok).toBe(false);
    expect(out.validation.errors).toHaveLength(1);
  });
});

describe('modelling guide', () => {
  test('is the loop-modelling skill without its YAML header', async () => {
    const { loadGuideText, stripFrontmatter } = await import('../../mcp/src/guide.js');
    const raw = readFileSync(new URL('../../mcp/skills/loop-modelling/SKILL.md', import.meta.url), 'utf8');
    expect(raw).toMatch(/^---\nname: loop-modelling\n/);
    const guide = loadGuideText();
    expect(guide).toMatch(/^# Modelling with Loop/);
    expect(guide).not.toMatch(/^name: /m);
    expect(stripFrontmatter('no header')).toBe('no header');
  });

  test('names only tools the server has', async () => {
    const { loadGuideText } = await import('../../mcp/src/guide.js');
    const server = readFileSync(new URL('../../mcp/src/server.js', import.meta.url), 'utf8');
    const registered = new Set([...server.matchAll(/registerTool\('(loop_\w+)'/g)].map(m => m[1]));
    const named = new Set([...loadGuideText().matchAll(/\b(loop_[a-z_]+)\b/g)].map(m => m[1]));
    for (const tool of named) expect(registered, tool).toContain(tool);
  });
});

describe('values over time for charts', () => {
  const bassModel = () => JSON.parse(JSON.stringify(referenceModels.find(m => m.id === 'ref-bass-diffusion')));

  test('chartData samples the outputs at evenly spaced times, first and last included', () => {
    const model = bassModel();
    const result = { timeAxis: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], timeSeries: { adopters: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10.123456] } };
    const c = chartData(model, result, ['adopters'], 3);
    expect(c.time).toEqual([0, 5, 10]);
    expect(c.series).toEqual([{ name: 'adopters', units: model.stocks.find(s => s.id === 'adopters').units || null, values: [0, 5, 10.12] }]);
    expect(chartData(model, result, ['adopters'], 100).time).toHaveLength(11);
    expect(MAX_CHART_POINTS).toBeGreaterThanOrEqual(100);
  });

  test('a 2-D element is labelled the way a reader reads it, in charts and in a run summary', () => {
    const model = {
      name: 'Grid',
      subscriptRanges: [
        { id: 'r', name: 'Region', elements: ['East', 'West'] },
        { id: 'p', name: 'Product', elements: ['Widget'] },
      ],
      stocks: [], flows: [], constants: [],
      auxiliaries: [{ id: 'a_price', name: 'unit_price', units: '£', equation: '0', subscripts: ['r', 'p'] }],
    };
    const result = { timeAxis: [0, 1], timeSeries: { a_price: [{ 'East|Widget': 1, 'West|Widget': 2 }, { 'East|Widget': 3, 'West|Widget': 4 }] } };
    const labels = ['unit_price[East, Widget]', 'unit_price[West, Widget]'];
    expect(chartData(model, result, ['unit_price'], 2).series.map(s => s.name)).toEqual(labels);
    expect(seriesEntries(result, model).map(e => e.name)).toEqual(labels);
  });

  test('loop_run_model with points: a CSV block in text, timeSeries in JSON; without, neither', async () => {
    const model = bassModel();
    const text = await run({ model, points: 5 }, '/nonexistent');
    expect(text).toMatch(/```csv\ntime,adopters,non_adopters\n/);
    expect(await run({ model }, '/nonexistent')).not.toMatch(/```csv/);
    const json = JSON.parse(await run({ model, points: 5, outputs: ['adopters'], format: 'json' }, '/nonexistent'));
    expect(json.timeSeries.time).toHaveLength(5);
    expect(json.timeSeries.series.map(s => s.name)).toEqual(['adopters']);
    expect(json.timeSeries.series[0].values.at(-1)).toBeGreaterThan(json.timeSeries.series[0].values[0]);
  });

  test('loop_compare_scenarios with points: one series per output and scenario', async () => {
    const model = bassModel();
    const json = JSON.parse(await compareScenarios({ model, outputs: ['adopters'], scenarios: [{ name: 'Fast', set: { q: 0.6 } }], points: 4, format: 'json' }, '/nonexistent'));
    expect(json.timeSeries.series.map(s => s.name)).toEqual(['adopters (As is)', 'adopters (Fast)']);
    expect(json.timeSeries.time).toHaveLength(4);
  });
});


describe('hard-coded numbers', () => {
  const model = {
    stocks: [
      { id: 's1', name: 'population', initialEquation: '1000', units: 'people' },
      { id: 's2', name: 'stock_b', initialEquation: 'population * 0.5', units: 'people' },
    ],
    flows: [
      { id: 'f1', name: 'births', equation: 'population * 0.03', destStockId: 's1', units: 'people/year' },
      { id: 'f2', name: 'deaths', equation: 'population * (1 - survival) * -1 + MAX(0, population - 5)', sourceStockId: 's1', units: 'people/year' },
      { id: 'f3', name: 'drain', equation: 'stock_b / drain_time', sourceStockId: 's2', units: 'people/year' },
    ],
    auxiliaries: [{ id: 'a1', name: 'shock', equation: 'STEP(10, 20)', units: 'people' }],
    constants: [
      { id: 'c1', name: 'survival', value: 0.9, units: 'fraction' },
      { id: 'c2', name: 'drain_time', value: 4, units: 'years' },
    ],
  };

  test('lists meaningful literals and leaves 0, 1 and bare-number equations alone', () => {
    const found = hardCodedNumbers(model);
    expect(found.map(f => [f.name, f.numbers])).toEqual([
      ['stock_b', [0.5]],
      ['births', [0.03]],
      ['deaths', [5]],
      ['shock', [10, 20]],
    ]);
  });

  test('checks per-element equation overrides', () => {
    const subscripted = { ...model, flows: [], stocks: [], auxiliaries: [{ id: 'a1', name: 'x', equation: 'survival', exceptEquations: { East: 'survival * 2' } }] };
    expect(hardCodedNumbers(subscripted)).toEqual([{ label: 'Auxiliary', name: 'x', element: 'East', equation: 'survival * 2', numbers: [2] }]);
  });

  test('loop_validate_model reports them after the validator', async () => {
    const text = await validate({ model });
    expect(text).toMatch(/Hard-coded numbers \(4\)/);
    expect(text).toContain(`- Flow 'births': 0.03 in "population * 0.03"`);
    expect(text).toContain(`- Auxiliary 'shock': 10, 20 in "STEP(10, 20)"`);
  });

  test('the reference models have none', () => {
    for (const m of referenceModels) expect(hardCodedNumbers(m)).toEqual([]);
  });
});

// The numbers by period: the same table the app's Data table builds, so an
// assistant's answer and the screen cannot disagree.
describe('loop_statement', () => {
  const model = () => ({
    name: 'Statement',
    stocks: [{ id: 's1', name: 'Cash', units: '£', initialEquation: '100' }],
    flows: [],
    auxiliaries: [{ id: 'a1', name: 'Revenue', units: '£/year', equation: '120' }],
    constants: [],
    experimentDefaults: { startDate: '2026-01-01', timeUnit: 'years', startTime: 0, stopTime: 2, dt: 1, integrationMethod: 'euler' },
    outputGroups: [
      { id: 'g1', name: 'P&L', variableIds: ['a1'] },
      { id: 'g2', name: 'Balance', variableIds: ['s1'] },
    ],
  });

  test('text reports sections, lines, rules and years', async () => {
    const text = await statement({ model: model() });
    expect(text).toMatch(/P&L/);
    expect(text).toMatch(/Revenue \(£\/year\) \[sum\]/);
    expect(text).toMatch(/2026/);
    expect(text).toMatch(/Balance/);
    expect(text).toMatch(/Cash \(£\) \[end\]/);
  });

  test('json carries the table as data', async () => {
    const data = JSON.parse(await statement({ model: model(), format: 'json' }));
    expect(data.period).toBe('year');
    expect(data.columns.map(c => c.label)).toEqual(['2026', '2027', '2028']);
    const revenue = data.rows.find(r => r.label === 'Revenue');
    expect(revenue.rule).toBe('integral');
    expect(revenue.cells[0]).toBeCloseTo(120, 6);
  });

  test('a section filter narrows the table', async () => {
    const data = JSON.parse(await statement({ model: model(), format: 'json', sections: ['P&L'] }));
    expect(data.rows.some(r => r.label === 'Cash')).toBe(false);
  });

  test('an unknown section is a clear error', async () => {
    await expect(statement({ model: model(), sections: ['Nope'] })).rejects.toThrow(/no output section/);
  });
});

describe('the served example model', () => {
  test('is clean under Loop\'s own checks', async () => {
    const { promptExampleModel } = await import('../../src/data/promptExampleModel.js');
    const { validateModel } = await import('../../src/engine/validator.js');
    const { errors, warnings } = validateModel({ id: 'example', ...promptExampleModel });
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

describe('stopped runs in comparisons and sweeps', () => {
  const parsed = text => JSON.parse(text);
  const stopping = {
    ...growth,
    experimentDefaults: {
      ...growth.experimentDefaults,
      stopWhen: { variableId: 's_pop', operator: '>=', threshold: 500 },
    },
  };

  // A comparison must say which cases the model ended itself; otherwise the
  // end value of a stopped case reads as the value at the configured horizon.
  test('a comparison carries each run\'s stop, and says so in text', async () => {
    const args = { model: stopping, scenarios: [{ name: 'Faster', set: { birth_rate: 0.12 } }] };
    const out = parsed(await compareScenarios({ ...args, format: 'json' }));
    expect(out.runs[0].stopped).toMatchObject({ variable: 'population', operator: '>=', threshold: 500 });
    expect(out.runs[1].stopped).toMatchObject({ variable: 'population' });
    const text = await compareScenarios(args);
    expect(text).toMatch(/ended early at .*population reached/);
    expect(text).toMatch(/Nothing after that point is simulated/);
  });

  test('a sensitivity sweep reports runs the model stopped', async () => {
    const out = parsed(await sensitivity({ model: stopping, parameter: 'birth_rate', range: [0.05, 0.15], steps: 2, format: 'json' }));
    expect(out.stopped.base).toMatchObject({ variable: 'population' });
    expect(out.stopped.runs).toBeGreaterThan(0);
    const text = await sensitivity({ model: stopping, parameter: 'birth_rate', range: [0.05, 0.15], steps: 2 });
    expect(text).toMatch(/ended early under that rule/);
  });
});
