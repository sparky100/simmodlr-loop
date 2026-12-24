import { describe, test, expect, beforeEach } from 'vitest';
import {
  cachedValidationErrors, cachedTopologicalSort, validationKey, orderKey,
  clearModelCache, modelCacheSize,
} from '../../src/engine/modelCache.js';
import { validateModel } from '../../src/engine/validator.js';
import { topologicalSort } from '../../src/engine/integrator.js';
import { buildModel } from '../../src/engine/index.js';
import { runBatch } from '../../src/engine/batchRun.js';
import { applyOverrides } from '../../src/engine/applyOverrides.js';
import { referenceModels } from '../../src/data/referenceModels.js';

// Phase 5a: the model-only work a run repeats — the blocking validation
// and the dependency order — is cached per model STRUCTURE, so every
// variant of a batch (which changes values, not structure) shares it.
beforeEach(() => clearModelCache());

const clone = m => JSON.parse(JSON.stringify(m));
const broken = {
  ...clone(referenceModels[0]),
  flows: [{ id: 'f1', name: 'Bad', units: 'people/day', equation: 'Nonexistent * 2' }],
};

describe('the errors-only validation', () => {
  test('gives exactly the errors the full validation gives', () => {
    for (const m of [...referenceModels, broken]) {
      expect(validateModel(m, { errorsOnly: true }).errors, m.name).toEqual(validateModel(m).errors);
    }
  });

  test('skips the warnings pass', () => {
    const m = clone(referenceModels[0]);
    m.stocks[0].units = '';
    expect(validateModel(m).warnings.length).toBeGreaterThan(0);
    expect(validateModel(m, { errorsOnly: true }).warnings).toEqual([]);
  });
});

describe('cachedValidationErrors', () => {
  test('matches validateModel, for valid and broken models', () => {
    for (const m of [...referenceModels, broken]) {
      expect([...cachedValidationErrors(m)], m.name).toEqual(validateModel(m).errors);
    }
  });

  test('a variant that only changes a constant’s value is a cache hit', () => {
    const base = clone(referenceModels[0]);
    const c = base.constants[0];
    const variant = applyOverrides(clone(base), { [c.id]: Number(c.value) * 2 }).model;
    expect(validationKey(variant)).toBe(validationKey(base));
    expect(cachedValidationErrors(variant)).toBe(cachedValidationErrors(base));
  });

  test('a structural change is not', () => {
    const base = clone(referenceModels[0]);
    const edited = clone(base);
    edited.auxiliaries = [...(edited.auxiliaries || []), { id: 'x', name: 'Extra', equation: '1' }];
    expect(validationKey(edited)).not.toBe(validationKey(base));
    // A change that introduces an error is seen — the cache does not hide it.
    const wrecked = clone(base);
    wrecked.flows[0].equation = 'Nonexistent';
    expect(cachedValidationErrors(base)).toEqual([]);
    expect(cachedValidationErrors(wrecked).length).toBeGreaterThan(0);
  });

  test('layout, notes and tests are not in the key', () => {
    const base = clone(referenceModels[0]);
    expect(validationKey({ ...base, graph: { nodes: { a: {} } }, notes: 'x', tests: [{ id: 't' }] })).toBe(validationKey(base));
  });

  test('importing a data series clears a "not a data series" error in the same worker', () => {
    const needsSeries = { ...clone(referenceModels[0]), evidence: [] };
    needsSeries.auxiliaries = [...needsSeries.auxiliaries, { id: 'aux_data', name: 'observed', units: 'people', equation: 'DATA(sales)' }];
    expect(cachedValidationErrors(needsSeries).some(e => /'sales' is not a data series/.test(e))).toBe(true);
    const imported = clone(needsSeries);
    imported.evidence = [{ id: 'e1', type: 'data', name: 'Sales', seriesName: 'sales', dataPoints: [{ time: 0, value: 1 }, { time: 5, value: 6 }] }];
    expect(cachedValidationErrors(imported).some(e => /'sales' is not a data series/.test(e))).toBe(false);
    // and it goes the other way when the points are removed again
    const emptied = clone(imported);
    emptied.evidence[0].dataPoints = [];
    expect(cachedValidationErrors(emptied).some(e => /'sales' is not a data series/.test(e))).toBe(true);
  });

  test('evidence that defines no series, and the points themselves, are not in the key', () => {
    const a = { ...clone(referenceModels[0]), evidence: [{ id: 'e1', seriesName: 'sales', dataPoints: [{ time: 0, value: 1 }] }, { id: 'e2', name: 'A note', description: 'one' }] };
    const b = clone(a);
    b.evidence[0].dataPoints.push({ time: 1, value: 2 });
    b.evidence[1].description = 'two';
    expect(validationKey(a)).toBe(validationKey(b));
  });

  test('the shared result cannot be changed by a caller', () => {
    expect(Object.isFrozen(cachedValidationErrors(broken))).toBe(true);
  });

  test('a batch of variants validates once', () => {
    const base = clone(referenceModels[0]);
    const c = base.constants[0];
    const runs = [1, 2, 3, 4].map(k => ({
      label: `v${k}`, config: base.experimentDefaults,
      modelJson: applyOverrides(clone(base), { [c.id]: Number(c.value) * k }).model,
    }));
    const results = runBatch(runs);
    expect(results.every(r => r.result)).toBe(true);
    // One entry: four variants, one structure.
    expect(modelCacheSize().errors).toBe(1);
  });
});

describe('cachedTopologicalSort', () => {
  test('gives the same order topologicalSort does', () => {
    for (const m of referenceModels) {
      const args = [m.auxiliaries || [], m.flows || [], m.constants || [], m.stocks || [], m.tableFunctions || []];
      expect([...cachedTopologicalSort(...args)], m.name).toEqual(topologicalSort(...args));
    }
  });

  test('constant values are not in the key; equations are', () => {
    const m = clone(referenceModels[0]);
    const k = () => orderKey(m.auxiliaries, m.flows, m.constants, m.stocks, m.tableFunctions);
    const before = k();
    m.constants[0].value = 999;
    expect(k()).toBe(before);
    m.flows[0].equation = `${m.flows[0].equation} * 1`;
    expect(k()).not.toBe(before);
  });

  test('a cycle throws every time, with the same message, and is not cached', () => {
    const aux = [
      { id: 'a', name: 'A', equation: 'B' },
      { id: 'b', name: 'B', equation: 'A' },
    ];
    const first = (() => { try { cachedTopologicalSort(aux, [], [], [], []); } catch (e) { return e.message; } })();
    expect(first).toMatch(/Circular dependency/);
    expect(() => cachedTopologicalSort(aux, [], [], [], [])).toThrow(first);
    expect(modelCacheSize().order).toBe(0);
  });
});

describe('buildModel', () => {
  test('a model that cannot run still says why', () => {
    expect(() => buildModel(broken).run()).toThrow(/Model has validation errors/);
    expect(buildModel(broken).errors()).toEqual(validateModel(broken).errors);
  });

  test('validate() still returns the warnings', () => {
    const m = clone(referenceModels[0]);
    m.stocks[0].units = '';
    expect(buildModel(m).validate().warnings.length).toBeGreaterThan(0);
  });
});
