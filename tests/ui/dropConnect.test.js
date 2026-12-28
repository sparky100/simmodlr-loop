import { describe, test, expect } from 'vitest';
import { makeModel, makeStock, makeFlow, makeAuxiliary } from '../helpers/builders.js';
import { inferDropConnectKind, dropConnectMenu, buildDropConnectModel, releasePoint } from '../../src/ui/visual-designer/dropConnect.js';

function baseModel(overrides = {}) {
  return makeModel({
    stocks: [makeStock({ id: 's1', name: 'Stock 1', units: '', initialEquation: '0', nonNegative: false, description: '' })],
    flows: [makeFlow({ id: 'f1', name: 'Flow 1', units: '', equation: '0', biflow: false, description: '' })],
    auxiliaries: [makeAuxiliary({ id: 'a1', name: 'Calc 1', units: '', equation: '0', description: '' })],
    annotations: [],
    graph: { nodes: { s1: { x: 0, y: 0 } } },
    ...overrides,
  });
}

const POS = { x: 100, y: 80 };

describe('inferDropConnectKind', () => {
  test('a stock drag prompts for a flow', () => {
    expect(inferDropConnectKind('stock')).toBe('flow');
  });

  test('a flow drag prompts for a stock/amount', () => {
    expect(inferDropConnectKind('flow')).toBe('stock');
  });

  test('any other source kind defaults to an auxiliary', () => {
    expect(inferDropConnectKind('auxiliary')).toBe('auxiliary');
    expect(inferDropConnectKind('constant')).toBe('auxiliary');
    expect(inferDropConnectKind('tableFunction')).toBe('auxiliary');
  });
});

describe('dropConnectMenu', () => {
  test('lists every variable kind with the inferred kind first', () => {
    expect(dropConnectMenu('stock')).toEqual(['flow', 'stock', 'auxiliary', 'constant', 'tableFunction']);
    expect(dropConnectMenu('flow')).toEqual(['stock', 'flow', 'auxiliary', 'constant', 'tableFunction']);
    expect(dropConnectMenu('auxiliary')).toEqual(['auxiliary', 'stock', 'flow', 'constant', 'tableFunction']);
  });
});

describe('buildDropConnectModel — stock → flow pipe', () => {
  test('creates a flow whose sourceStockId is the source stock', () => {
    const { model, id } = buildDropConnectModel(baseModel(), {
      sourceId: 's1', sourceKind: 'stock', targetKind: 'flow', position: POS,
    });
    const flow = model.flows.find(f => f.id === id);
    expect(flow).toBeTruthy();
    expect(flow.sourceStockId).toBe('s1');
    expect(flow.destStockId).toBeNull();
    expect(model.causalLinks).toEqual([]);
  });

  test('places the new node at the drop point with the centre-offset', () => {
    const { model, id } = buildDropConnectModel(baseModel(), {
      sourceId: 's1', sourceKind: 'stock', targetKind: 'flow', position: POS,
    });
    expect(model.graph.nodes[id]).toEqual({ x: 60, y: 60 });
  });

  test('keeps graph.structureNodes in lockstep once Amounts+Flows view is seeded', () => {
    const seeded = baseModel({ graph: { nodes: { s1: { x: 0, y: 0 } }, structureNodes: { s1: { x: 0, y: 0 } } } });
    const { model, id } = buildDropConnectModel(seeded, {
      sourceId: 's1', sourceKind: 'stock', targetKind: 'flow', position: POS,
    });
    expect(model.graph.structureNodes[id]).toEqual({ x: 60, y: 60 });

    const unseeded = baseModel({ graph: { nodes: { s1: { x: 0, y: 0 } }, structureNodes: {} } });
    const result = buildDropConnectModel(unseeded, {
      sourceId: 's1', sourceKind: 'stock', targetKind: 'flow', position: POS,
    });
    expect(result.model.graph.structureNodes[result.id]).toBeUndefined();
  });

  test('inherits the source stock\'s subModelId', () => {
    const source = baseModel();
    source.stocks[0].subModelId = 'prod';
    const { model, id } = buildDropConnectModel(source, {
      sourceId: 's1', sourceKind: 'stock', targetKind: 'flow', position: POS,
    });
    expect(model.flows.find(f => f.id === id).subModelId).toBe('prod');
  });

  test('does not invent a subModelId when the source has none', () => {
    const { model, id } = buildDropConnectModel(baseModel(), {
      sourceId: 's1', sourceKind: 'stock', targetKind: 'flow', position: POS,
    });
    expect(model.flows.find(f => f.id === id).subModelId).toBeUndefined();
  });
});

describe('buildDropConnectModel — flow → stock pipe', () => {
  test('a source-handle drag makes the new stock the flow\'s destination', () => {
    const { model, id } = buildDropConnectModel(baseModel(), {
      sourceId: 'f1', sourceKind: 'flow', targetKind: 'stock', position: POS, handleType: 'source',
    });
    const stock = model.stocks.find(s => s.id === id);
    expect(stock).toBeTruthy();
    expect(model.flows.find(f => f.id === 'f1').destStockId).toBe(id);
    expect(model.flows.find(f => f.id === 'f1').sourceStockId).toBeNull();
    expect(model.causalLinks).toEqual([]);
  });

  test('a target-handle drag makes the new stock the flow\'s source', () => {
    const { model, id } = buildDropConnectModel(baseModel(), {
      sourceId: 'f1', sourceKind: 'flow', targetKind: 'stock', position: POS, handleType: 'target',
    });
    expect(model.flows.find(f => f.id === 'f1').sourceStockId).toBe(id);
    expect(model.flows.find(f => f.id === 'f1').destStockId).toBeNull();
  });

  test('defaults to destination wiring when the handle type is unknown', () => {
    const { model, id } = buildDropConnectModel(baseModel(), {
      sourceId: 'f1', sourceKind: 'flow', targetKind: 'stock', position: POS,
    });
    expect(model.flows.find(f => f.id === 'f1').destStockId).toBe(id);
  });
});

describe('buildDropConnectModel — causal-link destinations', () => {
  test('an auxiliary source creates an auxiliary and a + causal link to it', () => {
    const { model, id } = buildDropConnectModel(baseModel(), {
      sourceId: 'a1', sourceKind: 'auxiliary', targetKind: 'auxiliary', position: POS,
    });
    expect(model.auxiliaries.find(a => a.id === id)).toBeTruthy();
    expect(model.causalLinks).toHaveLength(1);
    expect(model.causalLinks[0]).toMatchObject({ fromId: 'a1', toId: id, polarity: '+' });
  });

  test('a constant source linking to a flow creates a plain causal link (no pipe)', () => {
    const source = baseModel();
    source.constants.push({ id: 'c1', name: 'Constant 1', units: '', value: 1, min: null, max: null, description: '' });
    const { model, id } = buildDropConnectModel(source, {
      sourceId: 'c1', sourceKind: 'constant', targetKind: 'flow', position: POS,
    });
    const flow = model.flows.find(f => f.id === id);
    expect(flow.sourceStockId).toBeNull();
    expect(flow.destStockId).toBeNull();
    expect(model.causalLinks).toHaveLength(1);
    expect(model.causalLinks[0]).toMatchObject({ fromId: 'c1', toId: id, polarity: '+' });
  });

  test('does not clobber existing causal links', () => {
    const source = baseModel({ causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 's1', polarity: '-' }] });
    const { model, id } = buildDropConnectModel(source, {
      sourceId: 'a1', sourceKind: 'auxiliary', targetKind: 'constant', position: POS,
    });
    expect(model.causalLinks).toHaveLength(2);
    expect(model.causalLinks.find(l => l.fromId === 'a1' && l.toId === id)).toMatchObject({ fromId: 'a1', toId: id, polarity: '+' });
  });
});

describe('releasePoint', () => {
  test('mouse release uses clientX/Y', () => {
    expect(releasePoint({ clientX: 10, clientY: 20 })).toEqual({ x: 10, y: 20 });
  });
  test('touch release (no clientX/Y) uses changedTouches', () => {
    expect(releasePoint({ changedTouches: [{ clientX: 33, clientY: 44 }] })).toEqual({ x: 33, y: 44 });
  });
  test('falls back rather than returning undefined', () => {
    expect(releasePoint({}, { x: 5, y: 6 })).toEqual({ x: 5, y: 6 });
  });
});
