import { test, expect, beforeAll, afterEach, vi } from 'vitest';
import { makeModel, makeStock, makeSubModel } from '../helpers/builders.js';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import VisualDesigner, { applySubModelFoldChanges, buildGraphFromModel, refitSubModelContainers } from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { containerRects, containerConflicts, containerOverlap, SUBMODEL_CLEARANCE } from '../../src/ui/visual-designer/subModelCollisions.js';
import { applySatelliteDocking, classifySatelliteConstants } from '../../src/ui/visual-designer/satellites.js';
import { useModelHistory } from '../../src/ui/shared/useModelHistory.js';
import { ensureImportedModelLayout } from '../../src/ui/visual-designer/layoutPipeline.js';
import { selectDiagram } from './viewMenuHelpers.js';
afterEach(() => { cleanup(); localStorage.clear(); });

function model(count = 3) {
  const subModels = Array.from({ length: count }, (_, i) => makeSubModel({ id: `g${i}`, name: `Group ${i}` }));
  const stocks = subModels.flatMap(sm => [0, 1].map(j => makeStock({ id: `${sm.id}s${j}`, name: `${sm.name} stock ${j}`, subModelId: sm.id })));
  const nodes = Object.fromEntries(stocks.map((s, i) => [s.id, { x: (i < 4 ? Math.floor(i / 2) * 200 : Math.floor(i / 2) * 700) + (i % 2) * 400, y: 0 }]));
  return makeModel({ id: 'collision-test', stocks, subModels,
    graph: { nodes, subModelLayout: Object.fromEntries(subModels.map(sm => [sm.id, { collapsed: true }])) } });
}

function rects(m, { structureView = false, measuredSizeByNodeId } = {}) {
  const nodes = buildGraphFromModel(m, { useStructureNodes: structureView, measuredSizeByNodeId }).nodes
    .map(n => measuredSizeByNodeId?.has(n.id) ? { ...n, measured: measuredSizeByNodeId.get(n.id) } : n);
  return containerRects(refitSubModelContainers(applySatelliteDocking(nodes, classifySatelliteConstants(m)), { boundingKinds: structureView ? ['stock', 'flow'] : null }));
}
function clear(m, opts) {
  const boxes = rects(m, opts);
  expect(containerConflicts(boxes, SUBMODEL_CLEARANCE)).toEqual([]);
  return boxes;
}
function offsets(before, after, group, key = 'nodes') {
  return before.stocks.filter(s => s.subModelId === group).map(s => ({
    x: after.graph[key][s.id].x - before.graph[key][s.id].x,
    y: after.graph[key][s.id].y - before.graph[key][s.id].y,
  }));
}

test('expansion anchors the selected members and translates only colliding neighbours rigidly', () => {
  const before = model();
  const saved = structuredClone(before);
  const after = applySubModelFoldChanges(before, { g0: false });
  clear(after);
  expect(offsets(before, after, 'g0')).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  const moved = offsets(before, after, 'g1');
  expect(moved[0]).toEqual(moved[1]);
  expect(moved[0]).not.toEqual({ x: 0, y: 0 });
  expect(offsets(before, after, 'g2')).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  expect(after.stocks).toBe(before.stocks);
  expect(after.causalLinks).toBe(before.causalLinks);
  expect(after.graph.pinnedIds).toBeUndefined();
  expect(after.graph.ghosts).toBeUndefined();
  expect(before).toEqual(saved);
});

test('successive expansion and Expand all support mixed fold states deterministically', () => {
  const before = model();
  const first = applySubModelFoldChanges(before, { g0: false });
  clear(first);
  const second = applySubModelFoldChanges(first, { g1: false });
  clear(second);
  expect(second.graph.subModelLayout.g2.collapsed).toBe(true);
  const all = { g0: false, g1: false, g2: false };
  expect(applySubModelFoldChanges(before, all)).toEqual(applySubModelFoldChanges(before, all));
  clear(applySubModelFoldChanges(before, all));
  expect(applySubModelFoldChanges(second, { g1: false })).toEqual(second);
});

test('collapse leaves unrelated groups and resolved positions untouched', () => {
  const expanded = applySubModelFoldChanges(model(), { g0: false });
  const after = applySubModelFoldChanges(expanded, { g0: true });
  clear(after);
  expect(after.graph.nodes).toBe(expanded.graph.nodes);
});

test('pre-existing movable overlaps elsewhere are repaired without packing other distant groups', () => {
  const before = model(5);
  before.graph.nodes.g3s0 = { ...before.graph.nodes.g2s0 };
  before.graph.nodes.g3s1 = { ...before.graph.nodes.g2s1 };
  const after = applySubModelFoldChanges(before, { g0: false });
  clear(after);
  expect(offsets(before, after, 'g4')).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  expect(offsets(before, after, 'g3')[0]).not.toEqual({ x: 0, y: 0 });
});

test('an unpinned target moves around a fixed neighbour when anchoring it is impossible', () => {
  const before = model();
  before.graph.pinnedIds = ['g1s0'];
  const after = applySubModelFoldChanges(before, { g0: false });
  clear(after);
  expect(offsets(before, after, 'g1')).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  expect(offsets(before, after, 'g0')[0]).not.toEqual({ x: 0, y: 0 });
  expect(after.graph.pinnedIds).toBe(before.graph.pinnedIds);
});

test('two pinned groups keep their positions and their unresolved overlap is detectable', () => {
  const before = model();
  before.graph.pinnedIds = ['g0s0', 'g1s0'];
  const after = applySubModelFoldChanges(before, { g0: false });
  expect(after.graph.nodes).toBe(before.graph.nodes);
  expect(containerConflicts(rects(after)).map(pair => pair.map(r => r.id))).toEqual([['g0', 'g1']]);
  expect(after.graph.pinnedIds).toBe(before.graph.pinnedIds);
});

test('measured internal node extents and existing collapsed label dimensions are respected', () => {
  const before = model();
  const measuredSizeByNodeId = new Map([['g0s0', { width: 700, height: 270 }]]);
  const liveNodes = [{ id: 'subModel:g1', type: 'subModel', data: { collapsed: true }, measured: { width: 160, height: 240 } }];
  const after = applySubModelFoldChanges(before, { g0: false }, { measuredSizeByNodeId, liveNodes });
  const boxes = rects(after, { measuredSizeByNodeId });
  boxes.find(b => b.id === 'g1').height = 240;
  expect(containerConflicts(boxes, SUBMODEL_CLEARANCE)).toEqual([]);
});

test('eligible ghosts keep identity and metadata and follow their owner by the same translation', () => {
  const before = model();
  before.auxiliaries = [{ id: 'aux', name: 'Aux', equation: '1', subModelId: 'g1' }];
  before.graph.nodes.aux = { x: 200, y: 0 };
  before.graph.ghosts = [{ id: 'user', variableId: 'aux', x: 800, y: 400, note: 'keep' }];
  const after = applySubModelFoldChanges(before, { g0: false });
  clear(after);
  const delta = offsets(before, after, 'g1')[0];
  expect(after.graph.ghosts).toEqual([{ id: 'user', variableId: 'aux', x: 800 + delta.x, y: 400 + delta.y, note: 'keep' }]);
  expect(after.graph.pinnedIds).toBeUndefined();
  before.graph.pinnedIds = ['ghost:user'];
  const pinned = applySubModelFoldChanges(before, { g0: false });
  expect(pinned.graph.ghosts).toBe(before.graph.ghosts);
  expect(offsets(before, pinned, 'g1')).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  clear(pinned);
});

test('Stocks & flows translates only that diagram and respects its independent pins', () => {
  const before = model();
  before.graph.structureNodes = structuredClone(before.graph.nodes);
  before.graph.pinnedIds = ['g1s0']; // Full diagram pin must not lock Structure
  const after = applySubModelFoldChanges(before, { g0: false }, { structureView: true });
  clear(after, { structureView: true });
  expect(after.graph.nodes).toBe(before.graph.nodes);
  expect(offsets(before, after, 'g1', 'structureNodes')[0]).not.toEqual({ x: 0, y: 0 });
  expect(after.graph.structurePinnedIds).toBeUndefined();
});

test('hidden groups are never moved and resolved coordinates survive save/reload', () => {
  const before = model();
  const hidden = applySubModelFoldChanges(before, { g0: false }, { hiddenSubModelIds: new Set(['g1']) });
  expect(hidden.graph.nodes).toBe(before.graph.nodes);
  const after = applySubModelFoldChanges(before, { g0: false });
  const reloaded = ensureImportedModelLayout(JSON.parse(JSON.stringify(after)));
  expect(reloaded).toEqual(after);
  clear(reloaded);
});

test('balanced initial layout remains compatible with expansion and protects its unassigned region', () => {
  const before = model(12);
  before.graph.nodes = {};
  before.stocks.push({ id: 'unassigned', name: 'Unassigned', initialEquation: '0' });
  const initial = ensureImportedModelLayout(before);
  initial.graph.pinnedIds = ['g1s0'];
  const pin = initial.graph.nodes.g1s0;
  const expanded = applySubModelFoldChanges(initial, { g0: false });
  const boxes = clear(expanded);
  const orphan = { ...expanded.graph.nodes.unassigned, width: 140, height: 60 };
  expect(boxes.some(r => containerOverlap(r, orphan))).toBe(false);
  expect(expanded.graph.nodes.unassigned).toBe(initial.graph.nodes.unassigned);
  expect(expanded.graph.nodes.g1s0).toBe(pin);
  const collapsed = applySubModelFoldChanges(expanded, { g0: true });
  clear(collapsed);
  expect(collapsed.graph.nodes).toBe(expanded.graph.nodes);
});

test('explicit Reset all gives saved models balanced visible placement without rewriting them on open', () => {
  const saved = model(12);
  expect(ensureImportedModelLayout(saved)).toBe(saved);
  const onChange = vi.fn();
  render(<VisualDesigner model={saved} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
  fireEvent.click(screen.getByText('Reset all (includes pinned…)'));
  fireEvent.click(screen.getByRole('button', { name: 'Reset all', exact: true }));
  expect(onChange).toHaveBeenCalledTimes(1);
  const after = onChange.mock.calls[0][0];
  const boxes = clear(after);
  expect(new Set(boxes.map(r => r.x)).size).toBeGreaterThan(1);
  expect(new Set(boxes.map(r => r.y)).size).toBeGreaterThan(1);
  expect(saved.graph.nodes).not.toEqual(after.graph.nodes);
});

test('a collapse that grows a compact label box still resolves the actual container collision', () => {
  const before = { stocks: [], flows: [], auxiliaries: [], tableFunctions: [], causalLinks: [],
    constants: [{ id: 'a', name: 'A', value: 1, subModelId: 'g0' }, { id: 'b', name: 'B', value: 2, subModelId: 'g1' }],
    subModels: [{ id: 'g0', name: 'A' }, { id: 'g1', name: 'B' }],
    graph: { nodes: { a: { x: 0, y: 0 }, b: { x: 155, y: 0 } }, subModelLayout: { g0: { collapsed: false }, g1: { collapsed: true } } } };
  const after = applySubModelFoldChanges(before, { g0: true });
  clear(after);
  expect(after.graph.nodes.a).toEqual(before.graph.nodes.a);
  expect(after.graph.nodes.b).not.toEqual(before.graph.nodes.b);
});

test('cross-sub-model docking separates containers without breaking ownership or internal offsets', () => {
  const before = model();
  before.graph.subModelLayout.g1.collapsed = false; // the foreign chip must actually be visible
  before.auxiliaries = [{ id: 'consumer', name: 'Consumer', equation: 'Rate', subModelId: 'g0' }];
  before.constants = [{ id: 'rate', name: 'Rate', value: 1, subModelId: 'g1' }];
  before.graph.nodes.consumer = { x: 0, y: 100 };
  before.graph.nodes.rate = { x: 300, y: 100 };
  const after = applySubModelFoldChanges(before, { g0: false });
  expect(after.graph.nodes.consumer).toEqual(before.graph.nodes.consumer);
  const delta = offsets(before, after, 'g1')[0];
  expect(after.graph.nodes.rate).toEqual({ x: before.graph.nodes.rate.x + delta.x, y: before.graph.nodes.rate.y + delta.y });
  expect(after.constants).toBe(before.constants);
  clear(after);
  expect(after.graph.pinnedIds).toBeUndefined();
  const pinned = { ...before, graph: { ...before.graph, pinnedIds: ['rate'] } };
  const fixed = applySubModelFoldChanges(pinned, { g0: false });
  expect(fixed.graph.nodes).toBe(pinned.graph.nodes);
  expect(fixed.graph.pinnedIds).toBe(pinned.graph.pinnedIds);
  expect(containerConflicts(rects(fixed)).length).toBeGreaterThan(0);
});

test('expansion avoids a cross-owned satellite row in the unassigned region', () => {
  const before = model(2);
  before.graph.subModelLayout.g1.collapsed = false;
  before.auxiliaries = [{ id: 'free', name: 'Free', equation: 'C0 + C1 + C2 + C3' }];
  before.constants = Array.from({ length: 4 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, value: 1, subModelId: 'g1' }));
  before.graph.nodes.free = { x: 1000, y: 1000 };
  before.constants.forEach((c, i) => { before.graph.nodes[c.id] = { x: 10000 + i * 100, y: 10000 }; });
  before.graph.nodes.g1s0 = { x: 10000, y: 0 };
  before.graph.nodes.g1s1 = { x: 10400, y: 0 };
  const chips = applySatelliteDocking(buildGraphFromModel(before).nodes, classifySatelliteConstants(before)).filter(n => n.data?.docked);
  before.graph.nodes.g0s0 = { x: chips[0].position.x, y: chips[0].position.y + 52 };
  before.graph.nodes.g0s1 = { x: chips[0].position.x + 400, y: chips[0].position.y + 52 };
  const after = applySubModelFoldChanges(before, { g0: false });
  const boxes = clear(after);
  for (const chip of chips) expect(boxes.some(r => containerOverlap(r, { ...chip.position, width: 64, height: 22 }))).toBe(false);
  expect(after.graph.nodes.free).toBe(before.graph.nodes.free);
  expect(after.constants).toBe(before.constants);
});

test('large-model fold resolution is bounded and leaves distant groups unchanged', () => {
  const before = model(300);
  const start = performance.now();
  const after = applySubModelFoldChanges(before, { g0: false });
  expect(performance.now() - start).toBeLessThan(3000);
  clear(after);
  expect(after.graph.nodes.g299s0).toBe(before.graph.nodes.g299s0);
}, 10000);

function HistoryHarness({ initial, onChange }) {
  const h = useModelHistory(initial);
  return <><button onClick={h.undo}>Undo fold</button><button onClick={h.redo}>Redo fold</button>
    <output data-testid="saved-model">{JSON.stringify(h.model)}</output>
    <VisualDesigner model={h.model} historyRestoreToken={h.restoreToken} onChange={m => { onChange(m); h.pushChange(m); }} />
  </>;
}

test('UI expansion, collision resolution, Undo and Redo form one persisted action', () => {
  const before = model();
  const onChange = vi.fn();
  const { container } = render(<HistoryHarness initial={before} onChange={onChange} />);
  const group = container.querySelector('.react-flow__node[data-id="subModel:g0"]');
  fireEvent.click(within(group).getByTitle('Expand sub-model'));
  expect(onChange).toHaveBeenCalledTimes(1);
  const resolved = JSON.parse(screen.getByTestId('saved-model').textContent);
  clear(resolved);
  fireEvent.click(screen.getByText('Undo fold'));
  expect(JSON.parse(screen.getByTestId('saved-model').textContent)).toEqual(before);
  fireEvent.click(screen.getByText('Redo fold'));
  expect(JSON.parse(screen.getByTestId('saved-model').textContent)).toEqual(resolved);
});

test.each([false, true])('whole-diagram Tidy is balanced, repeatable and undoable with structure view %s', structureView => {
  const before = model(12);
  before.graph.structureNodes = Object.fromEntries(before.stocks.map((v, i) => [v.id, { x: (i % 2) * 400, y: Math.floor(i / 2) * 300 }]));
  before.graph.pinnedIds = ['g2s0'];
  before.graph.structurePinnedIds = ['g3s0'];
  const onChange = vi.fn();
  const mounted = render(<HistoryHarness initial={before} onChange={onChange} />);
  if (structureView) selectDiagram('Stocks & flows');
  const tidy = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Layout', exact: true }));
    fireEvent.click(screen.getByText(structureView ? 'Tidy stocks & flows' : 'Tidy unpinned'));
  };
  tidy();
  expect(onChange).toHaveBeenCalledTimes(1);
  const after = JSON.parse(screen.getByTestId('saved-model').textContent);
  const boxes = clear(after, { structureView });
  expect(new Set(boxes.map(r => r.x)).size).toBeGreaterThan(1);
  expect(new Set(boxes.map(r => r.y)).size).toBeGreaterThan(1);
  if (structureView) {
    expect(after.graph.nodes).toEqual(before.graph.nodes);
    expect(after.graph.pinnedIds).toEqual(before.graph.pinnedIds);
    expect(after.graph.structurePinnedIds).toEqual([]); // explicit structure Tidy retains its reset semantics
  } else {
    expect(after.graph.nodes.g2s0).toEqual(before.graph.nodes.g2s0);
    expect(after.graph.pinnedIds).toEqual(before.graph.pinnedIds);
    expect(after.graph.structureNodes).toEqual(before.graph.structureNodes);
    expect(after.graph.structurePinnedIds).toEqual(before.graph.structurePinnedIds);
  }
  fireEvent.click(screen.getByText('Undo fold'));
  expect(JSON.parse(screen.getByTestId('saved-model').textContent)).toEqual(before);
  fireEvent.click(screen.getByText('Redo fold'));
  expect(JSON.parse(screen.getByTestId('saved-model').textContent)).toEqual(after);
  tidy();
  expect(JSON.parse(screen.getByTestId('saved-model').textContent).graph).toEqual(after.graph);
  mounted.unmount();
  const reopenedChange = vi.fn();
  const reopened = render(<VisualDesigner model={JSON.parse(JSON.stringify(after))} onChange={reopenedChange} />);
  expect(reopenedChange).not.toHaveBeenCalled();
  const expected = boxes.find(r => r.id === 'g0');
  const transform = reopened.container.querySelector('[data-id="subModel:g0"]').style.transform;
  const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(transform);
  expect(Number(match[1])).toBeCloseTo(expected.x, 6);
  expect(Number(match[2])).toBeCloseTo(expected.y, 6);
});

test.each([false, true])('flattened Tidy packs displayed members without rewriting saved folds in structure view %s', structureView => {
  const before = model(6);
  before.graph.structureNodes = { ...before.graph.nodes };
  localStorage.setItem(`sd.viewPrefs.${before.id}`, JSON.stringify({ structureView, flattenSubModels: true, visibleTypes: ['stock', 'flow'] }));
  const onChange = vi.fn();
  const { container } = render(<VisualDesigner model={before} onChange={onChange} />);
  expect(container.querySelector('[data-id="subModel:g0"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Layout', exact: true }));
  fireEvent.click(screen.getByText(structureView ? 'Tidy stocks & flows' : 'Tidy unpinned'));
  const after = onChange.mock.calls[0][0];
  expect(after.graph.subModelLayout).toBe(before.graph.subModelLayout);
  const unfolded = { ...after, graph: { ...after.graph, subModelLayout: Object.fromEntries(before.subModels.map(sm => [sm.id, { collapsed: false }])) } };
  clear(unfolded, { structureView });
});

test('cross-owned satellite folding, collision repair and history preserve logical membership and ghosts', () => {
  const before = model();
  before.graph.subModelLayout.g1.collapsed = false;
  before.auxiliaries = [{ id: 'consumer', name: 'Consumer', equation: 'Rate', subModelId: 'g0' }];
  before.constants = [{ id: 'rate', name: 'Rate', value: 1, subModelId: 'g1' }];
  before.graph.nodes.consumer = { x: 0, y: 100 };
  before.graph.nodes.rate = { x: 300, y: 100 };
  before.graph.ghosts = [{ id: 'g', variableId: 'rate', x: 3000, y: 3000, note: 'manual' }];
  before.graph.structureNodes = { g0s0: { x: 6000, y: 8000 } };
  localStorage.setItem(`sd.viewPrefs.${before.id}`, JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary', 'constant'] }));
  const onChange = vi.fn();
  const { container } = render(<HistoryHarness initial={before} onChange={onChange} />);
  fireEvent.click(within(container.querySelector('[data-id="subModel:g0"]')).getByTitle('Expand sub-model'));
  expect(onChange).toHaveBeenCalledTimes(1);
  const resolved = JSON.parse(screen.getByTestId('saved-model').textContent);
  clear(resolved);
  expect(resolved.constants).toEqual(before.constants);
  expect(resolved.graph.structureNodes).toEqual(before.graph.structureNodes);
  const dx = resolved.graph.nodes.rate.x - before.graph.nodes.rate.x;
  const dy = resolved.graph.nodes.rate.y - before.graph.nodes.rate.y;
  expect(resolved.graph.ghosts).toEqual(before.graph.ghosts.map(g => ({ ...g, x: g.x + dx, y: g.y + dy })));
  fireEvent.click(screen.getByText('Undo fold'));
  expect(JSON.parse(screen.getByTestId('saved-model').textContent)).toEqual(before);
  fireEvent.click(screen.getByText('Redo fold'));
  expect(JSON.parse(screen.getByTestId('saved-model').textContent)).toEqual(resolved);
});

test('fixed container conflicts are reported by name without repeated writes', () => {
  const before = model();
  before.graph.pinnedIds = ['g0s0', 'g1s0'];
  const after = applySubModelFoldChanges(before, { g0: false });
  const onChange = vi.fn();
  const { rerender } = render(<VisualDesigner model={after} onChange={onChange} />);
  expect(screen.getByText('1 sub-model overlap unresolved')).toBeTruthy();
  expect(document.body.textContent).toContain('Group 0 ↔ Group 1');
  rerender(<VisualDesigner model={after} onChange={onChange} />);
  expect(onChange).not.toHaveBeenCalled();
});
