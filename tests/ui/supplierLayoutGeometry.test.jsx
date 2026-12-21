import { test, expect } from 'vitest';
import topology from '../fixtures/supplier-layout-topology.json';
import { ensureImportedModelLayout, runSDAwareLayoutPipeline } from '../../src/ui/visual-designer/layoutPipeline.js';
import { initialSubModelGeometry, balanceInitialSubModels, computeBalancedStructureLayout } from '../../src/ui/visual-designer/initialSubModelLayout.js';
import { buildGraphFromModel, applySubModelFoldChanges } from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { classifySatelliteConstants, applySatelliteDocking } from '../../src/ui/visual-designer/satellites.js';
import { refitSubModelContainers, containerRects, containerConflicts, fixedSubModels } from '../../src/ui/visual-designer/subModelCollisions.js';

const kinds = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions'];
function drawn(model, visibleTypes = null) {
  return refitSubModelContainers(applySatelliteDocking(buildGraphFromModel(model).nodes,
    classifySatelliteConstants(model), { visibleTypes }), { boundingKinds: visibleTypes, anchorKinds: null });
}
const expandAll = Object.fromEntries(topology.subModels.map(sm => [sm.id, false]));
// Preparing the 385-variable supplier topology is expensive and deterministic.
// Compute the initial layout once and reuse it across the cases; tests either
// read it or copy it before changing fold state.
const initialLayout = ensureImportedModelLayout(topology);

function footprint(rects) {
  return { width: Math.max(...rects.map(r => r.x + r.width)) - Math.min(...rects.map(r => r.x)),
    height: Math.max(...rects.map(r => r.y + r.height)) - Math.min(...rects.map(r => r.y)) };
}

test.each(['collapsed', 'mixed', 'expanded'])('supplier %s packing is balanced, non-overlapping and stable across repeated Tidy in both diagrams', state => {
  const initial = initialLayout;
  const groups = [...new Set(topology.stocks.map(v => v.subModelId))];
  const m = { ...initial, graph: { ...initial.graph, subModelLayout: Object.fromEntries(topology.subModels.map(sm =>
    [sm.id, { collapsed: state === 'collapsed' || (state === 'mixed' && !groups.slice(0, 3).includes(sm.id)) }])) } };
  const structureNodes = computeBalancedStructureLayout(m);
  const structure = { ...m, graph: { ...m.graph, structureNodes } };
  const boxes = containerRects(refitSubModelContainers(buildGraphFromModel(structure, { useStructureNodes: true }).nodes,
    { boundingKinds: ['stock', 'flow'] }));
  expect(boxes).toHaveLength(8);
  expect(containerConflicts(boxes)).toEqual([]);
  const b = footprint(boxes);
  expect(b.width / b.height).toBeGreaterThan(0.6);
  expect(b.width / b.height).toBeLessThan(3);
  if (state === 'collapsed') {
    expect(new Set(boxes.map(r => r.x)).size).toBeGreaterThan(1);
    expect(new Set(boxes.map(r => r.y)).size).toBeGreaterThan(1);
    expect(b.height).toBeLessThan(1000);
  }
  expect(computeBalancedStructureLayout(structure)).toEqual(structureNodes);
  expect(structure.graph.nodes).toBe(initial.graph.nodes);
  function tidyFull(model) {
    const members = initialSubModelGeometry(model).nodes;
    const anchorIds = new Set(members.filter(n => model.graph.subModelLayout[n.data.subModelId]?.collapsed ? !n.data.docked : !n.hidden).map(n => n.id));
    const layout = runSDAwareLayoutPipeline(model, { existingPositions: model.graph.nodes, anchorIds });
    const prepared = { ...model, graph: { ...model.graph, nodes: layout.mergedNodes } };
    return { ...prepared, graph: { ...prepared.graph, nodes: balanceInitialSubModels(prepared, { previousPositions: model.graph.nodes }) } };
  }
  const full = tidyFull(structure);
  expect(containerConflicts(containerRects(drawn(full)))).toEqual([]);
  const f = footprint(containerRects(drawn(full)));
  expect(f.width / f.height).toBeGreaterThan(0.6);
  expect(f.width / f.height).toBeLessThan(3);
  const again = tidyFull(full);
  for (const [id, p] of Object.entries(full.graph.nodes)) {
    expect(again.graph.nodes[id].x).toBeCloseTo(p.x, 6);
    expect(again.graph.nodes[id].y).toBeCloseTo(p.y, 6);
  }
  expect(full.graph.structureNodes).toBe(structureNodes);
  for (const key of kinds) expect(full[key]).toBe(initial[key]);
}, 20000);

test('supplier topology starts compact and collision-free, with identical anchors in planning and rendering', () => {
  expect(kinds.flatMap(k => topology[k])).toHaveLength(385);
  expect(topology.causalLinks).toHaveLength(648);
  expect(classifySatelliteConstants(topology).size).toBe(119);
  const initial = initialLayout;
  const plan = initialSubModelGeometry(initial);
  const rendered = drawn(initial);
  expect(fixedSubModels(plan.nodes, new Set()).size).toBe(0);
  expect(containerConflicts(containerRects(rendered))).toEqual([]);
  expect(plan.rects.map(r => [r.id, r.x, r.y])).toEqual(containerRects(rendered).map(r => [r.id, r.x, r.y]));
  const xs = plan.rects.map(r => r.x), ys = plan.rects.map(r => r.y);
  const width = Math.max(...xs) - Math.min(...xs) + 160;
  const height = Math.max(...ys) - Math.min(...ys) + 64;
  expect(width / height).toBeGreaterThan(0.7);
  expect(width / height).toBeLessThan(3);
  expect(ensureImportedModelLayout(topology)).toEqual(initialLayout);
  expect(initial.graph.ghosts).toBeUndefined();
  expect(initial.graph.pinnedIds).toBeUndefined();
});

test('all supplier positions persist on the first preparation and remain unchanged on reopening', () => {
  const initial = initialLayout;
  expect(Object.keys(initial.graph.nodes)).toHaveLength(385);
  const saved = JSON.parse(JSON.stringify(initial));
  expect(ensureImportedModelLayout(saved)).toBe(saved);
  expect(containerRects(drawn(saved))).toEqual(containerRects(drawn(initial)));
  for (const key of kinds) expect(initial[key]).toBe(topology[key]);
});

test.each([[null], [['stock', 'flow', 'auxiliary', 'tableFunction']], [['stock', 'flow']]])(
  'supplier expansion resolves every movable conflict with visibility %j', visibleTypes => {
    const initial = initialLayout;
    const expanded = applySubModelFoldChanges(initial, expandAll, { visibleTypes });
    const nodes = drawn(expanded, visibleTypes);
    const fixed = fixedSubModels(nodes, new Set(), new Set(), { boundingKinds: visibleTypes });
    const conflicts = containerConflicts(containerRects(nodes));
    expect(conflicts.filter(([a, b]) => !fixed.has(a.id) || !fixed.has(b.id))).toEqual([]);
    expect(conflicts).toEqual([]);
    expect(fixed.size).toBe(0);
    const hosts = new Map(containerRects(nodes).map(r => [r.id, r]));
    const byId = new Map(nodes.map(n => [n.id, n]));
    for (const n of nodes.filter(n => n.data?.docked && !n.hidden && (!visibleTypes || visibleTypes.includes(n.type)))) {
      const host = hosts.get(byId.get(n.data.dockedConsumerId).data.subModelId);
      expect(n.position.x).toBeGreaterThanOrEqual(host.x);
      expect(n.position.y).toBeGreaterThanOrEqual(host.y);
      expect(n.position.x + 64).toBeLessThanOrEqual(host.x + host.width);
      expect(n.position.y + 22).toBeLessThanOrEqual(host.y + host.height);
    }
    const collapsed = applySubModelFoldChanges(expanded, Object.fromEntries(topology.subModels.map(sm => [sm.id, true])), { visibleTypes });
    expect(containerConflicts(containerRects(drawn(collapsed, visibleTypes)))).toEqual([]);
    for (const group of topology.subModels) {
      const members = kinds.flatMap(k => topology[k]).filter(v => v.subModelId === group.id);
      const anchor = members[0].id;
      for (const v of members) for (const axis of ['x', 'y']) {
        expect(collapsed.graph.nodes[v.id][axis] - collapsed.graph.nodes[anchor][axis])
          .toBeCloseTo(initial.graph.nodes[v.id][axis] - initial.graph.nodes[anchor][axis]);
      }
    }
  }, 15000);
