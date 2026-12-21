import { test, expect } from 'vitest';
import { ensureImportedModelLayout, runSDAwareLayoutPipeline, hasMeaningfulLayout } from '../../src/ui/visual-designer/layoutPipeline.js';
import { balanceInitialSubModels, initialSubModelGeometry, balanceStructureSubModels, computeBalancedStructureLayout } from '../../src/ui/visual-designer/initialSubModelLayout.js';
import { computeStructureLaneLayout } from '../../src/ui/visual-designer/laneLayout.js';
import { containerConflicts, containerOverlap, SUBMODEL_CLEARANCE } from '../../src/ui/visual-designer/subModelCollisions.js';
import { nodeDim } from '../../src/ui/visual-designer/autoLayout.js';

function model(count = 10, collapsed) {
  const m = { stocks: [], flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
    subModels: Array.from({ length: count }, (_, i) => ({ id: `g${i}`, name: `Sector ${i}` })), graph: { nodes: {} } };
  for (let i = 0; i < count; i++) {
    const owner = `g${i}`;
    m.stocks.push({ id: `${owner}s0`, name: `Start${i}`, initialEquation: '0', subModelId: owner }, { id: `${owner}s1`, name: `End${i}`, initialEquation: '0', subModelId: owner });
    m.flows.push({ id: `${owner}f`, name: `Flow${i}`, equation: '1', sourceStockId: `${owner}s0`, destStockId: `${owner}s1`, subModelId: owner });
    for (let j = 0; j < 4; j++) {
      const id = `${owner}a${j}`;
      m.auxiliaries.push({ id, name: `Aux${i}_${j}`, equation: `Start${i} + 1`, subModelId: owner });
      m.causalLinks.push({ id: `link${i}_${j}`, fromId: `${owner}s0`, toId: id });
    }
  }
  if (collapsed !== undefined) m.graph.subModelLayout = Object.fromEntries(m.subModels.map(sm => [sm.id, { collapsed }]));
  return m;
}
const internalCache = new Map();
function internal(m) {
  // The layout pipeline is deterministic and several cases ask for the same
  // synthetic model; cache the pre-packing nodes and clone them so each test
  // can still mutate its own copy.
  const key = JSON.stringify(m);
  if (!internalCache.has(key)) internalCache.set(key, runSDAwareLayoutPipeline(m).mergedNodes);
  return { ...m, graph: { ...m.graph, nodes: structuredClone(internalCache.get(key)) } };
}
function extent(rects) {
  return { width: Math.max(...rects.map(r => r.x + r.width)) - Math.min(...rects.map(r => r.x)),
    height: Math.max(...rects.map(r => r.y + r.height)) - Math.min(...rects.map(r => r.y)) };
}
function clear(m) {
  const rects = initialSubModelGeometry(m).rects;
  expect(containerConflicts(rects, SUBMODEL_CLEARANCE)).toEqual([]);
  return rects;
}

test.each([2, 8, 24])('structure adapter packs %s groups using only its independent map and rigid stock/flow offsets', count => {
  const m = model(count, true);
  const raw = computeStructureLaneLayout(m);
  const packed = balanceStructureSubModels(m, raw);
  expect(Object.keys(packed).sort()).toEqual([...m.stocks, ...m.flows].map(v => v.id).sort());
  for (const sm of m.subModels) {
    const members = [...m.stocks, ...m.flows].filter(v => v.subModelId === sm.id);
    const first = members[0].id;
    for (const v of members) for (const axis of ['x', 'y']) {
      expect(packed[v.id][axis] - packed[first][axis]).toBeCloseTo(raw[v.id][axis] - raw[first][axis]);
    }
  }
  expect(m.graph.nodes).toEqual({});
  expect(m.graph.structureNodes).toBeUndefined();
  expect(computeBalancedStructureLayout(m)).toEqual(computeBalancedStructureLayout(m));
});

test('structure packing respects structure pins and ignores Full pins, ghosts and auxiliary-only containers', () => {
  const m = model(6, true);
  const positions = computeStructureLaneLayout(m);
  m.subModels.push({ id: 'parameters', name: 'Parameters' });
  m.auxiliaries.push({ id: 'parameter', name: 'Parameter', equation: '1', subModelId: 'parameters' });
  m.graph = { ...m.graph, nodes: { parameter: { x: -10000, y: -10000 } }, pinnedIds: ['g1s0'],
    structureNodes: positions, structurePinnedIds: ['g2s0'],
    ghosts: [{ id: 'g', variableId: 'g0a0', x: 0, y: 0, note: 'keep' }] };
  const before = structuredClone(m);
  const packed = balanceStructureSubModels(m, positions);
  for (const v of [...m.stocks, ...m.flows].filter(v => v.subModelId === 'g2')) expect(packed[v.id]).toBe(positions[v.id]);
  expect(packed.g1s0).not.toEqual(positions.g1s0);
  expect(packed.parameter).toBeUndefined();
  expect(packed['ghost:g']).toBeUndefined();
  expect(m).toEqual(before);
});

test.each([2, 10, 24])('%s sub-models get deterministic non-overlapping initial placement', count => {
  const m = model(count);
  const before = structuredClone(m);
  const result = ensureImportedModelLayout(m);
  clear(result);
  expect(ensureImportedModelLayout(m)).toEqual(result);
  expect(m).toEqual(before);
  expect(result.graph.pinnedIds).toBeUndefined();
  expect(result.graph.ghosts).toBeUndefined();
  expect(result.stocks).toBe(m.stocks);
  expect(result.flows).toBe(m.flows);
  expect(result.causalLinks).toBe(m.causalLinks);
});

test('large models pack collapsed footprints in multiple rows and columns rather than full internal lane heights', () => {
  const result = ensureImportedModelLayout(model(20));
  const rects = clear(result);
  expect(Object.values(result.graph.subModelLayout).every(v => v.collapsed)).toBe(true);
  expect(rects.every(r => r.width === 160 && r.height === 64)).toBe(true);
  expect(new Set(rects.map(r => r.x)).size).toBeGreaterThan(1);
  expect(new Set(rects.map(r => r.y)).size).toBeGreaterThan(1);
  const b = extent(rects);
  expect(b.width / b.height).toBeGreaterThan(0.8);
  expect(b.width / b.height).toBeLessThan(2.5);
  expect(b.height).toBeLessThan(1000);
});

test('canvas aspect ratio changes the balanced shape without a fixed column count', () => {
  const m = model(20);
  const portrait = clear(ensureImportedModelLayout(m, { canvasAspectRatio: 0.5 }));
  const landscape = clear(ensureImportedModelLayout(m, { canvasAspectRatio: 2.5 }));
  const p = extent(portrait), l = extent(landscape);
  expect(p.width / p.height).toBeLessThan(l.width / l.height);
  expect(new Set(portrait.map(r => r.x)).size).not.toBe(new Set(landscape.map(r => r.x)).size);
});

test('mixed expanded/collapsed states use visible geometry and reserve long labels', () => {
  const m = model(5, true);
  m.graph.subModelLayout.g1.collapsed = false;
  m.graph.subModelLayout.g3.collapsed = false;
  m.subModels[0].name = 'A long collapsed label with enough words to wrap across several visible lines';
  const result = ensureImportedModelLayout(m);
  const rects = clear(result);
  expect(rects.find(r => r.id === 'g0').height).toBeGreaterThan(64);
  expect(rects.find(r => r.id === 'g1').width).toBeGreaterThan(160);
  expect(result.graph.subModelLayout).toBe(m.graph.subModelLayout);
});

test('packing only rigidly translates the existing stock-flow and auxiliary arrangements', () => {
  const laidOut = internal(model(10, true));
  const positions = balanceInitialSubModels(laidOut);
  for (const group of laidOut.subModels) {
    const members = [...laidOut.stocks, ...laidOut.flows, ...laidOut.auxiliaries].filter(v => v.subModelId === group.id);
    const deltas = members.map(v => ({ x: positions[v.id].x - laidOut.graph.nodes[v.id].x, y: positions[v.id].y - laidOut.graph.nodes[v.id].y }));
    expect(deltas.every(d => d.x === deltas[0].x && d.y === deltas[0].y)).toBe(true);
  }
});

test('observed collapsed dimensions override pre-render label estimates during packing', () => {
  const laidOut = internal(model(10, true));
  const measuredSizeByNodeId = new Map([['subModel:g0', { width: 160, height: 320 }]]);
  const nodes = balanceInitialSubModels(laidOut, { measuredSizeByNodeId });
  const rects = initialSubModelGeometry({ ...laidOut, graph: { ...laidOut.graph, nodes } }, { measuredSizeByNodeId }).rects;
  expect(rects.find(r => r.id === 'g0').height).toBe(320);
  expect(containerConflicts(rects, SUBMODEL_CLEARANCE)).toEqual([]);
});

test('strongly connected groups are placed nearer without changing internal layouts', () => {
  const laidOut = internal(model(6, true));
  const base = balanceInitialSubModels(laidOut);
  const links = Array.from({ length: 4 }, (_, i) => ({ id: `cross${i}`, fromId: 'g0s0', toId: `g5a${i}` }));
  const connected = balanceInitialSubModels({ ...laidOut, causalLinks: [...laidOut.causalLinks, ...links] });
  const distance = nodes => Math.abs(nodes.g0s0.x - nodes.g5s0.x) + Math.abs(nodes.g0s0.y - nodes.g5s0.y);
  expect(distance(connected)).toBeLessThanOrEqual(distance(base));
});

test('pinned groups and unassigned pinned obstacles keep exact coordinates', () => {
  const laidOut = internal(model(8, true));
  laidOut.auxiliaries.push({ id: 'fixed', name: 'Fixed', equation: '1' });
  laidOut.graph.nodes.fixed = { x: 0, y: 0 };
  laidOut.graph.pinnedIds = ['g2s0', 'fixed'];
  const positions = balanceInitialSubModels(laidOut);
  const result = { ...laidOut, graph: { ...laidOut.graph, nodes: positions } };
  const rects = clear(result);
  const obstacle = { ...positions.fixed, ...nodeDim('auxiliary') };
  for (const r of rects.filter(r => r.id !== 'g2')) expect(containerOverlap(r, obstacle)).toBe(false);
  expect(positions.fixed).toBe(laidOut.graph.nodes.fixed);
  for (const v of [...laidOut.stocks, ...laidOut.flows, ...laidOut.auxiliaries].filter(v => v.subModelId === 'g2')) {
    expect(positions[v.id]).toBe(laidOut.graph.nodes[v.id]);
  }
  expect(result.graph.pinnedIds).toBe(laidOut.graph.pinnedIds);
});

test('fixed-to-fixed conflicts are preserved for the existing Health diagnostics', () => {
  const laidOut = internal(model(4, true));
  const a = initialSubModelGeometry(laidOut).rects.find(r => r.id === 'g0');
  const b = initialSubModelGeometry(laidOut).rects.find(r => r.id === 'g1');
  for (const v of [...laidOut.stocks, ...laidOut.flows, ...laidOut.auxiliaries].filter(v => v.subModelId === 'g1')) {
    laidOut.graph.nodes[v.id] = { x: laidOut.graph.nodes[v.id].x + a.x - b.x, y: laidOut.graph.nodes[v.id].y + a.y - b.y };
  }
  laidOut.graph.pinnedIds = ['g0s0', 'g1s0'];
  const nodes = balanceInitialSubModels(laidOut);
  expect(nodes.g0s0).toBe(laidOut.graph.nodes.g0s0);
  expect(nodes.g1s0).toBe(laidOut.graph.nodes.g1s0);
  expect(containerConflicts(initialSubModelGeometry({ ...laidOut, graph: { ...laidOut.graph, nodes } }).rects).length).toBeGreaterThan(0);
});

test('unassigned independent variables occupy a separate region clear of all containers', () => {
  const m = model(10);
  m.stocks.push({ id: 'freeStock', name: 'Free stock', initialEquation: '0' });
  m.flows.push({ id: 'freeFlow', name: 'Free flow', equation: '1', destStockId: 'freeStock' });
  m.auxiliaries.push({ id: 'orphan', name: 'Unregistered owner', equation: '1', subModelId: 'missing' });
  const result = ensureImportedModelLayout(m);
  const rects = clear(result);
  for (const [id, kind] of [['freeStock', 'stock'], ['freeFlow', 'flow'], ['orphan', 'auxiliary']]) {
    const box = { ...result.graph.nodes[id], ...nodeDim(kind) };
    expect(rects.some(r => containerOverlap(r, box))).toBe(false);
  }
  expect(extent(rects).width / extent(rects).height).toBeGreaterThan(0.7);
});

test('valid ghost entries keep their exact IDs, references, positions and metadata', () => {
  const m = model(10);
  const ghosts = [{ id: 'userGhost', variableId: 'g0a0', x: 900, y: 450, note: 'manual placement' }];
  m.graph.ghosts = ghosts;
  const result = ensureImportedModelLayout(m);
  expect(result.graph.ghosts).toBe(ghosts);
  expect(result.graph.pinnedIds).toBeUndefined();
  clear(result);
});

test('unassigned consumer regions reserve the extents of their docked constant rows', () => {
  const m = model(10);
  m.constants = [{ id: 'c0', name: 'C0', value: 1 }, { id: 'c1', name: 'C1', value: 2 }];
  m.auxiliaries.push({ id: 'free', name: 'Free consumer', equation: 'C0 + C1' });
  const result = ensureImportedModelLayout(m);
  const { rects, nodes } = initialSubModelGeometry(result);
  for (const n of nodes.filter(n => ['free', 'c0', 'c1'].includes(n.id))) {
    const size = n.data.docked ? { width: 64, height: 22 } : nodeDim(n.type);
    expect(rects.some(r => containerOverlap(r, { ...n.position, ...size }))).toBe(false);
  }
});

test('cross-owned unassigned chip rows participate in initial packing without fixing the logical owner', () => {
  const m = model(3, false);
  m.constants = [0, 1, 2, 3].map(i => ({ id: `c${i}`, name: `Parameter${i}`, value: 1, subModelId: 'g0' }));
  m.auxiliaries.push({ id: 'free', name: 'Unassigned consumer', equation: 'Parameter0 + Parameter1 + Parameter2 + Parameter3' });
  const result = ensureImportedModelLayout(m);
  const { nodes, rects } = initialSubModelGeometry(result);
  expect(containerConflicts(rects)).toEqual([]);
  for (const n of nodes.filter(n => n.id === 'free' || n.data?.docked)) {
    const size = n.data?.docked ? { width: 64, height: 22 } : nodeDim(n.type);
    expect(rects.some(r => containerOverlap(r, { ...n.position, ...size }))).toBe(false);
  }
  expect(result.constants).toBe(m.constants);
  expect(ensureImportedModelLayout(JSON.parse(JSON.stringify(result)))).toEqual(result);
});

test('a pinned unassigned consumer reserves its cross-owned chip row without moving its saved position', () => {
  const m = { stocks: [{ id: 's0', name: 'S0', initialEquation: '0', subModelId: 'g0' },
    { id: 's1', name: 'S1', initialEquation: '0', subModelId: 'g1' }], flows: [],
    auxiliaries: [{ id: 'free', name: 'Free', equation: 'C0 + C1 + C2 + C3' }],
    constants: Array.from({ length: 4 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, value: 1, subModelId: 'g0' })),
    tableFunctions: [], causalLinks: [], subModels: [{ id: 'g0', name: 'G0' }, { id: 'g1', name: 'G1' }],
    graph: { nodes: {}, subModelLayout: { g0: { collapsed: false }, g1: { collapsed: false } } } };
  const before = ensureImportedModelLayout(m);
  before.graph = { ...before.graph, pinnedIds: ['free'] };
  const nodes = balanceInitialSubModels(before);
  expect(nodes.free).toBe(before.graph.nodes.free);
  const geometry = initialSubModelGeometry({ ...before, graph: { ...before.graph, nodes } });
  for (const chip of geometry.nodes.filter(n => n.data?.docked)) {
    expect(geometry.rects.some(r => containerOverlap(r, { ...chip.position, width: 64, height: 22 }))).toBe(false);
  }
  expect(before.graph.pinnedIds).toEqual(['free']);
});

test('saved tall, overlapping and partially populated position maps are protected', () => {
  const m = model(10, true);
  const all = [...m.stocks, ...m.flows, ...m.auxiliaries];
  m.graph.nodes = Object.fromEntries(all.map((v, i) => [v.id, { x: i % 2, y: i * 1000 }]));
  expect(ensureImportedModelLayout(m)).toBe(m);
  const overlapping = { ...m, graph: { ...m.graph, nodes: Object.fromEntries(all.map((v, i) => [v.id, { x: i % 2, y: 0 }])) } };
  expect(ensureImportedModelLayout(overlapping)).toBe(overlapping);
  const partial = { ...m, graph: { ...m.graph, nodes: { g0s0: { x: 832, y: -19 } } } };
  expect(hasMeaningfulLayout(partial)).toBe(true);
  expect(ensureImportedModelLayout(partial).graph.nodes.g0s0).toBe(partial.graph.nodes.g0s0);
  const coincident = { ...m, graph: { ...m.graph, nodes: Object.fromEntries(all.map(v => [v.id, { x: 5, y: 5 }])), pinnedIds: ['g0s0'] } };
  expect(ensureImportedModelLayout(coincident)).toBe(coincident);
});

test('save/reload and repeated preparation do not run initial packing again', () => {
  const once = ensureImportedModelLayout(model(10));
  expect(ensureImportedModelLayout(once)).toBe(once);
  const saved = JSON.parse(JSON.stringify(once));
  expect(ensureImportedModelLayout(saved)).toBe(saved);
});

test('packing preserves an existing overall anchor instead of snapping resets to the origin', () => {
  const base = internal(model(8, true));
  const shifted = { ...base, graph: { ...base.graph, nodes: Object.fromEntries(Object.entries(base.graph.nodes)
    .map(([id, p]) => [id, { x: p.x + 2450, y: p.y - 1730 }])) } };
  const a = balanceInitialSubModels(base), b = balanceInitialSubModels(shifted);
  for (const id of Object.keys(a)) {
    expect(b[id].x - a[id].x).toBeCloseTo(2450);
    expect(b[id].y - a[id].y).toBeCloseTo(-1730);
  }
});

test('a group containing only satellite constants receives stable saved primary anchors', () => {
  const m = model(3, true);
  m.subModels.push({ id: 'parameters', name: 'Parameters' });
  m.constants.push({ id: 'c', name: 'Parameter', value: 1, subModelId: 'parameters' });
  m.auxiliaries[0].equation = 'Parameter';
  const once = ensureImportedModelLayout(m);
  expect(once.graph.nodes.c).toEqual({ x: expect.any(Number), y: expect.any(Number) });
  expect(ensureImportedModelLayout(JSON.parse(JSON.stringify(once)))).toEqual(once);
  clear(once);
});

test('large-model placement is bounded and uses more than one column', () => {
  const start = performance.now();
  const result = ensureImportedModelLayout(model(60));
  expect(performance.now() - start).toBeLessThan(5000);
  const rects = clear(result);
  expect(new Set(rects.map(r => r.x)).size).toBeGreaterThan(1);
}, 15000);
