// Model changes for moving nodes and folding sub-models. Pure: each returns a
// new model or graph patch and writes nothing itself.
import { STRUCTURE_VIEW_KINDS } from './canvasConstants.js';
import { buildGraphForRender, memberBox, structureNodesOrSeed } from './modelGraph.js';
import { containerRects, fixedSubModels, resolveContainerCollisions, refitSubModelContainers } from './subModelCollisions.js';
import { isGhostNodeId, ghostEntryIdFromNodeId } from './ghosts.js';
import { VARIABLE_LIST_KEY } from '../shared/variableFactory.js';
import { classifySatelliteConstants, applySatelliteDocking, visualHostId, SATELLITE_CHIP_WIDTH, SATELLITE_CHIP_HEIGHT } from './satellites.js';
import { pinIds, pinsKeyFor, PINS_KEY, STRUCTURE_PINS_KEY } from './pinning.js';

// Which graph.* map a dragged primary node's position should persist into,
// given its kind and whether Amounts+Flows view is active. Ghosts never
// reach this -- onNodeDragStop's isGhostNodeId branch handles those via
// graph.ghosts before this is consulted. Exported for direct unit testing,
// same rationale as resolveReconnect/resolveNodesDelete below (no test in
// this suite simulates a real React Flow drag gesture).
export function structurePositionMapKey(nodeType, structureView) {
  return structureView && STRUCTURE_VIEW_KINDS.includes(nodeType) ? 'structureNodes' : 'nodes';
}

// Moved-node kinds whose position the model stores. Containers, clouds and
// loop chips are derived every render; docked satellites follow their
// consumer.
const PERSISTED_POSITION_KINDS = new Set(['stock', 'flow', 'auxiliary', 'constant', 'tableFunction', 'annotation']);

// The graph patch for a finished drag of one or more nodes. Every moved node
// is written, not only the one under the pointer: React Flow moves the whole
// selection, and writing just the grabbed node let the rest snap back on the
// next rebuild (switching view, showing a sub-model, any structural edit).
// Primaries are pinned, ghosts write their own graph.ghosts entry. In the
// Stocks & flows diagram, stocks/flows land in graph.structureNodes; if that
// map has never been saved it starts from the tidied layout the view is
// showing, so the first drag there doesn't send every other stock/flow back
// to its Full-diagram position. Exported for direct unit testing.
export function buildMovedNodesGraphPatch(model, movedNodes, { structureView = false, pinMovedNodes = true, flattenSubModels = false } = {}) {
  const graph = { ...(model.graph || {}) };
  const originalGhosts = graph.ghosts || [];
  let ghosts = originalGhosts;
  const pinnedByKey = {};
  const maps = {};
  const mapFor = key => {
    if (!maps[key]) {
      maps[key] = { ...(key === 'structureNodes' ? structureNodesOrSeed(model, { flattenSubModels }) : (graph[key] || {})) };
    }
    return maps[key];
  };
  for (const n of movedNodes) {
    if (!n?.position) continue;
    const pos = { x: n.position.x, y: n.position.y };
    if (isGhostNodeId(n.id)) {
      const entryId = ghostEntryIdFromNodeId(n.id);
      if (!ghosts.some(g => g.id === entryId)) continue;
      ghosts = ghosts.map(g => (g.id === entryId ? { ...g, x: pos.x, y: pos.y } : g));
      if (pinMovedNodes) (pinnedByKey[PINS_KEY] = pinnedByKey[PINS_KEY] || []).push(n.id);
      continue;
    }
    if (!PERSISTED_POSITION_KINDS.has(n.type) || n.data?.docked) continue;
    mapFor(structurePositionMapKey(n.type, structureView))[n.id] = pos;
    if (pinMovedNodes && n.type !== 'annotation') {
      const key = pinsKeyFor(n.type, structureView);
      (pinnedByKey[key] = pinnedByKey[key] || []).push(n.id);
    }
  }
  const pins = Object.fromEntries(Object.entries(pinnedByKey).map(([key, ids]) => [key, pinIds(model, ids, key)]));
  return {
    ...graph,
    ...maps,
    ...(ghosts !== originalGhosts ? { ghosts } : {}),
    ...pins,
  };
}

// Dragging a sub-model container carries its members with it — whether the
// box is expanded or collapsed (a collapsed box's members are hidden but
// still positioned, and the box sits at their top-left). Given the drag-start
// positions and the nodes React Flow is moving, returns the members' new
// positions as [{ ...node, position }]. Members already being dragged (part
// of the same selection) are left to React Flow. In the Stocks & flows
// diagram only stocks/flows move, since the other kinds keep their Full-
// diagram positions there. Exported for direct unit testing.
export function containerMemberMoves(liveNodes, startPositions, draggingNodes, { structureView = false } = {}) {
  const draggingIds = new Set(draggingNodes.map(n => n.id));
  const deltaBySubModel = new Map();
  for (const n of draggingNodes) {
    if (n.type !== 'subModel') continue;
    const start = startPositions.get(n.id);
    if (!start) continue;
    deltaBySubModel.set(n.id.slice('subModel:'.length), { dx: n.position.x - start.x, dy: n.position.y - start.y });
  }
  if (deltaBySubModel.size === 0) return [];
  const moves = [];
  for (const n of liveNodes) {
    if (n.type === 'subModel' || draggingIds.has(n.id)) continue;
    const delta = deltaBySubModel.get(n.data?.subModelId);
    if (!delta) continue;
    if (structureView && !STRUCTURE_VIEW_KINDS.includes(n.type)) continue;
    const start = startPositions.get(n.id);
    if (!start) continue;
    moves.push({ ...n, position: { x: start.x + delta.dx, y: start.y + delta.dy } });
  }
  return moves;
}

// Prepare the fold state and rigid translations before the one onChange.
// Uses exactly the canvas's build -> satellite docking -> container refit.
export function applySubModelFoldChanges(model, changes, {
  structureView = false, measuredSizeByNodeId = null, liveNodes = [], hiddenSubModelIds = null, collapsedSizeById = new Map(), visibleTypes = null, hiddenElementIds = new Set(),
} = {}) {
  const layout = { ...(model.graph?.subModelLayout || {}) };
  for (const [id, collapsed] of Object.entries(changes)) layout[id] = { ...layout[id], collapsed };
  const proposed = { ...model, graph: { ...(model.graph || {}), subModelLayout: layout } };
  const liveById = new Map(liveNodes.map(n => [n.id, n]));
  const baseNodes = buildGraphForRender(proposed, structureView, measuredSizeByNodeId, false, hiddenSubModelIds).nodes.map(n => {
    const live = liveById.get(n.id);
    const measured = n.type === 'subModel'
      ? (n.data.collapsed ? (collapsedSizeById.get(n.id) || (live?.data.collapsed ? live.measured : undefined)) : undefined)
      : measuredSizeByNodeId?.get(n.id);
    return measured ? { ...n, measured } : n;
  });
  const drawn = refitSubModelContainers(applySatelliteDocking(baseNodes, classifySatelliteConstants(proposed), {
    visibleTypes: structureView ? STRUCTURE_VIEW_KINDS : visibleTypes, hiddenElementIds,
  }), {
    boundingKinds: structureView ? STRUCTURE_VIEW_KINDS : visibleTypes, anchorKinds: structureView ? STRUCTURE_VIEW_KINDS : null, hiddenElementIds,
  });
  const pins = new Set(model.graph?.[structureView ? STRUCTURE_PINS_KEY : PINS_KEY] || []);
  const fixed = fixedSubModels(drawn, pins, new Set(model.graph?.pinnedIds || []), { structureView, boundingKinds: structureView ? STRUCTURE_VIEW_KINDS : visibleTypes, hiddenElementIds });
  const rects = containerRects(drawn);
  const registered = new Set((model.subModels || []).map(sm => sm.id));
  // The independent unassigned region from initial placement also stays clear
  // when a group expands later. Docked chips follow their existing consumers.
  const drawnById = new Map(drawn.map(n => [n.id, n]));
  const visibleKinds = structureView ? new Set(STRUCTURE_VIEW_KINDS) : visibleTypes && new Set(visibleTypes);
  const obstacles = drawn.filter(n => VARIABLE_LIST_KEY[n.type] && n.type !== 'annotation'
    && (n.data.docked
      ? !structureView && !registered.has(visualHostId(n, drawnById)) && !n.hidden
        && (!visibleKinds || visibleKinds.has(n.type)) && !hiddenElementIds.has(n.id)
      : !registered.has(n.data.subModelId))).map(n => {
    if (n.data.docked) return { ...n.position, width: SATELLITE_CHIP_WIDTH, height: SATELLITE_CHIP_HEIGHT };
    const b = memberBox(n.type, n.position, n.measured);
    return { x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top };
  });
  const { moves } = resolveContainerCollisions(rects, Object.keys(changes), fixed, { obstacles });
  if (!moves.size) return proposed;
  // Use the pre-docking positions for persistence so even a satellite's
  // stored position keeps its relative offset. Docking follows its consumer.
  const dragging = baseNodes.filter(n => n.type === 'subModel' && moves.has(n.data.id)).map(n => {
    const { dx, dy } = moves.get(n.data.id);
    return { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } };
  });
  const memberMoves = containerMemberMoves(baseNodes, new Map(baseNodes.map(n => [n.id, n.position])), dragging, { structureView });
  return { ...proposed, graph: buildMovedNodesGraphPatch(proposed, memberMoves, { structureView, pinMovedNodes: false }) };
}
