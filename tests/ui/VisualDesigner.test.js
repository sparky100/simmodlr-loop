import { describe, test, expect } from 'vitest';
import { buildGraphFromModel, refitSubModelContainers, computeScrubValues, computeScrubElementValues, resolveReconnect, resolveNodesDelete, ALL_VISIBLE_TYPES, PIPE_DEFAULT_MARKER_END } from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { toGhostNodeId } from '../../src/ui/visual-designer/ghosts.js';

const baseModel = {
  stocks: [
    { id: 's1', name: 'Population', units: 'people', initialEquation: '1000' },
    { id: 's2', name: 'Resources', units: 'units', initialEquation: '500' },
  ],
  flows: [
    { id: 'f1', name: 'growth', units: '', equation: '0.1*Population', sourceStockId: null, destStockId: 's1', biflow: false },
  ],
  auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1' }],
  constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

describe('buildGraphFromModel', () => {
  test('2 stocks + 1 flow + 1 aux → 4 nodes', () => {
    const { nodes } = buildGraphFromModel(baseModel);
    expect(nodes.length).toBe(4);
  });

  test('stock without graph.nodes entry gets non-zero auto position', () => {
    const { nodes } = buildGraphFromModel(baseModel);
    const stockNode = nodes.find(n => n.id === 's1');
    expect(stockNode).toBeDefined();
    expect(typeof stockNode.position.x).toBe('number');
    expect(typeof stockNode.position.y).toBe('number');
    expect(stockNode.position.y).toBeGreaterThan(0);
  });

  test('node with graph.nodes entry uses stored position', () => {
    const modelWithPos = { ...baseModel, graph: { nodes: { s1: { x: 300, y: 150 } }, edges: [] } };
    const { nodes } = buildGraphFromModel(modelWithPos);
    const s1 = nodes.find(n => n.id === 's1');
    expect(s1.position.x).toBe(300);
    expect(s1.position.y).toBe(150);
  });

  // Amounts+Flows view's own position map (graph.structureNodes) -- only
  // stocks/flows read from it when opted in; every other kind (an
  // auxiliary here) always stays on graph.nodes regardless, since it never
  // appears in that view.
  test('useStructureNodes: true reads stock/flow positions from graph.structureNodes, but an auxiliary still reads graph.nodes', () => {
    const modelWithBoth = {
      ...baseModel,
      graph: {
        nodes: { s1: { x: 10, y: 10 }, a1: { x: 999, y: 999 } },
        structureNodes: { s1: { x: 300, y: 150 } },
        edges: [],
      },
    };
    const { nodes } = buildGraphFromModel(modelWithBoth, { useStructureNodes: true });
    const s1 = nodes.find(n => n.id === 's1');
    const a1 = nodes.find(n => n.id === 'a1');
    expect(s1.position).toEqual({ x: 300, y: 150 }); // from graph.structureNodes
    expect(a1.position).toEqual({ x: 999, y: 999 }); // still from graph.nodes
  });

  test('useStructureNodes defaults to false — every existing single-arg call is unaffected', () => {
    const modelWithBoth = {
      ...baseModel,
      graph: { nodes: { s1: { x: 10, y: 10 } }, structureNodes: { s1: { x: 300, y: 150 } }, edges: [] },
    };
    const { nodes } = buildGraphFromModel(modelWithBoth);
    expect(nodes.find(n => n.id === 's1').position).toEqual({ x: 10, y: 10 });
  });

  test('stock<->flow pipe edges are tagged type: pipeFlow', () => {
    const { edges } = buildGraphFromModel(baseModel);
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.every(e => e.type === 'pipeFlow')).toBe(true);
  });

  // Regression: a causal link running the exact same direction as a
  // structural pipe (e.g. an outflow whose rate depends on its own source
  // stock -- the textbook balancing-loop case) used to be silently dropped
  // from `edges` entirely, on the theory that it would draw right on top of
  // the pipe. getFloatingCurvedPath's bow (edgeGeometry.js) is guaranteed
  // non-zero regardless of pairing with a pipe, so that's no longer true --
  // the causal link must render as its own edge, same as any other pair.
  test('a causal link sharing a pipe\'s exact direction is NOT suppressed', () => {
    const model = {
      stocks: [{ id: 's1', name: 'Population', units: '', initialEquation: '1000' }],
      flows: [{ id: 'f1', name: 'deaths', units: '', equation: 'Population * 0.02', sourceStockId: 's1', destStockId: null, biflow: false }],
      auxiliaries: [], constants: [], tableFunctions: [],
      causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }], // same direction as the s1->f1 pipe
      graph: { nodes: {}, edges: [] },
      experimentDefaults: {},
    };
    const { edges } = buildGraphFromModel(model);
    const causalEdges = edges.filter(e => e.type === 'causalLink');
    expect(causalEdges).toHaveLength(1);
    expect(causalEdges[0]).toMatchObject({ id: 'cl1', source: 's1', target: 'f1' });
  });

  // Regression: PipeFlowEdge.jsx and CausalLinkEdge.jsx both route through
  // getFloatingCurvedPath (edgeGeometry.js), whose bow side is now a fixed
  // property of the node pair. Without opposePipe, a pipe and a causal link
  // sharing a pair would both land on that same canonical side — just at
  // different bow magnitudes — reading as two nearly-parallel lines instead
  // of a separated loop shape.
  describe('causal-link edges flag opposePipe when a structural pipe shares their node pair', () => {
    test('a causal link sharing its pair with a pipe gets opposePipe: true', () => {
      const model = {
        stocks: [{ id: 's1', name: 'Population', units: '', initialEquation: '1000' }],
        flows: [{ id: 'f1', name: 'deaths', units: '', equation: 'Population * 0.02', sourceStockId: 's1', destStockId: null, biflow: false }],
        auxiliaries: [], constants: [], tableFunctions: [],
        causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }],
        graph: { nodes: {}, edges: [] },
        experimentDefaults: {},
      };
      const { edges } = buildGraphFromModel(model);
      const causalEdge = edges.find(e => e.type === 'causalLink');
      expect(causalEdge.data.opposePipe).toBe(true);
    });

    test('a causal link with no pipe between its pair (e.g. a constant feeding a flow) gets opposePipe: falsy', () => {
      const model = {
        stocks: [{ id: 's1', name: 'Population', units: '', initialEquation: '1000' }],
        flows: [{ id: 'f1', name: 'deaths', units: '', equation: 'Population * rate', sourceStockId: 's1', destStockId: null, biflow: false }],
        auxiliaries: [], constants: [{ id: 'c1', name: 'rate', value: 0.02 }], tableFunctions: [],
        // c1 -> f1: no pipe exists between a constant and a flow.
        causalLinks: [{ id: 'cl2', fromId: 'c1', toId: 'f1', polarity: '+' }],
        graph: { nodes: {}, edges: [] },
        experimentDefaults: {},
      };
      const { edges } = buildGraphFromModel(model);
      const causalEdge = edges.find(e => e.type === 'causalLink' && e.id === 'cl2');
      expect(causalEdge.data.opposePipe).toBeFalsy();
    });

    test('opposePipe is order-independent — a manually-drawn link in the reverse direction (f1 -> s1) still detects the s1<->f1 pipe', () => {
      const model = {
        stocks: [{ id: 's1', name: 'Population', units: '', initialEquation: '1000' }],
        flows: [{ id: 'f1', name: 'deaths', units: '', equation: '0.02', sourceStockId: 's1', destStockId: null, biflow: false }],
        auxiliaries: [], constants: [], tableFunctions: [],
        causalLinks: [{ id: 'cl3', fromId: 'f1', toId: 's1', polarity: '+' }], // reverse of the pipe's own s1->f1 direction
        graph: { nodes: {}, edges: [] },
        experimentDefaults: {},
      };
      const { edges } = buildGraphFromModel(model);
      const causalEdge = edges.find(e => e.type === 'causalLink');
      expect(causalEdge.data.opposePipe).toBe(true);
    });
  });
});

describe('ALL_VISIBLE_TYPES', () => {
  test('includes every non-annotation variable kind — Design and Flow/Replay share this default', () => {
    expect(ALL_VISIBLE_TYPES).toEqual(['stock', 'flow', 'auxiliary', 'constant', 'tableFunction']);
  });
});

describe('PIPE_DEFAULT_MARKER_END', () => {
  test('markerUnits is userSpaceOnUse, not the SVG-default strokeWidth-relative sizing', () => {
    expect(PIPE_DEFAULT_MARKER_END.markerUnits).toBe('userSpaceOnUse');
  });
});

describe('computeScrubElementValues', () => {
  test('keeps only the subscripted (per-element object) outputs at the index', () => {
    const result = { timeSeries: { s1: [10, 20], s2: [{ NA: 1 }, { NA: 2, EU: 3 }] } };
    expect(computeScrubElementValues(result, 1)).toEqual({ s2: { NA: 2, EU: 3 } });
    expect(computeScrubElementValues(null, 0)).toEqual({});
  });
});

describe('computeScrubValues', () => {
  test('reads the value at the given index for each output', () => {
    const result = { timeSeries: { s1: [10, 20, 30], f1: [1, 2, 3] } };
    expect(computeScrubValues(result, 1)).toEqual({ s1: 20, f1: 2 });
  });

  test('no simulationResult returns an empty object', () => {
    expect(computeScrubValues(null, 0)).toEqual({});
  });

  test('skips subscripted (array) outputs rather than guessing a display value', () => {
    const result = { timeSeries: { s1: [10, 20], arr: [{ East: 1 }, { East: 2 }] } };
    expect(computeScrubValues(result, 1)).toEqual({ s1: 20 });
  });

  test('an out-of-range index yields no entry for that variable', () => {
    const result = { timeSeries: { s1: [10, 20] } };
    expect(computeScrubValues(result, 5)).toEqual({});
  });
});

describe('resolveReconnect', () => {
  const model = {
    stocks: [
      { id: 's1', name: 'Population' },
      { id: 's2', name: 'Resources' },
    ],
    flows: [
      { id: 'f1', name: 'growth', sourceStockId: 's2', destStockId: 's1' },
    ],
    auxiliaries: [{ id: 'a1', name: 'rate' }],
    causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'f1', polarity: '+' }],
  };

  test('reconnecting a causal link updates its fromId/toId', () => {
    const oldEdge = { id: 'cl1', source: 'a1', target: 'f1' };
    const patch = resolveReconnect(model, oldEdge, { source: 'a1', target: 's1' });
    expect(patch).toEqual({ causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 's1', polarity: '+' }] });
  });

  test('reconnecting a causal link onto a pair that already has one is refused', () => {
    const twoLinks = { ...model, causalLinks: [...model.causalLinks, { id: 'cl2', fromId: 'a1', toId: 's1', polarity: '-' }] };
    expect(resolveReconnect(twoLinks, { id: 'cl1', source: 'a1', target: 'f1' }, { source: 'a1', target: 's1' })).toBeNull();
  });

  test('reconnecting a destStockId pipe (flow -> stock) rewires the flow\'s destStockId', () => {
    const oldEdge = { id: 'e-f1-s1', source: 'f1', target: 's1' };
    const patch = resolveReconnect(model, oldEdge, { source: 'f1', target: 's2' });
    expect(patch.flows.find(f => f.id === 'f1').destStockId).toBe('s2');
    expect(patch.flows.find(f => f.id === 'f1').sourceStockId).toBe('s2'); // unrelated field untouched
  });

  test('reconnecting a sourceStockId pipe (stock -> flow) rewires the flow\'s sourceStockId', () => {
    const oldEdge = { id: 'e-s2-f1', source: 's2', target: 'f1' };
    const patch = resolveReconnect(model, oldEdge, { source: 's1', target: 'f1' });
    expect(patch.flows.find(f => f.id === 'f1').sourceStockId).toBe('s1');
    expect(patch.flows.find(f => f.id === 'f1').destStockId).toBe('s1'); // unrelated field untouched
  });

  test('dragging a pipe endpoint onto a non-stock node is a no-op', () => {
    const oldEdge = { id: 'e-f1-s1', source: 'f1', target: 's1' };
    expect(resolveReconnect(model, oldEdge, { source: 'f1', target: 'a1' })).toBeNull();
  });

  test('self-loop (same source and target) is a no-op', () => {
    const oldEdge = { id: 'cl1', source: 'a1', target: 'f1' };
    expect(resolveReconnect(model, oldEdge, { source: 'f1', target: 'f1' })).toBeNull();
  });

  test('an edge id matching neither a causal link nor a recognized flow is a no-op', () => {
    const oldEdge = { id: 'unknown-edge', source: 'a1', target: 'f1' };
    expect(resolveReconnect(model, oldEdge, { source: 'a1', target: 's1' })).toBeNull();
  });

  describe('ghost-aware reconnect', () => {
    const modelWithGhost = { ...model, graph: { nodes: {}, ghosts: [{ id: 'g1', variableId: 'a1', x: 0, y: 0 }] } };

    test('reconnecting onto a ghost node resolves to the underlying variable id, never storing the ghost id', () => {
      const oldEdge = { id: 'cl1', source: 'a1', target: 'f1' };
      const patch = resolveReconnect(modelWithGhost, oldEdge, { source: toGhostNodeId('g1'), target: 's1' });
      expect(patch).toEqual({ causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 's1', polarity: '+' }] });
    });

    test('dragging from a ghost of X back onto X\'s own primary is a self-loop and is rejected', () => {
      const oldEdge = { id: 'cl1', source: 'a1', target: 'f1' };
      expect(resolveReconnect(modelWithGhost, oldEdge, { source: toGhostNodeId('g1'), target: 'a1' })).toBeNull();
    });
  });
});

describe('resolveNodesDelete', () => {
  const modelWithGhost = {
    stocks: [{ id: 's1', name: 'Population' }],
    flows: [{ id: 'f1', name: 'growth', sourceStockId: null, destStockId: 's1' }],
    auxiliaries: [{ id: 'a1', name: 'rate', equation: '0.1' }],
    constants: [{ id: 'c1', name: 'k', value: 5 }],
    tableFunctions: [],
    annotations: [],
    causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'f1', polarity: '+' }],
    graph: {
      nodes: { s1: { x: 0, y: 0 }, f1: { x: 100, y: 0 }, a1: { x: 200, y: 0 }, c1: { x: 300, y: 0 } },
      ghosts: [{ id: 'g1', variableId: 'a1', x: 250, y: 50 }],
    },
  };

  // The highest-value correctness case for ghosts: deleting a primary must
  // never leave an orphaned ghost pointing at a variable that no longer
  // exists.
  test('deleting a primary variable also cascades to strip every ghost entry that references it', () => {
    const result = resolveNodesDelete(modelWithGhost, ['a1']);
    expect(result.auxiliaries.find(a => a.id === 'a1')).toBeUndefined();
    expect(result.graph.ghosts).toEqual([]);
  });

  test('deleting a primary variable also removes causal links referencing it, same as before ghosts existed', () => {
    const result = resolveNodesDelete(modelWithGhost, ['a1']);
    expect(result.causalLinks).toEqual([]);
  });

  test('deleting a primary with no ghosts leaves graph.ghosts empty (no crash on an absent/empty array)', () => {
    const result = resolveNodesDelete(modelWithGhost, ['c1']);
    expect(result.graph.ghosts).toEqual(modelWithGhost.graph.ghosts); // untouched — c1 has no ghost
  });

  // Amounts+Flows view's own position map (graph.structureNodes) must get
  // the same cascade-clean-up graph.nodes already gets — otherwise a
  // deleted stock/flow's id leaks as a stale orphaned entry forever.
  test('deleting a stock also removes its graph.structureNodes entry, leaving unrelated entries untouched', () => {
    const withStructureNodes = {
      ...modelWithGhost,
      graph: { ...modelWithGhost.graph, structureNodes: { s1: { x: 10, y: 20 }, f1: { x: 210, y: 20 } } },
    };
    const result = resolveNodesDelete(withStructureNodes, ['s1']);
    expect(result.graph.structureNodes).toEqual({ f1: { x: 210, y: 20 } });
  });

  test('deleting a variable with no graph.structureNodes entry (e.g. Amounts+Flows view never opened) does not throw', () => {
    expect(() => resolveNodesDelete(modelWithGhost, ['a1'])).not.toThrow();
  });

  test('deleting a ghost node removes only that ghost entry — the variable, its primary position, and causal links are untouched', () => {
    const result = resolveNodesDelete(modelWithGhost, [toGhostNodeId('g1')]);
    expect(result.graph.ghosts).toEqual([]);
    expect(result.auxiliaries).toEqual(modelWithGhost.auxiliaries);
    expect(result.graph.nodes).toEqual(modelWithGhost.graph.nodes);
    expect(result.causalLinks).toEqual(modelWithGhost.causalLinks);
  });

  test('deleting both a primary and one of its ghosts in the same bulk call still ends with zero dangling ghosts', () => {
    const twoGhosts = {
      ...modelWithGhost,
      graph: { ...modelWithGhost.graph, ghosts: [
        { id: 'g1', variableId: 'a1', x: 250, y: 50 },
        { id: 'g2', variableId: 'a1', x: 260, y: 60 },
      ] },
    };
    const result = resolveNodesDelete(twoGhosts, [toGhostNodeId('g1'), 'a1']);
    expect(result.graph.ghosts).toEqual([]);
  });

  test('cascades reference modes, goals, and backing links, and nulls table-function inputs', () => {
    const model = {
      ...modelWithGhost,
      stocks: [{ id: 's1', name: 'Population' }],
      flows: [{ id: 'f1', name: 'growth', sourceStockId: null, destStockId: 's1' }],
      auxiliaries: [
        { id: 'a1', name: 'rate', equation: '0.1' },
        { id: 'a2', name: 'demand', equation: 'LOOKUP(demand_curve, 1)' },
      ],
      constants: [{ id: 'c1', name: 'k', value: 5 }],
      tableFunctions: [{ id: 'tf1', name: 'demand_curve', inputVariableId: 'a1', xyData: [] }],
      referenceModes: [{ id: 'rm1', variableId: 'a1', description: 'Expected demand' }],
      goals: [{ id: 'g1', variableId: 'a1', label: 'Demand goal', metric: 'x', operator: '<', target: 1 }],
      backingLinks: [
        { id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'variable', targetId: 'a1' },
        { id: 'bl2', recordType: 'assumption', recordId: 'as1', targetType: 'referenceMode', targetId: 'rm1' },
        { id: 'bl3', recordType: 'evidence', recordId: 'ev2', targetType: 'causalLink', targetId: 'cl1' },
        { id: 'bl4', recordType: 'evidence', recordId: 'ev3', targetType: 'variable', targetId: 's1' },
      ],
    };
    const result = resolveNodesDelete(model, ['a1']);
    expect(result.referenceModes).toEqual([]);
    expect(result.goals).toEqual([]);
    // tf1 survives (it's a variable itself) but loses its input.
    expect(result.tableFunctions[0]).toMatchObject({ id: 'tf1', name: 'demand_curve' });
    expect(result.tableFunctions[0].inputVariableId).toBeNull();
    // bl1 (target a1), bl2 (target rm1), bl3 (target cl1) all go; bl4 stays.
    expect(result.backingLinks.map(b => b.id).sort()).toEqual(['bl4']);
    // a2's equation referenced the table function by name — untouched, the
    // tf still exists.
    expect(result.auxiliaries.find(a => a.id === 'a2').equation).toBe('LOOKUP(demand_curve, 1)');
  });

  test('backing links targeting a removed causal link are cleaned when that causal link goes', () => {
    const model = {
      ...modelWithGhost,
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'causalLink', targetId: 'cl1' }],
    };
    const result = resolveNodesDelete(model, ['a1']);
    expect(result.causalLinks).toEqual([]);
    expect(result.backingLinks).toEqual([]);
  });

  // ADR-024: a sub-model container is an organizational grouping, not an
  // ownership relationship — deleting it ungroups members rather than
  // cascading their deletion.
  test('deleting a sub-model container ungroups its members and removes the registry + layout entries, but keeps the members', () => {
    const model = {
      ...modelWithGhost,
      subModels: [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: 'a1' }],
      graph: { ...modelWithGhost.graph, subModelLayout: { sm1: { collapsed: false } } },
    };
    model.auxiliaries = [{ ...model.auxiliaries[0], subModelId: 'sm1' }];
    model.constants = [{ ...model.constants[0], subModelId: 'sm1' }];
    const result = resolveNodesDelete(model, ['subModel:sm1']);
    expect(result.subModels).toEqual([]);
    expect(result.graph.subModelLayout).toEqual({});
    expect(result.auxiliaries.find(a => a.id === 'a1')).toBeDefined(); // member survives
    expect(result.auxiliaries.find(a => a.id === 'a1').subModelId).toBeNull(); // but ungrouped
    expect(result.constants.find(c => c.id === 'c1').subModelId).toBeNull();
  });
});

describe('buildGraphFromModel — sub-model containers (ADR-024)', () => {
  function modelWithSubModel(overrides = {}) {
    return {
      stocks: [{ id: 's1', name: 'S', subModelId: 'sm1' }],
      flows: [], auxiliaries: [{ id: 'a1', name: 'A', subModelId: 'sm1' }], constants: [],
      subModels: [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: null }],
      graph: { nodes: { s1: { x: 100, y: 100 }, a1: { x: 300, y: 100 } }, subModelLayout: {} },
      ...overrides,
    };
  }

  test('a sub-model with members gets a container node preceding its members in the array', () => {
    const { nodes } = buildGraphFromModel(modelWithSubModel());
    const containerIndex = nodes.findIndex(n => n.id === 'subModel:sm1');
    const s1Index = nodes.findIndex(n => n.id === 's1');
    const a1Index = nodes.findIndex(n => n.id === 'a1');
    expect(containerIndex).toBeGreaterThanOrEqual(0);
    expect(containerIndex).toBeLessThan(s1Index);
    expect(containerIndex).toBeLessThan(a1Index);
  });

  test('the container is not a React Flow drag (it moves from its header) and its bounds enclose its members plus padding', () => {
    const { nodes } = buildGraphFromModel(modelWithSubModel());
    const container = nodes.find(n => n.id === 'subModel:sm1');
    expect(container.draggable).toBe(false);
    expect(container.position.x).toBeLessThan(100); // left of s1
    expect(container.style.width).toBeGreaterThan(0);
    expect(container.style.height).toBeGreaterThan(0);
  });

  // A member grown taller than its kind's default (a long wrapped
  // variable name) is invisible to this bounding-box math unless a live
  // measured size is threaded in -- without it, the container would clip
  // around the member's old fixed NODE_SHAPES box instead of its real,
  // taller footprint.
  test('measuredSizeByNodeId lets a grown member fully fit inside its container', () => {
    const model = modelWithSubModel();
    const { nodes: withoutMeasured } = buildGraphFromModel(model);
    const withoutMeasuredContainer = withoutMeasured.find(n => n.id === 'subModel:sm1');
    const measuredSizeByNodeId = new Map([['a1', { width: 84, height: 300 }]]); // a1's default is 84x84 -- far taller now
    const { nodes: withMeasured } = buildGraphFromModel(model, { measuredSizeByNodeId });
    const withMeasuredContainer = withMeasured.find(n => n.id === 'subModel:sm1');
    expect(withMeasuredContainer.style.height).toBeGreaterThan(withoutMeasuredContainer.style.height);
  });

  test('omitting measuredSizeByNodeId produces byte-identical output to today', () => {
    const model = modelWithSubModel();
    expect(buildGraphFromModel(model, { measuredSizeByNodeId: null })).toEqual(buildGraphFromModel(model));
  });

  test('a sub-model with zero members produces no container node (degrades to flat) but the registry entry is untouched', () => {
    const model = modelWithSubModel({ stocks: [{ id: 's1', name: 'S' }], auxiliaries: [{ id: 'a1', name: 'A' }] });
    const { nodes } = buildGraphFromModel(model);
    expect(nodes.find(n => n.id === 'subModel:sm1')).toBeUndefined();
    expect(nodes.find(n => n.id === 's1').hidden).toBeUndefined();
  });

  test('a model with subModelId set but no subModels registry entry at all degrades to flat rendering without crashing', () => {
    const model = { stocks: [{ id: 's1', name: 'S', subModelId: 'sm_gone' }], flows: [], auxiliaries: [], constants: [], graph: { nodes: {} } };
    expect(() => buildGraphFromModel(model)).not.toThrow();
    const { nodes } = buildGraphFromModel(model);
    expect(nodes.find(n => n.id === 'subModel:sm_gone')).toBeUndefined();
  });

  test('collapsing a sub-model hides its members and shrinks the container to the fixed collapsed size', () => {
    const model = modelWithSubModel({ graph: { nodes: { s1: { x: 100, y: 100 }, a1: { x: 300, y: 100 } }, subModelLayout: { sm1: { collapsed: true } } } });
    const { nodes } = buildGraphFromModel(model);
    const container = nodes.find(n => n.id === 'subModel:sm1');
    const s1 = nodes.find(n => n.id === 's1');
    const a1 = nodes.find(n => n.id === 'a1');
    expect(container.data.collapsed).toBe(true);
    expect(container.style).toBeUndefined(); // collapsed size comes from SubModelNode's own fixed rendering, not a stored width/height
    expect(s1.hidden).toBe(true);
    expect(a1.hidden).toBe(true);
  });

  test('a variable outside the collapsed sub-model is never hidden', () => {
    const model = modelWithSubModel({
      stocks: [{ id: 's1', name: 'S', subModelId: 'sm1' }, { id: 's2', name: 'Outside' }],
      graph: { nodes: { s1: { x: 100, y: 100 }, a1: { x: 300, y: 100 }, s2: { x: 500, y: 100 } }, subModelLayout: { sm1: { collapsed: true } } },
    });
    const { nodes } = buildGraphFromModel(model);
    expect(nodes.find(n => n.id === 's2').hidden).toBeUndefined();
  });

  test('the container node carries memberCount', () => {
    const { nodes } = buildGraphFromModel(modelWithSubModel());
    expect(nodes.find(n => n.id === 'subModel:sm1').data.memberCount).toBe(2);
  });

  test('flattenSubModels removes every container node and keeps collapsed members visible', () => {
    const model = modelWithSubModel({ graph: { nodes: { s1: { x: 100, y: 100 }, a1: { x: 300, y: 100 } }, subModelLayout: { sm1: { collapsed: true } } } });
    const { nodes } = buildGraphFromModel(model, { flattenSubModels: true });
    expect(nodes.find(n => n.id === 'subModel:sm1')).toBeUndefined();
    // The collapsed flag is ignored in flattened view — neither member is hidden.
    expect(nodes.find(n => n.id === 's1').hidden).toBeUndefined();
    expect(nodes.find(n => n.id === 'a1').hidden).toBeUndefined();
  });

  test('flattenSubModels is a pure view override — the fold state in subModelLayout is untouched', () => {
    const model = modelWithSubModel({ graph: { nodes: { s1: { x: 100, y: 100 }, a1: { x: 300, y: 100 } }, subModelLayout: { sm1: { collapsed: true } } } });
    buildGraphFromModel(model, { flattenSubModels: true });
    expect(model.graph.subModelLayout.sm1.collapsed).toBe(true);
  });

  test('flattenSubModels on an expanded model leaves the members flat too (no container, no hidden flags)', () => {
    const { nodes } = buildGraphFromModel(modelWithSubModel(), { flattenSubModels: true });
    expect(nodes.find(n => n.id === 'subModel:sm1')).toBeUndefined();
    expect(nodes.find(n => n.id === 's1').hidden).toBeUndefined();
    expect(nodes.find(n => n.id === 'a1').hidden).toBeUndefined();
  });

  test('omitting flattenSubModels produces byte-identical output to today', () => {
    const model = modelWithSubModel({ graph: { nodes: { s1: { x: 100, y: 100 }, a1: { x: 300, y: 100 } }, subModelLayout: { sm1: { collapsed: true } } } });
    expect(buildGraphFromModel(model, { flattenSubModels: false })).toEqual(buildGraphFromModel(model));
  });

  // hiddenSubModelIds (Design-panel-consolidation sprint, Step 2) — the
  // Sub-models dropdown's independent per-sub-model show/hide checkboxes,
  // replacing the old single-select activeSectorId/computeSectorFiltered
  // "spotlight one, dim the rest" filter (both retired): this genuinely
  // excludes rather than dims, and any number of sub-models can be hidden
  // at once.
  describe('hiddenSubModelIds', () => {
    test('omitting it produces byte-identical output to today', () => {
      const model = modelWithSubModel();
      expect(buildGraphFromModel(model, { hiddenSubModelIds: null })).toEqual(buildGraphFromModel(model));
    });

    test('a hidden sub-model gets no container node at all', () => {
      const { nodes } = buildGraphFromModel(modelWithSubModel(), { hiddenSubModelIds: new Set(['sm1']) });
      expect(nodes.find(n => n.id === 'subModel:sm1')).toBeUndefined();
    });

    test('every member of a hidden sub-model is hidden', () => {
      const { nodes } = buildGraphFromModel(modelWithSubModel(), { hiddenSubModelIds: new Set(['sm1']) });
      expect(nodes.find(n => n.id === 's1').hidden).toBe(true);
      expect(nodes.find(n => n.id === 'a1').hidden).toBe(true);
    });

    test('a variable outside the hidden sub-model is never hidden', () => {
      const model = modelWithSubModel({
        stocks: [{ id: 's1', name: 'S', subModelId: 'sm1' }, { id: 's2', name: 'Outside' }],
        graph: { nodes: { s1: { x: 100, y: 100 }, a1: { x: 300, y: 100 }, s2: { x: 500, y: 100 } }, subModelLayout: {} },
      });
      const { nodes } = buildGraphFromModel(model, { hiddenSubModelIds: new Set(['sm1']) });
      expect(nodes.find(n => n.id === 's2').hidden).toBeUndefined();
    });

    test('hiding one sub-model leaves a different sub-model fully visible (independent, not one-at-a-time)', () => {
      const model = {
        stocks: [{ id: 's1', name: 'S', subModelId: 'sm1' }, { id: 's2', name: 'S2', subModelId: 'sm2' }],
        flows: [], auxiliaries: [], constants: [],
        subModels: [
          { id: 'sm1', name: 'Production', color: '#3498DB' },
          { id: 'sm2', name: 'HR', color: '#E74C3C' },
        ],
        graph: { nodes: { s1: { x: 100, y: 100 }, s2: { x: 500, y: 100 } }, subModelLayout: {} },
      };
      const { nodes } = buildGraphFromModel(model, { hiddenSubModelIds: new Set(['sm1']) });
      expect(nodes.find(n => n.id === 'subModel:sm1')).toBeUndefined();
      expect(nodes.find(n => n.id === 's1').hidden).toBe(true);
      expect(nodes.find(n => n.id === 'subModel:sm2')).toBeTruthy();
      expect(nodes.find(n => n.id === 's2').hidden).toBeUndefined();
    });

    test('flattenSubModels does not override a hidden sub-model — members stay hidden even flattened', () => {
      const { nodes } = buildGraphFromModel(modelWithSubModel(), { flattenSubModels: true, hiddenSubModelIds: new Set(['sm1']) });
      expect(nodes.find(n => n.id === 'subModel:sm1')).toBeUndefined(); // flatten already removes every container
      expect(nodes.find(n => n.id === 's1').hidden).toBe(true);
      expect(nodes.find(n => n.id === 'a1').hidden).toBe(true);
    });
  });

  // Regression coverage for the Design/Amounts+Flows boundary-drift bug:
  // structure view lays out stocks/flows at their own independent position
  // map (graph.structureNodes) and hides every other member kind, but the
  // container's bounding box used to always read graph.nodes (the
  // Design-view map) regardless of which view was active — so switching to
  // Amounts+Flows left the box fit around wherever members sat in Design,
  // not wherever they (or the ones still visible) actually rendered.
  test('structure view computes bounds from structureNodes, not the Design-view nodes map', () => {
    const model = modelWithSubModel({
      graph: {
        nodes: { s1: { x: 100, y: 100 }, a1: { x: 300, y: 100 } },
        structureNodes: { s1: { x: 900, y: 900 } },
        subModelLayout: {},
      },
    });
    const { nodes: designNodes } = buildGraphFromModel(model);
    expect(designNodes.find(n => n.id === 'subModel:sm1').position.x).toBeLessThan(100); // fits around Design's s1 (x:100)

    const { nodes: structureViewNodes } = buildGraphFromModel(model, { useStructureNodes: true });
    expect(structureViewNodes.find(n => n.id === 'subModel:sm1').position.x).toBeGreaterThan(800); // fits around structure's s1 (x:900), not Design's
  });

  test('a member hidden in structure view (not stock/flow) does not stretch the container bounds there', () => {
    const model = modelWithSubModel({
      graph: {
        nodes: { s1: { x: 100, y: 100 }, a1: { x: 5000, y: 5000 } }, // a1 far away in Design
        structureNodes: { s1: { x: 100, y: 100 } },
        subModelLayout: {},
      },
    });
    const { nodes } = buildGraphFromModel(model, { useStructureNodes: true });
    const container = nodes.find(n => n.id === 'subModel:sm1');
    // a1 is hidden in structure view (not stock/flow) — bounds should hug s1
    // alone, nowhere near what including a1's Design-view (5000,5000)
    // position would produce.
    expect(container.style.width).toBeLessThan(500);
    expect(container.style.height).toBeLessThan(500);
  });

  test('memberCount still reports the full membership in structure view, not just the visible stock/flow subset', () => {
    const { nodes } = buildGraphFromModel(modelWithSubModel(), { useStructureNodes: true });
    expect(nodes.find(n => n.id === 'subModel:sm1').data.memberCount).toBe(2); // s1 + a1
  });

  test('a sub-model whose only members are hidden in structure view produces no container there, though it does in Design view', () => {
    const model = {
      stocks: [], flows: [], auxiliaries: [{ id: 'a1', name: 'A', subModelId: 'sm1' }], constants: [],
      subModels: [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: null }],
      graph: { nodes: { a1: { x: 100, y: 100 } }, subModelLayout: {} },
    };
    expect(buildGraphFromModel(model).nodes.find(n => n.id === 'subModel:sm1')).toBeDefined();
    expect(buildGraphFromModel(model, { useStructureNodes: true }).nodes.find(n => n.id === 'subModel:sm1')).toBeUndefined();
  });

  test('omitting useStructureNodes produces byte-identical output to today', () => {
    const model = modelWithSubModel();
    expect(buildGraphFromModel(model, { useStructureNodes: false })).toEqual(buildGraphFromModel(model));
  });
});

// A sub-model container has no geometry of its own — it auto-fits to its
// members (ADR-024's Figma-"Group" semantics). buildGraphFromModel only
// re-runs on a STRUCTURAL model change (structureKey deliberately excludes
// x/y so the rebuild never fights an in-progress drag), so the fit has to be
// recomputed from the live React Flow node array every render, or a boundary
// freezes at wherever its members were the last time the graph was rebuilt.
describe('refitSubModelContainers — boundaries track moved nodes (ADR-024)', () => {
  // The node array as React Flow holds it mid-session: a container built by
  // buildGraphFromModel plus its two members, whose positions the caller can
  // move around to simulate a drag.
  function liveNodes({ s1 = { x: 100, y: 100 }, a1 = { x: 300, y: 100 }, collapsed = false } = {}) {
    const model = {
      stocks: [{ id: 's1', name: 'S', subModelId: 'sm1' }],
      flows: [], auxiliaries: [{ id: 'a1', name: 'A', subModelId: 'sm1' }], constants: [],
      subModels: [{ id: 'sm1', name: 'Production', color: '#3498DB', headlineVariableId: null }],
      graph: { nodes: { s1, a1 }, subModelLayout: { sm1: { collapsed } } },
    };
    return buildGraphFromModel(model).nodes;
  }
  const containerOf = ns => ns.find(n => n.id === 'subModel:sm1');
  const moveNode = (ns, id, position) => ns.map(n => (n.id === id ? { ...n, position } : n));

  test('a member dragged right widens the container to keep enclosing it', () => {
    const before = liveNodes();
    const after = refitSubModelContainers(moveNode(before, 'a1', { x: 900, y: 100 }));
    expect(containerOf(after).style.width).toBeGreaterThan(containerOf(before).style.width);
    expect(containerOf(after).position.x).toBe(containerOf(before).position.x); // left edge is still s1's
  });

  test('a member dragged up and left moves the container origin with it', () => {
    const before = liveNodes();
    const after = refitSubModelContainers(moveNode(before, 's1', { x: -200, y: -50 }));
    expect(containerOf(after).position.x).toBeLessThan(containerOf(before).position.x);
    expect(containerOf(after).position.y).toBeLessThan(containerOf(before).position.y);
  });

  test('the re-fit reproduces exactly what a full rebuild at the same positions would have produced', () => {
    const dragged = moveNode(liveNodes(), 'a1', { x: 640, y: 420 });
    const refitted = containerOf(refitSubModelContainers(dragged));
    const rebuilt = containerOf(liveNodes({ a1: { x: 640, y: 420 } }));
    expect(refitted.position).toEqual(rebuilt.position);
    expect(refitted.style).toEqual(rebuilt.style);
  });

  test('a member measured taller than its kind default grows the container (live measured size wins)', () => {
    const before = liveNodes();
    const measured = before.map(n => (n.id === 'a1' ? { ...n, measured: { width: 84, height: 300 } } : n));
    expect(containerOf(refitSubModelContainers(measured)).style.height)
      .toBeGreaterThan(containerOf(before).style.height);
  });

  test('a collapsed container re-anchors to its (hidden) members without gaining a stored size', () => {
    const before = liveNodes({ collapsed: true });
    const after = refitSubModelContainers(moveNode(before, 's1', { x: 50, y: 500 }));
    expect(containerOf(after).position).not.toEqual(containerOf(before).position);
    expect(containerOf(after).style).toBeUndefined(); // still SubModelNode's own fixed collapsed box
  });

  test('returns the identical array reference when nothing moved — safe to run every render', () => {
    const ns = liveNodes();
    expect(refitSubModelContainers(ns)).toBe(ns);
  });

  test('a node array with no containers at all is passed straight through', () => {
    const ns = buildGraphFromModel(baseModel).nodes;
    expect(refitSubModelContainers(ns)).toBe(ns);
  });

  test('a ghost placement of a member never pulls on the container (primaries only, same as the build)', () => {
    const ns = liveNodes();
    const withGhost = [...ns, {
      id: toGhostNodeId('g1'), type: 'auxiliary', position: { x: 4000, y: 4000 },
      data: { id: 'a1', name: 'A', subModelId: 'sm1', isGhost: true, variableId: 'a1', ghostEntryId: 'g1' },
    }];
    expect(containerOf(refitSubModelContainers(withGhost)).style)
      .toEqual(containerOf(ns).style);
  });

  test('boundingKinds (Amounts+Flows view) fits the box to stocks/flows only', () => {
    // a1 sits far right but isn't rendered in that view, so it must not
    // stretch the box toward a position the view never draws it at.
    const ns = moveNode(liveNodes(), 'a1', { x: 2000, y: 100 });
    const structureFit = containerOf(refitSubModelContainers(ns, { boundingKinds: ['stock', 'flow'] }));
    const designFit = containerOf(refitSubModelContainers(ns));
    expect(structureFit.style.width).toBeLessThan(designFit.style.width);
  });

  test('a container whose members are all filtered out of the current view is left exactly as built', () => {
    const ns = liveNodes();
    // No stock/flow member here at all — only the auxiliary, which this view
    // doesn't render, so there is nothing to fit to.
    const auxOnly = ns.filter(n => n.id !== 's1');
    const result = refitSubModelContainers(auxOnly, { boundingKinds: ['stock', 'flow'] });
    expect(result).toBe(auxOnly);
  });
});
