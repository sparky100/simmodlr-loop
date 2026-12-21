import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner, {
  buildMovedNodesGraphPatch, containerMemberMoves, buildGraphFromModel, structureNodesOrSeed,
} from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { applySatelliteDocking, classifySatelliteConstants } from '../../src/ui/visual-designer/satellites.js';
import { ensureImportedModelLayout } from '../../src/ui/visual-designer/layoutPipeline.js';

// Layouts the modeller arranged by hand must survive: multi-node drags,
// the first drag in a never-saved Stocks & flows diagram, separate pins per
// diagram, tidying while sub-models are hidden, and moving a whole
// sub-model (expanded or collapsed).

const VIEW_PREFS_KEY = 'sd.viewPrefs.persistTest';
afterEach(() => { cleanup(); localStorage.clear(); });

function model(overrides = {}) {
  return {
    id: 'persistTest',
    stocks: [{ id: 's1', name: 'S1', initialEquation: '1', subModelId: 'sm_a' }, { id: 's2', name: 'S2', initialEquation: '1', subModelId: 'sm_b' }],
    flows: [
      { id: 'f1', name: 'F1', equation: '1', sourceStockId: null, destStockId: 's1', subModelId: 'sm_a' },
      { id: 'f2', name: 'F2', equation: '1', sourceStockId: null, destStockId: 's2', subModelId: 'sm_b' },
    ],
    auxiliaries: [
      { id: 'a1', name: 'A1', equation: 's1', subModelId: 'sm_a' },
      { id: 'a2', name: 'A2', equation: 's2', subModelId: 'sm_b' },
    ],
    constants: [], tableFunctions: [],
    causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'a1' }, { id: 'cl2', fromId: 's2', toId: 'a2' }],
    subModels: [{ id: 'sm_a', name: 'Alpha', color: '#3498DB' }, { id: 'sm_b', name: 'Beta', color: '#F59E0B' }],
    graph: { nodes: { s1: { x: 0, y: 0 }, f1: { x: 200, y: 0 }, s2: { x: 0, y: 500 }, f2: { x: 200, y: 500 }, a1: { x: 0, y: 100 }, a2: { x: 0, y: 600 } } },
    experimentDefaults: {},
    ...overrides,
  };
}

const node = (id, type, x, y, data = {}) => ({ id, type, position: { x, y }, data });

test('logical and consumer group drags preserve separate satellite anchors, ghosts and view maps', () => {
  const original = model();
  original.constants = [{ id: 'parameter', name: 'Parameter', value: 1, subModelId: 'sm_a' }];
  original.auxiliaries = original.auxiliaries.map(a => a.id === 'a2' ? { ...a, equation: 'Parameter' } : a);
  original.graph = { ...original.graph, nodes: { ...original.graph.nodes, parameter: { x: -300, y: 120 } },
    structureNodes: { s1: { x: 8000, y: 9000 } }, structurePinnedIds: ['s1'],
    ghosts: [{ id: 'manual', variableId: 'parameter', x: 7000, y: 5000, note: 'keep' },
      { id: 'legacyFlow', variableId: 'f1', x: 9000, y: 8000, note: 'legacy' }] };
  const drawnChip = m => applySatelliteDocking(buildGraphFromModel(m).nodes, classifySatelliteConstants(m)).find(n => n.id === 'parameter');
  const moveGroup = owner => {
    const ns = buildGraphFromModel(original).nodes;
    const group = ns.find(n => n.id === `subModel:${owner}`);
    const moved = containerMemberMoves(ns, new Map(ns.map(n => [n.id, n.position])),
      [{ ...group, position: { x: group.position.x + 150, y: group.position.y + 75 } }]);
    return { ...original, graph: buildMovedNodesGraphPatch(original, moved) };
  };
  const logical = moveGroup('sm_a');
  expect(logical.graph.nodes.parameter).toEqual({ x: -150, y: 195 });
  expect(drawnChip(logical).position).toEqual(drawnChip(original).position);
  expect(logical.constants).toBe(original.constants);
  const consumer = moveGroup('sm_b');
  expect(consumer.graph.nodes.parameter).toBe(original.graph.nodes.parameter);
  expect(drawnChip(consumer).position).toEqual({ x: drawnChip(original).position.x + 150, y: drawnChip(original).position.y + 75 });
  expect(consumer.graph.ghosts).toBe(original.graph.ghosts);
  expect(consumer.graph.structureNodes).toBe(original.graph.structureNodes);
  expect(consumer.graph.structurePinnedIds).toBe(original.graph.structurePinnedIds);
  const undocked = { ...logical, auxiliaries: [...logical.auxiliaries, { id: 'other', name: 'Other', equation: 'Parameter' }] };
  expect(classifySatelliteConstants(undocked).has('parameter')).toBe(false);
  expect(drawnChip(undocked).position).toEqual(logical.graph.nodes.parameter);
  const saved = JSON.parse(JSON.stringify(consumer));
  expect(ensureImportedModelLayout(saved).graph.nodes).toEqual(saved.graph.nodes);
  expect(ensureImportedModelLayout({ ...original, graph: { ...original.graph, nodes: { parameter: original.graph.nodes.parameter } } }).graph.nodes.parameter)
    .toBe(original.graph.nodes.parameter);
});

describe('buildMovedNodesGraphPatch', () => {
  test('writes every node of a multi-node drag, not only the grabbed one, and pins them', () => {
    const m = model();
    const graph = buildMovedNodesGraphPatch(m, [node('s1', 'stock', 10, 20), node('a1', 'auxiliary', 30, 40), node('f1', 'flow', 50, 60)]);
    expect(graph.nodes.s1).toEqual({ x: 10, y: 20 });
    expect(graph.nodes.a1).toEqual({ x: 30, y: 40 });
    expect(graph.nodes.f1).toEqual({ x: 50, y: 60 });
    expect(graph.nodes.s2).toEqual({ x: 0, y: 500 });
    expect(new Set(graph.pinnedIds)).toEqual(new Set(['s1', 'a1', 'f1']));
  });

  test('ignores sub-model containers and writes ghosts into graph.ghosts', () => {
    const m = model({ graph: { ...model().graph, ghosts: [{ id: 'g1', variableId: 'a1', x: 0, y: 0 }] } });
    const graph = buildMovedNodesGraphPatch(m, [node('subModel:sm_a', 'subModel', 5, 5), node('ghost:g1', 'auxiliary', 70, 80)]);
    expect(graph.nodes['subModel:sm_a']).toBeUndefined();
    expect(graph.ghosts[0]).toMatchObject({ x: 70, y: 80 });
    expect(graph.pinnedIds).toEqual(['ghost:g1']);
  });

  test('Stocks & flows: the first drag starts from the tidied layout, so other stocks/flows keep their place', () => {
    const m = model();
    const seeded = structureNodesOrSeed(m);
    const graph = buildMovedNodesGraphPatch(m, [node('s1', 'stock', 999, 999)], { structureView: true });
    expect(graph.structureNodes.s1).toEqual({ x: 999, y: 999 });
    for (const id of ['f1', 's2', 'f2']) expect(graph.structureNodes[id]).toEqual(seeded[id]);
    // The Full diagram is untouched and its pins are separate.
    expect(graph.nodes).toEqual(m.graph.nodes);
    expect(graph.structurePinnedIds).toEqual(['s1']);
    expect(graph.pinnedIds).toBeUndefined();
  });
});

describe('Stocks & flows positions', () => {
  test('a stock/flow missing from a partly saved structure layout uses its Full position, not a stacked default', () => {
    const m = model({ graph: { ...model().graph, structureNodes: { s1: { x: 7, y: 7 } } } });
    const { nodes } = buildGraphFromModel(m, { useStructureNodes: true });
    expect(nodes.find(n => n.id === 's1').position).toEqual({ x: 7, y: 7 });
    expect(nodes.find(n => n.id === 's2').position).toEqual({ x: 0, y: 500 });
  });
});

describe('containerMemberMoves', () => {
  const live = [
    node('subModel:sm_a', 'subModel', -24, -76),
    node('s1', 'stock', 0, 0, { subModelId: 'sm_a' }),
    { ...node('a1', 'auxiliary', 0, 100, { subModelId: 'sm_a' }), hidden: true },
    node('s2', 'stock', 0, 500, { subModelId: 'sm_b' }),
  ];
  const start = new Map(live.map(n => [n.id, n.position]));

  test('moves every member by the container offset, hidden (collapsed) ones included', () => {
    const moves = containerMemberMoves(live, start, [node('subModel:sm_a', 'subModel', 76, -26)]);
    const byId = Object.fromEntries(moves.map(m => [m.id, m.position]));
    expect(byId).toEqual({ s1: { x: 100, y: 50 }, a1: { x: 100, y: 150 } });
  });

  test('members already in the dragged selection are left to React Flow', () => {
    const moves = containerMemberMoves(live, start, [node('subModel:sm_a', 'subModel', 76, -26), node('s1', 'stock', 100, 50)]);
    expect(moves.map(m => m.id)).toEqual(['a1']);
  });

  test('in Stocks & flows only stocks and flows move', () => {
    const moves = containerMemberMoves(live, start, [node('subModel:sm_a', 'subModel', 76, -26)], { structureView: true });
    expect(moves.map(m => m.id)).toEqual(['s1']);
  });
});

describe('Tidy while sub-models are hidden', () => {
  test('Stocks & flows tidy only clears the shown lane pins', () => {
    localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ structureView: true, visibleTypes: ['stock', 'flow'], hiddenSubModelIds: ['sm_b'] }));
    const m = model({ graph: { ...model().graph, structureNodes: { ...model().graph.nodes }, structurePinnedIds: ['s1', 'f1', 's2', 'f2'], pinnedIds: ['a1'] } });
    const onChange = vi.fn();
    render(<VisualDesigner model={m} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(screen.getByText('Tidy stocks & flows'));
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.structurePinnedIds).toEqual(['s2', 'f2']);
    expect(patch.graph.structureNodes.s2).toEqual(m.graph.structureNodes.s2);
    expect(patch.graph.structureNodes.f2).toEqual(m.graph.structureNodes.f2);
    expect(patch.graph.pinnedIds).toBe(m.graph.pinnedIds);
  });
  test('a hidden sub-model\'s members keep their exact positions', () => {
    localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary'], showCausalLinks: true, hiddenSubModelIds: ['sm_b'] }));
    const onChange = vi.fn();
    render(<VisualDesigner model={model()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(screen.getByText('Tidy unpinned (shown sub-models)'));
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.nodes.s2).toEqual({ x: 0, y: 500 });
    expect(patch.graph.nodes.f2).toEqual({ x: 200, y: 500 });
    expect(patch.graph.nodes.a2).toEqual({ x: 0, y: 600 });
  });

  test('Reset all keeps a hidden sub-model\'s pins', () => {
    localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary'], showCausalLinks: true, hiddenSubModelIds: ['sm_b'] }));
    const onChange = vi.fn();
    render(<VisualDesigner model={model({ graph: { ...model().graph, pinnedIds: ['s1', 's2'] } })} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(screen.getByText('Reset all (includes pinned…)'));
    fireEvent.click(screen.getAllByRole('button').find(b => /reset|re-layout/i.test(b.textContent) && b.closest('[role="dialog"], [role="alertdialog"]')));
    const patch = onChange.mock.calls.at(-1)[0];
    expect(patch.graph.pinnedIds).toEqual(['s2']);
    expect(patch.graph.nodes.s2).toEqual({ x: 0, y: 500 });
  });
});

describe('Tidy one sub-model', () => {
  test('re-arranges its hand-placed members, unpins them, and leaves other sub-models alone', () => {
    const onChange = vi.fn();
    const m = model({ graph: { ...model().graph, nodes: { ...model().graph.nodes, a1: { x: 900, y: 900 } }, pinnedIds: ['a1', 's2'] } });
    const { container } = render(<VisualDesigner model={m} onChange={onChange} />);
    fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="subModel:sm_a"]'));
    expect(screen.getByText('Tidy this sub-model').title).toContain('clear primary-variable pins');
    fireEvent.click(screen.getByText('Tidy this sub-model'));
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.nodes.a1).not.toEqual({ x: 900, y: 900 });
    expect(patch.graph.nodes.s2).toEqual({ x: 0, y: 500 });
    // Unpinning is part of tidying this sub-model — but only this one.
    expect(patch.graph.pinnedIds).toEqual(['s2']);
  });
});

test('a ghost drag pins its instance independently and preserves its source and metadata', () => {
  const m = model({ graph: { ...model().graph, pinnedIds: ['s2'], ghosts: [{ id: 'g', variableId: 'a1', x: 1, y: 2, note: 'keep' }] } });
  const graph = buildMovedNodesGraphPatch(m, [node('ghost:g', 'auxiliary', 400, 500)]);
  expect(graph.pinnedIds).toEqual(['s2', 'ghost:g']);
  expect(graph.nodes.a1).toBe(m.graph.nodes.a1);
  expect(graph.ghosts).toEqual([{ id: 'g', variableId: 'a1', x: 400, y: 500, note: 'keep' }]);
  expect(m.graph.ghosts[0].x).toBe(1);
});

test('manual sub-model movement carries relative positions and pins moved primary and ghost instances', () => {
  const m = model({ graph: { ...model().graph, ghosts: [{ id: 'g', variableId: 'a1', x: 300, y: 100 }] } });
  const live = [node('subModel:sm_a', 'subModel', 0, 0), node('s1', 'stock', 0, 0, { subModelId: 'sm_a' }),
    node('a1', 'auxiliary', 0, 100, { subModelId: 'sm_a' }), node('ghost:g', 'auxiliary', 300, 100, { subModelId: 'sm_a' })];
  const moves = containerMemberMoves(live, new Map(live.map(n => [n.id, n.position])), [node('subModel:sm_a', 'subModel', 50, 70)]);
  const graph = buildMovedNodesGraphPatch(m, moves);
  expect(graph.nodes.s1).toEqual({ x: 50, y: 70 });
  expect(graph.nodes.a1).toEqual({ x: 50, y: 170 });
  expect(graph.ghosts[0]).toMatchObject({ x: 350, y: 170 });
  expect(new Set(graph.pinnedIds)).toEqual(new Set(['s1', 'a1', 'ghost:g']));
});
