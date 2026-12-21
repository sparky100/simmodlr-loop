import { describe, test, expect } from 'vitest';
import { makeModel, makeStock, makeFlow, makeAuxiliary, makeConstant } from '../helpers/builders.js';
import { updateVariableField } from '../../src/ui/editors/variableFieldUpdate.js';

function baseModel() {
  return makeModel({
    stocks: [makeStock({ id: 's1', name: 'reservoir', initialEquation: '100' })],
    flows: [makeFlow({ id: 'f1', name: 'outflow', equation: 'reservoir * rate', sourceStockId: 's1' })],
    auxiliaries: [makeAuxiliary({ id: 'a1', name: 'rate', equation: '0.1' })],
    constants: [makeConstant({ id: 'c1', name: 'k', value: 5 })],
  });
}

describe('updateVariableField', () => {
  test('patches a plain field without touching causal links', () => {
    const model = baseModel();
    const updated = updateVariableField(model, 'constants', 'c1', { value: 9 });
    expect(updated.constants[0].value).toBe(9);
    expect(updated.causalLinks).toBe(model.causalLinks);
  });

  test('editing an equation re-syncs causal links, same as Define', () => {
    const model = baseModel();
    const updated = updateVariableField(model, 'auxiliaries', 'a1', { equation: 'k * 2' });
    expect(updated.auxiliaries[0].equation).toBe('k * 2');
    expect(updated.causalLinks).toContainEqual(expect.objectContaining({ fromId: 'c1', toId: 'a1' }));
  });

  test('editing a stock\'s initialEquation re-syncs causal links', () => {
    const model = baseModel();
    const updated = updateVariableField(model, 'stocks', 's1', { initialEquation: 'k' });
    expect(updated.stocks[0].initialEquation).toBe('k');
    expect(updated.causalLinks).toContainEqual(expect.objectContaining({ fromId: 'c1', toId: 's1' }));
  });

  test('a name patch renames the variable everywhere, not just its own record', () => {
    const model = baseModel();
    const updated = updateVariableField(model, 'auxiliaries', 'a1', { name: 'growthRate' });
    expect(updated.auxiliaries[0].name).toBe('growthRate');
    expect(updated.flows[0].equation).toBe('reservoir * growthRate');
  });

  test('leaves unrelated variables and lists untouched', () => {
    const model = baseModel();
    const updated = updateVariableField(model, 'constants', 'c1', { value: 42 });
    expect(updated.stocks).toBe(model.stocks);
    expect(updated.flows).toBe(model.flows);
  });

  test('a colliding name patch is refused end-to-end, model unchanged', () => {
    const model = baseModel();
    const updated = updateVariableField(model, 'auxiliaries', 'a1', { name: 'k' }); // c1 already has this name
    expect(updated).toBe(model);
  });
});
