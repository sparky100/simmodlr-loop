// The MCP's edit tool and the save guard (mcp/src/edit.js, tools.js). The
// point of both: an assistant changing a model must not silently drop what
// it did not touch — the layout, the evidence, the tests.
import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyEdits, EditError, whatWouldBeLost, EDIT_OPERATIONS } from '../../mcp/src/edit.js';
import { editModel, save, ToolError, runData } from '../../mcp/src/tools.js';
import { referenceModels } from '../../src/data/referenceModels.js';
import { validateModel } from '../../src/engine/validator.js';

const walk = referenceModels.find(m => m.id === 'ref-fit-to-data-walkthrough');
const clone = m => JSON.parse(JSON.stringify(m));
const findId = name => ['stocks', 'flows', 'auxiliaries', 'constants'].flatMap(k => walk[k] || []).find(v => v.name === name).id;
const withExtras = () => ({
  ...clone(walk),
  graph: { nodes: { customers: { x: 10, y: 20 }, adoption: { x: 30, y: 40 } } },
  tests: [{ id: 't1', variableId: 'customers', metric: 'final', expected: 48000, tolerance: 5 }],
  notes: '## Caveats\nIllustrative only.',
});

describe('applyEdits', () => {
  test('evidence and assumptions can back a causal link, named "From -> To"', () => {
    const before = { ...withExtras(), causalLinks: [{ id: 'cl_wom', fromId: findId('word_of_mouth'), toId: findId('adoption'), polarity: '+' }] };
    const { model } = applyEdits(before, [
      { op: 'add_evidence', description: 'Referral survey', source: 'Customer survey 2025', attachTo: ['word_of_mouth -> adoption'] },
      { op: 'add_assumption', text: 'Referrals scale with customers', attachTo: 'word_of_mouth' },
    ]);
    const ev = model.evidence.find(e => e.description === 'Referral survey');
    expect(model.backingLinks).toContainEqual(expect.objectContaining({ recordType: 'evidence', recordId: ev.id, targetType: 'causal_link', targetId: 'cl_wom' }));
    const as = model.assumptions.find(a => a.text === 'Referrals scale with customers');
    const { model: attached } = applyEdits(model, [{ op: 'attach', record: as.id, to: ['word_of_mouth->adoption'] }]);
    expect(attached.backingLinks).toContainEqual(expect.objectContaining({ recordType: 'assumption', recordId: as.id, targetType: 'causal_link', targetId: 'cl_wom' }));
    expect(() => applyEdits(before, [{ op: 'add_evidence', description: 'x', attachTo: 'adoption -> word_of_mouth' }])).toThrow(/no causal link from/);
  });

  test('update, rename, add and attach — and everything else is kept', () => {
    const before = withExtras();
    const { model, log } = applyEdits(before, [
      { op: 'update', name: 'advertising_effect', value: 0.02 },
      { op: 'rename', name: 'word_of_mouth', to: 'referral_rate' },
      { op: 'add_constant', name: 'churn_rate', value: 0.01, units: '1/month' },
      { op: 'add_assumption', text: 'Churn is small at first', attachTo: ['churn_rate'] },
    ]);
    expect(log).toHaveLength(4);
    expect(model.constants.find(c => c.id === 'advertising_effect').value).toBe(0.02);
    expect(model.flows.find(f => f.id === 'adoption').equation).toContain('referral_rate');
    expect(model.flows.find(f => f.id === 'adoption').equation).not.toContain('word_of_mouth');
    const churn = model.constants.find(c => c.name === 'churn_rate');
    expect(model.backingLinks.some(bl => bl.recordType === 'assumption' && bl.targetId === churn.id && bl.targetType === 'variable')).toBe(true);
    // Untouched: layout, tests, notes, evidence.
    expect(model.graph).toEqual(before.graph);
    expect(model.tests).toEqual(before.tests);
    expect(model.notes).toBe(before.notes);
    expect(model.evidence).toEqual(before.evidence);
    expect(validateModel(model).errors).toEqual([]);
    expect(whatWouldBeLost(before, model)).toEqual([]);
  });

  test('all or nothing: a failing operation changes nothing, and says which one failed', () => {
    const before = withExtras();
    expect(() => applyEdits(before, [
      { op: 'update', name: 'advertising_effect', value: 0.02 },
      { op: 'update', name: 'no_such_thing', value: 1 },
    ])).toThrow(/Operation 2 \(update "no_such_thing"\).*Nothing was changed/s);
    expect(before.constants.find(c => c.id === 'advertising_effect').value).toBe(walk.constants.find(c => c.id === 'advertising_effect').value);
  });

  test('a delete used by an equation is refused unless forced; forced, it cascades', () => {
    const m = withExtras();
    expect(() => applyEdits(m, [{ op: 'delete', name: 'customers' }])).toThrow(/used in the equations of adoption/);
    const { model } = applyEdits(m, [{ op: 'delete', name: 'customers', force: true }]);
    expect(model.stocks.some(s => s.id === 'customers')).toBe(false);
    expect(model.backingLinks.some(bl => bl.targetId === 'customers')).toBe(false);
    expect(model.graph.nodes.customers).toBeUndefined();
    expect(model.flows.find(f => f.id === 'adoption').destStockId).toBeNull();
  });

  test('names must be unique, and a flow’s ends must be stocks', () => {
    expect(() => applyEdits(withExtras(), [{ op: 'add_constant', name: 'market_size', value: 1 }])).toThrow(/already the name/);
    expect(() => applyEdits(withExtras(), [{ op: 'add_flow', name: 'leak', equation: '1', from: 'advertising_effect' }])).toThrow(/no stock called/);
  });

  test('links, evidence with data, and run settings', () => {
    const { model } = applyEdits(withExtras(), [
      { op: 'add_link', from: 'customers', to: 'adoption', polarity: '+' },
      { op: 'add_evidence', description: 'Monthly survey', dataPoints: [{ time: 1, value: 100 }], attachTo: 'customers' },
      { op: 'set_run', stopTime: 48 },
    ]);
    expect(model.causalLinks.some(l => l.fromId === 'customers' && l.toId === 'adoption')).toBe(true);
    const ev = model.evidence.at(-1);
    expect(ev.type).toBe('data');
    expect(ev.dataPoints).toEqual([{ time: 1, value: 100 }]);
    expect(model.experimentDefaults.stopTime).toBe(48);
    expect(() => applyEdits(model, [{ op: 'remove_link', from: 'customers', to: 'market_size' }])).toThrow(EditError);
  });

  test('an unknown op lists the ones there are', () => {
    expect(() => applyEdits(withExtras(), [{ op: 'explode' }])).toThrow(new RegExp(EDIT_OPERATIONS.join(', ')));
  });

  test('provenance hints: basis on an op is validated and returned per changed item', () => {
    const before = withExtras();
    const { model, provenance } = applyEdits(before, [
      { op: 'add_constant', name: 'churn_rate', value: 0.01, basis: 'stated' },
      { op: 'add_link', from: 'customers', to: 'market_size', polarity: '+', basis: 'inferred' },
      { op: 'update', name: 'advertising_effect', value: 0.02 },
    ]);
    const churn = model.constants.find(c => c.name === 'churn_rate');
    const link = model.causalLinks.find(l => l.fromId === findId('customers') && l.toId === findId('market_size'));
    expect(provenance.elements[churn.id]).toBe('stated');
    expect(provenance.elements[findId('advertising_effect')]).toBe('unknown');
    expect(provenance.causalLinks[link.id]).toBe('inferred');
    expect(() => applyEdits(before, [{ op: 'add_constant', name: 'bad_basis', value: 1, basis: 'guessed' }])).toThrow(/basis must be one of/);
    expect(before.constants.some(c => c.name === 'bad_basis')).toBe(false);
  });
});

describe('whatWouldBeLost', () => {
  test('names the evidence, tests, layout and notes a rewrite dropped', () => {
    const before = withExtras();
    const { evidence: _e, backingLinks: _b, graph: _g, tests: _t, notes: _n, ...stripped } = before;
    const lost = whatWouldBeLost(before, stripped);
    expect(lost.join(' | ')).toMatch(/evidence records/);
    expect(lost.join(' | ')).toMatch(/model tests/);
    expect(lost.join(' | ')).toMatch(/canvas layout/);
    expect(lost.join(' | ')).toMatch(/Overview notes/);
  });
});

describe('editModel and save, on files', () => {
  let folder;
  beforeEach(async () => { folder = await mkdtemp(path.join(os.tmpdir(), 'loop-mcp-edit-')); });
  afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

  test('edits a file in place, keeps the previous version as .bak, and keeps the layout', async () => {
    await writeFile(path.join(folder, 'walk.json'), JSON.stringify(withExtras()));
    const out = await editModel({ file: 'walk', operations: [{ op: 'update', name: 'advertising_effect', value: 0.03 }] }, folder);
    expect(out).toMatch(/previous version is kept as walk\.json\.bak/);
    const after = JSON.parse(await readFile(path.join(folder, 'walk.json'), 'utf8'));
    expect(after.constants.find(c => c.id === 'advertising_effect').value).toBe(0.03);
    expect(after.graph.nodes.customers).toEqual({ x: 10, y: 20 });
    expect((await readdir(folder)).sort()).toEqual(['walk.json', 'walk.json.bak']);
  });

  test('saveAs leaves the original untouched', async () => {
    await writeFile(path.join(folder, 'walk.json'), JSON.stringify(withExtras()));
    const original = await readFile(path.join(folder, 'walk.json'), 'utf8');
    await editModel({ file: 'walk', saveAs: 'Walk v2', operations: [{ op: 'set_run', stopTime: 60 }] }, folder);
    expect(await readFile(path.join(folder, 'walk.json'), 'utf8')).toBe(original);
    expect(JSON.parse(await readFile(path.join(folder, 'Walk v2.json'), 'utf8')).experimentDefaults.stopTime).toBe(60);
  });

  test('an edit that would add an error is refused, and the file is unchanged', async () => {
    await writeFile(path.join(folder, 'walk.json'), JSON.stringify(withExtras()));
    const original = await readFile(path.join(folder, 'walk.json'), 'utf8');
    const out = await editModel({ file: 'walk', operations: [{ op: 'update', name: 'adoption', equation: 'nope * 2' }] }, folder);
    expect(out).toMatch(/Not saved — these edits would introduce 1 error/);
    expect(await readFile(path.join(folder, 'walk.json'), 'utf8')).toBe(original);
  });

  test('a bad operation is a readable tool error', async () => {
    await expect(editModel({ model: withExtras(), operations: [{ op: 'update', name: 'zzz', value: 1 }] }, folder)).rejects.toThrow(ToolError);
  });

  test('save refuses an overwrite that would lose evidence and layout, unless allowLoss', async () => {
    const full = withExtras();
    await save({ name: 'Walk', model: full }, folder);
    const { evidence: _e, backingLinks: _b, graph: _g, ...stripped } = full;
    const refused = await save({ name: 'Walk', model: stripped, overwrite: true }, folder);
    expect(refused).toMatch(/Not saved — this would overwrite "Walk\.json" and lose/);
    expect(JSON.parse(await readFile(path.join(folder, 'Walk.json'), 'utf8')).evidence).toHaveLength(full.evidence.length);
    const forced = await save({ name: 'Walk', model: stripped, overwrite: true, allowLoss: true }, folder);
    expect(forced).toMatch(/^Saved/);
    // The version that was replaced is kept, so the overwrite can be undone.
    expect(forced).toMatch(/previous version is kept as Walk\.json\.bak/);
    expect(JSON.parse(await readFile(path.join(folder, 'Walk.json.bak'), 'utf8')).evidence).toHaveLength(full.evidence.length);
  });

  test('a first save, or a save as a copy, makes no .bak', async () => {
    await save({ name: 'Fresh', model: withExtras() }, folder);
    await save({ name: 'Fresh', model: withExtras() }, folder);
    expect((await readdir(folder)).filter(f => f.endsWith('.bak'))).toEqual([]);
  });

  test('saving a copy of a model already in the folder says what the copy is missing', async () => {
    await writeFile(path.join(folder, 'walk.json'), JSON.stringify(withExtras()));
    const { evidence: _e, backingLinks: _b, ...stripped } = withExtras();
    const out = await save({ name: walk.name, model: stripped }, folder);
    expect(out).toMatch(/compared with the existing "walk\.json", this copy is missing .*evidence records/);
  });

  test('a file edit stamps only the added/changed items as unreviewed MCP provenance', async () => {
    await writeFile(path.join(folder, 'walk.json'), JSON.stringify(withExtras()));
    await editModel({ file: 'walk', operations: [
      { op: 'add_constant', name: 'churn_rate', value: 0.01, basis: 'stated' },
      { op: 'update', name: 'advertising_effect', value: 0.03 },
    ] }, folder);
    const after = JSON.parse(await readFile(path.join(folder, 'walk.json'), 'utf8'));
    const churn = after.constants.find(c => c.name === 'churn_rate');
    expect(after.provenance.elements[churn.id]).toEqual({ feature: 'mcp', basis: 'stated', review: 'unreviewed' });
    expect(after.provenance.elements[findId('advertising_effect')]).toEqual({ feature: 'mcp', basis: 'unknown', review: 'unreviewed' });
    // Untouched elements stay untagged.
    expect(after.provenance.elements[findId('customers')]).toBeUndefined();
  });

  test('save stamps a new AI-written model as unreviewed MCP provenance and lifts inline basis', async () => {
    const model = clone(walk);
    const firstStock = model.stocks[0];
    model.stocks = [{ ...firstStock, basis: 'stated' }, ...model.stocks.slice(1)];
    const out = await save({ name: 'Bass AI', model }, folder);
    expect(out).toMatch(/^Saved/);
    const saved = JSON.parse(await readFile(path.join(folder, 'Bass AI.json'), 'utf8'));
    expect(saved.stocks[0]).not.toHaveProperty('basis');
    expect(saved.provenance.elements[firstStock.id]).toEqual({ feature: 'mcp', basis: 'stated', review: 'unreviewed' });
    expect(Object.values(saved.provenance.elements).every(e => e.feature === 'mcp' && e.review === 'unreviewed')).toBe(true);
    expect(Object.keys(saved.provenance.elements).length).toBeGreaterThan(0);
  });
});

describe('rename_element', () => {
  test('renames a subscript element everywhere in the model', () => {
    const m = {
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      stocks: [], flows: [], tableFunctions: [],
      auxiliaries: [{ id: 'a', name: 'West rate', equation: 'rate[West]' }],
      constants: [{ id: 'rate', name: 'rate', subscripts: ['r'], value: { East: 1, West: 2 } }],
    };
    const { model, log } = applyEdits(m, [{ op: 'rename_element', range: 'Region', from: 'West', to: 'North' }]);
    expect(model.constants[0].value).toEqual({ East: 1, North: 2 });
    expect(model.auxiliaries[0].equation).toBe('rate[North]');
    expect(log[0]).toMatch(/Renamed element West of Region to North/);
    expect(() => applyEdits(m, [{ op: 'rename_element', range: 'Region', from: 'West', to: 'East' }])).toThrow(/already an element/);
  });

  test('adds an element with values copied from an existing one', () => {
    const m = {
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      stocks: [], flows: [], tableFunctions: [], auxiliaries: [],
      constants: [{ id: 'rate', name: 'rate', subscripts: ['r'], value: { East: 1, West: 2 } }],
    };
    const { model, log } = applyEdits(m, [{ op: 'add_element', range: 'Region', element: 'North', copyFrom: 'East' }]);
    expect(model.subscriptRanges[0].elements).toEqual(['East', 'West', 'North']);
    expect(model.constants[0].value).toEqual({ East: 1, West: 2, North: 1 });
    expect(log[0]).toMatch(/filled 1 value\(s\) from East/);
  });

  test('refuses to add an element without deciding what its constants are', () => {
    const m = {
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      stocks: [], flows: [], tableFunctions: [], auxiliaries: [],
      constants: [{ id: 'rate', name: 'rate', subscripts: ['r'], value: { East: 1, West: 2 } }],
    };
    expect(() => applyEdits(m, [{ op: 'add_element', range: 'Region', element: 'North' }]))
      .toThrow(/needs a value for rate.*copyFrom.*fill: "zero"/);
  });

  test('starts the new element at zero only when asked to', () => {
    const m = {
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      stocks: [], flows: [], tableFunctions: [], auxiliaries: [],
      constants: [{ id: 'rate', name: 'rate', subscripts: ['r'], value: { East: 1, West: 2 } }],
    };
    const { model } = applyEdits(m, [{ op: 'add_element', range: 'Region', element: 'North', fill: 'zero' }]);
    expect(model.constants[0].value.North).toBe(0);
  });

  test('removes an element with its values and says which equations still use it', () => {
    const m = {
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      stocks: [], flows: [], tableFunctions: [],
      auxiliaries: [{ id: 'a', name: 'West rate', equation: 'rate[West]' }],
      constants: [{ id: 'rate', name: 'rate', subscripts: ['r'], value: { East: 1, West: 2 } }],
    };
    const { model, log } = applyEdits(m, [{ op: 'remove_element', range: 'Region', element: 'West' }]);
    expect(model.subscriptRanges[0].elements).toEqual(['East']);
    expect(model.constants[0].value).toEqual({ East: 1 });
    expect(log[0]).toMatch(/Removed West from Region.*West rate/);
  });

  // The Run settings' named output sections (engine/outputGroups.js). The
  // assistant sets the whole list at once, and the flat outputVariables list is
  // derived, exactly as the app's own editor does — so the MCP can't leave the
  // two disagreeing about what the report shows.
  test('sets the output sections, and derives the flat output list from them', () => {
    const m = {
      stocks: [{ id: 's1', name: 'Cash' }, { id: 's2', name: 'Debt' }],
      flows: [], auxiliaries: [{ id: 'a1', name: 'Margin' }], constants: [],
      experimentDefaults: { outputVariables: [] },
    };
    const { model, log } = applyEdits(m, [{ op: 'set_output_sections', sections: [
      { name: 'Cash & funding', variables: ['Debt', 'Cash'] },
      { name: 'Margin', variables: ['Margin'] },
    ] }]);
    expect(model.outputGroups).toEqual([
      { id: 'grp_1', name: 'Cash & funding', variableIds: ['s2', 's1'] },
      { id: 'grp_2', name: 'Margin', variableIds: ['a1'] },
    ]);
    expect(model.experimentDefaults.outputVariables).toEqual(['s2', 's1', 'a1']);
    expect(log[0]).toMatch(/2 output sections \(3 variables\)/);
  });

  test('refuses a variable in two sections — the order is the point', () => {
    const m = { stocks: [{ id: 's1', name: 'Cash' }], flows: [], auxiliaries: [], constants: [] };
    expect(() => applyEdits(m, [{ op: 'set_output_sections', sections: [
      { name: 'One', variables: ['Cash'] }, { name: 'Two', variables: ['Cash'] },
    ] }])).toThrow(/in two sections/);
  });

  test('refuses a constant as an output, and a section with no name', () => {
    const m = { stocks: [], flows: [], auxiliaries: [], constants: [{ id: 'c1', name: 'Rate', value: 1 }] };
    expect(() => applyEdits(m, [{ op: 'set_output_sections', sections: [{ name: 'One', variables: ['Rate'] }] }]))
      .toThrow(/no stock or flow or auxiliary/);
    expect(() => applyEdits(m, [{ op: 'set_output_sections', sections: [{ variables: [] }] }]))
      .toThrow(/needs a "name"/);
  });

  test('a run\'s JSON carries the sections, by sub-model when nobody has arranged them', () => {
    const m = {
      name: 'M',
      stocks: [{ id: 's1', name: 'Cash' }], flows: [], auxiliaries: [], constants: [],
      experimentDefaults: { timeUnit: 'years', outputVariables: ['s1'] },
      outputGroups: [{ id: 'g1', name: 'Cash & funding', variableIds: ['s1'] }],
    };
    const r = { timeAxis: [0, 1], timeSeries: { s1: [1, 2] }, warnings: [] };
    expect(runData(m, r).outputSections).toEqual([{ name: 'Cash & funding', variables: ['Cash'] }]);
    expect(runData({ ...m, outputGroups: [] }, r).outputSectionsFollow).toBe('sub-models');
    expect(runData({ ...m, outputGroups: undefined }, r).outputSections).toEqual([{ name: 'Outputs', variables: ['Cash'] }]);
  });
});

describe('evidence and assumption names', () => {
  const m = () => ({
    stocks: [{ id: 's', name: 'Stock' }], flows: [], auxiliaries: [], constants: [], tableFunctions: [],
    evidence: [], assumptions: [], backingLinks: [],
  });

  test('add_evidence stores a name and reports it in the log', () => {
    const { model, log } = applyEdits(m(), [{ op: 'add_evidence', name: 'Annual survey', description: 'Survey data', attachTo: ['Stock'] }]);
    expect(model.evidence[0].name).toBe('Annual survey');
    expect(log[0]).toMatch(/"Annual survey"/);
  });

  test('add_assumption stores a name and reports it in the log', () => {
    const { model, log } = applyEdits(m(), [{ op: 'add_assumption', name: 'Stable churn', text: 'Churn is stable', attachTo: ['Stock'] }]);
    expect(model.assumptions[0].name).toBe('Stable churn');
    expect(log[0]).toMatch(/"Stable churn"/);
  });

  test('add_assumption without a name derives a readable one from the text', () => {
    const { model, log } = applyEdits(m(), [{ op: 'add_assumption', text: 'Population of 100,000 assumed' }]);
    expect(model.assumptions[0].name).toBe('Population of 100,000');
    expect(model.assumptions[0].name).not.toMatch(/^as_/);
    expect(log[0]).toMatch(/"Population of 100,000"/);
  });

  test('add_evidence without a name derives a readable one from the description', () => {
    const { model, log } = applyEdits(m(), [{ op: 'add_evidence', description: 'Census migration counts' }]);
    expect(model.evidence[0].name).toBe('Census migration counts');
    expect(log[0]).toMatch(/"Census migration counts"/);
  });

  test('attach reports the record name in the log', () => {
    const first = applyEdits(m(), [{ op: 'add_evidence', name: 'Annual survey', description: 'Survey data' }]);
    const recordId = first.model.evidence[0].id;
    const { model, log } = applyEdits(first.model, [{ op: 'attach', record: recordId, to: ['Stock'] }]);
    expect(model.backingLinks).toHaveLength(1);
    expect(log[0]).toMatch(/"Annual survey"/);
  });
});

describe('evidence attached to one element', () => {
  const m = () => ({
    subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
    stocks: [{ id: 'c', name: 'Customers', subscripts: ['r'] }],
    flows: [], auxiliaries: [], constants: [], tableFunctions: [],
    evidence: [], assumptions: [], backingLinks: [],
  });

  test('add_evidence can back one element by name', () => {
    const { model, log } = applyEdits(m(), [{
      op: 'add_evidence', description: 'East sales', type: 'data',
      dataPoints: [{ time: 0, value: 10 }, { time: 1, value: 20 }],
      attachTo: ['Customers[East]'],
    }]);
    expect(model.backingLinks).toHaveLength(1);
    expect(model.backingLinks[0]).toMatchObject({ targetId: 'c', targetType: 'stock', element: 'East' });
    expect(log[0]).toMatch(/Customers\[East\]/);
  });

  test('an unknown element is refused with the real elements', () => {
    expect(() => applyEdits(m(), [{ op: 'add_evidence', description: 'x', attachTo: ['Customers[North]'] }]))
      .toThrow(/not an element|East, West/);
  });
});

describe('evidence backed by an aggregate', () => {
  test('add_evidence can attach a whole-variable series as the sum', () => {
    const m = {
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['East', 'West'] }],
      stocks: [{ id: 'c', name: 'Customers', subscripts: ['r'] }],
      flows: [], auxiliaries: [], constants: [], tableFunctions: [],
      evidence: [], assumptions: [], backingLinks: [],
    };
    const { model } = applyEdits(m, [{
      op: 'add_evidence', description: 'Total customers', type: 'data',
      dataPoints: [{ time: 0, value: 10 }, { time: 1, value: 20 }],
      attachTo: ['Customers'], aggregate: 'sum',
    }]);
    expect(model.backingLinks[0]).toMatchObject({ targetId: 'c', aggregate: 'sum' });
    expect(model.backingLinks[0].element).toBeUndefined();
  });
});

  test('set_run sets and clears the stop rule, and refuses a bad one', () => {
    const before = withExtras();
    const { model, log } = applyEdits(before, [{ op: 'set_run', stopWhen: { variableId: 'customers', operator: '>=', threshold: 1000 } }]);
    expect(model.experimentDefaults.stopWhen).toEqual({ variableId: 'customers', operator: '>=', threshold: 1000 });
    expect(log.join('\n')).toMatch(/stopWhen = customers >= 1000/);
    const { model: cleared } = applyEdits(model, [{ op: 'set_run', stopWhen: null }]);
    expect(cleared.experimentDefaults).not.toHaveProperty('stopWhen');
    expect(() => applyEdits(before, [{ op: 'set_run', stopWhen: { variableId: 'nope', threshold: 1 } }])).toThrow(/no .* called "nope"/i);
    expect(() => applyEdits(before, [{ op: 'set_run', stopWhen: { variableId: 'customers', operator: '><', threshold: 1 } }])).toThrow(/operator/);
    expect(() => applyEdits(before, [{ op: 'set_run', stopWhen: { variableId: 'customers', threshold: 'x' } }])).toThrow(/threshold/);
  });

  test('a rewrite that drops the stop rule is reported as lost', () => {
    const before = { ...withExtras(), experimentDefaults: { ...withExtras().experimentDefaults, stopWhen: { variableId: 'customers', operator: '>=', threshold: 100 } } };
    const after = { ...before, experimentDefaults: { ...before.experimentDefaults } };
    delete after.experimentDefaults.stopWhen;
    expect(whatWouldBeLost(before, after)).toContain("the run's stop rule");
  });

describe('goals, tests and reference modes without a whole-model save', () => {
  test('add_goal, add_test and add_reference_mode add records and keep the rest', () => {
    const before = withExtras();
    const { model, log } = applyEdits(before, [
      { op: 'add_goal', variable: 'customers', operator: '>=', target: 40000, label: 'Reach 40k' },
      { op: 'add_goal', variable: 'customers', metric: 'never', operator: '<', target: 0 },
      { op: 'add_test', variable: 'customers', expected: 48000, tolerance: 10 },
      { op: 'add_reference_mode', variable: 'customers', description: 'Slow start, takeoff, saturation', sketchData: [{ time: 0, value: 100 }, { time: 10, value: 40000 }] },
    ]);
    const cid = findId('customers');
    expect(model.goals).toContainEqual(expect.objectContaining({ label: 'Reach 40k', variableId: cid, metric: 'stock final value', operator: '>=', target: 40000 }));
    expect(model.goals).toHaveLength((before.goals || []).length + 2);
    expect(model.tests).toHaveLength(before.tests.length + 1);
    expect(model.tests.at(-1)).toMatchObject({ kind: 'recorded', variableId: cid, metric: 'final', expected: 48000, tolerance: 10, toleranceMode: 'percent' });
    expect(model.referenceModes.at(-1)).toMatchObject({ variableId: cid, description: 'Slow start, takeoff, saturation' });
    expect(model.referenceModes.at(-1).sketchData).toHaveLength(2);
    expect(model.notes).toBe(before.notes);
    expect(log).toHaveLength(4);
    expect(EDIT_OPERATIONS).toEqual(expect.arrayContaining(['add_goal', 'add_test', 'add_reference_mode']));
  });

  test('bad input is refused and nothing is changed', () => {
    const before = withExtras();
    expect(() => applyEdits(before, [{ op: 'add_goal', variable: 'nope', target: 1 }])).toThrow(/no .* called "nope"/);
    expect(() => applyEdits(before, [{ op: 'add_goal', variable: 'customers', metric: 'bogus', target: 1 }])).toThrow(/metric must be/);
    expect(() => applyEdits(before, [{ op: 'add_test', variable: 'customers', metric: 'at', expected: 1 }])).toThrow(/needs `time`/);
    expect(() => applyEdits(before, [{ op: 'add_reference_mode', variable: 'customers' }])).toThrow(/needs a `description`/);
  });
});
