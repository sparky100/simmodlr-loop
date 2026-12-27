// Builds the canvas's nodes and edges from a model. Pure: no React, no state.
import { PIPE_MARKER_END, STRUCTURE_VIEW_KINDS } from './canvasConstants.js';
import { subModelContainerGeometry } from './subModelCollisions.js';
import { buildGhostNodes } from './ghosts.js';
import { NODE_SHAPES, DEFAULT_SHAPE, autoPosition } from './nodeShapes.js';
import { collapsedPinsFor } from './subModelPins.js';
import { computeBalancedStructureLayout } from './initialSubModelLayout.js';

// Kind → member-list key, restricted to the kinds that can belong to a
// sub-model (annotations are excluded — they aren't variables at all; table
// functions were also excluded on ADR-007's "tightly coupled" rationale until
// sub-model membership opened up to them). See ADR-024-sub-models.md.
const SUBMODEL_MEMBER_KINDS = { stocks: 'stock', flows: 'flow', auxiliaries: 'auxiliary', constants: 'constant', tableFunctions: 'tableFunction' };
// SUBMODEL_PADDING/SUBMODEL_HEADER_HEIGHT now live in nodeShapes.js — see
// buildSubModelContainers below, and laneLayout.js's chrome-aware lane
// stacking (ADR-030), which needs the same numbers.

// Bounding box enclosing every box in the list (which must be non-empty —
// both call sites below already bail out on a container with no members to
// bound).
function unionBounds(boxes) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const b of boxes) {
    left = Math.min(left, b.left); top = Math.min(top, b.top);
    right = Math.max(right, b.right); bottom = Math.max(bottom, b.bottom);
  }
  return { left, top, right, bottom };
}

// One member's on-canvas box, in flow coordinates. Live measured size wins
// over the fixed NODE_SHAPES fallback — same precedence (and same "not yet
// measured on first paint" tolerance) as alignmentGuides.js's nodeBounds and
// ghosts.js's nodeCenter.
export function memberBox(kind, pos, measured) {
  const shape = NODE_SHAPES[kind] || DEFAULT_SHAPE;
  const w = measured?.width  ?? (shape.shape === 'circle' ? shape.diameter : shape.width);
  const h = measured?.height ?? (shape.shape === 'circle' ? shape.diameter : shape.height);
  return { left: pos.x, top: pos.y, right: pos.x + w, bottom: pos.y + h };
}

// Center point of a live (fittedNodes-shaped) node — reuses memberBox above
// rather than a third copy of the same NODE_SHAPES-fallback sizing calc
// (ghosts.js's own nodeCenter and CausalLinkEdge.jsx's toFloatingNode each
// already have their own, for the same reason: each lives in a layer — a
// model-aware helper vs. a specific edge's live internal-node access — that
// doesn't share an obvious common import point without a bigger refactor).
// Used by edge bundling (Ticket 5, ADR-029) to find where a cross-lane
// edge's two ends actually sit on screen right now.
export function liveNodeCenter(node) {
  const box = memberBox(node.type, node.position, node.measured);
  return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
}

// The container node's own {position, style} for a members' bounding box —
// the single place the padding/header offsets are applied, shared by the
// model-driven build (buildSubModelContainers) and the live drag-time re-fit
// (refitSubModelContainers) so the two can never drift apart. A collapsed
// container is a fixed-size box (SubModelNode sizes itself), so it only
// takes a position — anchored to its members' top-left the same way the
// expanded box is, minus the padding it isn't drawing.
// Sub-model containers — a named, colored visual boundary around a group's
// member stocks/flows/auxiliaries/constants (ADR-024, "Sectors v2" from
// docs/roadmap-ideas.md). Bounds are computed live from members' own
// positions every call, Figma-"Group" style (auto-fits to content) rather
// than React Flow's parentId/extent:'parent' node-nesting (a real
// upgrade path, deliberately not taken in this v1 — see ADR-024's
// Trade-offs: adopting parentId would mean converting every position a
// member node carries to parent-relative, and retrofitting that through
// alignmentGuides.js, autoLayout.js, duplicateNode, and this function's own
// ghost/pipe placement logic was a materially larger, riskier lift than
// what collapse/reuse actually needed). One consequence worth being
// explicit about: dragging the container itself does not carry its members
// along — only individual member drags are supported in v1; the container
// simply re-fits around wherever they end up.
// measuredSizeByNodeId (optional Map<id, {width,height}>): live React Flow
// measured sizes, when available, override the fixed NODE_SHAPES fallback
// per member below -- a member grown taller than its kind's default (a
// long wrapped name) is otherwise invisible to this bounding-box math,
// which would then clip a container around a member that's actually
// poking out past it. Falls back to exactly today's behavior (NODE_SHAPES/
// DEFAULT_SHAPE) when a member has no entry yet -- same "first paint, not
// yet measured" gap every other measurement-aware call site in this file
// already accepts (PipeFlowEdge.jsx, CausalLinkEdge.jsx, SelectionToolbar.jsx,
// alignmentGuides.js, ghosts.js).
// useStructureNodes/sn: Amounts+Flows (structure) view lays out stock/flow
// members at their OWN independent position map (model.graph.structureNodes,
// via structurePositionMapKey) and hides every other member kind entirely
// (STRUCTURE_VIEW_KINDS/effectiveVisibleTypes above). Bounds computed from
// gn alone — the Design-view map — would fit wherever members sit in
// Design, not wherever the current view actually rendered them, so the
// container drifts out of sync with its own members the moment someone
// switches views (reported: "nodes don't appear correctly in boundaries").
export function buildSubModelContainers(model, gn, measuredSizeByNodeId = null, { useStructureNodes = false, sn = gn, hiddenSubModelIds = null } = {}) {
  const membersBySubModel = new Map(); // subModelId -> [{id, kind}]
  for (const [listKey, kind] of Object.entries(SUBMODEL_MEMBER_KINDS)) {
    for (const v of (model[listKey] || [])) {
      if (!v.subModelId) continue;
      const list = membersBySubModel.get(v.subModelId) || [];
      list.push({ id: v.id, kind });
      membersBySubModel.set(v.subModelId, list);
    }
  }
  const layout = model.graph?.subModelLayout || {};
  const containerNodes = [];
  for (const sm of (model.subModels || [])) {
    // Toggled off via the View menu's Sub-models section — no container, no members
    // (their own `hidden:true`, set below via hiddenIfCollapsed, keeps them
    // out of the canvas regardless; skipping the container here just means
    // an empty colored box doesn't linger behind nothing).
    if (hiddenSubModelIds?.has(sm.id)) continue;
    const allMembers = membersBySubModel.get(sm.id) || [];
    if (allMembers.length === 0) continue; // nothing to bound — the registry entry itself persists regardless (ADR-007's "sector can be empty" precedent)
    // Only stock/flow ever render in structure view — an auxiliary/
    // constant/table-function member is hidden by the type filter there, so
    // it must not pull the box toward wherever it happens to sit in Design;
    // memberCount below still reports the sector's TOTAL membership, not
    // just this view's visible subset.
    const boundingMembers = useStructureNodes ? allMembers.filter(m => STRUCTURE_VIEW_KINDS.includes(m.kind)) : allMembers;
    if (boundingMembers.length === 0) continue; // none of this sector's members render in the current view
    const bounds = unionBounds(boundingMembers.map(m => {
      const posMap = (useStructureNodes && STRUCTURE_VIEW_KINDS.includes(m.kind)) ? sn : gn;
      return memberBox(m.kind, posMap[m.id] || autoPosition(m.kind, 0), measuredSizeByNodeId?.get(m.id));
    }));
    const collapsed = !!layout[sm.id]?.collapsed;
    const containerNodeId = `subModel:${sm.id}`;
    containerNodes.push({
      id: containerNodeId, type: 'subModel',
      // Not a React Flow drag: a draggable node gets React Flow's `nopan`
      // class, which would stop the canvas panning anywhere inside a big
      // expanded box. SubModelNode drives the move itself from its header
      // (or the whole collapsed box) through data.onGroupDrag*, which move
      // every member by the same offset (containerMemberMoves). The box is
      // re-fitted from its members every render, so it has no stored
      // position of its own. Selectable (opens the Inspector on the
      // sub-model); its header also handles rename/collapse locally.
      draggable: false,
      ...subModelContainerGeometry(bounds, collapsed),
      // pins (ADR-042): a declared sub-model's ports, drawn on the edge of
      // its collapsed box. Only computed while collapsed — the expanded box
      // shows the port members themselves.
      data: { ...sm, collapsed, memberCount: allMembers.length, pins: collapsed ? collapsedPinsFor(model, sm.id) : [] },
    });
  }
  return containerNodes;
}

export function buildGraphFromModel(model, { useStructureNodes = false, measuredSizeByNodeId = null, flattenSubModels = false, hiddenSubModelIds = null } = {}) {
  const gn = model.graph?.nodes || {};
  // Amounts+Flows view's own persisted layout (see ADR/plan for
  // graph.structureNodes) -- only stocks/flows ever read from this; every
  // other kind below (auxiliaries, constants, table functions, annotations)
  // always reads gn, since they never appear in that view and have no
  // structure-specific position of their own. Sub-model containers are the
  // one exception: they're computed from whichever member positions are
  // actually on screen, so buildSubModelContainers below gets both maps
  // (see its own comment).
  // A stock/flow with no structure-view position yet (added before this
  // view was ever saved, or the map was only partly written) falls back to
  // its Full-diagram position rather than autoPosition's index stacking, so
  // one missing entry can't pile nodes on top of each other.
  const sn = useStructureNodes ? { ...gn, ...(model.graph?.structureNodes || {}) } : gn;
  const nodes = [], edges = [];
  const subModelLayout = model.graph?.subModelLayout || {};
  const hiddenSubModels = hiddenSubModelIds || new Set();
  // A variable is hidden from the canvas if its sub-model is either
  // COLLAPSED (folded shut, members tucked behind the container) or fully
  // HIDDEN (toggled off via the View menu's Sub-models section — see
  // VisualDesigner's own hiddenSubModelIds state). Unassigned variables use
  // the null membership bucket. Only hides that bucket too; ordinary
  // sub-model toggles leave it alone. React Flow hides connected edges
  // once the node itself carries hidden:true, so pipe/causal-link edges
  // need no separate handling here.
  // flattenSubModels is a pure render-time override (see the view-pref
  // comment in the component): no containers, no COLLAPSE-hidden members —
  // every sub-model is treated as expanded and flat, regardless of each
  // one's graph.subModelLayout fold state. It has no effect on
  // hiddenSubModelIds — a sub-model toggled off stays off whether flattened
  // or not, same as it stays off in Structure/Stocks & Flows view.
  const collapsedSubModelIds = flattenSubModels
    ? new Set()
    : new Set((model.subModels || []).filter(sm => subModelLayout[sm.id]?.collapsed).map(sm => sm.id));
  function hiddenIfCollapsed(subModelId) {
    return collapsedSubModelIds.has(subModelId) || hiddenSubModels.has(subModelId || null) ? { hidden: true } : {};
  }

  // Containers are pushed first so they render BEHIND every member below —
  // React Flow draws later array entries on top, and this is the only
  // z-ordering mechanism needed since containers aren't parented to
  // anything (see buildSubModelContainers above). Flattened view skips them
  // entirely — members render ungrouped on the bare canvas.
  if (!flattenSubModels) nodes.push(...buildSubModelContainers(model, gn, measuredSizeByNodeId, { useStructureNodes, sn, hiddenSubModelIds: hiddenSubModels }));

  (model.stocks || []).forEach((s, i) => nodes.push({ id: s.id, type: 'stock', position: sn[s.id] || autoPosition('stock', i), data: { ...s }, ...hiddenIfCollapsed(s.subModelId) }));

  (model.flows || []).forEach((f, i) => {
    const stocks = model.stocks || [];
    const si = f.sourceStockId ? stocks.findIndex(s => s.id === f.sourceStockId) : -1;
    const di = f.destStockId   ? stocks.findIndex(s => s.id === f.destStockId)   : -1;
    let def;
    if (si >= 0 && di >= 0) {
      const sp = sn[f.sourceStockId] || autoPosition('stock', si);
      const dp = sn[f.destStockId]   || autoPosition('stock', di);
      def = { x: (sp.x + dp.x) / 2, y: (sp.y + dp.y) / 2 - 60 };
    } else { def = autoPosition('flow', i); }
    nodes.push({ id: f.id, type: 'flow', position: sn[f.id] || def, data: { ...f }, ...hiddenIfCollapsed(f.subModelId) });
    if (f.sourceStockId) edges.push({ id: `e-${f.sourceStockId}-${f.id}`, source: f.sourceStockId, target: f.id, sourceHandle: 'right', targetHandle: 'left', type: 'pipeFlow', markerEnd: PIPE_MARKER_END });
    if (f.destStockId)   edges.push({ id: `e-${f.id}-${f.destStockId}`, source: f.id, target: f.destStockId, sourceHandle: 'right', targetHandle: 'left', type: 'pipeFlow', markerEnd: PIPE_MARKER_END });
  });

  (model.auxiliaries    || []).forEach((a, i)  => nodes.push({ id: a.id,  type: 'auxiliary',     position: gn[a.id]  || autoPosition('auxiliary',    i), data: { ...a }, ...hiddenIfCollapsed(a.subModelId)  }));
  (model.constants      || []).forEach((c, i)  => nodes.push({ id: c.id,  type: 'constant',      position: gn[c.id]  || autoPosition('constant',     i), data: { ...c }, ...hiddenIfCollapsed(c.subModelId)  }));
  (model.tableFunctions || []).forEach((tf, i) => nodes.push({ id: tf.id, type: 'tableFunction', position: gn[tf.id] || autoPosition('tableFunction', i), data: { ...tf }, ...hiddenIfCollapsed(tf.subModelId) }));
  (model.annotations    || []).forEach((an, i) => nodes.push({ id: an.id, type: 'annotation',    position: gn[an.id] || autoPosition('annotation',   i), data: { ...an } }));

  const backedCausalLinkIds = new Set((model.backingLinks || []).filter(bl => bl.targetType === 'causal_link').map(bl => bl.targetId));
  // Every structural pipe's unordered node pair -- a causal link sharing a
  // pair with a pipe (e.g. an outflow whose rate depends on its own source
  // stock, the textbook balancing-loop case) needs to bow to the OPPOSITE
  // side from that pipe, not just a consistent one. Both PipeFlowEdge.jsx
  // and CausalLinkEdge.jsx route through the same getFloatingCurvedPath,
  // whose bow side is now a fixed property of the node pair regardless of
  // which end is source/target (see edgeGeometry.js) -- without this flag,
  // a pipe and a causal link between the same pair would both pick that
  // same canonical side and bow the same way, just by different amounts,
  // reading as two nearly-parallel lines instead of a separated loop shape.
  // A pair with NO pipe has nothing to avoid, so it just takes the
  // canonical side directly.
  const pipePairs = new Set(edges.filter(e => e.type === 'pipeFlow').map(e => [e.source, e.target].sort().join('|')));
  // Parallel-link index (0, 1, 2…) per unordered {fromId, toId} pair —
  // multiple causal links between the same two nodes (e.g. a +/- pair) fan
  // into visually distinct concentric arcs instead of stacking on top of
  // each other. See edgeGeometry.js's getFloatingCurvedPath.
  //
  // A causal link sharing a node pair with a structural pipe is NOT skipped
  // here, even when it runs the exact same direction as that pipe:
  // getFloatingCurvedPath's bow is guaranteed non-zero, so a causal-link
  // curve is always visually distinguishable from a straight pipe between
  // the same pair. An earlier version of this code suppressed same-direction
  // pairs; that was just silently hiding real, correctly-detected causal
  // links (and their loops) whenever the pipe happened to run the same way
  // -- exactly the case a user hit with an outflow (population -> deaths)
  // depending on its own source stock. showCausalLinks (the 🔗 toggle) is
  // the one and only on/off control now, applied uniformly below regardless
  // of pipe direction.
  const parallelIndexByPairKey = {};
  (model.causalLinks || []).forEach(l => {
    const pairKey = [l.fromId, l.toId].sort().join('|');
    const parallelIndex = parallelIndexByPairKey[pairKey] || 0;
    parallelIndexByPairKey[pairKey] = parallelIndex + 1;
    // 2G4 (ADR-031/UX-04): l.delay ('none'/'short'/'long', already editable
    // in InspectorPanel) passed straight through — CausalLinkEdge.jsx does
    // the actual rendering, this is just plumbing the model attribute onto
    // the edge, same as polarity/unbacked above.
    edges.push({ id: l.id, source: l.fromId, target: l.toId, type: 'causalLink', reconnectable: true, data: { polarity: l.polarity, onTogglePolarity: null, unbacked: !backedCausalLinkIds.has(l.id), parallelIndex, opposePipe: pipePairs.has(pairKey), delay: l.delay } });
  });

  // Ghost/shadow variables — extra placements of an already-built
  // stock (value-only, ADR-043)/auxiliary/constant/table-function node,
  // additive over the loops above.
  // See ghosts.js / docs/decisions/ADR-015-ghost-shadow-variables.md.
  // Ghosts of a member of a collapsed or hidden sub-model are hidden (same
  // hiddenIfCollapsed treatment as primaries above) so a collapsed container
  // never leaves an orphan ghost floating on the bare canvas — its edges
  // still re-route to the container via buildInstancesByVariableId.
  nodes.push(...buildGhostNodes(model, { collapsedSubModelIds })
    .map(n => ({ ...n, ...hiddenIfCollapsed(n.data.subModelId) })));

  return { nodes, edges };
}

// Amounts+Flows view (Design mode's view switcher, and read-only
// Flow/Replay's canvas, which always shows this view) has its own
// persisted layout, model.graph.structureNodes — shared identically
// between both. buildGraphFromModel already reads it for stocks/flows when
// useStructureLayout is true; the one remaining gap is a model that's
// never had this view opened (structureNodes empty/absent), which falls
// back to an ephemeral balanced structure-layout pass purely for this render —
// it never writes into model.graph.structureNodes (or model.graph.nodes),
// so nothing is persisted until seedStructureLayout below actually seeds
// it (Design mode only — read-only has no onChange to persist through, so
// it keeps recomputing this fallback on every render for a model that's
// simply never been visited in Design's Amounts+Flows view).
//
// The fallback goes in as the structureNodes map rather than over the built
// nodes' positions: members of a sub-model are positioned relative to its
// container, and the container is sized from its members, so both have to
// be built from the same positions.
export function buildGraphForRender(model, useStructureLayout, measuredSizeByNodeId, flattenSubModels = false, hiddenSubModelIds = null) {
  const opts = { useStructureNodes: useStructureLayout, measuredSizeByNodeId, flattenSubModels, hiddenSubModelIds };
  if (!useStructureLayout || Object.keys(model.graph?.structureNodes || {}).length > 0) return buildGraphFromModel(model, opts);
  const structureNodes = seedStructureLayout(model, { flattenSubModels }) || {};
  return buildGraphFromModel({ ...model, graph: { ...(model.graph || {}), structureNodes } }, opts);
}

// Returns the one-time auto-tidied stock+flow position map to seed
// model.graph.structureNodes with, or null if there's nothing to seed
// (already seeded, or the model has no stock/flow yet). Reuses
// the same computeBalancedStructureLayout pass so the persisted seed is
// pixel-identical to whatever the ephemeral fallback above would already
// have shown for this model -- switching to Amounts+Flows view the first
// time never visibly "jumps" at the moment it seeds. Exported for direct
// unit testing; deliberately model-aware (unlike
// computeBalancedStructureLayout, which stays pure) since it has to decide WHETHER to
// seed by reading model.graph itself.
export function seedStructureLayout(model, options = {}) {
  if (Object.keys(model.graph?.structureNodes || {}).length > 0) return null;
  if ((model.stocks || []).length + (model.flows || []).length === 0) return null;
  return computeBalancedStructureLayout(model, options);
}

// graph.structureNodes, or — if the Stocks & flows diagram has never been
// saved — the tidied layout it is currently showing (seedStructureLayout).
export function structureNodesOrSeed(model, options = {}) {
  const existing = model.graph?.structureNodes || {};
  return Object.keys(existing).length > 0 ? existing : (seedStructureLayout(model, options) || {});
}

export function allVariablesForLayout(model) {
  return [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || []), ...(model.tableFunctions || [])];
}

export function structureKey(model) {
  return [
    ...(model.stocks        || []).map(s  => `s:${s.id}:${s.name}`),
    ...(model.flows         || []).map(f  => `f:${f.id}:${f.name}:${f.sourceStockId}:${f.destStockId}`),
    ...(model.auxiliaries   || []).map(a  => `a:${a.id}:${a.name}`),
    ...(model.constants     || []).map(c  => `c:${c.id}:${c.name}:${c.value}`),
    ...(model.tableFunctions|| []).map(tf => `tf:${tf.id}:${tf.name}`),
    ...(model.causalLinks   || []).map(l  => `l:${l.id}:${l.polarity}`),
    ...(model.annotations   || []).map(an => `an:${an.id}:${an.text}:${an.color}`),
    // Ghost identity only (never x/y) — same convention as every other row
    // above, which omits position too: dragging a ghost persists through
    // onNodeDragStop straight into React Flow's own node state, and must not
    // also retrigger this rebuild. But adding/removing a ghost entry changes
    // neither an id/name/value already covered above, so without this the
    // rebuild never fires and the canvas silently drifts from model.graph.ghosts.
    ...(model.graph?.ghosts || []).map(g => `g:${g.id}:${g.variableId}`),
    // Sub-model membership/registry/collapse state (ADR-024) — same
    // rationale as the ghost row above: subModelId doesn't change any
    // id/name/value already covered, and collapsed state lives in
    // graph.subModelLayout (not a variable field at all), so without these
    // rows toggling collapse or regrouping a variable would never retrigger
    // this rebuild and the canvas would silently drift from
    // model.subModels/model.graph.subModelLayout.
    ...[...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || []), ...(model.tableFunctions || [])].map(v => `smm:${v.id}:${v.subModelId || ''}`),
    ...(model.subModels || []).map(sm => `smr:${sm.id}:${sm.name}:${sm.color}:${sm.headlineVariableId || ''}`),
    ...Object.entries(model.graph?.subModelLayout || {}).map(([id, l]) => `sml:${id}:${l.collapsed ? 1 : 0}`),
  ].join('|');
}
