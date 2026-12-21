// Shared model builders for UI tests. Each helper returns a plain object with
// the minimal fields the app expects for that element kind; pass overrides for
// the values a test cares about (units, descriptions, etc.). Keep these shapes
// aligned with the model format (docs/model-json-format.md) rather than with
// any one component's props.

export function makeStock(overrides = {}) {
  return { id: 's1', name: 'Stock', initialEquation: '0', ...overrides };
}

export function makeFlow(overrides = {}) {
  return { id: 'f1', name: 'Flow', equation: '0', sourceStockId: null, destStockId: null, ...overrides };
}

export function makeAuxiliary(overrides = {}) {
  return { id: 'a1', name: 'Auxiliary', equation: '0', ...overrides };
}

export function makeConstant(overrides = {}) {
  return { id: 'c1', name: 'Constant', value: 1, ...overrides };
}

export function makeTableFunction(overrides = {}) {
  return { id: 'tf1', name: 'Table function', xyData: [[0, 0], [1, 1]], inputVariableId: null, ...overrides };
}

export function makeSubModel(overrides = {}) {
  return { id: 'sm1', name: 'Sub-model', ...overrides };
}

export function makeCausalLink(overrides = {}) {
  return { id: 'cl1', fromId: 's1', toId: 'a1', polarity: '+', ...overrides };
}

export function makeModel(overrides = {}) {
  return {
    id: 'test-model',
    name: 'Test model',
    description: '',
    stocks: [],
    flows: [],
    auxiliaries: [],
    constants: [],
    tableFunctions: [],
    subscriptRanges: [],
    subModels: [],
    sectors: [],
    causalLinks: [],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: {},
    ...overrides,
  };
}
