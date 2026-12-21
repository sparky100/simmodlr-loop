import { describe, test, expect } from 'vitest';
import { makeModel, makeStock, makeFlow, makeAuxiliary, makeConstant } from '../helpers/builders.js';
import { importDefinitionsCsv } from '../../src/ui/editors/definitionsCsvImport.js';
import { buildDefinitionsCsv } from '../../src/reports/csvExport.js';

function baseModel() {
  return makeModel({
    stocks: [makeStock({ id: 's1', name: 'reservoir', initialEquation: '100', units: 'liters', description: 'Tank level' })],
    flows: [makeFlow({ id: 'f1', name: 'outflow', equation: 'reservoir * rate', sourceStockId: 's1' })],
    auxiliaries: [makeAuxiliary({ id: 'a1', name: 'rate', equation: '0.1', units: '', description: '' })],
    constants: [makeConstant({ id: 'c1', name: 'kappa', value: 5, units: '', min: null, max: null })],
    backingLinks: [],
  });
}

const HEADER = 'Name,Type,Formula / Initial,Inflows,Outflows,Influences (Outputs),Dependents (Inputs),Units,Description,Min,Max';

describe('importDefinitionsCsv', () => {
  test('empty text is a no-op, returns the same model reference', () => {
    const model = baseModel();
    const result = importDefinitionsCsv(model, '');
    expect(result.model).toBe(model);
    expect(result.created).toEqual([]);
    expect(result.updated).toEqual([]);
  });

  test('a header row without a Name column reports an error and changes nothing', () => {
    const model = baseModel();
    const result = importDefinitionsCsv(model, 'Foo,Bar\n1,2');
    expect(result.error).toMatch(/Name/);
    expect(result.model).toBe(model);
  });

  test('creates a new variable of the given type', () => {
    const model = baseModel();
    const csv = `${HEADER}\nSignal,Auxiliary,rate * 2,,,,,,,,`;
    const result = importDefinitionsCsv(model, csv);
    expect(result.created).toEqual(['Signal']);
    expect(result.updated).toEqual([]);
    expect(result.skipped).toEqual([]);
    const created = result.model.auxiliaries.find(a => a.name === 'Signal');
    expect(created).toBeTruthy();
    expect(created.equation).toBe('rate * 2');
  });

  test('a new row with an unrecognized Type is skipped with a reason, model unchanged', () => {
    const model = baseModel();
    const csv = `${HEADER}\nWidget,Nonsense,1,,,,,,,,`;
    const result = importDefinitionsCsv(model, csv);
    expect(result.created).toEqual([]);
    expect(result.skipped).toEqual([{ row: 2, reason: 'Unrecognized or missing Type for new variable "Widget".' }]);
    expect(result.model).toBe(model);
  });

  test('updates Formula, Units, Description, Min, Max on an existing variable matched by name', () => {
    const model = baseModel();
    const csv = `${HEADER}\nkappa,Constant,999,,,,,widgets,Updated notes,10,50`;
    const result = importDefinitionsCsv(model, csv);
    expect(result.updated).toEqual(['kappa']);
    const c = result.model.constants.find(x => x.id === 'c1');
    expect(c.value).toBe(999);
    expect(c.units).toBe('widgets');
    expect(c.description).toBe('Updated notes');
    expect(c.min).toBe(10);
    expect(c.max).toBe(50);
    expect(c.name).toBe('kappa'); // never renamed
  });

  test('a Type mismatch against an existing same-named variable is skipped, not applied', () => {
    const model = baseModel();
    const csv = `${HEADER}\nkappa,Flow,1,,,,,,,,`; // kappa exists as a constant, not a flow
    const result = importDefinitionsCsv(model, csv);
    expect(result.updated).toEqual([]);
    expect(result.skipped).toEqual([{ row: 2, reason: '"kappa" already exists as a different type (Constant).' }]);
    expect(result.model.constants.find(x => x.id === 'c1').value).toBe(5); // untouched
  });

  test('a column missing from the header leaves that field untouched on update', () => {
    const model = baseModel();
    // No Description or Units column at all this time.
    const csv = 'Name,Type,Formula / Initial,Min,Max\nkappa,Constant,7,,';
    const result = importDefinitionsCsv(model, csv);
    const c = result.model.constants.find(x => x.id === 'c1');
    expect(c.value).toBe(7);
    expect(c.units).toBe(''); // unchanged from baseModel, not blanked
  });

  test('a blank cell in a present column IS applied (explicit clear)', () => {
    const model = baseModel();
    const csv = `${HEADER}\nreservoir,Stock,100,,,,,,,,`; // Description column present, blank
    const result = importDefinitionsCsv(model, csv);
    const s = result.model.stocks.find(x => x.id === 's1');
    expect(s.description).toBe(''); // cleared, not left as 'Tank level'
  });

  test('a non-numeric Formula for an existing constant is ignored, other fields still apply', () => {
    const model = baseModel();
    const csv = `${HEADER}\nkappa,Constant,not a number,,,,,units-here,,,`;
    const result = importDefinitionsCsv(model, csv);
    const c = result.model.constants.find(x => x.id === 'c1');
    expect(c.value).toBe(5); // untouched
    expect(c.units).toBe('units-here'); // still applied
  });

  test('two new rows sharing the same name: the second becomes an update of the first, not a duplicate', () => {
    const model = baseModel();
    const csv = `${HEADER}\nSignal,Auxiliary,1,,,,,,,,\nSignal,Auxiliary,2,,,,,,,,`;
    const result = importDefinitionsCsv(model, csv);
    expect(result.created).toEqual(['Signal']);
    expect(result.updated).toEqual(['Signal']);
    expect(result.model.auxiliaries.filter(a => a.name === 'Signal')).toHaveLength(1);
    expect(result.model.auxiliaries.find(a => a.name === 'Signal').equation).toBe('2');
  });

  test('blank name rows are skipped with a reason', () => {
    const model = baseModel();
    const csv = `${HEADER}\n,Stock,1,,,,,,,,`;
    const result = importDefinitionsCsv(model, csv);
    expect(result.skipped).toEqual([{ row: 2, reason: 'Blank name.' }]);
  });

  test('round-trips its own export: re-importing buildDefinitionsCsv output is a clean no-op update', () => {
    const model = baseModel();
    const rows = [
      { name: 'reservoir', typeLabel: 'Stock', formulaText: '100', inflows: [], outflows: ['outflow'], influences: ['outflow'], dependents: [], units: 'liters', description: 'Tank level', min: undefined, max: undefined },
    ];
    const csv = buildDefinitionsCsv(rows);
    const result = importDefinitionsCsv(model, csv);
    expect(result.updated).toEqual(['reservoir']);
    expect(result.skipped).toEqual([]);
    expect(result.model.stocks.find(s => s.id === 's1').initialEquation).toBe('100');
  });
});

// Regression coverage for the 2A terminology revert (nodeLabels.js:
// Stock/Auxiliary/Constant, previously Amount/Calculation/Fixed value): a
// CSV exported before that change still has to import cleanly. New exports
// only ever write the canonical labels (see the round-trip test above) —
// these synonyms exist purely to read old files.
describe('importDefinitionsCsv — legacy Type-label synonyms (pre-terminology-revert exports)', () => {
  test('"Amount" is accepted as a synonym for Stock', () => {
    const model = baseModel();
    const csv = `${HEADER}\nPopulation,Amount,50,,,,,,,,`;
    const result = importDefinitionsCsv(model, csv);
    expect(result.created).toEqual(['Population']);
    expect(result.model.stocks.find(s => s.name === 'Population').initialEquation).toBe('50');
  });

  test('"Calculation" is accepted as a synonym for Auxiliary', () => {
    const model = baseModel();
    const csv = `${HEADER}\nSignal,Calculation,rate * 2,,,,,,,,`;
    const result = importDefinitionsCsv(model, csv);
    expect(result.created).toEqual(['Signal']);
    expect(result.model.auxiliaries.find(a => a.name === 'Signal').equation).toBe('rate * 2');
  });

  test('"Fixed value" is accepted as a synonym for Constant', () => {
    const model = baseModel();
    const csv = `${HEADER}\nkappa,Fixed value,999,,,,,,,,`;
    const result = importDefinitionsCsv(model, csv);
    expect(result.updated).toEqual(['kappa']);
    expect(result.model.constants.find(c => c.name === 'kappa').value).toBe(999);
  });

  test('a whole legacy-format file (Amount/Calculation/Fixed value throughout) imports exactly like its canonical-label equivalent', () => {
    const legacy = `${HEADER}\nreservoir,Amount,100,,,,,liters,Tank level,,\nrate,Calculation,0.1,,,,,,,,\nkappa,Fixed value,5,,,,,,,,`;
    const canonical = `${HEADER}\nreservoir,Stock,100,,,,,liters,Tank level,,\nrate,Auxiliary,0.1,,,,,,,,\nkappa,Constant,5,,,,,,,,`;
    const resultLegacy = importDefinitionsCsv(baseModel(), legacy);
    const resultCanonical = importDefinitionsCsv(baseModel(), canonical);
    expect(resultLegacy.created).toEqual(resultCanonical.created);
    expect(resultLegacy.updated).toEqual(resultCanonical.updated);
    expect(resultLegacy.skipped).toEqual(resultCanonical.skipped);
  });
});
