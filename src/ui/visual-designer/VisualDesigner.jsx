import { useState, useCallback, useMemo, useEffect, useRef, forwardRef } from 'react';
import { ReactFlow, Background, Controls, MiniMap, MarkerType, Handle, Position, BaseEdge, getBezierPath, useNodesState, useEdgesState } from '@xyflow/react';
import './reactFlowHandleChrome.css';
import StockNode from './nodes/StockNode.jsx';
import FlowNode from './nodes/FlowNode.jsx';
import AuxiliaryNode from './nodes/AuxiliaryNode.jsx';
import ConstantNode from './nodes/ConstantNode.jsx';
import TableFunctionNode from './nodes/TableFunctionNode.jsx';
import AnnotationNode from './nodes/AnnotationNode.jsx';
import CausalLinkEdge from './edges/CausalLinkEdge.jsx';
import PipeFlowEdge from './edges/PipeFlowEdge.jsx';
import { PIPE_STROKE_COLOR } from './edges/pipeStyle.js';
import CausalLinkEditPopover from './edges/CausalLinkEditPopover.jsx';
import ConfirmDeleteDialog from '../shared/ConfirmDeleteDialog.jsx';
import ConfirmDialog from '../shared/ConfirmDialog.jsx';
import { useLoopRanking } from '../shared/useLoopRanking.js';
import { structuralLoopLimit } from '../../engine/loopDominance.js';
import { LoopRankingContext, indexRanking, CANVAS_CHIP_LOOPS } from './loopRankingContext.js';
import { LoopCodesContext, buildLoopCodes, withLoopCode, loopNameWithCode, loopCodeOf } from '../shared/loopCodes.js';
import RightPanel from './panels/RightPanel.jsx';
import { avoidPinnedObstacles, modelLayoutNodes, pinnedConflicts } from './fixedObstacles.js';
import { containerRects, containerConflicts, fixedSubModels, resolveContainerCollisions, subModelContainerGeometry, refitSubModelContainers } from './subModelCollisions.js';
import RightPanelRail from './panels/RightPanelRail.jsx';
import ContextMenu from './ContextMenu.jsx';
import VariableExplorer, { elementRangeValue } from './VariableExplorer.jsx';
import NodePalette, { paletteItems } from './panels/NodePalette.jsx';
import GuidedAddFlow from './GuidedAddFlow.jsx';
import CanvasToolbar from './panels/CanvasToolbar.jsx';
import { IconTarget, IconInfo, IconLink } from '../shared/Icon.jsx';
import DownloadDiagramButton from './panels/DownloadDiagramButton.jsx';
import ModelDocumentationButton from './panels/ModelDocumentationButton.jsx';
import DocumentationPackButton from './panels/DocumentationPackButton.jsx';
import ViewMenu from './panels/ViewMenu.jsx';
import LayoutMenu from './panels/LayoutMenu.jsx';
import { TidyPreviewOverlay, TidyPreviewBar } from './panels/TidyPreview.jsx';
import LayoutQualityHint from './panels/LayoutQualityHint.jsx';
import { assessLayoutQuality } from './layoutQuality.js';
import { computeGentleTidy } from './gentleTidy.js';
import SelectionToolbar from './panels/SelectionToolbar.jsx';
import AlignmentGuidesOverlay from './panels/AlignmentGuidesOverlay.jsx';
import { computeAlignmentGuides } from './alignmentGuides.js';
import { detectLoops } from '../../engine/loops.js';
import { removeProvenance } from '../../engine/provenance.js';
import { causalLinkIdsOnLoops, keepEdgeForLoopFilter, selectedLoopEdgeMatcher } from './loopEdgeFilter.js';
import { namedMechanisms } from '../shared/loopBrowser.js';
import FocusedDependencyView from './FocusedDependencyView.jsx';
import { loopTargetId } from './focusedLoopGraph.js';
import { viewPresetState } from './viewPresets.js';
import { computeAutoLayout, nodeDim } from './autoLayout.js';
import { buildDropConnectModel, dropConnectMenu } from './dropConnect.js';
import { renameVariableEverywhere, planVariableDelete } from '../../engine/variableUsage.js';
import SubModelNode from './nodes/SubModelNode.jsx';
import CloudNode from './nodes/CloudNode.jsx';
import LoopLabelNode from './nodes/LoopLabelNode.jsx';
import { buildCloudOverlay, parseCloudNodeId } from './cloudOverlay.js';
import { useStableItems, useStableCallbacks } from './stableRenderItems.js';
import {
  buildLoopLabelOverlay, parseLoopLabelNodeId, selectLabelledLoops, loopLabelModeUsesRanking,
  normalizeLoopLabelMode, normalizeLoopLabelTopN, DEFAULT_LOOP_LABEL_MODE, DEFAULT_LOOP_LABEL_TOP_N,
} from './loopLabelOverlay.js';
import { resolveNodesDelete } from './resolveNodesDelete.js';
import { isGhostNodeId, resolveVariableId, buildGhostNodes, setGhostPosition, ghostEntryIdFromNodeId, ghostableKind, addGhostEntry, removeGhostEntry, cascadeDeleteGhostsForVariable, buildInstancesByVariableId, buildCollapsedContainerMap, resolveNearestInstancePair, primaryInstancesOnly } from './ghosts.js';
import { VARIABLE_LIST_KEY, createVariable, uniqueVariableName } from '../shared/variableFactory.js';
import { NODE_SHAPES, DEFAULT_SHAPE, autoPosition } from './nodeShapes.js';
import { collapsedPinsFor, buildCollapsedPinMap } from './subModelPins.js';
import { computeLayoutMetrics, buildLayoutMetricsInput } from './layoutMetrics.js';
import { classifySatelliteConstants, applySatelliteDocking, visualHostId, SATELLITE_CHIP_WIDTH, SATELLITE_CHIP_HEIGHT, isDockedSatelliteEdge, chipRowExtent } from './satellites.js';
import { isPinned, pinIds, unpinIds, pinsKeyFor, subModelVariableIds, PINS_KEY, STRUCTURE_PINS_KEY } from './pinning.js';
import { edgeCrossesLane } from './laneLayout.js';
import { computeFlowPeaks, computeFlowRates, computeStockTrends, flowIdOfPipe } from './replayMotion.js';
import { runSDAwareLayoutPipeline } from './layoutPipeline.js';
import { balanceInitialSubModels, computeBalancedStructureLayout } from './initialSubModelLayout.js';
import { computeBundlePoints } from './edgeBundling.js';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { NODE_LABELS } from '../../shared/nodeLabels.js';

// Invisible 1px anchor that the phantom drop-connection line (DropGhostEdge)
// terminates at while the "Add <kind>" drop menu is open. It has to be a real
// node with a Handle and a nonzero size — React Flow's getEdgePosition skips
// any edge whose target node isn't "initialized" (no handleBounds / measured
// width), so a null-rendering dummy would silently never draw.
const DropTargetNode = forwardRef(function DropTargetNode() {
  return (
    <div style={{ width: 1, height: 1 }}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
    </div>
  );
});

// A dashed, arrowhead-free bezier line — the visual stand-in for the
// connection gesture once the mouse button is released but before the user
// picks a destination kind from the drop menu. Mirrors the connection line
// React Flow draws during the drag itself, so releasing hands off seamlessly
// instead of the line vanishing the instant the menu pops up.
function DropGhostEdge({ id, sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition }) {
  const [path] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  // strokeWidth 6 matches PipeFlowEdge.jsx's new outer stroke (2G1) — this
  // preview line stands in for the connection about to be made, most
  // often a pipe (dragging out from a stock), so it should already look
  // like the heavy pipe it's likely about to become rather than the old,
  // now-inconsistent thin line.
  return <BaseEdge id={id} path={path} style={{ stroke: PIPE_STROKE_COLOR, strokeWidth: 6, strokeDasharray: '5 4', pointerEvents: 'none' }} />;
}

// Fit view can zoom out to MIN_ZOOM; below LOW_DETAIL_ZOOM, where a node's
// 13px name is under 5px on screen, nodes show as plain coloured shapes and
// sub-models get a large title instead.
export const MIN_ZOOM = 0.1;
export const LOW_DETAIL_ZOOM = 0.35;
// Mid detail (layout stream C3): between LOW_DETAIL_ZOOM and this, stocks and
// flows keep their names and values, while auxiliaries, constants and table
// functions show only their shape. Their names are too small to read there,
// but the backbone still is.
export const MID_DETAIL_ZOOM = 0.6;

const NODE_TYPES = {
  stock: StockNode,
  flow: FlowNode,
  auxiliary: AuxiliaryNode,
  constant: ConstantNode,
  tableFunction: TableFunctionNode,
  annotation: AnnotationNode,
  subModel: SubModelNode,
  dropTarget: DropTargetNode,
  cloud: CloudNode,
  loopLabel: LoopLabelNode,
};
// Kind → member-list key, restricted to the kinds that can belong to a
// sub-model (annotations are excluded — they aren't variables at all; table
// functions were also excluded on ADR-007's "tightly coupled" rationale until
// sub-model membership opened up to them). See ADR-024-sub-models.md.
const SUBMODEL_MEMBER_KINDS = { stocks: 'stock', flows: 'flow', auxiliaries: 'auxiliary', constants: 'constant', tableFunctions: 'tableFunction' };
// SUBMODEL_PADDING/SUBMODEL_HEADER_HEIGHT now live in nodeShapes.js — see
// buildSubModelContainers below, and laneLayout.js's chrome-aware lane
// stacking (ADR-030), which needs the same numbers.
const EDGE_TYPES = { causalLink: CausalLinkEdge, pipeFlow: PipeFlowEdge, dropGhost: DropGhostEdge };

// Both Design and Flow/Replay (readOnly) start on a reduced default rather
// than this full set (see visibleTypes below) -- ALL_VISIBLE_TYPES remains
// the full-set constant for anywhere that still needs it (e.g. tests).
export const ALL_VISIBLE_TYPES = ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'];
// The subset Structure view forces visibleTypes down to (see
// effectiveVisibleTypes below) -- the kinds the Stocks & flows tidy lays out.
const STRUCTURE_VIEW_KINDS = ['stock', 'flow'];

// 2G4 (ADR-031/UX-05): loop labels default OFF (a canvas full of R/B chips
// on top of an already-busy diagram is a lot to opt INTO, not out of) --
// same localStorage-preference convention GuidedAddFlow.jsx's own
// SHOW_ALL_KINDS_KEY already uses (a plain lazy useState initializer +
// one write-through effect, not the four-preference showCausalLinks/
// visibleTypes/structureView/flattenSubModels bundle further down, since
// this is the only one of its kind).
const LOOP_LABELS_KEY = 'sd.pref.loopLabels';

// markerUnits: 'userSpaceOnUse' keeps this a fixed-size arrowhead no matter
// what strokeWidth the edge it terminates ends up with -- SVG's own default
// ('strokeWidth') scales the marker proportionally to the referencing
// edge's stroke width, which used to balloon into a huge arrowhead back
// when pipe stroke width varied with flow rate (a since-removed animated-
// flow-rate feature). 22x22 (was 16x16) -- at 16px it was hard to tell
// whether a causal link's thin (1.5px), floating-endpoint curve actually
// reached a node's connection point versus just passing near it; sized up
// for both edge kinds since pipes share this same marker.
export const PIPE_DEFAULT_MARKER_END = { type: MarkerType.ArrowClosed, color: PIPE_STROKE_COLOR, width: 22, height: 22, markerUnits: 'userSpaceOnUse' };
// 2G1 (ADR-031/UX-03): pipes got visibly heavier (6px outer stroke, was
// 2px) — their arrowhead scales to match so it doesn't look undersized
// against the new line weight, while causal links explicitly stay on
// PIPE_DEFAULT_MARKER_END above, unchanged, per the plan ("causal links
// unchanged (1.5px, curved)"). Set per-edge on pipeFlow edges themselves
// (buildGraphFromModel, the only place they're created — pipes are
// derived from flow.sourceStockId/destStockId, never hand-drawn via
// onConnect) rather than in defaultEdgeOptions, since that default is
// shared by both edge types and causal links must not inherit this size.
export const PIPE_MARKER_END = { type: MarkerType.ArrowClosed, color: PIPE_STROKE_COLOR, width: 30, height: 30, markerUnits: 'userSpaceOnUse' };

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
function memberBox(kind, pos, measured) {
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
function liveNodeCenter(node) {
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
function buildSubModelContainers(model, gn, measuredSizeByNodeId = null, { useStructureNodes = false, sn = gn, hiddenSubModelIds = null } = {}) {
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

// Kept as a public export for existing geometry consumers and tests.
export { refitSubModelContainers };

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
function buildGraphForRender(model, useStructureLayout, measuredSizeByNodeId, flattenSubModels = false, hiddenSubModelIds = null) {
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

// Scrubbed value per node id at a given recorded time-step index — powers
// the value badge on Stock/Flow/Auxiliary nodes in the "Replay" tab.
// Subscripted (array) outputs are skipped (a per-element value can't be
// shown as one badge) rather than guessed at. See
// docs/decisions/ADR-010-canvas-replay.md.
export function computeScrubValues(simulationResult, scrubIndex) {
  const values = {};
  if (!simulationResult?.timeSeries) return values;
  for (const [id, series] of Object.entries(simulationResult.timeSeries)) {
    const v = series[scrubIndex];
    if (typeof v === 'number') values[id] = v;
  }
  return values;
}

// Per-element values at the scrub index for subscripted (array) outputs —
// the ones computeScrubValues skips because node badges need one number.
// The Variable Explorer shows these as a live min–max range instead of
// falling back to the raw equation (user report: "why are some variables
// shown as formulae and others as values").
export function computeScrubElementValues(simulationResult, scrubIndex) {
  const values = {};
  if (!simulationResult?.timeSeries) return values;
  for (const [id, series] of Object.entries(simulationResult.timeSeries)) {
    const v = series[scrubIndex];
    if (v && typeof v === 'object' && !Array.isArray(v)) values[id] = v;
  }
  return values;
}

// Trailing window of recent values per node id — used for the inline
// sparkline on each node in the Replay tab. Subscripted (array) outputs
// are skipped (same guard as computeScrubValues).
export function computeScrubHistory(simulationResult, scrubIndex, windowSize = 40) {
  const history = {};
  if (!simulationResult?.timeSeries) return history;
  for (const [id, series] of Object.entries(simulationResult.timeSeries)) {
    if (series.length === 0) continue;
    const end = Math.min(scrubIndex + 1, series.length);
    const start = Math.max(0, end - windowSize);
    const slice = [];
    for (let i = start; i < end; i++) {
      const v = series[i];
      if (typeof v === 'number') slice.push(v);
    }
    if (slice.length >= 2) history[id] = slice;
  }
  return history;
}

function allVariablesForLayout(model) {
  return [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || []), ...(model.tableFunctions || [])];
}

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

// React Flow calls onReconnect(oldEdge, newConnection) as two positional
// arguments (see EdgeUpdateAnchors' onConnectEdge in @xyflow/react), not a
// single { edge, source, target } object — a previous version of this
// function destructured `edge` off of `oldEdge` itself (which has no
// `.edge` property), so `edge` was always undefined and `edge.id` threw,
// meaning dragging to reconnect ANY edge crashed, not just stock/flow
// pipes. Returns a partial model patch to merge in, or null for a no-op.
export function resolveReconnect(model, oldEdge, newConnection) {
  // A ghost's connection point always represents its underlying variable —
  // resolve BEFORE the self-loop guard and before anything is written, so
  // a causal link's stored fromId/toId (and a pipe's stockId) are always
  // real variable ids, never a ghost id: "which instance is nearest" is a
  // render-time-only choice (see the causal-link edge remap below), never
  // stored state. A stock's value-only alias (ADR-043) resolves to the
  // real stock here too, so a pipe reconnect always writes the real id.
  const newSource = resolveVariableId(newConnection.source, model);
  const newTarget = resolveVariableId(newConnection.target, model);
  if (newSource === newTarget) return null; // same self-loop guard as onConnect

  // Causal link (auxiliary/constant influence arrow).
  const link = (model.causalLinks || []).find(l => l.id === oldEdge.id);
  if (link) {
    // Moving an end onto a pair that already has a link would make a second
    // identical link (onConnect already refuses that), so refuse the move.
    if ((model.causalLinks || []).some(l => l.id !== link.id && l.fromId === newSource && l.toId === newTarget)) return null;
    return { causalLinks: (model.causalLinks || []).map(l =>
      l.id === oldEdge.id ? { ...l, fromId: newSource, toId: newTarget } : l) };
  }

  // Stock↔flow pipe — this never worked at all (onReconnect only ever
  // checked causalLinks). Figure out from the OLD edge which pipe this is
  // (a "sourceStockId" pipe is stock→flow; a "destStockId" pipe is
  // flow→stock — see buildGraphFromModel's edge construction above), then
  // apply the new stock end to the matching field on the flow.
  const oldSourceIsStock = (model.stocks || []).some(s => s.id === oldEdge.source);
  const flowId = oldSourceIsStock ? oldEdge.target : oldEdge.source;
  if (!(model.flows || []).some(f => f.id === flowId)) return null; // not a pipe we recognize

  if (oldSourceIsStock) {
    const newStockId = newSource === flowId ? newTarget : newSource;
    if (!(model.stocks || []).some(s => s.id === newStockId)) return null;
    return { flows: (model.flows || []).map(f => f.id === flowId ? { ...f, sourceStockId: newStockId } : f) };
  }
  const newStockId = newTarget === flowId ? newSource : newTarget;
  if (!(model.stocks || []).some(s => s.id === newStockId)) return null;
  return { flows: (model.flows || []).map(f => f.id === flowId ? { ...f, destStockId: newStockId } : f) };
}

// resolveNodesDelete lives in its own pure module (no React) so the Loop
// MCP server can apply the same deletion cascade the canvas does. Re-exported
// here so existing importers keep working.
export { resolveNodesDelete };

function structureKey(model) {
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

let _idCounter = 0;
function uid(prefix) { return `${prefix}_${Date.now()}_${_idCounter++}`; }


// Per-model "how I like to look at this" view preferences -- the causal-
// link overlay on/off, which kinds are shown on canvas, and the Design vs
// Amounts+Flows view. Local to this browser/device only, in localStorage
// next to explorerWidth/inspectorWidth above -- deliberately NOT part of
// the model itself: toggling "let me peek at Calculations for a second"
// shouldn't mark the model dirty, need a Save click, enter undo/redo, or
// change what a collaborator sees by default. Keyed per model.id (unlike
// explorerWidth/inspectorWidth's single global key) so different models
// remember different preferences. A model with no id yet (never saved)
// can't be meaningfully keyed -- reads/writes are both no-ops in that
// case, falling back to today's plain defaults.
// Design and the readOnly Run diagram each keep their own per-model prefs
// under sibling keys for kinds, overlays, hidden elements and folds - a
// filter set in Design should not silently change the Run diagram. The
// diagram/layout choice is the deliberate exception: both read Design's
// shared `structureView` pref (see loadStructureViewPref) so they always
// render the same position map (structureNodes vs nodes) and coordinates.
function viewPrefsKey(modelId, readOnly = false) {
  if (!modelId) return null;
  return readOnly ? `sd.runViewPrefs.${modelId}` : `sd.viewPrefs.${modelId}`;
}
// Stocks and flows are always shown (they're the backbone, and locking them
// means the canvas can never be filtered to nothing) — enforced here on
// read as well as in toggleType, so an older saved pref that hid them is
// healed rather than honoured.
const ALWAYS_VISIBLE_KINDS = ['stock', 'flow'];
function withBackbone(types) {
  const next = new Set(types);
  for (const k of ALWAYS_VISIBLE_KINDS) next.add(k);
  return next;
}
function loadViewPrefs(modelId, readOnly = false) {
  const key = viewPrefsKey(modelId, readOnly);
  if (!key) return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(key));
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      showCausalLinks: !!parsed.showCausalLinks,
      visibleTypes: Array.isArray(parsed.visibleTypes) ? withBackbone(parsed.visibleTypes) : null,
      structureView: !!parsed.structureView,
      flattenSubModels: !!parsed.flattenSubModels,
      hiddenSubModelIds: Array.isArray(parsed.hiddenSubModelIds) ? new Set(parsed.hiddenSubModelIds) : null,
      showLoopLabels: typeof parsed.showLoopLabels === 'boolean' ? parsed.showLoopLabels : null,
      hiddenElementIds: Array.isArray(parsed.hiddenElementIds) ? new Set(parsed.hiddenElementIds) : null,
      loopEdgesOnly: !!parsed.loopEdgesOnly,
      // ADR-050: which loops get a label, and how many top loops.
      loopLabelMode: normalizeLoopLabelMode(parsed.loopLabelMode),
      loopLabelTopN: normalizeLoopLabelTopN(parsed.loopLabelTopN ?? DEFAULT_LOOP_LABEL_TOP_N),
      // Run-surface sub-model fold overrides: { [subModelId]: collapsed }.
      // Only read/written by a readOnly canvas (see withFoldOverride); an
      // unknown shape is ignored rather than trusted.
      subModelFoldOverride: parsed.subModelFoldOverride && typeof parsed.subModelFoldOverride === 'object' && !Array.isArray(parsed.subModelFoldOverride)
        ? Object.fromEntries(Object.entries(parsed.subModelFoldOverride).filter(([, v]) => typeof v === 'boolean'))
        : null,
    };
  } catch { return null; }
}

// A read-only canvas's own fold state, applied over the model's. The model
// keeps the author's `graph.subModelLayout` (Design's fold state, and the
// default for every surface); the override records only where a reviewer
// deviated in Run — "open this box to see how it works" — so collapsing a
// box there never edits the model, adds undo history, or changes Design.
// Returns `model` unchanged when there is no override, so Design (which never
// writes one) is byte-for-byte the old path.
const NO_FOLD_OVERRIDE = {};
export function withFoldOverride(model, override) {
  const ids = override ? Object.keys(override) : [];
  if (ids.length === 0) return model;
  const layout = { ...(model.graph?.subModelLayout || {}) };
  for (const id of ids) layout[id] = { ...layout[id], collapsed: !!override[id] };
  return { ...model, graph: { ...(model.graph || {}), subModelLayout: layout } };
}

// Legacy fallback, read only when a surface has no saved bundle yet, so
// nobody loses a setting on upgrade: the old single global loop-labels switch.
function loadLegacyLoopLabels() {
  try { return localStorage.getItem(LOOP_LABELS_KEY) === 'true'; } catch { return false; }
}

// Design and the read-only Run diagram share ONE diagram/layout choice:
// Stocks & flows renders graph.structureNodes, Full renders graph.nodes.
// Other view prefs (kinds, overlays, hidden elements, folds) stay per-surface,
// but the diagram must not be independent -- otherwise Design opens its
// arranged Stocks & flows layout while Run silently defaults to Full and
// reads the other position map, so the same model looks misaligned.
// Read from Design's view prefs for both surfaces (ignoring any older Run
// bundle's own structureView). Design's tab passes openOnStocksAndFlows, which
// is only the default for a model with no saved choice: it reopens on the
// diagram the modeller last used; a read-only canvas with no saved Design
// choice mirrors that default rather than falling back to Full.
function loadStructureViewPref(modelId, readOnly, openOnStocksAndFlows = false) {
  const fallback = readOnly || openOnStocksAndFlows;
  if (!modelId) return fallback;
  const designPrefs = loadViewPrefs(modelId, false);
  if (designPrefs && typeof designPrefs.structureView === 'boolean') return designPrefs.structureView;
  return fallback;
}

// Run's View menu can still switch diagrams for the session; save that
// choice onto Design's shared pref (preserving every other Design setting)
// so returning to Run remembers the same diagram instead of snapping back.
function saveSharedStructureViewPref(modelId, structureView) {
  if (!modelId) return;
  const key = viewPrefsKey(modelId, false);
  if (!key) return;
  try {
    const existing = JSON.parse(localStorage.getItem(key) || '{}');
    const base = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
    localStorage.setItem(key, JSON.stringify({ ...base, structureView: !!structureView }));
  } catch { /* ignore */ }
}
// Design always opens with loop labels off (product decision, October 2026:
// on a model with many loops they crowd the canvas); they can be switched on
// for the session from the View menu. The Run diagram keeps remembering its
// own setting.
function loadLoopLabelsPref(modelId, readOnly) {
  if (!readOnly) return false;
  return loadViewPrefs(modelId, readOnly)?.showLoopLabels ?? loadLegacyLoopLabels();
}

// Causal links and loop labels are a coupled pair (labels annotate the
// links): links off ⇒ labels off, labels on ⇒ links on. Saved prefs from
// before the coupling — and the old global loop-labels switch — can still
// say "labels on, links off"; heal those to links ON at load, so the
// labels the user asked for are actually visible. One read returns both
// values, so the showCausalLinks/showLoopLabels initializers and the
// model.id re-sync effect can never disagree with each other.
function loadLinkedOverlayPrefs(modelId, readOnly = false) {
  const labels = loadLoopLabelsPref(modelId, readOnly);
  // Design and the read-only Run diagram open with causal links shown when
  // the surface has no saved view yet; a saved choice (including turning
  // them off) always wins.
  const saved = loadViewPrefs(modelId, readOnly);
  const links = (saved ? !!saved.showCausalLinks : true) || labels;
  return { links, labels };
}

// Right panel (RightPanel.jsx — the unified Model/Variable tab panel) UI
// prefs: its own per-model localStorage key, sibling to viewPrefsKey above
// but deliberately separate from it — this is right-panel CHROME (width,
// open/closed, which tab was last active), not canvas rendering
// preferences, so it stays out of the viewPrefs blob and its effect deps.
// Only `width` is read/written as of Step 1; `open`/`scope` land in Step 3
// under the same key (merge-write via loadRightPanelPrefs + spread, same
// idiom loadViewPrefs uses, so an earlier-saved field
// never gets clobbered by a later save that doesn't know about it yet).
function rightPanelPrefsKey(modelId) { return modelId ? `sd.rightPanel.${modelId}` : null; }
function loadRightPanelPrefs(modelId) {
  const key = rightPanelPrefsKey(modelId);
  if (!key) return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(key));
    return (parsed && typeof parsed === 'object') ? parsed : null;
  } catch { return null; }
}
function saveRightPanelPrefs(modelId, patch) {
  const key = rightPanelPrefsKey(modelId);
  if (!key) return;
  try { localStorage.setItem(key, JSON.stringify({ ...loadRightPanelPrefs(modelId), ...patch })); } catch { /* ignore */ }
}

// Shared empty history, so a node with no run data keeps an equal `data`.
const NO_HISTORY = [];

export default function VisualDesigner({ model, onChange, validation = null, onAskAboutModel = null, simulationResult = null, scrubIndex = null, showSparklines = false, onSwitchToForms, readOnly = false, historyRestoreToken = null, focusVariableId = null, onClearFocusVariable, replayTimeBadge = null, replayPlaying = false, replayLoop = null, onCanvasNodeSelect = null, onCanvasPaneClear = null, onNavigateToTab = null, focusHealth = 0, focusProvenance = 0, highlightLoopId = null, highlightLoopNodeIds = null, loopRun = null, onRunForLoops = null, runningForLoops = false, openOnStocksAndFlows = false, minHeight = '500px', fitViewSignal = 0 }) {
  const { C: d } = useTheme();
  const items = paletteItems(d);
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const isTablet = useMediaQuery(`(max-width: ${t.breakpoints.tablet}px)`);
  // Restored once at mount (each of loadViewPrefs' five call sites in this
  // component -- here and the four useState initializers below -- only
  // ever runs on the very first render, same as any lazy useState
  // initializer/empty-deps useMemo) so a model whose last-used view had
  // Amounts+Flows/causal-links/wider visibleTypes/flattened sub-models
  // renders that correctly
  // from the very first paint, not a flash of today's plain defaults that
  // then snaps over once a later effect catches up.
  // Read-only canvases (Run/Results diagram, Dominance and Describe previews)
  // keep their own sub-model folds. The model's `graph.subModelLayout` is the
  // author's default and still applies on first open; this override records
  // only the boxes the reviewer opened or closed here. Design holds no
  // override at all, so its path is unchanged.
  const [subModelFoldOverride, setSubModelFoldOverride] = useState(
    () => (readOnly ? loadViewPrefs(model.id, readOnly)?.subModelFoldOverride || NO_FOLD_OVERRIDE : NO_FOLD_OVERRIDE),
  );
  const displayModel = useMemo(
    () => withFoldOverride(model, subModelFoldOverride),
    [model, subModelFoldOverride],
  );
  const initial = useMemo(() => buildGraphForRender(displayModel, loadStructureViewPref(model.id, readOnly, openOnStocksAndFlows), null, !!loadViewPrefs(model.id, readOnly)?.flattenSubModels, loadViewPrefs(model.id, readOnly)?.hiddenSubModelIds), []); // eslint-disable-line
  const [nodes, setNodes, onNodesChangeRaw] = useNodesState(initial.nodes);
  const stable = useStableCallbacks();
  // React Flow re-measures the render-only overlay nodes (clouds, loop-label
  // chips, docked copies) whenever the node list it's given changes, and
  // reports their sizes here. They aren't in `nodes`, so applying those
  // changes did nothing, but it still produced a new `nodes` array and a full
  // re-render, which rebuilt the overlays and set off another measurement.
  // On a large model that cascade ran on every zoom step. Changes that touch
  // no node in state are dropped before they reach the state.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const onNodesChange = useCallback(changes => {
    const ids = new Set(nodesRef.current.map(n => n.id));
    const relevant = changes.filter(c => c.type === 'add' || ids.has(c.id));
    if (relevant.length) onNodesChangeRaw(relevant);
  }, [onNodesChangeRaw]);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initial.edges);
  const [selectedId,   setSelectedId]   = useState(null);
  const [selectedType, setSelectedType] = useState(null);
  // Which tab the unified right panel (RightPanel.jsx) shows — 'model'
  // (model-level diagnostics: Health/Coverage/Leverage points) or
  // 'variable' (the Variable Inspector). Kept here (not inside RightPanel
  // itself) because select()/deselect() below — already the single
  // choke point for "something on the canvas got selected/cleared" — are
  // exactly where this should flip: selecting anything switches to
  // 'variable' (even while the panel is collapsed to a rail — see
  // select()'s own comment), and deselecting (including onPaneClick's
  // empty-canvas click, which calls deselect() itself) switches back to
  // 'model'. Restored from this model's last saved scope on mount (falls
  // back to 'model' for a model with nothing saved yet, or if there IS a
  // deep-link selection at mount, select() flips it to 'variable' at that
  // point same as a manual click would).
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const mobileInspectorTrigger = useRef(null);
  const mobileInspectorPanel = useRef(null);
  useEffect(() => { setMobileInspectorOpen(false); }, [model.id, isMobile]);
  useEffect(() => {
    if (isMobile && mobileInspectorOpen) mobileInspectorPanel.current?.querySelector('[role="tab"][aria-selected="true"]')?.focus();
  }, [isMobile, mobileInspectorOpen]);
  const [rightPanelScope, setRightPanelScope] = useState(() => loadRightPanelPrefs(model.id)?.scope || 'model');
  // 2G2: set when a cloud is clicked, alongside select()-ing its
  // underlying flow — tells InspectorPanel which of the flow's two
  // source/dest dropdowns to focus, one-shot "focus prop + onClear"
  // shape (same pattern as focusDefineId/focusVariableId one level up in
  // ModelDetail.jsx).
  const [focusInspectorField, setFocusInspectorField] = useState(null);
  const [hoveredLoop, setHoveredLoop] = useState(null);
  // 2G4: opt-in R/B loop-label overlay toggle (LOOP_LABELS_KEY above).
  // Persisted with the other view prefs (per model, per surface) — it used
  // to be one global switch shared by every model and by Design and Run.
  const [showLoopLabels, setShowLoopLabels] = useState(() => loadLoopLabelsPref(model.id, readOnly));
  // ADR-050: which loops are labelled (all / named / top N …). Unlike the
  // on/off switch, Design remembers this too: it only ever reduces clutter.
  const [loopLabelMode, setLoopLabelMode] = useState(() => loadViewPrefs(model.id, readOnly)?.loopLabelMode ?? DEFAULT_LOOP_LABEL_MODE);
  const [loopLabelTopN, setLoopLabelTopN] = useState(() => loadViewPrefs(model.id, readOnly)?.loopLabelTopN ?? DEFAULT_LOOP_LABEL_TOP_N);
  const [rfInstance, setRfInstance] = useState(null);
  const [paneMenu, setPaneMenu] = useState(null); // { x, y, flowPos }
  const [nodeMenu, setNodeMenu] = useState(null); // { x, y, nodeId, nodeType }
  const [edgeMenu, setEdgeMenu] = useState(null); // { x, y, edgeId } — causal-link edit popover
  // A connection drag that ended on empty canvas (no target node) parks the
  // drop here so a "create the destination" menu can open at the drop point.
  // { x, y, position, sourceId, sourceKind } — x/y are client coords for the
  // ContextMenu, position is the flow-coordinate drop point for the new node.
  const [pendingConnectDrop, setPendingConnectDrop] = useState(null);
  // Node id currently armed as the source of an in-progress "Add causal
  // link…" action (node context menu) — the next node clicked completes the
  // link. Before this existed, the only way to add a causal link back after
  // deleting one was an undiscoverable drag-from-node-edge gesture (still
  // works, unchanged) with no menu/button anywhere pointing at it.
  const [linkingFromId, setLinkingFromId] = useState(null);
  // "Link" mode (toolbar button): tap a variable, then tap another to link
  // them. Same rule as the Interview map's tap-to-link. Stays on after each
  // link so several can be drawn in a row; the banner's Done button (or Esc
  // with nothing picked) turns it off.
  const [linkMode, setLinkMode] = useState(false);
  // One-shot trigger id (R3) for the Inspector's Rename button — see
  // EditableLabel.jsx's startEditing/onEditingStarted for the consumer
  // side. Not part of nodeMenu/edgeMenu's "open a floating menu" family;
  // this drives an existing on-node input into edit mode directly.
  const [renameTriggerId, setRenameTriggerId] = useState(null);
  // One-shot "you placed this at an auto-computed spot, not a chosen one"
  // cue (R5) — see addNode below and reactFlowHandleChrome.css's sd-place-pulse.
  const [pulseNodeId, setPulseNodeId] = useState(null);
  const [guidedOpen, setGuidedOpen] = useState(false); // single "+ Add" guided-creation modal (NodePalette)
  const [pendingDelete, setPendingDelete] = useState(null); // { ids, items, summary } | null — see onNodesDelete/onBeforeDelete
  const [confirmingRelayoutAll, setConfirmingRelayoutAll] = useState(false); // UX-26 — see handleRelayoutAll
  // A tidy waiting for Apply or Cancel (B4) — see showTidyPreview. Any model
  // change drops it, so Apply can never write positions computed for an
  // older model.
  const [tidyPreview, setTidyPreview] = useState(null);
  const cancelTidyPreview = useCallback(() => setTidyPreview(null), []);
  useEffect(() => { setTidyPreview(null); }, [model]);
  // Multi-selection (Shift-drag box or Ctrl/Cmd-click, both built into React
  // Flow) — only ids are kept here; the live node objects (position,
  // measured size) are re-derived from `nodes` every render below, so the
  // selection toolbar tracks a node's position live while it's being dragged
  // instead of freezing at the position selection last changed at.
  const [selectedNodeIds, setSelectedNodeIds] = useState(() => new Set());
  // Drag-time alignment guides (dashed lines shown when the dragged node's
  // edge/center lines up with another node's) — see alignmentGuides.js.
  const [alignmentGuides, setAlignmentGuides] = useState([]);
  const wrapperRef = useRef(null);
  // Overview look below LOW_DETAIL_ZOOM, and the mid tier below MID_DETAIL_ZOOM:
  // classes and an inverse-zoom CSS variable on the wrapper, set straight on
  // the DOM so zooming never re-renders the canvas (see
  // reactFlowHandleChrome.css's sd-low-detail and sd-mid-detail).
  const updateZoomDetail = useCallback(zoom => {
    const el = wrapperRef.current;
    if (!el || !(zoom > 0)) return;
    el.classList.toggle('sd-low-detail', zoom < LOW_DETAIL_ZOOM);
    el.classList.toggle('sd-mid-detail', zoom < MID_DETAIL_ZOOM);
    el.style.setProperty('--sd-inv-zoom', String(1 / zoom));
  }, []);
  const onViewportMove = useCallback((_, viewport) => updateZoomDetail(viewport.zoom), [updateZoomDetail]);
  const onFlowInit = useCallback(instance => {
    setRfInstance(instance);
    updateZoomDetail(instance.getZoom());
  }, [updateZoomDetail]);
  // Explicit "Fit view" request from a read-only surface (Run -> Diagram)
  // after the user has panned or zoomed. Initial mount already auto-fits via
  // React Flow's fitView prop, so entering the view always fits the canvas.
  useEffect(() => {
    if (!fitViewSignal || !rfInstance) return;
    rfInstance.fitView({ padding: 0.2, duration: 300 });
  }, [fitViewSignal, rfInstance]);
  // Lifted out of VariableExplorer (rather than local state there) so the
  // node palette below can track its right edge and never end up floating
  // in an orphaned gap when the explorer is collapsed. Defaults collapsed on
  // phones (evaluated once at mount, not re-run on resize) so the canvas is
  // visible-first instead of a 220px panel eating most of the width.
  // Also starts collapsed when embedded to show one loop (Run → Dominance),
  // where the small canvas is the point.
  const [explorerCollapsed, setExplorerCollapsed] = useState(isMobile || !!highlightLoopId);
  // Horizontally resizable (desktop/tablet only) — long variable names and
  // equations were overflowing the fixed 220px panel. Width is lifted here
  // (like explorerCollapsed) so the node palette's paletteLeft below can hug
  // the panel's right edge as it changes, and persisted across sessions the
  // same way the right panel's own width is (see rightPanelPrefsKey above)
  // — this one stays a single global key rather than per-model, since
  // nothing about the Explorer's content is model-view-specific the way
  // the right panel's Model/Variable scope is.
  const EXPLORER_WIDTH_MIN = 160;
  const EXPLORER_WIDTH_MAX = 480;
  const [explorerWidth, setExplorerWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('sd.explorerWidth'));
      if (saved >= EXPLORER_WIDTH_MIN && saved <= EXPLORER_WIDTH_MAX) return saved;
    } catch { /* ignore */ }
    return 220;
  });
  const explorerDragRef = useRef(null); // { startX, startWidth }
  // Pointer Events (not mouse-only) so this works on touch/tablet — the
  // panel is pitched as "horizontally resizable (desktop/tablet)", but a
  // mouse-only drag is unreliable/non-functional on a touch-only tablet.
  // onExplorerResizeMove/End are wrapped in useCallback with an empty dep
  // array so they keep the SAME function identity for the component's whole
  // lifetime (see TableTab.jsx's column-resize fix for the full reasoning:
  // without this, unmounting mid-drag after any re-render would remove
  // listeners that don't match what's actually attached, leaking a live
  // window listener).
  const onExplorerResizeMove = useCallback((e) => {
    const r = explorerDragRef.current;
    if (!r) return;
    // Dragging right (increasing clientX) grows the panel — the handle
    // sits on its right edge.
    const next = Math.min(EXPLORER_WIDTH_MAX, Math.max(EXPLORER_WIDTH_MIN, r.startWidth + (e.clientX - r.startX)));
    setExplorerWidth(next);
  }, []);
  const onExplorerResizeEnd = useCallback(() => {
    if (!explorerDragRef.current) return;
    explorerDragRef.current = null;
    window.removeEventListener('pointermove', onExplorerResizeMove);
    window.removeEventListener('pointerup', onExplorerResizeEnd);
    window.removeEventListener('pointercancel', onExplorerResizeEnd);
    setExplorerWidth(w => { try { localStorage.setItem('sd.explorerWidth', String(w)); } catch { /* ignore */ } return w; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onExplorerResizeStart(e) {
    e.preventDefault();
    explorerDragRef.current = { startX: e.clientX, startWidth: explorerWidth };
    window.addEventListener('pointermove', onExplorerResizeMove);
    window.addEventListener('pointerup', onExplorerResizeEnd);
    window.addEventListener('pointercancel', onExplorerResizeEnd);
  }
  // Unmount-safety net: if this component unmounts mid-drag (e.g. switching
  // models), the drag-start listeners above would otherwise stay attached
  // to window forever (until some unrelated pointerup fires anywhere in the
  // app) since nothing else would ever call onExplorerResizeEnd.
  useEffect(() => () => {
    window.removeEventListener('pointermove', onExplorerResizeMove);
    window.removeEventListener('pointerup', onExplorerResizeEnd);
    window.removeEventListener('pointercancel', onExplorerResizeEnd);
  }, [onExplorerResizeMove, onExplorerResizeEnd]);
  // Dev-only layout-metrics console hook (Loop Canvas Layout ticket series,
  // see docs/decisions/ADR-025-layout-metrics-and-fixtures.md) — no
  // in-app UI, just window.__loopLayoutMetrics() from devtools while the
  // currently open model is on screen. Defaults to the persisted position
  // map (model.graph.nodes), the same input the repo-committed baseline
  // capture script (scripts/capture-layout-baseline.mjs) uses, so a number
  // read from the console on a saved model matches the committed table.
  // Pass a different model object (e.g. one pulled from Supabase in
  // devtools) to measure something other than what's currently open.
  // import.meta.env.DEV is Vite's own build-time dev/prod flag — this
  // branch (and the layoutMetrics import) is dead code, stripped by the
  // production bundler, in a real deploy.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    window.__loopLayoutMetrics = (m = model) => computeLayoutMetrics(buildLayoutMetricsInput(m, m.graph?.nodes || {}));
    return () => { delete window.__loopLayoutMetrics; };
  }, [model]);
  // Keyboard equivalent for the resize handle (role="separator" below) —
  // dragging was previously the only way to resize either panel.
  function adjustExplorerWidth(delta) {
    setExplorerWidth(w => {
      const next = Math.min(EXPLORER_WIDTH_MAX, Math.max(EXPLORER_WIDTH_MIN, w + delta));
      try { localStorage.setItem('sd.explorerWidth', String(next)); } catch { /* ignore */ }
      return next;
    });
  }
  // Right panel: a persistent collapsible sidebar on tablet/desktop, but a
  // fixed bottom sheet on phones (a 280px sidebar would eat most of a
  // phone-width screen) that opens automatically on node selection instead
  // — the collapse-to-rail behavior below is desktop/tablet only. Default
  // true (open) matches the pre-Step-3 behavior for a model with no saved
  // preference yet. Persisted per model — see the write-effect and the
  // model.id-switch reset effect, both further down, alongside
  // rightPanelScope's own persistence.
  const [inspectorOpen, setInspectorOpen] = useState(() => loadRightPanelPrefs(model.id)?.open ?? true);
  // Horizontally resizable (desktop/tablet only) — long equations,
  // descriptions, and variable names in dropdowns were overflowing a
  // narrow panel. Default ~360px (wide enough for the new RightPanel's
  // Model tab content, not just the Inspector); min 300px; max is 50% of
  // the CANVAS area (wrapperRef's own width, read at drag-time below), not
  // 50% of the viewport — so the bound scales with the actual space this
  // panel is competing with, not the Explorer/palette alongside it.
  // Persisted per model (sd.rightPanel.<modelId>, see loadRightPanelPrefs
  // above) rather than the single global key this used to use, so
  // switching models restores THAT model's last width, not whichever
  // model happened to save last.
  const INSPECTOR_WIDTH_MIN = 300;
  const INSPECTOR_WIDTH_DEFAULT = 360;
  // Fallback used only when wrapperRef isn't measurable yet (e.g. jsdom,
  // which never lays out real pixel dimensions) — 1280 * 0.5 = 640,
  // deliberately the same number this bound used to be hardcoded to, so
  // existing behavior in an unmeasured environment doesn't regress.
  function inspectorWidthMax() {
    const canvasWidth = wrapperRef.current?.clientWidth || 1280;
    return Math.max(INSPECTOR_WIDTH_MIN, Math.round(canvasWidth * 0.5));
  }
  const [inspectorWidth, setInspectorWidth] = useState(() => {
    const saved = loadRightPanelPrefs(model.id)?.width;
    if (saved >= INSPECTOR_WIDTH_MIN) return saved;
    return INSPECTOR_WIDTH_DEFAULT;
  });
  const [resizingInspector, setResizingInspector] = useState(false);
  const inspectorDragRef = useRef(null); // { startX, startWidth }

  // Same Pointer Events + stable-identity + unmount-cleanup treatment as the
  // Explorer resize above (see its comment for the full reasoning).
  const onInspectorResizeMove = useCallback((e) => {
    const r = inspectorDragRef.current;
    if (!r) return;
    // Dragging left (decreasing clientX) grows the panel — the handle
    // sits on its left edge, since the panel itself is docked right.
    const next = Math.min(inspectorWidthMax(), Math.max(INSPECTOR_WIDTH_MIN, r.startWidth + (r.startX - e.clientX)));
    setInspectorWidth(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onInspectorResizeEnd = useCallback(() => {
    if (!inspectorDragRef.current) return;
    inspectorDragRef.current = null;
    setResizingInspector(false);
    window.removeEventListener('pointermove', onInspectorResizeMove);
    window.removeEventListener('pointerup', onInspectorResizeEnd);
    window.removeEventListener('pointercancel', onInspectorResizeEnd);
    setInspectorWidth(w => { saveRightPanelPrefs(model.id, { width: w }); return w; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onInspectorResizeStart(e) {
    e.preventDefault();
    inspectorDragRef.current = { startX: e.clientX, startWidth: inspectorWidth };
    setResizingInspector(true);
    window.addEventListener('pointermove', onInspectorResizeMove);
    window.addEventListener('pointerup', onInspectorResizeEnd);
    window.addEventListener('pointercancel', onInspectorResizeEnd);
  }
  useEffect(() => () => {
    window.removeEventListener('pointermove', onInspectorResizeMove);
    window.removeEventListener('pointerup', onInspectorResizeEnd);
    window.removeEventListener('pointercancel', onInspectorResizeEnd);
  }, [onInspectorResizeMove, onInspectorResizeEnd]);
  function adjustInspectorWidth(delta) {
    setInspectorWidth(w => {
      const next = Math.min(inspectorWidthMax(), Math.max(INSPECTOR_WIDTH_MIN, w + delta));
      saveRightPanelPrefs(model.id, { width: next });
      return next;
    });
  }
  // Switching models (not just mounting) restores THAT model's saved width
  // — same rationale/placement as the showCausalLinks/visibleTypes/etc.
  // reset a few lines below for viewPrefs.
  useEffect(() => {
    const saved = loadRightPanelPrefs(model.id)?.width;
    setInspectorWidth(saved >= INSPECTOR_WIDTH_MIN ? saved : INSPECTOR_WIDTH_DEFAULT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.id]);
  // Right panel open/closed and last scope (Model vs Variable) — same
  // per-model sd.rightPanel.<modelId> blob as width above, written on
  // every change so the very next reload (or model switch) restores
  // exactly what the user left it as.
  useEffect(() => {
    saveRightPanelPrefs(model.id, { open: inspectorOpen });
  }, [model.id, inspectorOpen]);
  useEffect(() => {
    saveRightPanelPrefs(model.id, { scope: rightPanelScope });
  }, [model.id, rightPanelScope]);
  useEffect(() => {
    const prefs = loadRightPanelPrefs(model.id);
    setInspectorOpen(prefs?.open ?? true);
    setRightPanelScope(prefs?.scope || 'model');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.id]);
  // Causal-link arrows are dense on any model with a handful of variables
  // (auto-synced from every equation reference — see equationCausalLinks.js)
  // and none of the layout code knows about them, so they're a purely
  // visual overlay you can switch off to read the stock-flow structure
  // clean.
  // On by default in Design and Run for a model with no saved view. A saved
  // choice always wins.
  // The View menu's Causal links checkbox (both modes) is always a way to
  // widen back out. Restored from this model's saved view
  // prefs if there are any (see loadViewPrefs above) -- otherwise the
  // documented off-by-default.
  const [showCausalLinks, setShowCausalLinks] = useState(() => loadLinkedOverlayPrefs(model.id, readOnly).links);
  const [focusNodeId, setFocusNodeId] = useState(null);
  const [dependencyTargetId, setDependencyTargetId] = useState(null);
  const dependencyViewport = useRef(null);
  const dependencySelection = useRef(null);
  // One-shot request to the Variable Explorer to reveal a variable (clear a
  // hiding search, open its section, scroll and briefly highlight it).
  const [explorerReveal, setExplorerReveal] = useState(null);
  const explorerRevealNonce = useRef(0);
  // Both Design and Flow/Replay default to just the stock-flow backbone --
  // on a model with dozens of auxiliaries/constants/table functions,
  // rendering all of them at once makes the canvas unreadable. Auxiliaries/
  // constants are instead surfaced in VariableExplorer's collapsible panel
  // (readOnly mode included, see below), which already shows each one's
  // live value via scrubValues -- no need to also draw them as canvas nodes
  // for that. VariableExplorer's per-icon toggle widens this back out.
  // Restored from this model's saved view prefs if there are any --
  // otherwise the documented stock+flow-only default.
  const [visibleTypes, setVisibleTypes] = useState(() => loadViewPrefs(model.id, readOnly)?.visibleTypes || new Set(ALWAYS_VISIBLE_KINDS));
  // Ephemeral "Structure view" -- Design-mode-only toggle that shows just
  // the Amounts+Flows backbone with an auto-tidied layout, the same
  // rendering readOnly Flow/Replay's canvas always uses (see
  // buildGraphForRender above), without ever leaving Design
  // mode: Inspector editing, add/delete, VariableExplorer, running the sim,
  // and undo/redo all stay fully live. Causal links are NOT forced on here
  // (they follow showCausalLinks in every view) -- the checkbox works in
  // place. Local UI state only -- never written into model.graph.nodes,
  // never touches onChange, never enters undo/redo -- same category as
  // visibleTypes/activeSectorId.
  // effectiveVisibleTypes/effectiveShowCausalLinks below layer this on top
  // of visibleTypes/showCausalLinks purely at render time, so turning it
  // off falls straight back to whatever those already were -- no snapshot/
  // restore bookkeeping needed. "Local UI state" means never part of the
  // MODEL (model.graph.nodes/onChange/undo-redo) -- it's still restored
  // from this browser's saved view prefs for this model.id, same as
  // showCausalLinks/visibleTypes above, so reopening a model (or coming
  // back to Design from another tab) lands back on whichever view was
  // last used here, not always defaulting back to Design.
  const [structureView, setStructureView] = useState(() => loadStructureViewPref(model.id, readOnly, openOnStocksAndFlows));
  // "Flatten sub-models" — a render-time override (same category as
  // structureView/visibleTypes/activeSectorId) that expands every sub-model
  // and strips the colored containers: members render ungrouped on the bare
  // canvas, and boundary-crossing links draw straight to the member nodes
  // instead of rerouting to a container box (see collapsedContainerMap
  // below, which is emptied in this mode). The model itself is untouched —
  // each sub-model's graph.subModelLayout fold state is preserved and simply
  // ignored while the toggle is on, so turning it off falls straight back to
  // the colored boxes and whatever was folded. Toggled from the View menu's
  // Sub-models section (ViewMenu.jsx) on both Design and the readOnly Run
  // diagram; persists in each surface's own view prefs like the other
  // toggles.
  const [flattenSubModels, setFlattenSubModels] = useState(() => loadViewPrefs(model.id, readOnly)?.flattenSubModels ?? false);
  // Which sub-models are toggled OFF entirely (their container and every
  // member excluded from the canvas — see buildGraphFromModel's own
  // hiddenIfCollapsed) via the View menu's Sub-models checkbox rows.
  // Replaces the old single-select "spotlight one sub-model, dim the rest"
  // filter (activeSectorId/computeSectorFiltered, both retired) — this is
  // independent per sub-model instead of one-at-a-time, and genuinely
  // excludes rather than just dimming. Same per-model view-prefs
  // persistence as flattenSubModels above.
  const [hiddenSubModelIds, setHiddenSubModelIds] = useState(() => loadViewPrefs(model.id, readOnly)?.hiddenSubModelIds || new Set());
  function toggleSubModelHidden(subModelId) {
    setHiddenSubModelIds(prev => {
      const next = new Set(prev);
      if (next.has(subModelId)) next.delete(subModelId); else next.add(subModelId);
      return next;
    });
  }
  // Single variables hidden by hand (right-click → Hide from canvas, or the
  // Variable Explorer's eye), by variable id, so a variable's ghosts go
  // with it. A view setting, saved per surface like the sub-model toggles.
  // Ids of since-deleted variables are harmless and ignored.
  const [hiddenElementIds, setHiddenElementIds] = useState(() => loadViewPrefs(model.id, readOnly)?.hiddenElementIds || new Set());
  // C2: "Loop links only" (View menu). Saved with the per-model view prefs.
  const [loopEdgesOnly, setLoopEdgesOnly] = useState(() => loadViewPrefs(model.id, readOnly)?.loopEdgesOnly ?? false);
  const setElementsHidden = useCallback((ids, hide) => {
    setHiddenElementIds(prev => {
      const next = new Set(prev);
      for (const id of ids) { if (hide) next.add(id); else next.delete(id); }
      return next.size === prev.size && ids.every(id => prev.has(id) === hide) ? prev : next;
    });
  }, []);
  const toggleElementHidden = useCallback(id => {
    setHiddenElementIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  // Structure view forces visibleTypes to the stock+flow backbone purely at
  // render time (never mutating visibleTypes itself), so turning it off
  // falls straight back to whatever the user already had -- an override
  // rather than an AND, since ANDing against a narrower visibleTypes (e.g.
  // a user who'd also hidden flows) would incorrectly show less than
  // "Amounts + Flows" while Structure view is on. Declared here (not down
  // by visibleNodeIds) so hiddenDepsByNodeId below — which needs to know
  // what's actually rendered on canvas right now, not the raw preference —
  // can use it too.
  //
  // Causal links, by contrast, are NOT overridden: they follow the user's
  // actual showCausalLinks preference in every view (Design, Structure, and
  // readOnly Flow/Replay alike), so the View menu's Causal links checkbox always means
  // exactly "links on/off" and never silently forces a setting. Toggling it
  // in Structure view just hides/shows the overlay there -- it stays in
  // Structure view.
  // Embedded to show one loop (Run → Dominance): every kind a loop can pass
  // through, and the links between them, regardless of this surface's saved
  // view — a loop through a hidden auxiliary would otherwise look broken.
  const showingOneLoop = !!highlightLoopId || selectedType === 'feedbackLoop';
  const effectiveVisibleTypes = showingOneLoop ? new Set(['stock', 'flow', 'auxiliary'])
    : structureView ? new Set(STRUCTURE_VIEW_KINDS) : visibleTypes;
  const effectiveShowCausalLinks = showingOneLoop || showCausalLinks;
  // Loop labels ride on the causal-link overlay (user rule: links off ⇒
  // labels off, labels on ⇒ links on) — this is the render-time guard, so
  // even a stale saved pair (labels on, links off, saved before the two
  // were coupled) never draws labels the user can't see links for.
  const effectiveShowLoopLabels = showLoopLabels && effectiveShowCausalLinks;

  // Persists the view prefs above to this browser's localStorage, keyed
  // per model.id AND per surface (see viewPrefsKey) -- every change in the
  // View menu re-fires this, so it's saved the moment it's made; no
  // explicit "remember this" action needed. The diagram choice is the one
  // exception: loadStructureViewPref always reads Design's shared pref for
  // both surfaces, and an explicit diagram switch in readOnly Run is saved
  // there through saveSharedStructureViewPref (the structureView field in a
  // Run bundle is ignored on read). A model with no id yet (never saved)
  // skips this silently, same as loadViewPrefs does on read.
  useEffect(() => {
    const key = viewPrefsKey(model.id, readOnly);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify({ showCausalLinks, visibleTypes: Array.from(visibleTypes), structureView, flattenSubModels, hiddenSubModelIds: Array.from(hiddenSubModelIds), showLoopLabels, hiddenElementIds: Array.from(hiddenElementIds), loopEdgesOnly, subModelFoldOverride, loopLabelMode, loopLabelTopN }));
    } catch { /* ignore */ }
  }, [readOnly, model.id, showCausalLinks, visibleTypes, structureView, flattenSubModels, hiddenSubModelIds, showLoopLabels, hiddenElementIds, loopEdgesOnly, subModelFoldOverride, loopLabelMode, loopLabelTopN]);

  // Belt-and-suspenders re-sync if this same component instance ever ends
  // up rendering a DIFFERENT model.id without unmounting first (today's
  // two call sites -- ModelDetail.jsx's Design tab and
  // ResultsFlowReplay.jsx's Run/Results tabs -- each mount their own
  // VisualDesigner fresh per model, so the lazy useState initializers
  // above already cover the normal case; this only matters if that ever
  // changes). Reapplies whatever's saved for the new model.id, or falls
  // back to the plain defaults if nothing's saved for it yet -- never
  // leaves a previous model's view prefs bleeding into a new one.
  useEffect(() => {
    const prefs = loadViewPrefs(model.id, readOnly);
    const overlay = loadLinkedOverlayPrefs(model.id, readOnly);
    setShowCausalLinks(overlay.links);
    setVisibleTypes(prefs?.visibleTypes || new Set(ALWAYS_VISIBLE_KINDS));
    setStructureView(loadStructureViewPref(model.id, readOnly, openOnStocksAndFlows));
    setFlattenSubModels(prefs?.flattenSubModels ?? false);
    setHiddenSubModelIds(prefs?.hiddenSubModelIds || new Set());
    setHiddenElementIds(prefs?.hiddenElementIds || new Set());
    setShowLoopLabels(overlay.labels);
    setLoopEdgesOnly(prefs?.loopEdgesOnly ?? false);
    setLoopLabelMode(prefs?.loopLabelMode ?? DEFAULT_LOOP_LABEL_MODE);
    setLoopLabelTopN(prefs?.loopLabelTopN ?? DEFAULT_LOOP_LABEL_TOP_N);
    setSubModelFoldOverride(readOnly ? prefs?.subModelFoldOverride || NO_FOLD_OVERRIDE : NO_FOLD_OVERRIDE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.id]);

  // Clicking empty canvas (onPaneClick, below) routes through here — this
  // is also the "clicking a warning/the banner link clears any stale
  // selection" path, so switching the right panel back to Model here
  // covers both cases without a separate call site.
  function deselect() { setSelectedId(null); setSelectedType(null); setRightPanelScope('model'); }

  // CanvasToolbar's "Causal links" toggle (Step 4) — turning the overlay ON
  // also expands the right panel (if collapsed) into Model scope, landing
  // on the Links section: ModelTab's Links/Loops/Patterns sections only
  // mount while showCausalLinks is true, so flipping it on remounts them
  // fresh, which is what naturally leaves each CollapsibleSection at its
  // own defaultOpen=true — no separate "scroll to/open the Links section"
  // mechanism needed. Turning it OFF only hides the arrows (and, in
  // lockstep, the Links/Loops/Patterns sections themselves — see
  // CLAUDE.md's Active Sprint Notes) — the panel is left exactly where it
  // is, open or collapsed, on whatever scope it was already showing.
  // readOnly has no right panel to expand into at all, so this only ever
  // touches inspectorOpen/rightPanelScope when !readOnly.
  // C6: a named view preset (see viewPresets.js). Only sets the existing view
  // preferences, so the saved per-model view prefs pick it up automatically.
  function applyViewPreset(preset, subModelId) {
    const state = viewPresetState(preset, { subModelIds: [...sectors.map(sm => sm.id), ...subModelIdByVariableId.values()], subModelId: subModelId ?? null });
    // Show all / Only now live under Sub-models: they change that filter,
    // independently of the Diagram selector and other display preferences.
    if (preset === 'everything' || preset === 'oneSubModel') {
      setHiddenSubModelIds(new Set(state.hiddenSubModelIds));
      return;
    }
    if (state.structureView) handleSwitchToAmountsFlowsView(); else setStructureView(false);
    setVisibleTypes(new Set(state.visibleTypes));
    setShowCausalLinks(state.showCausalLinks);
    if (!state.showCausalLinks) setShowLoopLabels(false);
    setFlattenSubModels(state.flattenSubModels);
    setHiddenSubModelIds(new Set(state.hiddenSubModelIds));
    setHiddenElementIds(new Set(state.hiddenElementIds));
  }

  function handleToggleCausalLinks(next) {
    setShowCausalLinks(next);
    // Loop labels are meaningless without the links they annotate —
    // switching links off takes the labels with them (View menu coupling).
    if (!next) setShowLoopLabels(false);
    if (next && !readOnly) {
      setInspectorOpen(true);
      setRightPanelScope('model');
    }
  }

  // The View menu's Loop labels toggle: turning labels ON also turns the
  // causal links on (a label with nothing drawn under it is nonsense), so
  // the pair can never be saved in an inconsistent state going forward.
  function handleToggleLoopLabels(next) {
    if (next) setShowCausalLinks(true);
    setShowLoopLabels(next);
  }

  // Step 5: ModelDetail.jsx's model-health banner "review in Model panel"
  // link bumps `focusHealth` (a counter, not a boolean — see its own
  // comment there for why) after already switching to this tab/mode. This
  // expands the panel and switches to Model scope here; the actual "open
  // the Health section and scroll to it" step happens in ModelTab.jsx,
  // which gets the same token forwarded through RightPanel below and
  // reacts to it independently (ModelTab may not even be mounted yet on
  // the render where this effect fires, if the panel was collapsed or on
  // Variable scope). Read-only views have no editing inspector; mobile uses its bottom panel.
  useEffect(() => {
    if (focusHealth === 0 || readOnly) return;
    if (isMobile) setMobileInspectorOpen(true);
    setInspectorOpen(true);
    setRightPanelScope('model');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusHealth]);

  // The header's "AI-generated · N to review" chip bumps `focusProvenance`
  // after switching to Draw/visual: expand the panel into Model scope, then
  // ModelTab opens and scrolls to its AI provenance section.
  useEffect(() => {
    if (focusProvenance === 0 || readOnly) return;
    if (isMobile) setMobileInspectorOpen(true);
    setInspectorOpen(true);
    setRightPanelScope('model');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusProvenance]);

  // Every path that selects something also switches the right panel to
  // Variable scope — clicking a canvas node/edge, a loop, a reference-mode
  // badge, an explorer row, or adding/duplicating a node. This does NOT
  // force the panel open (Step 3, collapse-to-rail): while collapsed, this
  // just updates what the rail's Variable icon badge/tooltip shows and
  // what scope a later plain "expand" lands on — the rail deliberately
  // stays collapsed until the user asks for it, either via the plain
  // expand chevron or by tapping the rail's Variable icon directly
  // (RightPanelRail.jsx). Selecting on a mobile phone is unaffected either
  // way — its bottom panel opens on selection independently of inspectorOpen.
  const select = useCallback((id, kind) => {
    setSelectedId(id);
    setSelectedType(kind);
    setRightPanelScope('variable');
    // 2G2: clears any stale focus-a-field request from a PRIOR cloud
    // click — onNodeClick's cloud branch calls setFocusInspectorField
    // right after this, in the same handler, so React batches both and
    // the field only stays cleared for every OTHER selection path (which
    // never sets it in the first place).
    setFocusInspectorField(null);
  }, []);

  // Selects AND pans/zooms the canvas to center a node — VariableExplorer's
  // own "Focus on canvas" 🔍 affordance in Design mode, and (readOnly, see
  // the <VariableExplorer> call site below) what a plain row click does
  // there too: in Flow/Replay a bare select() is otherwise inert (no
  // Inspector renders readOnly), so a row click needs to actually DO
  // something -- centering the clicked node is that something.
  //
  // Deferred through pendingFocusCenterRef (declared here, its two
  // companion effects below alongside focusVariableId's own use of the
  // same ref/pattern) rather than calling rfInstance.fitView directly:
  // "Stocks and Flows" (Amounts+Flows/structure) view hides every
  // auxiliary/constant entirely, so centering on one while that view is
  // active used to silently no-op (fitView found no matching node --
  // reported as "select an auxiliary ... [and] the stocks and flows view
  // don't adjust the view"). Switching back to Design view first fixes
  // the visibility gap, but the resulting graph rebuild is async (a
  // render + effect), so the fitView itself has to wait for the node to
  // actually be rendered -- exactly what the pending-ref effect (placed
  // after styledNodes below) already does for focusVariableId too.
  const pendingFocusCenterRef = useRef(null);
  //
  // focusCenterTick: a selection alone changes neither the `nodes` state
  // (useNodesState) nor rfInstance, so an effect keyed only on those never
  // re-ran on an already-mounted canvas — the Inspector updated but the
  // viewport never moved ("the search doesn't zoom to the element"). Each
  // focus request bumps this counter, which re-runs the pending-center
  // effect below. O(1): no node/edge list rebuild, so the stable-render-
  // items performance contract (useStableItems / stable callbacks) is
  // untouched — node objects keep their identity across the extra render.
  const [focusCenterTick, setFocusCenterTick] = useState(0);
  //
  // The same gap exists in the Full diagram when the node's KIND is
  // unticked in the View menu (Run's own view prefs default to stocks +
  // flows only, so clicking an auxiliary in Run's explorer hit it every
  // time) — so the kind is ticked on too. That's a visible, persisted View
  // change the user can untick again, never a model edit.
  //
  // Deliberately does NOT unhide an individually hidden element (the
  // per-element eye/hide list is the user's own curation — focus must not
  // silently undo it): focusing a hidden element still selects it (the
  // Inspector/explorer show it), but it stays hidden on canvas until the
  // eye (or the badge/View menu) brings it back. With the node not
  // rendered, the centering below simply finds nothing to center on.
  // Variable id → its sub-model, so a focus request can open the box it
  // belongs to in one lookup. Re-computed only when the variable lists
  // change; a drag replaces the graph but not these arrays.
  const subModelOfVariable = useMemo(() => {
    const map = new Map();
    for (const list of [model.stocks, model.flows, model.auxiliaries, model.constants, model.tableFunctions]) {
      for (const v of list || []) if (v?.id) map.set(v.id, v.subModelId);
    }
    return map;
  }, [model.stocks, model.flows, model.auxiliaries, model.constants, model.tableFunctions]);
  // The current override, read inside focusOnCanvas without making its
  // identity (and therefore every memoised consumer of focusOnCanvas) change
  // on each fold.
  const foldOverrideRef = useRef(subModelFoldOverride);
  foldOverrideRef.current = subModelFoldOverride;

  const focusOnCanvas = useCallback((id, kind) => {
    // In Run, a member of a folded sub-model has no node to centre on. Open
    // that box first — as a surface override, so Design is untouched — before
    // the pending-centre effect looks for the node. Design keeps its own
    // behaviour: its fold state is the model's, and it has the fold controls.
    const openHere = subModelId => {
      if (!readOnly || !subModelId) return;
      const override = foldOverrideRef.current;
      const collapsed = override[subModelId] !== undefined
        ? override[subModelId]
        : !!model.graph?.subModelLayout?.[subModelId]?.collapsed;
      if (collapsed) setSubModelFoldOverride(prev => ({ ...prev, [subModelId]: false }));
    };
    // A ghost placement: centre on that copy and leave the selection (the
    // variable itself) as it is.
    if (isGhostNodeId(id)) {
      pendingFocusCenterRef.current = id;
      setFocusCenterTick(t => t + 1);
      return;
    }
    // A sub-model's canvas node is its container, `subModel:<id>`.
    if (kind === 'subModel') {
      const subModelId = String(id).startsWith('subModel:') ? id.slice('subModel:'.length) : id;
      openHere(subModelId);
      const nodeId = `subModel:${subModelId}`;
      select(nodeId, 'subModel');
      pendingFocusCenterRef.current = nodeId;
      setFocusCenterTick(t => t + 1);
      return;
    }
    openHere(subModelOfVariable.get(id));
    select(id, { stock: 'stock', flow: 'flow', auxiliary: 'auxiliary', constant: 'constant', tableFunction: 'tableFunction' }[kind] ?? kind);
    if (structureView && !STRUCTURE_VIEW_KINDS.includes(kind)) setStructureView(false);
    if (kind && !ALWAYS_VISIBLE_KINDS.includes(kind)) {
      setVisibleTypes(prev => (prev.has(kind) ? prev : new Set(prev).add(kind)));
    }
    pendingFocusCenterRef.current = id;
    setFocusCenterTick(t => t + 1);
  }, [select, structureView, readOnly, model.graph?.subModelLayout, subModelOfVariable]);

  // Explorer navigation must respect the chosen diagram. Other reveal paths
  // (e.g. Inspector) keep their existing ability to switch to Full.
  const focusExplorerOnCanvas = (id, kind) => {
    if (structureView && !STRUCTURE_VIEW_KINDS.includes(kind)) return;
    focusOnCanvas(id, kind);
  };

  // Sync with Forms Editor changes. structureKey deliberately excludes node
  // x/y (see its own comment) so ordinary dragging isn't fought by this
  // effect — but that means a position-only change (auto-layout, or undoing/
  // redoing one) leaves sk unchanged and would never re-fire this rebuild on
  // its own. historyRestoreToken (bumped only inside undo/redo, see
  // useModelHistory.js) forces the rebuild specifically when the user
  // navigates history, so a reverted node position is actually reflected on
  // the canvas instead of only in model.graph.nodes. structureView is also
  // a dependency here (not a separate effect) -- toggling it needs exactly
  // the same rebuild-from-model-then-conditionally-relayout this effect
  // already does, and the Stocks & flows fallback layout is a cheap, pure call over just
  // stock+flow nodes, so there's no cost concern to recomputing it on every
  // flip. Turning structureView off relies on this same rebuild to bring
  // manual positions back -- that fallback only ever overwrote the local
  // React Flow node state, never model.graph.nodes itself.
  const sk = structureKey(displayModel);
  // Queues a fit-to-view for the effect below, but only when THIS effect's
  // rebuild was actually triggered by structureView flipping (not by an
  // ordinary sk/historyRestoreToken-driven model edit, which shouldn't yank
  // the viewport). Comparing against a ref rather than adding structureView
  // as this effect's sole trigger keeps it in the same single rebuild path
  // as every other case above.
  const prevStructureViewRef = useRef(structureView);
  const pendingStructureFitRef = useRef(false);
  useEffect(() => {
    // Live-measured sizes from the previous render's nodes -- lets
    // buildSubModelContainers (via buildGraphFromModel) fully enclose a
    // member that's grown taller than its kind's default to fit a long
    // wrapped name, instead of clipping it to the fixed NODE_SHAPES box.
    // Nothing to source from at mount (see the initial useMemo below,
    // which passes no third argument) -- same "first paint" gap every
    // other measurement-aware call site already accepts.
    const measuredSizeByNodeId = new Map(nodes.filter(n => n.measured).map(n => [n.id, n.measured]));
    const { nodes: n, edges: e } = buildGraphForRender(displayModel, structureView, measuredSizeByNodeId, flattenSubModels, hiddenSubModelIds);
    setNodes(n); setEdges(e);
    if (prevStructureViewRef.current !== structureView) {
      pendingStructureFitRef.current = true;
      prevStructureViewRef.current = structureView;
    }
  }, [sk, historyRestoreToken, structureView, flattenSubModels, hiddenSubModelIds]); // eslint-disable-line

  // Runs the queued fit-to-view once `nodes` actually reflects the new
  // layout (relayouted for Structure view on, or the restored manual
  // layout for off) -- setNodes above is async, and React Flow's own
  // internal store only has the new positions once its child effect (which
  // runs before this parent effect, in the same commit) has synced the
  // updated `nodes` prop, so fitView here sees correct bounds either way.
  // Guarded by the pending flag so this doesn't fire on every ordinary node
  // change (e.g. every frame of a drag, via onNodesChange) -- only right
  // after a structureView flip.
  useEffect(() => {
    if (!pendingStructureFitRef.current) return;
    pendingStructureFitRef.current = false;
    rfInstance?.fitView({ padding: 0.2, duration: 300 });
  }, [nodes, rfInstance]);

  // Loops depend on the equations and links only. A node drag replaces `model`
  // (new graph) but keeps these arrays, so depend on them, not on `model`:
  // dragging must not touch loop detection at all.
  const loops    = useMemo(
    () => detectLoops(model),
    [model.stocks, model.flows, model.auxiliaries, model.constants, model.causalLinks, model.tableFunctions], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const structuralLoops = useMemo(() => [...loops.reinforcing, ...loops.balancing], [loops]);
  const [exploredLoop, setExploredLoop] = useState(null);

  // Which loops matter, from the latest run (scored off the main thread).
  // Only the editable Design canvas ranks; read-only canvases pass no run.
  // A read-only canvas (the Run diagram) ranks too, but only when its loop
  // labels are on and set to show top loops (ADR-050) — scoring is not free,
  // and nothing else on a read-only canvas uses the ranking.
  const rankForRunLabels = readOnly && effectiveShowLoopLabels && loopLabelModeUsesRanking(loopLabelMode)
    && !!simulationResult?.timeSeries && !highlightLoopId;
  const loopRanking = useLoopRanking(
    readOnly ? (rankForRunLabels ? model : null) : loopRun?.model,
    readOnly ? (rankForRunLabels ? simulationResult : null) : loopRun?.result,
  );
  // Known from structure alone, so Design can say so before any run.
  const structuralLimit = useMemo(
    () => (readOnly ? null : structuralLoopLimit(model, loops)),
    [readOnly, loops], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const loopRankingValue = useMemo(() => {
    if (readOnly) return null;
    const { byStableId, chipIds } = indexRanking(loopRanking.ranking);
    return {
      status: loopRanking.status,
      unsupported: loopRanking.ranking?.unsupported || null,
      tooComplex: loopRanking.ranking?.method === 'full' ? null : (loopRanking.ranking?.tooComplex || structuralLimit || null),
      method: loopRanking.ranking?.method || 'quick',
      // The loop search stopped at its cap: the loops listed are not all of them.
      structureTruncated: !!loops.truncated,
      stale: !!loopRun && !loopRun.current,
      byStableId, chipIds,
      onRun: onRunForLoops, running: !!runningForLoops,
      onOpenDominance: onNavigateToTab ? () => onNavigateToTab('execute', null, 'loops') : null,
    };
  }, [readOnly, loopRanking, loops, structuralLimit, loopRun?.current, onRunForLoops, runningForLoops, onNavigateToTab]); // eslint-disable-line react-hooks/exhaustive-deps
  const savedMechanisms = useMemo(() => namedMechanisms(model, structuralLoops).filter(loop => !loop.unavailable), [model, structuralLoops]);
  // A read-only canvas ranks for its labels without a context value.
  const readOnlyRanked = useMemo(() => {
    if (!readOnly || loopRanking.status !== 'ready') return null;
    return [...indexRanking(loopRanking.ranking).byStableId.values()].sort((a, b) => a.order - b.order);
  }, [readOnly, loopRanking]);
  const rankedInOrder = useMemo(
    () => readOnlyRanked || [...(loopRankingValue?.byStableId.values() || [])].sort((a, b) => a.order - b.order),
    [readOnlyRanked, loopRankingValue],
  );
  // One code per loop (loopCodes.js): the canvas's structural numbering,
  // and the next free number for a loop only a ranking or exploration found.
  // Every loop below carries it as its label, so the chips, the Loops list,
  // the Loop Inspector and the dependency view all say the same "B4".
  const loopCodes = useMemo(() => buildLoopCodes(structuralLoops, [
    ...savedMechanisms, ...rankedInOrder, ...(exploredLoop?.model === model ? [exploredLoop.loop] : []),
  ]), [structuralLoops, savedMechanisms, rankedInOrder, exploredLoop, model]);
  const allLoops = useMemo(() => [...new Map([
    ...structuralLoops, ...savedMechanisms, ...(loopRankingValue?.byStableId.values() || []),
    ...(exploredLoop?.model === model ? [exploredLoop.loop] : []),
  ].map(loop => [loop.stableId, withLoopCode(loop, loopCodes)])).values()], [structuralLoops, savedMechanisms, loopRankingValue, exploredLoop, model, loopCodes]);
  const loopLinkIds = useMemo(() => causalLinkIdsOnLoops(allLoops), [allLoops]);
  // Which loops carry a chip (ADR-050): the View menu's "Label" choice.
  // 'auto' keeps the long-standing default — once there is a ranking, the
  // few loops that matter most, never one per loop; without one, only
  // explicitly named mechanisms (short paths are not evidence of importance
  // and must not become default recommendations).
  const labelRankedLoops = useMemo(() => {
    const status = readOnly ? loopRanking.status : loopRankingValue?.status;
    const tooComplex = readOnly
      ? (loopRanking.ranking?.method === 'full' ? null : loopRanking.ranking?.tooComplex)
      : loopRankingValue?.tooComplex;
    if (status !== 'ready' || tooComplex) return null;
    const byStableId = readOnly ? indexRanking(loopRanking.ranking).byStableId : loopRankingValue.byStableId;
    const loopById = new Map(allLoops.map(l => [l.stableId, l]));
    return [...byStableId.values()].filter(l => l.matters).sort((a, b) => a.order - b.order)
      .map(l => loopById.get(l.stableId) || withLoopCode(l, loopCodes)).filter(l => l.nodeIds?.length);
  }, [readOnly, loopRanking, loopRankingValue, allLoops, loopCodes]);
  const chipLoops = useMemo(() => selectLabelledLoops({
    mode: loopLabelMode, topN: loopLabelTopN, structuralLoops,
    namedLoops: savedMechanisms.map(loop => withLoopCode(loop, loopCodes)),
    ranked: labelRankedLoops, autoTopN: CANVAS_CHIP_LOOPS,
  }), [loopLabelMode, loopLabelTopN, structuralLoops, savedMechanisms, labelRankedLoops, loopCodes]);
  // Said in the View menu when the choice needs a ranking there isn't.
  const loopLabelNote = useMemo(() => {
    if (loopLabelMode !== 'top' && loopLabelMode !== 'namedTop') return null;
    if (labelRankedLoops) return labelRankedLoops.length ? null : 'No loop matters enough in this run to label.';
    const status = readOnly ? loopRanking.status : loopRankingValue?.status;
    if (status === 'working') return 'Ranking loops from the run…';
    if (status === 'ready') return 'This model is too complex for the quick ranking. Run the full loop analysis to rank it.';
    if (readOnly && !simulationResult?.timeSeries) return 'Top loops come from a run, and this view has none.';
    return 'Top loops come from a run. Run the model to rank them.';
  }, [loopLabelMode, labelRankedLoops, readOnly, loopRanking.status, loopRankingValue?.status, simulationResult]);
  const allVariables = useMemo(() => [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || [])], [model]);
  const nameOf = useCallback(id => allVariables.find(v => v.id === id)?.name || id, [allVariables]);
  const hovLoop = hoveredLoop?.model === model ? hoveredLoop.loop : null;
  // Hovering a loop (Model panel → Loops) highlights it in loopHighlight
  // without dimming anything; picking one (click) dims everything else and
  // changes no colours. See edgesWithH and styledNodes.
  const edgeInHoveredLoop = selectedLoopEdgeMatcher(hovLoop, id => resolveVariableId(id, model));
  // Replay (Diagram view): the loop in charge at the scrub position, from
  // ResultsFlowReplay (replayLoopInCharge.js). Its causal links take the
  // loop's polarity colour and carry moving dots; nothing else dims.
  const edgeInReplayLoop = useMemo(
    () => (replayLoop ? selectedLoopEdgeMatcher(replayLoop, id => resolveVariableId(id, model)) : null),
    [replayLoop, model],
  );
  const replayLoopColor = replayLoop ? (replayLoop.type === 'R' ? d.polarityPositive : d.polarityNegative) : null;
  const replayLoopNodeSet = useMemo(() => (replayLoop ? new Set(replayLoop.nodeIds) : null), [replayLoop]);
  const replayLoopSpeed = replayLoop ? 16 + 50 * Math.min(1, Math.max(0, replayLoop.share ?? 0.5)) : 0;
  // Selecting a variable that has ghosts rings its primary and every ghost,
  // without dimming anything, so "where are its other copies?" is answered
  // by looking.
  const ghostMarked = new Set();
  if (['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'].includes(selectedType) && selectedId
      && (model.graph?.ghosts || []).some(g => g.variableId === selectedId)) {
    ghostMarked.add(selectedId);
    for (const g of model.graph.ghosts) if (g.variableId === selectedId) ghostMarked.add(`ghost:${g.id}`);
  }
  const hilited  = new Set([
    ...(hovLoop ? hovLoop.nodeIds : []),
  ]);
  // Run → Dominance's diagram: one loop picked from outside (by stableId)
  // stays at full strength and everything else fades, so "which loop is
  // B5?" is answered by looking rather than by reading node lists.
  // A loop from the full loop analysis (ADR-040) may not be among the loops
  // listed from structure; its node ids come with it.
  const pickedLoopId = highlightLoopId || (selectedType === 'feedbackLoop' ? selectedId : null);
  const pickedLoop = pickedLoopId
    ? (allLoops.find(l => l.stableId === pickedLoopId) || (highlightLoopNodeIds ? { stableId: pickedLoopId, nodeIds: highlightLoopNodeIds } : null))
    : null;
  const pickedLoopNodes = pickedLoop ? new Set(pickedLoop.nodeIds) : null;
  const edgeInPickedLoop = selectedLoopEdgeMatcher(pickedLoop, id => resolveVariableId(id, model));
  const inPickedLoop = id => !pickedLoopNodes || pickedLoopNodes.has(resolveVariableId(id, model));
  // Zoom to the picked loop whenever it changes (and once the canvas is up).
  const pickedLoopKey = pickedLoop?.stableId || null;
  useEffect(() => {
    if (!pickedLoopKey || !rfInstance) return;
    const ids = nodes.filter(n => pickedLoopNodes?.has(resolveVariableId(n.id, model))).map(n => ({ id: n.id }));
    if (ids.length) rfInstance.fitView({ padding: 0.3, nodes: ids, duration: 300 });
  }, [pickedLoopKey, rfInstance, nodes.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sub-model registry — zero model/engine impact either way a sub-model is
  // shown or hidden (canvas display only). See
  // docs/decisions/ADR-024-sub-models.md / ADR-007-sectors.md.
  const sectors = model.subModels || model.sectors || [];
  const linkSourceName = (() => {
    if (!linkingFromId) return '';
    const vid = resolveVariableId(linkingFromId, model);
    const v = ['stocks', 'flows', 'auxiliaries', 'constants'].flatMap(k => model[k] || []).find(x => x.id === vid);
    return v?.name || 'this variable';
  })();
  const scrubValues  = useMemo(() => computeScrubValues(simulationResult, scrubIndex), [simulationResult, scrubIndex]);
  const scrubElementValues = useMemo(() => computeScrubElementValues(simulationResult, scrubIndex), [simulationResult, scrubIndex]);
  // Skip the windowing/slicing work entirely when sparklines are off (the
  // toggle now lives in TimeScrubber, alongside play/pause/speed, since
  // replay is rendered directly on this canvas rather than a separate tab).
  const scrubHistory = useMemo(() => (showSparklines ? computeScrubHistory(simulationResult, scrubIndex) : {}), [simulationResult, scrubIndex, showSparklines]);
  // Global min/max per variable across the entire run — stable reference for
  // tank fill levels (not affected by the rolling scrub window).
  const globalRange = useMemo(() => {
    if (!simulationResult?.timeSeries) return {};
    const ranges = {};
    for (const [id, series] of Object.entries(simulationResult.timeSeries)) {
      const valid = series.filter(v => typeof v === 'number');
      if (valid.length > 0) ranges[id] = { min: Math.min(...valid), max: Math.max(...valid) };
    }
    return ranges;
  }, [simulationResult]);
  // Replay motion (Diagram view): each pipe's dot speed/direction and each
  // stock's rising/falling arrow at the scrub position. See replayMotion.js.
  const flowPeaks = useMemo(() => computeFlowPeaks(model, simulationResult), [model.flows, simulationResult]); // eslint-disable-line react-hooks/exhaustive-deps
  const flowRates = useMemo(() => computeFlowRates(flowPeaks, simulationResult, scrubIndex), [flowPeaks, simulationResult, scrubIndex]);
  const stockTrends = useMemo(() => computeStockTrends(model, simulationResult, scrubIndex, globalRange), [model.stocks, simulationResult, scrubIndex, globalRange]); // eslint-disable-line react-hooks/exhaustive-deps
  const flowIdSet = useMemo(() => new Set((model.flows || []).map(f => f.id)), [model.flows]);
  const withFlowMotion = (e) => {
    if (e.type !== 'pipeFlow' || flowRates.size === 0) return e;
    const fid = flowIdOfPipe(e, flowIdSet, id => resolveVariableId(id, model));
    if (!fid || !flowRates.has(fid)) return e;
    return { ...e, data: { ...e.data, flowRate: flowRates.get(fid), replayPlaying } };
  };

  // Satellite constants (Ticket 2, ADR-026) — Map<constantId, consumerId>
  // for every constant currently referenced by exactly one equation.
  // Recomputed on every model change (equations live on model.stocks/
  // flows/auxiliaries, same breadth every other model-keyed memo in this
  // file already uses — loops/allVariables below do the same), which is
  // exactly what gives promote/demote its "live, no reload" behavior: an
  // equation edit changes `model`, which changes this Map, which changes
  // what fittedNodes renders next, with no separate invalidation step.
  const satelliteByConstantId = useMemo(() => classifySatelliteConstants(model), [model]);

  // variableId -> subModelId (Ticket 3, ADR-027) — the same lookup
  // layoutMetrics.js's buildLayoutMetricsInput builds internally for its
  // own crossesSubModel column, needed here too so a rendered edge can be
  // dimmed when it crosses a lane boundary (edgesWithH below).
  const subModelIdByVariableId = useMemo(() => {
    const map = new Map();
    for (const listKey of ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']) {
      for (const v of (model[listKey] || [])) map.set(v.id, v.subModelId || null);
    }
    return map;
  }, [model]);

  // Sub-model containers re-fitted to the LIVE node positions every render,
  // so a boundary tracks its members while they're being dragged and stays
  // correct after they land (ADR-024's auto-fit "Group" semantics — the
  // container has no stored geometry of its own). The rebuild effect above
  // only refires on a STRUCTURAL change (structureKey excludes x/y so it
  // doesn't fight an in-progress drag), which is exactly why the containers
  // it builds need re-fitting here rather than there. Everything derived
  // from node geometry below reads this instead of raw `nodes`; the raw
  // state stays the setNodes/React-Flow-owned copy.
  //
  // Satellite docking (ADR-026) runs FIRST, not after — a sub-model
  // container needs to enclose a member's ACTUAL rendered position (the
  // docked chip, near its consumer) rather than the constant's stale,
  // independent graph.nodes position, so buildSubModelContainers' member
  // bounding-box math (via refitSubModelContainers here) must see the
  // post-docking node array. Neither transform touches model.graph — both
  // are pure render-time layout, same "derive from live nodes, never
  // persist" rule ADR-015 established for ghosts.
  const fittedNodes = useMemo(() => {
    const docked = applySatelliteDocking(nodes, satelliteByConstantId, {
      visibleTypes: structureView ? STRUCTURE_VIEW_KINDS : focusNodeId ? null : effectiveVisibleTypes, hiddenElementIds,
    });
    return refitSubModelContainers(docked, { boundingKinds: structureView ? STRUCTURE_VIEW_KINDS : focusNodeId ? null : effectiveVisibleTypes,
      anchorKinds: structureView ? STRUCTURE_VIEW_KINDS : null, hiddenElementIds });
  }, [nodes, satelliteByConstantId, structureView, focusNodeId, effectiveVisibleTypes, hiddenElementIds]);

  // Hidden members lose their RF measurements on a fold. Retain dimensions
  // already observed in this model for the next prospective fold calculation.
  const foldSizesRef = useRef({ modelId: model.id, members: new Map(), collapsed: new Map() });
  const [measuringFold, setMeasuringFold] = useState(false);
  const pendingFoldRef = useRef(null);
  const foldFrameRef = useRef(null);
  if (foldSizesRef.current.modelId !== model.id) foldSizesRef.current = { modelId: model.id, members: new Map(), collapsed: new Map() };
  useEffect(() => {
    for (const n of nodes) {
      if (!n.measured) continue;
      if (n.type !== 'subModel') foldSizesRef.current.members.set(n.id, n.measured);
      else if (n.data.collapsed && Math.abs(n.measured.width - NODE_SHAPES.subModelCollapsed.width) < 1) {
        foldSizesRef.current.collapsed.set(n.id, n.measured);
      }
    }
  }, [nodes]);
  useEffect(() => () => {
    if (foldFrameRef.current !== null) cancelAnimationFrame(foldFrameRef.current);
    pendingFoldRef.current = null;
  }, []);
  useEffect(() => {
    const pending = pendingFoldRef.current;
    if (!pending || (pending.model === model && pending.structureView === structureView && pending.hiddenSubModelIds === hiddenSubModelIds && !flattenSubModels && !readOnly)) return;
    if (foldFrameRef.current !== null) cancelAnimationFrame(foldFrameRef.current);
    pendingFoldRef.current = null;
    setMeasuringFold(false);
    setNodes(buildGraphForRender(model, structureView, foldSizesRef.current.members, flattenSubModels, hiddenSubModelIds).nodes);
  }, [model, structureView, flattenSubModels, hiddenSubModelIds, readOnly, setNodes]);

  // 2G2 (ADR-031/UX-02): cloud sources/sinks — a pure function of the
  // flows' CURRENT positions in fittedNodes, recomputed every render
  // exactly like the docking/re-fit transforms above; never fed into
  // dagre, never persisted to model.graph. See cloudOverlay.js's own
  // header comment for why this can't reuse satellites.js's docking.
  const cloudOverlay = useMemo(() => buildCloudOverlay(model.flows, fittedNodes), [model.flows, fittedNodes]);

  // 2G4 (ADR-031/UX-05): opt-in R/B loop-label chips — same "pure function
  // of fittedNodes, recomputed every render" shape as cloudOverlay above.
  // Skipped entirely (empty array, no work) while the toggle is off, the
  // common case — loop detection itself (loops, above) still always runs
  // since the Model tab's Loops list needs it regardless of this toggle.
  const loopLabelOverlayNodes = useMemo(
    // A chip shows the code; its tooltip names the mechanism beside it.
    () => (effectiveShowLoopLabels ? buildLoopLabelOverlay(chipLoops, fittedNodes).map(n => {
      const name = model.loopNames?.[n.data.stableId]?.trim();
      return name ? { ...n, data: { ...n.data, name } } : n;
    }) : []),
    [effectiveShowLoopLabels, chipLoops, fittedNodes, model.loopNames],
  );

  // Focus-mode dimming below needs each loop chip's member node ids to
  // decide whether the loop touches the focus neighborhood -- chip `data`
  // itself only carries {label, type, stableId} (loopLabelOverlay.js stays
  // unaware of VisualDesigner's focus state on purpose), so resolve
  // stableId back to loop.nodeIds here instead.
  const loopNodeIdsByStableId = useMemo(() => {
    const map = new Map();
    for (const loop of allLoops) map.set(loop.stableId, loop.nodeIds);
    return map;
  }, [allLoops]);

  // Ghost/shadow variables — nearest-instance resolver for causal-link
  // edges (the actual declutter payoff: a widely-referenced variable's
  // causal arrows redirect to whichever physical instance is nearest each
  // consumer, rather than every arrow converging on one primary node from
  // across the whole diagram). Built off the LIVE node state (fittedNodes
  // above — not model.graph, which is only as fresh as the last drag-stop)
  // so a ghost's edges visually track an in-progress drag in real time, the
  // same way the alignment-guide overlay already works off live `nodes`.
  // See ghosts.js / docs/decisions/ADR-015-ghost-shadow-variables.md.
  // Collapsed sub-models (ADR-024) — Map<variableId, containerNodeId> for
  // every variable currently hidden inside a collapsed container, folded
  // into the exact same instance-resolution machinery ghosts use directly
  // below (see buildInstancesByVariableId's containerIdByVariableId param).
  // Flattened view empties this map — the containers (and their hidden
  // members) don't exist in that render, so collapsed-aware ghost/collapse
  // edge rerouting must be skipped too: links keep their real member-node
  // endpoints (see ghostAwareEdges below).
  const collapsedContainerMap = useMemo(() => (flattenSubModels ? new Map() : buildCollapsedContainerMap(displayModel)), [flattenSubModels, displayModel]);
  const anySubModelCollapsed = collapsedContainerMap.size > 0;
  const ghostInstancesByVariableId = useMemo(
    () => buildInstancesByVariableId(fittedNodes, model, collapsedContainerMap),
    [fittedNodes, model.graph?.ghosts, collapsedContainerMap], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Pipes resolve against primaries only: a stock's value-only alias
  // (ADR-043) never takes a pipe edge.
  const pipeInstancesByVariableId = useMemo(() => primaryInstancesOnly(ghostInstancesByVariableId), [ghostInstancesByVariableId]);
  // Causal-link edges are remapped for both ghosts (ADR-015) and collapsed
  // sub-models (ADR-024). Pipe edges join the remap here too for the
  // collapsed-sub-model case only — they resolve through
  // pipeInstancesByVariableId, which drops every ghost (ADR-015
  // excluded pipes specifically because of ghost-instance AMBIGUITY, which
  // doesn't apply here: a stock/flow has at most one instance in this map
  // either way, itself or — while its sub-model is collapsed — its
  // container, so resolveNearestInstancePair's exactly-one-instance fast
  // path is always what actually runs for a pipe). PipeFlowEdge.jsx already
  // ignores its stored sourceHandle/targetHandle and recomputes attachment
  // points from the live node bounds every render, so redirecting a pipe's
  // source/target id to a container (which has no <Handle> of its own) is
  // safe — confirmed by reading PipeFlowEdge.jsx before relying on it here.
  // ADR-042: an edge rerouted to a collapsed, declared sub-model ends at
  // the pin of the port it really connects to (subModelPins.js). The edge
  // components read data.sourcePin/targetPin and place that end on the
  // container's edge; every other rerouted edge is unchanged.
  const collapsedPinMap = useMemo(
    () => (collapsedContainerMap.size > 0 ? buildCollapsedPinMap(displayModel) : new Map()),
    [collapsedContainerMap, displayModel], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const ghostAwareEdges = useMemo(() => {
    if (!(model.graph?.ghosts?.length > 0) && !anySubModelCollapsed) return edges;
    return edges
      .map(e => {
        if (e.type !== 'causalLink' && e.type !== 'pipeFlow') return e;
        const { sourceNodeId, targetNodeId } = resolveNearestInstancePair(e.source, e.target, e.type === 'pipeFlow' ? pipeInstancesByVariableId : ghostInstancesByVariableId);
        if (sourceNodeId === e.source && targetNodeId === e.target) return e;
        const sourcePin = sourceNodeId !== e.source ? collapsedPinMap.get(e.source) : undefined;
        const targetPin = targetNodeId !== e.target ? collapsedPinMap.get(e.target) : undefined;
        const data = sourcePin || targetPin ? { ...e.data, sourcePin, targetPin } : e.data;
        const rerouted = { ...e, source: sourceNodeId, target: targetNodeId, data };
        // A collapsed container has one unnamed handle of each type
        // (SubModelNode.jsx); a pipe's named member handle ('left' etc.)
        // does not exist on it, and React Flow drops an edge whose named
        // handle is missing.
        if (sourceNodeId.startsWith('subModel:')) rerouted.sourceHandle = null;
        if (targetNodeId.startsWith('subModel:')) rerouted.targetHandle = null;
        return rerouted;
      })
      // Two members of the same collapsed sub-model wired to each other
      // both redirect to that one container id — internal wiring is
      // invisible while collapsed (draw.io's folded-container behavior),
      // same treatment as a literal self-loop never rendering.
      .filter(e => e.source !== e.target);
  }, [edges, ghostInstancesByVariableId, pipeInstancesByVariableId, model.graph?.ghosts, anySubModelCollapsed, collapsedPinMap]);

  // Focus mode: the set of node ids directly connected to the focused
  // node (via flow pipes or causal links), including the node itself.
  // Built from ghostAwareEdges — what's actually DRAWN — not the raw model
  // edges: a causal link rerouted to a nearby ghost instance (ADR-015)
  // must light up THAT ghost, not the far-away primary the raw edge
  // nominally points at. Computing this from raw edges highlighted an
  // unconnected original while the actually-connected ghost stayed dimmed
  // (and the rendered edge between them, filtered against this same set,
  // vanished entirely) — a real user report. Seeded with EVERY rendered
  // instance of the focused variable (primary + ghosts), so focusing a
  // variable whose consumers attach to its ghost instances still shows
  // those connections rather than a lone undimmed node.
  const focusNeighbors = useMemo(() => {
    if (!focusNodeId) return null;
    const seeds = new Set([focusNodeId]);
    const variableId = resolveVariableId(focusNodeId, model);
    for (const inst of ghostInstancesByVariableId.get(variableId) || []) seeds.add(inst.nodeId);
    // Two passes conceptually: seeds are fixed up front, neighbors go into
    // a separate set — adding while scanning would make the result depend
    // on edge order (transitively pulling in neighbors-of-neighbors).
    const ids = new Set(seeds);
    for (const e of ghostAwareEdges) {
      if (seeds.has(e.source)) ids.add(e.target);
      if (seeds.has(e.target)) ids.add(e.source);
    }
    return ids;
  }, [focusNodeId, ghostAwareEdges, ghostInstancesByVariableId, model]);

  // Cross-lane edge bundling (Ticket 5, ADR-029) — Map<nodeId, {x,y}> of
  // every currently-rendered node's live center, built off fittedNodes so a
  // bundle's shared waypoint tracks an in-progress drag the same way every
  // other live-canvas computation in this file already does.
  const nodeCenterById = useMemo(() => {
    const map = new Map();
    for (const n of fittedNodes) map.set(n.id, liveNodeCenter(n));
    return map;
  }, [fittedNodes]);
  // Map<edgeId, {x,y}> — only entries for a causal link that both (a)
  // crosses a lane boundary (edgeCrossesLane, Ticket 3) and (b) shares that
  // crossing's exact (sourceLane, targetLane) pair with at least one other
  // link (computeBundlePoints' own 2+-member rule) get a shared bundle
  // point here; every other edge is absent, read by edgesWithH below as
  // "render this one the ordinary way." ghostAwareEdges' own source/target
  // ids (already ghost/collapse-redirected) are what's actually rendered on
  // screen, so bundling groups by THOSE endpoints' positions, not the raw
  // model edge's.
  const bundlePointByEdgeId = useMemo(() => {
    const candidates = [];
    for (const e of ghostAwareEdges) {
      if (e.type !== 'causalLink') continue;
      const sourceSubModelId = subModelIdByVariableId.get(resolveVariableId(e.source, model));
      const targetSubModelId = subModelIdByVariableId.get(resolveVariableId(e.target, model));
      if (!edgeCrossesLane(sourceSubModelId, targetSubModelId)) continue;
      const sc = nodeCenterById.get(e.source);
      const tc = nodeCenterById.get(e.target);
      if (!sc || !tc) continue;
      candidates.push({ id: e.id, sourceX: sc.x, sourceY: sc.y, targetX: tc.x, targetY: tc.y, sourceSubModelId, targetSubModelId });
    }
    return computeBundlePoints(candidates);
  }, [ghostAwareEdges, nodeCenterById, subModelIdByVariableId, model]);

  // Hidden-dependency badge data: for each on-canvas node, the causal-link
  // sources whose kind is currently off-canvas (auxiliary/constant hidden by
  // visibleTypes, the default in both Design and Flow/Replay — see
  // visibleTypes above — or forced off-canvas by Structure view). This is
  // the passive "something feeds this, tap to see what" indicator that
  // stands in for permanently drawing those links once causal links/
  // auxiliary nodes are hidden by default. Built off ghostAwareEdges (not
  // raw edges) so a ghost instance's badge reflects its own
  // nearest-instance dependency, same as the edges it's standing in for.
  // Uses effectiveVisibleTypes (not the raw preference) — this badge must
  // track what's actually rendered on canvas right now, since an aux node
  // hidden only by Structure view's temporary override still has no link
  // drawn to it and should still be flagged as hidden.
  const nodeTypeById = useMemo(() => {
    const map = new Map();
    for (const n of nodes) map.set(n.id, n.type);
    return map;
  }, [nodes]);
  const hiddenDepsByNodeId = useMemo(() => {
    const map = new Map();
    for (const e of ghostAwareEdges) {
      if (e.type !== 'causalLink') continue;
      const sourceType = nodeTypeById.get(e.source);
      if (sourceType !== 'auxiliary' && sourceType !== 'constant') continue;
      if (effectiveVisibleTypes.has(sourceType)) continue; // already shown on canvas — no need to flag it as hidden
      const realId = resolveVariableId(e.source, model);
      const item = (model.auxiliaries || []).find(v => v.id === realId) || (model.constants || []).find(v => v.id === realId);
      if (!item) continue;
      const list = map.get(e.target) || [];
      if (!list.some(dep => dep.id === realId)) list.push({ id: realId, name: item.name });
      map.set(e.target, list);
    }
    return map;
  }, [ghostAwareEdges, nodeTypeById, effectiveVisibleTypes, model]);
  // Elements hidden one at a time. Shown one loop (Run → Dominance) is no
  // exception: the per-element hide list is the user's curation and stays
  // respected there too (a hidden member keeps its gap; the hidden-links
  // badge on the loop's shown members offers to bring it back), while the
  // loop mode's own kind forcing above still applies.
  const isElementHidden = nodeId => hiddenElementIds.size > 0 && VARIABLE_LIST_KEY[nodeTypeById.get(nodeId)] !== undefined && hiddenElementIds.has(resolveVariableId(nodeId, model));
  // For each shown node, the hand-hidden elements it's linked to (causal
  // links and pipes, either direction), for HiddenLinksBadge.
  const hiddenNeighboursByNodeId = useMemo(() => {
    const map = new Map();
    if (hiddenElementIds.size === 0) return map;
    const hiddenReal = nodeId => (VARIABLE_LIST_KEY[nodeTypeById.get(nodeId)] !== undefined && hiddenElementIds.has(resolveVariableId(nodeId, model))) ? resolveVariableId(nodeId, model) : null;
    const add = (nodeId, hiddenId) => {
      const list = map.get(nodeId) || [];
      if (!list.some(h => h.id === hiddenId)) list.push({ id: hiddenId, name: nameOf(hiddenId) });
      map.set(nodeId, list);
    };
    for (const e of ghostAwareEdges) {
      if (e.type !== 'causalLink' && e.type !== 'pipeFlow') continue;
      const hs = hiddenReal(e.source);
      const ht = hiddenReal(e.target);
      if (hs && !ht) add(e.target, hs);
      if (ht && !hs) add(e.source, ht);
    }
    return map;
  }, [ghostAwareEdges, nodeTypeById, hiddenElementIds, model]); // eslint-disable-line react-hooks/exhaustive-deps
  const hiddenElementCount = useMemo(() => {
    if (hiddenElementIds.size === 0) return 0;
    let count = 0;
    for (const key of Object.values(VARIABLE_LIST_KEY)) for (const v of model[key] || []) if (hiddenElementIds.has(v.id)) count++;
    return count;
  }, [hiddenElementIds, model]);
  // While a node is focused via its hidden-deps badge or InspectorPanel's
  // onFocus, narrow VariableExplorer to that node's hidden inputs instead of the
  // full auxiliary/constant list — see VariableExplorer's filterIds prop.
  const focusedHiddenDepIds = useMemo(() => {
    if (!focusNodeId) return null;
    return new Set((hiddenDepsByNodeId.get(focusNodeId) || []).map(dep => dep.id));
  }, [focusNodeId, hiddenDepsByNodeId]);

  // Escape exits focus mode, and un-picks a selected loop (the same as the
  // "Show all" chip beside the toolbar).
  const loopPicked = selectedType === 'feedbackLoop' && !!selectedId;
  useEffect(() => {
    if (!focusNodeId && !loopPicked) return;
    function onKey(e) {
      if (e.key !== 'Escape') return;
      setFocusNodeId(null);
      if (loopPicked) deselect();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusNodeId, loopPicked]);

  // Escape cancels an in-progress "Add causal link…" pick
  useEffect(() => {
    if (!linkingFromId && !linkMode) return;
    function onKey(e) { if (e.key === 'Escape') { if (linkingFromId) setLinkingFromId(null); else setLinkMode(false); } }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [linkingFromId, linkMode]);

  // Toggle node type visibility
  function toggleType(kind) {
    if (ALWAYS_VISIBLE_KINDS.includes(kind)) return; // always shown — see withBackbone
    setVisibleTypes(prev => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind); else next.add(kind);
      return next;
    });
  }

  function getNodeType(id) {
    if (isGhostNodeId(id)) id = resolveVariableId(id, model);
    if (typeof id === 'string' && id.startsWith('subModel:')) return 'subModel';
    if ((model.stocks        || []).find(x => x.id === id)) return 'stock';
    if ((model.flows         || []).find(x => x.id === id)) return 'flow';
    if ((model.auxiliaries   || []).find(x => x.id === id)) return 'auxiliary';
    if ((model.constants     || []).find(x => x.id === id)) return 'constant';
    if ((model.tableFunctions|| []).find(x => x.id === id)) return 'tableFunction';
    if ((model.annotations   || []).find(x => x.id === id)) return 'annotation';
    // Not canvas nodes (edges/synthetic overlays), but still selectable via
    // select(id, kind) — same as EvidenceCoveragePanel's onSelect already
    // does for these three kinds. Needed so the focusVariableId jump below
    // can land on a backingLinks target of any type, not just variables.
    if ((model.causalLinks   || []).find(x => x.id === id)) return 'causalLink';
    if ((model.referenceModes|| []).find(x => x.id === id)) return 'referenceMode';
    if (allLoops.some(l => l.stableId === id)) return 'feedbackLoop';
    return null;
  }

  // Jump-to-variable from outside this component -- ExecutePanel's
  // error-banner "Locate ... on canvas" link, ValidationPanel's onGoTo, and
  // TableTab's per-row "Locate on canvas" button (all via ModelDetail.jsx's
  // handleFocusVariable), each passing a real variable id (never a ghost).
  // Selects it (opens the Inspector) and uses direct-neighbour highlighting
  // (focusNodeId, above) to dim everything
  // except it and its direct neighbors, so the impacted item is easy to
  // spot on a busy canvas. Same one-shot "prop + immediate clear" shape as
  // FormsEditor's focusVariableId.
  //
  // Centering is deferred through pendingFocusCenterRef (declared up at
  // focusOnCanvas, which shares this exact same pending-ref/effect pair)
  // rather than called here directly: every caller reaches this effect by
  // SWITCHING to the Draw tab, which mounts this component fresh --
  // rfInstance (set by React Flow's onInit) doesn't exist yet on the
  // mount-time run of this effect. Same pending-ref + [nodes, rfInstance]
  // companion-effect shape as pendingStructureFitRef above; the fitView
  // call itself matches VariableExplorer's own "Focus on canvas" button.
  useEffect(() => {
    if (!focusVariableId) return;
    const kind = getNodeType(focusVariableId);
    if (kind) {
      select(focusVariableId, kind);
      if (kind === 'causalLink') {
        setInspectorOpen(true);
        const link = (model.causalLinks || []).find(l => l.id === focusVariableId);
        const endpointIds = new Set([link.fromId, link.toId]);
        const endpoints = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']
          .flatMap(key => model[key] || []).filter(v => endpointIds.has(v.id));
        setFocusNodeId(null);
        setStructureView(false);
        setShowCausalLinks(true);
        setLoopEdgesOnly(false);
        setVisibleTypes(prev => new Set([...prev, ...endpoints.map(v => getNodeType(v.id))]));
        setHiddenElementIds(prev => new Set([...prev].filter(id => !endpointIds.has(id))));
        const groups = new Set(endpoints.map(v => v.subModelId || null));
        setHiddenSubModelIds(prev => new Set([...prev].filter(id => !groups.has(id))));
        if (endpoints.some(v => model.graph?.subModelLayout?.[v.subModelId]?.collapsed)) setFlattenSubModels(true);
        pendingFocusCenterRef.current = endpoints.map(v => v.id);
      } else {
        // Make sure the target can be seen. The Stocks & flows view draws
        // only stocks and flows, so an auxiliary, constant or table function
        // has no node there (the jump then selected it but centred on
        // nothing); and a kind switched off in the View menu, or a variable
        // hidden by hand, is equally absent. Leave Stocks & flows for the
        // full diagram and reveal just this element, as focusOnCanvas does.
        if (['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'].includes(kind)) {
          if (structureView && !STRUCTURE_VIEW_KINDS.includes(kind)) setStructureView(false);
          if (!ALWAYS_VISIBLE_KINDS.includes(kind)) {
            setVisibleTypes(prev => (prev.has(kind) ? prev : new Set(prev).add(kind)));
          }
          setHiddenElementIds(prev => {
            if (!prev.has(focusVariableId)) return prev;
            const next = new Set(prev);
            next.delete(focusVariableId);
            return next;
          });
        }
        setFocusNodeId(focusVariableId);
        pendingFocusCenterRef.current = focusVariableId;
      }
      // Same trigger as focusOnCanvas — see focusCenterTick above: without
      // it, a focus request landing while the canvas is already mounted
      // (validation "Go to…", Table's Show-on-canvas without a tab switch)
      // would set the pending ref and never re-run the effect below.
      setFocusCenterTick(t => t + 1);
    }
    onClearFocusVariable?.();
  }, [focusVariableId]); // eslint-disable-line react-hooks/exhaustive-deps

  // (The pending-center companion effect deliberately lives AFTER
  // styledNodes below — it keys off styledNodes, and deps are evaluated
  // during render, so it can't be declared before its own dependency.)

  // Diagram/Replay's "click a canvas node -> narrow the tile grid to it"
  // (ResultsFlowReplay.jsx) rides the exact same select() call sites a
  // plain click already goes through -- notifying via this thin wrapper,
  // rather than a separate onNodeClick prop, means the tile filter always
  // agrees with whatever got selected/highlighted (cloud clicks report
  // their underlying flow id, loop-label clicks never fire it in readOnly,
  // same as select() itself).
  const selectAndNotify = useCallback((id, kind) => {
    select(id, kind);
    onCanvasNodeSelect?.(id, kind);
  }, [select, onCanvasNodeSelect]);

  // The dependency view in loop mode: just this loop's variables and links.
  // The loop stays selected, so the inspector keeps showing it.
  function openLoopFocus(stableId) {
    dependencyViewport.current = rfInstance?.getViewport();
    dependencySelection.current = { selectedId, selectedType, rightPanelScope, inspectorOpen, selectedNodeIds, trigger: document.activeElement };
    if (selectedId !== stableId || selectedType !== 'feedbackLoop') select(stableId, 'feedbackLoop');
    setDependencyTargetId(loopTargetId({ stableId }));
  }

  function openFocus(nodeId) {
    if (selectedType === 'feedbackLoop' && nodeId === selectedId) { openLoopFocus(nodeId); return; }
    const variableId = resolveVariableId(nodeId, model);
    const kind = getNodeType(nodeId);
    if (!VARIABLE_LIST_KEY[kind]) return;
    dependencyViewport.current = rfInstance?.getViewport();
    dependencySelection.current = { selectedId, selectedType, rightPanelScope, inspectorOpen, selectedNodeIds, trigger: document.activeElement };
    if (selectedId !== variableId || selectedType !== kind) selectAndNotify(variableId, kind);
    setDependencyTargetId(variableId);
  }

  // Central "Show in Explorer" destination: leave any Focus view, drop
  // transient focus-mode filtering, expand the Explorer, select the
  // variable (without unhiding a manually hidden element) and ask the
  // Explorer to clear a hiding search, open the section, scroll and flash
  // the row. Used by Focus surfaces and the Inspector.
  function revealInExplorer(id, kind) {
    const variableId = resolveVariableId(id, model);
    const resolvedKind = VARIABLE_LIST_KEY[kind] ? kind : getNodeType(variableId);
    if (!VARIABLE_LIST_KEY[resolvedKind]) return;
    setFocusNodeId(null);
    setDependencyTargetId(null);
    if (dependencyViewport.current) {
      rfInstance?.setViewport(dependencyViewport.current);
      dependencyViewport.current = null;
    }
    dependencySelection.current = null;
    setExplorerCollapsed(false);
    select(variableId, resolvedKind);
    setExplorerReveal({ id: variableId, kind: resolvedKind, nonce: ++explorerRevealNonce.current });
  }

  const onNodeClick    = useCallback((_, node) => {
    // While "Add causal link…" is armed, a node click completes (or, on the
    // source node itself, cancels) the link instead of the ordinary select
    // behavior — see completeCausalLink below.
    if (linkingFromId) { completeCausalLink(linkingFromId, node.id); return; }
    // Link mode with nothing picked yet: this tap picks the "from" variable.
    // Clouds, loop chips and sub-model boxes aren't variables, so they fall
    // through to their ordinary behaviour.
    if (linkMode && !readOnly && VARIABLE_LIST_KEY[getNodeType(node.id)] && !parseCloudNodeId(node.id) && !parseLoopLabelNodeId(node.id)) {
      setLinkingFromId(node.id);
      return;
    }
    // 2G2: a cloud isn't a model variable — clicking it selects the FLOW
    // it stands in for and tells InspectorPanel which of the two source/
    // dest dropdowns to focus, rather than trying to select the cloud id
    // itself (which resolveVariableId/getNodeType know nothing about).
    const cloud = parseCloudNodeId(node.id);
    if (cloud) { selectAndNotify(cloud.flowId, 'flow'); setFocusInspectorField(cloud.field); return; }
    // 2G4: a loop-label chip isn't a model variable either — clicking it
    // selects the loop itself (opens InspectorPanel's feedbackLoop view),
    // same target select(stableId, 'feedbackLoop') already reaches from a
    // Model-tab Loops row click. Meaningless in readOnly (no Inspector
    // there) -- guarded accordingly.
    const loopStableId = parseLoopLabelNodeId(node.id);
    if (loopStableId) { if (!readOnly) selectAndNotify(loopStableId, 'feedbackLoop'); return; }
    selectAndNotify(resolveVariableId(node.id, model), getNodeType(node.id));
  }, [model, selectAndNotify, linkingFromId, linkMode, readOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  // Also clears focus mode, same as the Escape-key handler above — tapping
  // empty canvas is the natural "back out" gesture on a touchscreen, where
  // there's no keyboard to press Escape on and the Auxiliaries panel's own
  // "Clear focus" button may be sitting collapsed off-screen.
  // `pendingConnectDrop` is deliberately NOT cleared here: React Flow's Pane
  // fires a click on the release that ends a connection drag (its onClick
  // guard only checks connectionInProgress, which cancelConnection has
  // already reset by then), so onPaneClick runs in the SAME gesture that
  // onConnectEnd just used to open the drop menu — clearing it here would
  // destroy the menu before it ever shows. ContextMenu already dismisses
  // itself on outside mousedown/touchstart/Escape, so a later genuine
  // "click somewhere else" still closes it.
  const onPaneClick    = useCallback(() => { deselect(); setFocusNodeId(null); setPaneMenu(null); setNodeMenu(null); setEdgeMenu(null); setSelectedNodeIds(new Set()); setGuidedOpen(false); setLinkingFromId(null); onCanvasPaneClear?.(); }, [onCanvasPaneClear]);
  const onSelectionChange = useCallback(({ nodes: selNodes }) => {
    setSelectedNodeIds(new Set(selNodes.map(n => n.id)));
  }, []);
  // Moving a whole sub-model from its header (or a collapsed box) — see
  // SubModelNode. Members follow live; the drop is one onChange.
  const groupDragRef = useRef(null);
  function startGroupDrag(containerNodeId) {
    groupDragRef.current = { id: containerNodeId, start: new Map(nodesRef.current.map(n => [n.id, n.position])), moves: [] };
  }
  function moveGroupDrag(dx, dy) {
    const drag = groupDragRef.current;
    const start = drag && drag.start.get(drag.id);
    if (!start) return;
    const moves = containerMemberMoves(nodesRef.current, drag.start, [{ id: drag.id, type: 'subModel', position: { x: start.x + dx, y: start.y + dy } }], { structureView });
    drag.moves = moves;
    const byId = new Map(moves.map(m => [m.id, m.position]));
    setNodes(nds => nds.map(n => (byId.has(n.id) ? { ...n, position: byId.get(n.id) } : n)));
  }
  function endGroupDrag() {
    const drag = groupDragRef.current;
    groupDragRef.current = null;
    if (drag?.moves.length) onChange({ ...model, graph: buildMovedNodesGraphPatch(model, drag.moves, { structureView, flattenSubModels }) });
  }

  // Persists EVERY node the drag moved (the whole selection, plus the
  // members of any sub-model container being dragged) in one onChange — a
  // second onChange in the same handler would spread a stale `model` and
  // drop the first write. See buildMovedNodesGraphPatch.
  const onNodeDragStop = useCallback((_, node, draggingNodes) => {
    setAlignmentGuides([]);
    const dragged = draggingNodes && draggingNodes.length ? draggingNodes : [node];
    // React Flow's drag-stop nodes carry the dropped position; prefer the
    // live node for anything else (type, data) in case it was rebuilt.
    const live = new Map(nodesRef.current.map(n => [n.id, n]));
    const moved = dragged.map(n => ({ ...(live.get(n.id) || n), position: n.position }));
    onChange({ ...model, graph: buildMovedNodesGraphPatch(model, moved, { structureView, flattenSubModels }) });
  }, [model, onChange, structureView, flattenSubModels]);
  const onSelectionDragStop = useCallback((e, draggingNodes) => onNodeDragStop(e, null, draggingNodes), [onNodeDragStop]);

  // Recomputed on every drag frame — a pure visual aid (dashed guide lines)
  // that also snaps the node's live position to a nearby alignment within a
  // small threshold, same as most canvas tools' "hold near an edge to snap"
  // behavior. Deliberately does NOT touch model/onChange — onNodeDragStop
  // above (unchanged) is still what persists the final position, so a drag
  // that never lands within the snap threshold of anything behaves exactly
  // as before.
  const onNodeDrag = useCallback((_e, node, draggingNodes) => {
    if (!node || node.type === 'annotation' || (draggingNodes && draggingNodes.length > 1)) {
      setAlignmentGuides([]);
      return;
    }
    // Sub-model containers are excluded as snap targets: a container has no
    // geometry of its own — it auto-fits to its members (see
    // refitSubModelContainers), so it moves WITH the node being dragged and
    // can't be a stable thing to align against. A docked satellite constant
    // (ADR-026) is excluded for the same reason — its position tracks its
    // consumer, not something stable to snap to.
    const others = nodes.filter(n => n.id !== node.id && n.type !== 'annotation' && n.type !== 'subModel' && !satelliteByConstantId.has(n.id));
    const zoom = rfInstance?.getViewport().zoom ?? 1;
    const { snappedPosition, guides } = computeAlignmentGuides(node, others, zoom);
    setAlignmentGuides(guides);
    if (snappedPosition.x !== node.position.x || snappedPosition.y !== node.position.y) {
      setNodes(nds => nds.map(n => n.id === node.id ? { ...n, position: snappedPosition } : n));
    }
  }, [nodes, rfInstance, setNodes, satelliteByConstantId]);
  const onSelectionDrag = useCallback((e, draggingNodes) => onNodeDrag(e, null, draggingNodes), [onNodeDrag]);

  // Every delete entry point in this file (Inspector's Delete button, the
  // node context-menu's Delete item, SelectionToolbar's bulk delete, and
  // React Flow's own keyboard-delete pipeline via onBeforeDelete below) ends
  // up calling onNodesDelete -- this is the single choke point where "what
  // else does deleting this affect" gets checked, so it only needs to live
  // once. planVariableDelete splits the effect into equations that reference
  // the variable (breaking — warn, get consent) and everything else that
  // resolveNodesDelete cascades (structural — confirmed in bulk). A ghost
  // placement never blocks: deleting one only removes that placement, never
  // the underlying variable or anything that references it.
  function confirmOrDelete(ids) {
    const { items, summary } = planVariableDelete(model, ids);
    const hasAnything = items.length > 0 || Object.values(summary).some(n => n > 0);
    if (!hasAnything) {
      onChange(resolveNodesDelete(model, ids));
      return true;
    }
    setPendingDelete({ ids, items, summary });
    return false;
  }

  const onNodesDelete = useCallback((del) => {
    confirmOrDelete(del.map(n => n.id));
  }, [model, onChange]);

  // Prevents React Flow's own keyboard-delete pipeline (Backspace/Delete on
  // a selected node) from removing it from local canvas state before
  // onNodesDelete above even runs -- without this, an affected node would
  // visually vanish (React Flow's default onNodesChange reducer already
  // removed it) even though onNodesDelete refused to touch the model, until
  // some unrelated change happened to resync the canvas. The other three
  // delete entry points call onNodesDelete directly, never through this
  // pipeline, so they're already fully covered by the check above alone.
  const onBeforeDelete = useCallback(async ({ nodes: delNodes }) => {
    const ids = delNodes.map(n => n.id);
    const { items, summary } = planVariableDelete(model, ids);
    const hasAnything = items.length > 0 || Object.values(summary).some(n => n > 0);
    if (hasAnything) { setPendingDelete({ ids, items, summary }); return false; }
    return true;
  }, [model]); // eslint-disable-line react-hooks/exhaustive-deps

  const onConnect = useCallback(({ source, target }) => {
    // Defense in depth: nodesDraggable={!readOnly} and the handle-hiding
    // done elsewhere make dragging a new connection unlikely in read-only
    // Flow/Replay, but nothing about React Flow's own onConnect wiring is
    // actually blocked by that — without this guard, a connection that
    // does get dragged (e.g. via the Controls interactivity toggle below,
    // which used to be visible in read-only mode) would still mutate the
    // model through here.
    if (readOnly) return;
    // 2G2: connecting a cloud to a stock (either drag direction) "fills
    // in" the boundary flow's missing sourceStockId/destStockId — the
    // cloud disappears next render since cloudOverlay.js only synthesizes
    // one for a flow whose relevant field is still null. Checked before
    // the ordinary variable-to-variable logic below, since a cloud id
    // names a flow + which end, not a real model variable resolveVariableId
    // would know what to do with.
    const cloudEnd = parseCloudNodeId(source) || parseCloudNodeId(target);
    if (cloudEnd) {
      const stockId = parseCloudNodeId(source) ? target : source;
      const stock = (model.stocks || []).find(s => s.id === stockId);
      if (!stock) return; // only a real stock can fill a cloud's slot
      onChange({ ...model, flows: (model.flows || []).map(f => f.id === cloudEnd.flowId ? { ...f, [cloudEnd.field]: stockId } : f) });
      return;
    }
    // A ghost's handle represents its underlying variable — resolve BEFORE
    // any of the branching below, including the self-loop guard (dragging
    // from a ghost of X back onto X's own primary is a self-loop and must
    // be rejected exactly like primary-to-primary). A stock's value-only
    // alias (ADR-043) has non-connectable handles, so no pipe drag starts
    // or ends on one.
    const resolvedSource = resolveVariableId(source, model);
    const resolvedTarget = resolveVariableId(target, model);
    // A self-loop causal link (dragged from a node's own handle back onto
    // itself) degenerates to a zero-length dot under floating-edge routing
    // (CausalLinkEdge.jsx) since both ends resolve to the same node center.
    if (resolvedSource === resolvedTarget) return;
    const isFlow  = (model.flows  || []).find(f => f.id === resolvedSource);
    const isDest  = (model.stocks || []).find(s => s.id === resolvedTarget);
    const isSrc   = (model.stocks || []).find(s => s.id === resolvedSource);
    const isFlowT = (model.flows  || []).find(f => f.id === resolvedTarget);
    if      (isFlow && isDest)  onChange({ ...model, flows: (model.flows || []).map(f => f.id === resolvedSource ? { ...f, destStockId:   resolvedTarget } : f) });
    else if (isSrc  && isFlowT) onChange({ ...model, flows: (model.flows || []).map(f => f.id === resolvedTarget ? { ...f, sourceStockId: resolvedSource } : f) });
    else {
      // Dragging between two variables that are already linked must not add a
      // second link (tap-to-link already guards this).
      const existing = (model.causalLinks || []).find(l => l.fromId === resolvedSource && l.toId === resolvedTarget);
      if (existing) { select(existing.id, 'causalLink'); return; }
      onChange({ ...model, causalLinks: [...(model.causalLinks || []), { id: uid('cl'), fromId: resolvedSource, toId: resolvedTarget, polarity: '+' }] });
    }
  }, [model, onChange, readOnly, select]);

  // A connection drag that ends on empty canvas (no target node/handle)
  // parks a "create the destination" prompt at the drop point instead of
  // silently discarding the gesture. See dropConnect.js for the kind
  // inference and wiring rules. event.clientX/Y anchor the prompt menu on
  // screen; `position` is where the new node is placed, in flow coordinates.
  const onConnectEnd = useCallback((event, connectionState) => {
    if (readOnly) return;
    if (!connectionState || !connectionState.fromNode) return;
    // A real connection (or a cancelled/never-started drag) is none of our
    // business — only an in-progress drag that landed on empty canvas is.
    if (connectionState.toNode || connectionState.isValid) return;
    const sourceNodeId = connectionState.fromNode.id;
    const sourceId = resolveVariableId(sourceNodeId, model);
    const sourceKind = getNodeType(sourceId);
    if (!sourceKind) return;
    // connectionState.pointer is in container-relative SCREEN coordinates,
    // not flow coordinates (startConnection in @xyflow/system) — convert
    // through the viewport transform, or the new node would land offset from
    // where the edge was actually drawn to. Done from the stored transform
    // (not screenToFlowPosition, which reads getBoundingClientRect and yields
    // NaN under jsdom) so it's identical in browser and test.
    const { x: tx, y: ty, zoom } = rfInstance ? rfInstance.getViewport() : { x: 0, y: 0, zoom: 1 };
    const position = {
      x: (connectionState.pointer.x - tx) / zoom,
      y: (connectionState.pointer.y - ty) / zoom,
    };
    setPendingConnectDrop({
      x: event.clientX,
      y: event.clientY,
      position,
      sourceId,
      sourceKind,
      // The node the drag started from (a ghost placement stays the phantom
      // edge's source) and which handle, so the phantom line starts where
      // the released one did.
      sourceNodeId,
      fromHandleId: connectionState.fromHandle?.id ?? null,
      // 'source' | 'target' — which handle the drag left FROM. Feeds
      // buildDropConnectModel's flow<->stock pipe-direction inference below
      // (a drag released from a flow's TARGET handle was aimed INTO the
      // flow, so the new stock should become its source, not destination).
      fromHandleType: connectionState.fromHandle?.type ?? 'source',
    });
  }, [model, readOnly, rfInstance]);

  // Creates the chosen destination variable at the drop point and wires the
  // edge (pipe or causal link) in a single model change, then selects the
  // new node so the Inspector opens for renaming — same feedback as
  // palette-add. See dropConnect.js's buildDropConnectModel.
  function createNodeFromDrop(kind) {
    if (!pendingConnectDrop) return;
    const { position, sourceId, sourceKind, fromHandleType } = pendingConnectDrop;
    const { model: updated, id } = buildDropConnectModel(model, {
      sourceId, sourceKind, targetKind: kind, position, handleType: fromHandleType,
    });
    onChange(updated);
    setPendingConnectDrop(null);
    setTimeout(() => { select(id, kind); }, 50);
    // The drop chose a deliberate spot, so no sd-place-pulse cue needed —
    // same rule as addNode with posOverride.
  }

  function togglePolarity(linkId, newPolarity) {
    onChange({ ...model, causalLinks: (model.causalLinks || []).map(l => l.id === linkId ? { ...l, polarity: newPolarity, polaritySource: 'manual' } : l) });
  }

  function deleteCausalLink(linkId) {
    onChange(removeProvenance({ ...model, causalLinks: (model.causalLinks || []).filter(l => l.id !== linkId) }, 'causalLinks', linkId));
  }

  // Completes (or cancels) an "Add causal link…" pick started from the node
  // context menu — see linkingFromId/onNodeClick above. Always creates a
  // plain causal link, never a stock/flow pipe reassignment (unlike
  // onConnect's drag-to-connect, which infers a pipe when the two ends are a
  // compatible flow/stock pair) — the menu action is explicitly labeled
  // "causal link", so it should never surprise someone by silently
  // rerouting a flow's pipe instead.
  function completeCausalLink(fromNodeId, toNodeId) {
    setLinkingFromId(null);
    if (fromNodeId === toNodeId) return; // tapped the source again — cancel
    // A cloud or loop chip isn't a variable, so it can't take a causal link.
    if (parseCloudNodeId(toNodeId) || parseLoopLabelNodeId(toNodeId)) return;
    const resolvedSource = resolveVariableId(fromNodeId, model);
    const resolvedTarget = resolveVariableId(toNodeId, model);
    if (resolvedSource === resolvedTarget) return; // a ghost of its own primary — still a self-loop
    const existing = (model.causalLinks || []).find(l => l.fromId === resolvedSource && l.toId === resolvedTarget);
    // Already linked: don't duplicate — select the existing link so it shows.
    if (existing) { select(existing.id, 'causalLink'); return; }
    // In Link mode a flow and a stock tapped in turn make the pipe, exactly
    // as dragging between them does: flow then stock sets where it ends,
    // stock then flow sets where it starts. Anything else is a causal link.
    if (linkMode) {
      const flow = (model.flows || []).find(f => f.id === resolvedSource);
      const destStock = (model.stocks || []).find(s => s.id === resolvedTarget);
      const srcStock = (model.stocks || []).find(s => s.id === resolvedSource);
      const flowTarget = (model.flows || []).find(f => f.id === resolvedTarget);
      if (flow && destStock) { onChange({ ...model, flows: (model.flows || []).map(f => f.id === flow.id ? { ...f, destStockId: destStock.id } : f) }); return; }
      if (srcStock && flowTarget) { onChange({ ...model, flows: (model.flows || []).map(f => f.id === flowTarget.id ? { ...f, sourceStockId: srcStock.id } : f) }); return; }
    }
    // Starts as "not sure yet" (?): tap the sign on the link to set + or −.
    onChange({ ...model, causalLinks: [...(model.causalLinks || []), { id: uid('cl'), fromId: resolvedSource, toId: resolvedTarget, polarity: '?' }] });
  }

  // Opens the click-the-edge popover (CausalLinkEditPopover) — reuses the
  // same togglePolarity/deleteCausalLink logic as the polarity badge and
  // the node/pane context menu, just from a third entry point.
  function openEdgeEditor(edgeId, clientX, clientY) {
    setPaneMenu(null);
    setNodeMenu(null);
    setEdgeMenu({ x: clientX, y: clientY, edgeId });
    select(edgeId, 'causalLink');
  }

  // ── Add from palette / context menu ───────────────────────────────────────
  // Returns the newly created variable id so callers can select it (used by
  // createNodeFromDrop, which builds its own single-change model via
  // buildDropConnectModel but selects through the same path).
  function addNode(kind, posOverride) {
    const listKey = VARIABLE_LIST_KEY[kind];
    const existing = model[listKey] || [];
    const n = existing.length;
    const pos = posOverride || autoPosition(kind, n);
    const id  = uid(kind[0]);
    const variable = createVariable(kind, id, n, model);
    let updated = { ...model, [listKey]: [...existing, variable] };
    // Store initial position in graph
    updated.graph = { ...(updated.graph || {}), nodes: { ...(updated.graph?.nodes || {}), [id]: pos } };
    // Keep graph.structureNodes in lockstep for a stock/flow, but ONLY once
    // Amounts+Flows view has already been seeded on this model (a non-empty
    // structureNodes) -- seeding unconditionally here would mean it's
    // essentially never empty by the time a user first opens that view
    // (virtually every model creates its stocks/flows through this exact
    // path), silently defeating seedStructureLayout's "auto-tidy once when
    // empty" behavior.
    if ((kind === 'stock' || kind === 'flow') && Object.keys(model.graph?.structureNodes || {}).length > 0) {
      updated.graph = { ...updated.graph, structureNodes: { ...(updated.graph.structureNodes || {}), [id]: pos } };
    }
    onChange(updated);
    // Select the new node
    setTimeout(() => { select(id, kind); }, 50);
    // R5: no posOverride means this came from a palette/Variables-panel tap
    // or click, not a drag-drop with a deliberately chosen spot — pulse it
    // to invite a reposition instead of silently leaving it wherever
    // autoPosition happened to land it. Cleared after the animation's own
    // duration (see sd-place-pulse in reactFlowHandleChrome.css) — one-shot, not
    // a persistent style.
    if (!posOverride) {
      setPulseNodeId(id);
      setTimeout(() => setPulseNodeId(current => (current === id ? null : current)), 1300);
    }
    return id;
  }

  // Repositions an EXISTING variable at pos, without touching model[listKey]
  // at all -- the position-writing half of addNode above, minus the
  // create-a-new-variable half. Used by onDrop when a drag payload names an
  // id (dragging a row out of VariableExplorer), as opposed to a bare kind
  // string (dragging out of NodePalette, which still means "create new" --
  // see onDrop). Bug fix: onDrop used to call addNode for BOTH cases, so
  // dragging an existing variable out of the Explorer silently created a
  // second, blank one instead of moving the one you dragged.
  function placeExistingNode(kind, id, pos) {
    // Explorer placement uses the same position/pin transaction as a drag,
    // including seeding the other stocks/flows in a never-saved view.
    const updated = { ...model, graph: buildMovedNodesGraphPatch(model,
      [{ id, type: kind, position: pos }], { structureView, flattenSubModels }) };
    onChange(updated);
    // Select it, matching addNode -- but no pulse: a deliberate drag-drop
    // already IS the "reposition me" action addNode's pulse invites for an
    // auto-positioned new node, so there's nothing left to invite here.
    setTimeout(() => { select(id, kind); }, 50);
  }

  // Adds a new ghost entry for variableId, offset (+30/+30, same convention
  // as duplicateNode below) from origPos, then selects the underlying
  // variable so the Inspector opens on it (same as duplicateNode/addNode).
  function addGhostAtOffset(variableId, kind, origPos) {
    if (!ghostableKind(model, variableId)) return;
    const newPos = { x: origPos.x + 30, y: origPos.y + 30 };
    const ghosts = addGhostEntry(model, variableId, newPos);
    onChange({ ...model, graph: { ...(model.graph || {}), ghosts } });
    setTimeout(() => { select(variableId, kind); }, 50);
  }

  // "Add ghost here" — a primary node's context-menu action, anchored at
  // the primary's own stored position.
  function addGhostHere(variableId, kind) {
    const listKey = VARIABLE_LIST_KEY[kind];
    const origPos = model.graph?.nodes?.[variableId] || autoPosition(kind, (model[listKey] || []).length);
    addGhostAtOffset(variableId, kind, origPos);
  }

  // "Replace with ghost" (Ticket 4, ADR-028) — the click-the-edge popover's
  // explicit user action: turns
  // ONE specific long causal link into a short one by adding an extra
  // placement of its SOURCE variable near wherever the edge currently
  // terminates (targetNodeId — the already-nearest-resolved instance of the
  // target, ghost or primary, from ghostAwareEdges' own resolution, so this
  // stays correct even when the target end is itself a ghost). Reuses
  // addGhostAtOffset unchanged — same +30/+30 anchor convention and
  // Inspector-select-on-add behavior as every other ghost-creation path.
  // Only offered when the link's source is actually ghostable — see the
  // edgeMenu render block below, which hides this action entirely for a
  // flow source (ADR-015). A stock source gets a value-only alias (ADR-043).
  function replaceEdgeWithGhost(link, targetNodeId) {
    const targetNode = fittedNodes.find(n => n.id === targetNodeId) || nodes.find(n => n.id === targetNodeId);
    const origPos = targetNode ? targetNode.position : (model.graph?.nodes?.[link.toId] || { x: 0, y: 0 });
    const kind = ghostableKind(model, link.fromId);
    addGhostAtOffset(link.fromId, kind, origPos);
  }

  // "Restore direct edge" — the inverse: deletes whichever ghost is
  // currently absorbing this specific link (sourceNodeId, already resolved
  // by the caller via resolveNearestInstancePair — see the edgeMenu render
  // block), collapsing the edge back onto the primary instance. Mirrors the
  // ghost-delete branch of onNodesDelete, just scoped to one entry instead
  // of a bulk selection.
  function restoreDirectEdge(ghostNodeId) {
    const entryId = ghostEntryIdFromNodeId(ghostNodeId);
    onChange({ ...model, graph: { ...(model.graph || {}), ghosts: removeGhostEntry(model, entryId), pinnedIds: unpinIds(model, [ghostNodeId]) } });
  }

  function duplicateNode(id, kind) {
    // A ghost node "duplicates" into another ghost of the same underlying
    // variable, anchored at the ghost's own current position — never a
    // clone-into-a-new-variable the way a primary node's duplicate does.
    // This one branch is also what makes SelectionToolbar's bulk
    // duplicate correct for a mixed primary+ghost selection.
    if (isGhostNodeId(id)) {
      const variableId = resolveVariableId(id, model);
      const entry = (model.graph?.ghosts || []).find(g => g.id === ghostEntryIdFromNodeId(id));
      const origPos = entry ? { x: entry.x, y: entry.y } : autoPosition(kind, 0);
      addGhostAtOffset(variableId, kind, origPos);
      return;
    }
    // A sub-model container's "Duplicate" stamps out an independent copy
    // of the whole group — see duplicateSubModel below (ADR-024 §4).
    if (kind === 'subModel') { duplicateSubModel(id); return; }
    const listKey = VARIABLE_LIST_KEY[kind];
    const item = (model[listKey] || []).find(x => x.id === id);
    if (!item) return;
    const newId = uid(kind[0]);
    const clone = kind === 'annotation' ? { ...item, id: newId } : { ...item, id: newId, name: uniqueVariableName(model, `${item.name} copy`) };
    const origPos = model.graph?.nodes?.[id] || autoPosition(kind, (model[listKey] || []).length);
    const newPos = { x: origPos.x + 30, y: origPos.y + 30 };
    let updated = { ...model, [listKey]: [...(model[listKey] || []), clone] };
    updated.graph = { ...(updated.graph || {}), nodes: { ...(updated.graph?.nodes || {}), [newId]: newPos } };
    // Same "already seeded" gate as addNode above.
    if ((kind === 'stock' || kind === 'flow') && Object.keys(model.graph?.structureNodes || {}).length > 0) {
      updated.graph = { ...updated.graph, structureNodes: { ...(updated.graph.structureNodes || {}), [newId]: newPos } };
    }
    onChange(updated);
    setTimeout(() => { select(newId, kind); }, 50);
  }

  // ── Batched duplicate with internal edge remapping (ADR-024 §4) ──────────
  // Clones every entry in `entries` ({id, type}, live-node shape) in ONE
  // model patch, remapping causal links AND flow/stock pipe endpoints
  // between members of the duplicated set to the new ids — a real,
  // pre-existing gap this closes: the old per-node duplicateNode loop never
  // looked at causalLinks/flows at all, so duplicating two connected nodes
  // silently produced two disconnected copies. A boundary-crossing link —
  // exactly one end inside the duplicated set — is left pointed at the
  // ORIGINAL untouched, which is what makes a duplicate an independent copy
  // rather than a graft; that falls out naturally below from requiring
  // BOTH ends to be in idMap, no special-casing needed.
  //
  // subModelIdRemap (optional Map<oldSubModelId, newSubModelId>) rewrites a
  // clone's subModelId when its group is ALSO being duplicated as a whole
  // (duplicateSubModel below passes one); omitted, a clone simply keeps
  // pointing at whatever sub-model the original was already in — an
  // ordinary multi-select duplicate that happens to include grouped
  // variables joins them into the SAME existing group, not a new one.
  //
  // Table functions and annotations ARE included (same kinds ordinary
  // duplicateNode already supports) — only ghosts and sub-model containers
  // are excluded, since both have entirely different duplicate semantics
  // handled elsewhere. Returns null if there was nothing to duplicate.
  function buildDuplicateSetPatch(entries, subModelIdRemap) {
    const primaryEntries = entries.filter(n => !isGhostNodeId(n.id) && n.type !== 'subModel');
    if (primaryEntries.length === 0) return null;

    const idMap = new Map(); // old variable id -> new id
    const picked = []; // { listKey, kind, origItem, newId }
    for (const n of primaryEntries) {
      const listKey = VARIABLE_LIST_KEY[n.type];
      if (!listKey) continue; // defensive — every real kind has one
      const origItem = (model[listKey] || []).find(x => x.id === n.id);
      if (!origItem) continue;
      const newId = uid(n.type[0]);
      idMap.set(n.id, newId);
      picked.push({ listKey, kind: n.type, origItem, newId });
    }
    if (picked.length === 0) return null;

    // A cloned flow's stock endpoint only survives if that stock is ALSO
    // in the duplicated set — otherwise it's left null rather than guessed
    // (an internal pipe can't meaningfully point outside the copy without
    // user intent), same "don't guess" posture ADR-015 took for
    // stock/flow ghosting.
    function remapFlowEndpoint(stockId) {
      if (!stockId) return stockId;
      return idMap.has(stockId) ? idMap.get(stockId) : null;
    }

    // Same "already seeded" gate as addNode/duplicateNode -- see their
    // comments. Populated only for stock/flow clones.
    const structureAlreadySeeded = Object.keys(model.graph?.structureNodes || {}).length > 0;
    const listAdditions = {}; // listKey -> [clone, ...]
    const graphNodesPatch = {};
    const graphStructureNodesPatch = {};
    const batchNames = new Set();
    for (const { listKey, kind, origItem, newId } of picked) {
      let clone = kind === 'annotation' ? { ...origItem, id: newId } : { ...origItem, id: newId, name: uniqueVariableName(model, `${origItem.name} copy`, batchNames) };
      if (clone.name !== undefined && kind !== 'annotation') batchNames.add(clone.name);
      if (kind === 'flow') {
        clone = { ...clone, sourceStockId: remapFlowEndpoint(clone.sourceStockId), destStockId: remapFlowEndpoint(clone.destStockId) };
      }
      if (clone.subModelId && subModelIdRemap?.has(clone.subModelId)) {
        clone = { ...clone, subModelId: subModelIdRemap.get(clone.subModelId) };
      }
      (listAdditions[listKey] ||= []).push(clone);
      const origPos = model.graph?.nodes?.[origItem.id] || autoPosition(kind, 0);
      graphNodesPatch[newId] = { x: origPos.x + 30, y: origPos.y + 30 };
      if ((kind === 'stock' || kind === 'flow') && structureAlreadySeeded) {
        const origStructurePos = model.graph?.structureNodes?.[origItem.id] || autoPosition(kind, 0);
        graphStructureNodesPatch[newId] = { x: origStructurePos.x + 30, y: origStructurePos.y + 30 };
      }
    }

    const newCausalLinks = (model.causalLinks || [])
      .filter(l => idMap.has(l.fromId) && idMap.has(l.toId))
      .map(l => ({ ...l, id: uid('cl'), fromId: idMap.get(l.fromId), toId: idMap.get(l.toId) }));

    return { idMap, listAdditions, graphNodesPatch, graphStructureNodesPatch, newCausalLinks };
  }

  // Applies a buildDuplicateSetPatch result to the model via onChange — the
  // plain multi-select duplicate path (no sub-model involved).
  function applyDuplicateSetPatch(patch) {
    if (!patch) return;
    let updated = { ...model };
    for (const [listKey, additions] of Object.entries(patch.listAdditions)) {
      updated[listKey] = [...(updated[listKey] || []), ...additions];
    }
    updated.causalLinks = [...(updated.causalLinks || []), ...patch.newCausalLinks];
    updated.graph = {
      ...(updated.graph || {}),
      nodes: { ...(updated.graph?.nodes || {}), ...patch.graphNodesPatch },
      structureNodes: { ...(updated.graph?.structureNodes || {}), ...patch.graphStructureNodesPatch },
    };
    onChange(updated);
  }

  // "Duplicate sub-model" — stamps out an independent copy of a whole
  // container: every member plus a fresh subModels registry entry and
  // graph.subModelLayout entry, with internal wiring preserved and boundary
  // links left pointed at the original (ADR-024 §4). The copy always starts
  // expanded regardless of the source's collapse state — a freshly
  // duplicated group collapsed-and-invisible would just look like nothing
  // happened.
  function duplicateSubModel(containerNodeId) {
    const subModelId = containerNodeId.slice('subModel:'.length);
    const sm = (model.subModels || []).find(s => s.id === subModelId);
    if (!sm) return;
    const memberEntries = [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || []), ...(model.tableFunctions || [])]
      .filter(v => v.subModelId === subModelId)
      .map(v => ({ id: v.id, type: getNodeType(v.id) }));
    if (memberEntries.length === 0) return; // nothing to copy

    const newSubModelId = uid('sm');
    const patch = buildDuplicateSetPatch(memberEntries, new Map([[subModelId, newSubModelId]]));
    if (!patch) return;

    const newSubModel = {
      ...sm, id: newSubModelId, name: `${sm.name} copy`,
      headlineVariableId: sm.headlineVariableId && patch.idMap.has(sm.headlineVariableId) ? patch.idMap.get(sm.headlineVariableId) : null,
    };

    let updated = { ...model };
    for (const [listKey, additions] of Object.entries(patch.listAdditions)) {
      updated[listKey] = [...(updated[listKey] || []), ...additions];
    }
    updated.causalLinks = [...(updated.causalLinks || []), ...patch.newCausalLinks];
    updated.subModels = [...(updated.subModels || []), newSubModel];
    updated.graph = {
      ...(updated.graph || {}),
      nodes: { ...(updated.graph?.nodes || {}), ...patch.graphNodesPatch },
      structureNodes: { ...(updated.graph?.structureNodes || {}), ...patch.graphStructureNodesPatch },
      subModelLayout: { ...(updated.graph?.subModelLayout || {}), [newSubModelId]: { collapsed: false } },
    };
    onChange(updated);
    setTimeout(() => { select(`subModel:${newSubModelId}`, 'subModel'); }, 50);
  }

  // Equations reference other variables by NAME, not id (see equations.js),
  // so a bare `{ ...x, name: newName }` patch here would silently orphan
  // every equation that referenced the old name. renameVariableEverywhere
  // (engine/variableUsage.js) rewrites those too -- annotations have no
  // `kind`/listKey (they're not variables at all) and fall through as a
  // no-op here, same as before.
  function renameNode(id, kind, newName) {
    if (kind === 'annotation' || !VARIABLE_LIST_KEY[kind]) return;
    onChange(renameVariableEverywhere(model, id, newName));
  }

  // ── Multi-selection bulk actions ────────────────────────────────────────
  // Same duplicateNode/onNodesDelete logic the single-node context menu
  // uses, just applied to every currently-selected node.
  function duplicateSelectedNodes() {
    // Ghosts and sub-model containers have their own duplicate semantics
    // (see duplicateNode) and don't participate in buildDuplicateSetPatch's
    // batching, so they still go through the single-node path individually.
    const ghostsAndContainers = selectedNodesLive.filter(n => isGhostNodeId(n.id) || n.type === 'subModel');
    for (const n of ghostsAndContainers) duplicateNode(n.id, n.type);
    applyDuplicateSetPatch(buildDuplicateSetPatch(selectedNodesLive, null));
    setSelectedNodeIds(new Set());
  }

  function deleteSelectedNodes() {
    onNodesDelete(selectedNodesLive.map(n => ({ id: n.id })));
    setSelectedNodeIds(new Set());
  }

  // Ctrl/Cmd+D duplicate (R30/Part A) — the only prior paths were the
  // right-click menu, InspectorPanel's Duplicate button, and
  // SelectionToolbar's bulk button; Delete already has a keyboard path
  // (React Flow's own deleteKeyCode) but Duplicate didn't. Mirrors
  // whichever of the two selection models is active: a multi-selection
  // (Shift-drag/Ctrl-click, selectedNodeIds) takes priority, falling back
  // to the single Inspector-driven selection (selectedId/selectedType).
  // preventDefault so this overrides the browser's own Ctrl+D
  // (bookmark-page) binding. `model`/`onChange` are in the dependency
  // array (not just the selection state) so this never captures a stale
  // closure over an old model after an edit that didn't also change
  // selection — duplicateNode/duplicateSelectedNodes both close over model.
  useEffect(() => {
    if (readOnly) return;
    function onKey(e) {
      if (e.key.toLowerCase() !== 'd' || !(e.ctrlKey || e.metaKey)) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      if (selectedNodeIds.size > 0) { e.preventDefault(); duplicateSelectedNodes(); }
      else if (selectedId && selectedType) { e.preventDefault(); duplicateNode(selectedId, selectedType); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readOnly, selectedNodeIds, selectedId, selectedType, model, onChange]);

  // Ctrl+Home / Ctrl+End collapse/expand the selected sub-model (draw.io's
  // own binding for the same action — ADR-024). Deliberately NOT gated on
  // readOnly, unlike every other keyboard shortcut in this file: collapsing
  // is a view action that must keep working in Run/Flow-replay (see
  // toggleSubModelCollapsed's own comment).
  useEffect(() => {
    function onKey(e) {
      if (e.key !== 'Home' && e.key !== 'End') return;
      if (!(e.ctrlKey || e.metaKey)) return;
      if (selectedType !== 'subModel' || !selectedId) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      const subModelId = selectedId.slice('subModel:'.length);
      const layout = model.graph?.subModelLayout || {};
      const isCollapsed = !!layout[subModelId]?.collapsed;
      // Home collapses, End expands — idempotent either way (pressing
      // Ctrl+Home on an already-collapsed sub-model is a no-op, not a
      // toggle), matching draw.io's own non-toggling binding.
      if ((e.key === 'Home' && !isCollapsed) || (e.key === 'End' && isCollapsed)) {
        e.preventDefault();
        toggleSubModelCollapsed(subModelId);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, selectedType, model, onChange]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sub-models exist on stock/flow/auxiliary/constant/table-function — only
  // sticky-note annotations are silently skipped rather than erroring, same
  // as duplicateSelectedNodes only duplicating what duplicateNode actually
  // supports (ADR-024). A ghost node resolves to its underlying variable's
  // real id first, since subModelId belongs to the variable, not the ghost
  // placement. This is also, deliberately, the ONE path that groups a
  // selection into a sub-model's container — assigning subModelId here is
  // all buildSubModelContainers needs to draw a boundary around them (see
  // VisualDesigner's SelectionToolbar "Add to sub-model…" picker), there's
  // no separate "group" step.
  function assignSelectedToSector(subModelId) {
    const idsByListKey = {};
    for (const n of selectedNodesLive) {
      const listKey = VARIABLE_LIST_KEY[n.type];
      if (!listKey || n.type === 'annotation') continue;
      const realId = resolveVariableId(n.id, model);
      (idsByListKey[listKey] ||= new Set()).add(realId);
    }
    let updated = { ...model };
    for (const [listKey, idSet] of Object.entries(idsByListKey)) {
      updated[listKey] = (updated[listKey] || []).map(v => idSet.has(v.id) ? { ...v, subModelId } : v);
    }
    onChange(updated);
  }

  // Toggles a sub-model's collapsed state. Design writes the model
  // (`graph.subModelLayout`, the author's own fold state); a readOnly canvas
  // writes only its surface override, so opening a box while reviewing a run
  // never edits the model, adds undo history, or changes Design. See
  // withFoldOverride above and ADR-024's Run View Mechanics amendment.
  function toggleSubModelCollapsed(subModelId) {
    const layout = displayModel.graph?.subModelLayout || {};
    const current = !!layout[subModelId]?.collapsed;
    changeSubModelFolds({ [subModelId]: !current });
  }

  function changeSubModelFolds(changes) {
    if (readOnly) {
      setSubModelFoldOverride(prev => {
        const next = { ...prev };
        for (const [id, collapsed] of Object.entries(changes)) next[id] = !!collapsed;
        return next;
      });
      return;
    }
    if (flattenSubModels) {
      const layout = { ...(model.graph?.subModelLayout || {}) };
      for (const [id, collapsed] of Object.entries(changes)) layout[id] = { ...layout[id], collapsed };
      onChange({ ...model, graph: { ...(model.graph || {}), subModelLayout: layout } });
      return;
    }
    const finish = (liveNodes = fittedNodes) => {
      const measuredSizeByNodeId = new Map(foldSizesRef.current.members);
      const collapsedSizeById = new Map(foldSizesRef.current.collapsed);
      for (const n of liveNodes) {
        if (!n.measured) continue;
        if (n.type !== 'subModel') measuredSizeByNodeId.set(n.id, n.measured);
        else if (n.data.collapsed && Math.abs(n.measured.width - NODE_SHAPES.subModelCollapsed.width) < 1) collapsedSizeById.set(n.id, n.measured);
      }
      pendingFoldRef.current = null;
      setMeasuringFold(false);
      onChange(applySubModelFoldChanges(model, changes, { structureView, measuredSizeByNodeId, liveNodes, hiddenSubModelIds, collapsedSizeById, visibleTypes: focusNodeId ? null : effectiveVisibleTypes, hiddenElementIds }));
    };
    // A mounted, measurable canvas can measure newly revealed labels before
    // saving anything. Headless/unmounted canvases use the normal shape fallback.
    if (!rfInstance || !wrapperRef.current?.clientWidth) { finish(); return; }
    if (foldFrameRef.current !== null) cancelAnimationFrame(foldFrameRef.current);
    const layout = { ...(model.graph?.subModelLayout || {}) };
    for (const [id, collapsed] of Object.entries(changes)) layout[id] = { ...layout[id], collapsed };
    const preview = buildGraphForRender({ ...model, graph: { ...(model.graph || {}), subModelLayout: layout } }, structureView, foldSizesRef.current.members, false, hiddenSubModelIds).nodes;
    const required = applySatelliteDocking(preview, satelliteByConstantId, { visibleTypes: focusNodeId ? null : effectiveVisibleTypes, hiddenElementIds })
      .filter(n => !n.hidden && !hiddenElementIds.has(resolveVariableId(n.id, model)) && (n.type === 'subModel' || effectiveVisibleTypes.has(n.type))).map(n => n.id);
    const pending = { model, structureView, hiddenSubModelIds };
    pendingFoldRef.current = pending;
    setMeasuringFold(true);
    setNodes(preview);
    let frames = 0;
    const measure = () => {
      if (pendingFoldRef.current !== pending) return;
      const byId = new Map(nodesRef.current.map(n => [n.id, n]));
      const ready = required.every(id => {
        const n = byId.get(id);
        return n?.measured?.width > 0 && n.measured.height > 0
          && (n.type !== 'subModel' || !n.data.collapsed || Math.abs(n.measured.width - NODE_SHAPES.subModelCollapsed.width) < 1);
      });
      // Bounded fallback for nodes a host cannot measure (e.g. hidden tab).
      if ((ready && frames >= 2) || ++frames >= 12) { foldFrameRef.current = null; finish(nodesRef.current); }
      else foldFrameRef.current = requestAnimationFrame(measure);
    };
    foldFrameRef.current = requestAnimationFrame(measure);
  }

  // Which sub-models the View menu shows as folded: the effective fold state
  // for THIS surface (the model's default plus a Run override), so the menu
  // and the canvas cannot disagree.
  const collapsedSubModelIdsForMenu = useMemo(
    () => new Set((displayModel.subModels || []).filter(sm => displayModel.graph?.subModelLayout?.[sm.id]?.collapsed).map(sm => sm.id)),
    [displayModel],
  );
  const hasSubModelFoldOverride = readOnly && Object.keys(subModelFoldOverride).length > 0;
  // Back to the author's folds in one click (a Run-only escape hatch; Design
  // has nothing to reset).
  function resetSubModelFolds() {
    if (readOnly) setSubModelFoldOverride(NO_FOLD_OVERRIDE);
  }

  // Collapse/expand EVERY sub-model in one write (the View menu's
  // "Collapse all" / "Expand all") — same graph.subModelLayout persistence
  // as the per-box toggle, so it is a view action too: not gated on
  // readOnly, and Design and Run see each other's change, exactly like
  // folding a single box by hand.
  function setAllSubModelsCollapsed(collapsed) {
    changeSubModelFolds(Object.fromEntries((model.subModels || []).map(sm => [sm.id, collapsed])));
  }

  function renameSubModel(subModelId, newName) {
    onChange({ ...model, subModels: (model.subModels || []).map(sm => sm.id === subModelId ? { ...sm, name: newName } : sm) });
  }

  function onPaneContextMenu(event) {
    event.preventDefault();
    const flowPos = rfInstance ? rfInstance.screenToFlowPosition({ x: event.clientX, y: event.clientY }) : { x: 100, y: 100 };
    setNodeMenu(null);
    setEdgeMenu(null);
    setPaneMenu({ x: event.clientX, y: event.clientY, flowPos });
  }

  function onNodeContextMenu(event, node) {
    event.preventDefault();
    setPaneMenu(null);
    setEdgeMenu(null);
    setNodeMenu({ x: event.clientX, y: event.clientY, nodeId: node.id, nodeType: getNodeType(node.id) });
  }

  const onReconnect = useCallback((oldEdge, newConnection) => {
    const patch = resolveReconnect(model, oldEdge, newConnection);
    if (patch) onChange({ ...model, ...patch });
  }, [model, onChange]);

  function onDragOver(event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function onDrop(event) {
    event.preventDefault();
    const raw = event.dataTransfer.getData('text/plain');
    if (!raw) return;
    const flowPos = rfInstance ? rfInstance.screenToFlowPosition({ x: event.clientX, y: event.clientY }) : { x: 100, y: 100 };
    // VariableExplorer drags a JSON {kind, id} payload (place the exact
    // variable dragged); NodePalette drags a bare kind string (create a
    // new one). A bare kind string like "stock" isn't valid JSON, so
    // JSON.parse failing is itself the unambiguous signal this is
    // NodePalette's format, not a new payload-version flag to maintain.
    let payload = null;
    try { payload = JSON.parse(raw); } catch { /* bare kind string */ }
    if (payload && payload.kind && payload.id && VARIABLE_LIST_KEY[payload.kind]) {
      placeExistingNode(payload.kind, payload.id, flowPos);
      return;
    }
    const kind = raw;
    if (!kind || !VARIABLE_LIST_KEY[kind]) return;
    addNode(kind, flowPos);
  }

  function updateAnnotation(id, patch) {
    onChange({ ...model, annotations: (model.annotations || []).map(an => an.id === id ? { ...an, ...patch } : an) });
  }

  // Switching INTO Amounts+Flows view seeds model.graph.structureNodes the
  // first time this model has never had it opened (seedStructureLayout
  // returns null if it's already seeded, or there's no stock/flow yet) --
  // see that function's own comment. onChange (if the seed produced
  // anything) and setStructureView land in the same click handler/render,
  // so the existing rebuild+fit-to-view effects above pick up the freshly
  // seeded layout and fit to it in one motion, same as an ordinary flip.
  function handleSwitchToAmountsFlowsView() {
    const seeded = seedStructureLayout(model, { flattenSubModels });
    if (seeded && onChange) {
      onChange({ ...model, graph: { ...(model.graph || {}), structureNodes: seeded } });
    }
    if (readOnly) saveSharedStructureViewPref(model.id, true);
    setStructureView(true);
  }

  // Explicit "Full" choice from the View menu. In readOnly Run this updates
  // the shared diagram pref so the two surfaces stay on the same layout map.
  function handleSelectFullView() {
    if (readOnly) saveSharedStructureViewPref(model.id, false);
    setStructureView(false);
  }

  // onlyKinds: optional array of node types (e.g. ['stock', 'flow']) to
  // restrict layout to — every other node keeps its current position
  // untouched. computeAutoLayout only ever writes positions for the node
  // ids it's given, and its edge loop already no-ops on edges touching an
  // excluded node (autoLayout.js's g.hasNode guard), so filtering the node
  // list here is the only change needed.
  //
  // mapKey: which graph.* position map this writes into — 'nodes' (Design
  // view, the default) or 'structureNodes' (Amounts+Flows view's own
  // layout). Without this, "Auto-layout Amounts+Flows" clicked from inside
  // Amounts+Flows view would silently retidy the WRONG map (graph.nodes),
  // an invisible no-op on the canvas actually being looked at — the same
  // "dead click" class of bug already fixed for VariableExplorer's kind
  // icons (see onToggleType below).
  //
  // ignorePins/clearPins (Ticket 2, ADR-026): a pinned node is excluded
  // from the layout input below by default — "Re-layout" (the renamed
  // Auto-layout button) only ever moves unpinned nodes. handleRelayoutAll
  // passes {ignorePins: true, clearPins: true} to lay out EVERY node and
  // wipe graph.pinnedIds in the exact same onChange call — combining both
  // into one call matters: two separate onChange calls in one handler
  // would either double up the undo-history entry or have the second call
  // spread a stale pre-layout `model`, silently reverting the positions
  // the first call just computed (the same hazard onNodeDragStop's own
  // comment above notes for its pin write).
  // Amounts+Flows view's own scoped relayout only — plain whole-graph dagre,
  // deliberately unaware of sub-models/lanes (that view already strips
  // everything down to just stocks+flows; lanes would add nothing there).
  // The Design-view "Re-layout"/"Re-layout all" buttons below use
  // handleSDAwareLayout (Ticket 3, ADR-027) instead — this function is no
  // longer the default auto-layout, only this one caller's engine.
  function handleFlatAutoLayout(onlyKinds, mapKey = 'nodes', { ignorePins = false, clearPins = false } = {}) {
    // Ghost nodes have no pipe edges of their own (they're extra placements
    // of a variable, not physically connected), so feeding them into dagre
    // would place them arbitrarily, likely stacked at the origin — exclude
    // them from the layout input entirely; their own graph.ghosts position
    // is untouched by auto-layout.
    //
    // Causal links ARE included (they used to be filtered out entirely,
    // which meant auto-layout could never reduce a causal-link crossing —
    // it never saw that topology). Weighted below pipes (1 vs 3) so the
    // stock-flow backbone still dominates rank assignment — matching the
    // existing left-to-right flow-reading convention — while causal-link
    // topology still pulls auxiliaries/constants toward their consumers
    // and informs dagre's crossing-reduction ordering pass. `edges` here is
    // the base, non-ghost-aware list, so causal links always carry real
    // variable ids (fromId/toId), never a ghost id.
    // Sub-model containers are excluded for a related but distinct reason:
    // they carry no persisted position at all (their bounds are derived from
    // their members), so handing one to dagre would both distort the layout
    // with a phantom edge-less box and write a junk graph.nodes entry that
    // nothing ever reads. Post-layout, each container simply re-fits around
    // its members' new positions (refitSubModelContainers).
    // Satellite constants (ADR-026) are excluded the same way — docked
    // chips have no independent position either; any dagre-computed
    // position for one would be immediately overridden by
    // applySatelliteDocking's live refit next render, so computing one at
    // all is wasted work that would also distort other nodes' rank
    // assignment for no visible benefit.
    // Pinned nodes (ADR-026) are excluded so "Re-layout" never moves what
    // the user (or a prior drag) explicitly fixed in place — dagre has no
    // concept of a fixed/anchor node. The fixed-obstacle repair below
    // reserves their measured footprints after dagre places the others.
    // Members of a sub-model hidden from the View menu are left exactly
    // where they are: tidying what's on screen must not move what isn't.
    const pinsKey = mapKey === 'structureNodes' ? STRUCTURE_PINS_KEY : PINS_KEY;
    const inHiddenSubModel = n => hiddenSubModelIds.has(n.data?.subModelId || null);
    const proposed = computeAutoLayout(
      nodes.filter(n => !isGhostNodeId(n.id) && n.type !== 'subModel' && !satelliteByConstantId.has(n.id) && !inHiddenSubModel(n) && (ignorePins || !isPinned(model, n.id, pinsKey)) && (!onlyKinds || onlyKinds.includes(n.type)))
        // size: a node already rendered taller than its kind's default (a
        // long wrapped name) carries that real size through to dagre, so
        // it's spaced from its neighbors using its actual footprint
        // instead of the old fixed default -- see autoLayout.js's nodeDim.
        .map(n => ({ id: n.id, kind: n.type, size: n.measured ? { width: n.measured.width, height: n.measured.height } : undefined })),
      edges.map(e => ({ source: e.source, target: e.target, weight: e.type === 'causalLink' ? 1 : 3 })),
    );
    const measuredSizeByNodeId = new Map(nodes.filter(n => n.measured).map(n => [n.id, n.measured]));
    const existingPositions = mapKey === 'structureNodes' ? structureNodesOrSeed(model) : (model.graph?.nodes || {});
    const pins = new Set(model.graph?.[pinsKey] || []);
    if (ignorePins) for (const id of Object.keys(proposed)) pins.delete(id);
    const positions = avoidPinnedObstacles(proposed, modelLayoutNodes(model, { existingPositions, measuredSizeByNodeId, satelliteByConstantId }), pins);
    onChange({
      ...model,
      graph: {
        ...(model.graph || {}),
        // A never-saved Stocks & flows layout starts from the tidied one the
        // view is showing, so pinned/hidden stocks keep their place.
        [mapKey]: { ...(mapKey === 'structureNodes' ? structureNodesOrSeed(model) : (model.graph?.[mapKey] || {})), ...positions },
        ...(clearPins ? { [pinsKey]: unpinIds(model, Object.keys(positions), pinsKey) } : {}),
      },
    });
    setNodes(ns => ns.map(n => (positions[n.id] ? { ...n, position: positions[n.id] } : n)));
  }

  // Targets whichever map is actually being rendered right now -- graph.nodes
  // in Design view, graph.structureNodes while Amounts+Flows view is active
  // (see handleFlatAutoLayout's mapKey comment above).
  const handleAutoLayoutAmountsFlows = () => (structureView ? handleStructureTidy() : handleFlatAutoLayout(STRUCTURE_VIEW_KINDS, 'nodes'));

  // "Tidy stocks & flows" in the Stocks & flows diagram: sub-model lanes,
  // like the Full diagram's tidy (computeStructureLaneLayout), so the
  // sub-model boxes don't land on top of each other. Hidden sub-models are
  // left where they are. Unpinning is part of the action: a shown-diagram
  // tidy unfixes every stock and flow in THIS view, and "Tidy this
  // sub-model" unfixes that sub-model only — otherwise its hand-placed
  // members (every drag implicitly pins) are excluded from the layout and
  // the tidy looks like it did nothing. The Full diagram's pins
  // (PINS_KEY) are a separate map and are never touched from here.
  function handleStructureTidy({ onlySubModelId } = {}) {
    const measuredSizeByNodeId = new Map(nodes.filter(n => n.measured).map(n => [n.id, n.measured]));
    const existing = structureNodesOrSeed(model, { flattenSubModels });
    const hadPins = (model.graph?.[STRUCTURE_PINS_KEY] || []).length > 0;
    const laneMemberIds = [...(model.stocks || []), ...(model.flows || [])]
      .filter(v => onlySubModelId !== undefined ? v.subModelId === onlySubModelId : !hiddenSubModelIds.has(v.subModelId || null)).map(v => v.id);
    const pinnedIds = new Set(model.graph?.[STRUCTURE_PINS_KEY] || []);
    for (const id of laneMemberIds) pinnedIds.delete(id);
    const canvas = wrapperRef.current;
    const positions = computeBalancedStructureLayout(model, {
      flattenSubModels,
      hiddenElementIds,
      canvasAspectRatio: canvas?.clientWidth && canvas?.clientHeight ? canvas.clientWidth / canvas.clientHeight : undefined,
      pinnedIds,
      measuredSizeByNodeId,
      // The anchor has to see positions exactly as this view DRAWS them:
      // buildGraphFromModel renders stocks/flows from {...gn,
      // ...structureNodes}, so a structure entry that's missing falls back
      // to the Full-diagram position — feeding only structureNodes here
      // would make the anchor name autoPosition for such a member while the
      // node renders at its gn position (same class of anchor-vs-drawn
      // mismatch the Full diagram's tidy fixes in laneLayout.js).
      existingPositions: { ...(model.graph?.nodes || {}), ...existing },
      hiddenSubModelIds,
      ...(onlySubModelId !== undefined ? { onlySubModelId } : {}),
    });
    // The pin write-back rides in the same change as the positions, so
    // unpinning and re-arranging undo together. Only written when this
    // view actually had pins, so an unpinned tidy stays a positions-only
    // change.
    const clearedPins = !hadPins ? null
      : unpinIds(model, laneMemberIds, STRUCTURE_PINS_KEY);
    onChange({
      ...model,
      graph: {
        ...(model.graph || {}),
        structureNodes: { ...existing, ...positions },
        ...(clearedPins ? { [STRUCTURE_PINS_KEY]: clearedPins } : {}),
      },
    });
    setNodes(ns => ns.map(n => (positions[n.id] ? { ...n, position: positions[n.id] } : n)));
  }

  // SD-aware layered layout with sub-model lanes (Ticket 3, ADR-027) — the
  // new default engine behind Design view's "Re-layout"/"Re-layout all"/
  // "Re-layout this sub-model" (the last via a sub-model container's own
  // context menu below). Replaces handleFlatAutoLayout's plain whole-model
  // dagre call for these entry points; that function's own pin/satellite/
  // sub-model-container exclusions and clearPins/ignorePins semantics
  // (ADR-026) carry over unchanged — computeSDAwareLayout implements the
  // exact same "hard exclude, not a constraint" treatment for pinned nodes
  // internally, for the same reason (dagre has no fixed-node concept).
  //
  // onlySubModelId: recomputes ONLY that one lane's internal layout,
  // anchored at wherever it already sits (computeSDAwareLayout's own
  // anchoring logic) — every other lane's position is left completely
  // untouched, matching the ticket's "per-submodel re-layout" requirement.
  // That lane's pins are cleared too, since a tidy that leaves its members
  // fixed in place would do nothing.
  //
  // The actual computation (classify satellites -> lane layout -> position
  // merge) lives in runSDAwareLayoutPipeline (layoutPipeline.js,
  // ADR-030) — this function is now only the React-state wrapper around
  // it. Every import/open call site (prepareNewModelJson.js, AIDesigner.jsx,
  // InterviewDesigner.jsx, ModelDetail.jsx) shares that SAME function, so
  // "an imported/opened model looks like what this button produces" is
  // true by construction, not by two implementations happening to agree.
  function handleSDAwareLayout({ ignorePins = false, clearPins = false, onlySubModelId, preview = false } = {}) {
    const measuredSizeByNodeId = new Map(nodes.filter(n => n.measured).map(n => [n.id, n.measured]));
    // Aim the existing rigid tidy translation at the same contents that fit
    // the visible box. A filtered constant's fallback must not shift it.
    const collapsedGroups = new Set((model.subModels || []).filter(sm => model.graph?.subModelLayout?.[sm.id]?.collapsed).map(sm => sm.id));
    const anchorIds = new Set(fittedNodes.filter(n => !isGhostNodeId(n.id) && VARIABLE_LIST_KEY[n.type]
      && (collapsedGroups.has(n.data.subModelId) ? !n.data.docked
        : !n.hidden && (focusNodeId || effectiveVisibleTypes.has(n.type)) && !hiddenElementIds.has(n.id))).map(n => n.id));
    const pins = new Set(model.graph?.pinnedIds || []);
    // Which lanes to tidy, each in place:
    //  - one sub-model (its context menu / the Layout menu with it
    //    selected): an explicit "tidy this one", so its own hand-placed
    //    members are re-arranged too, and its pins are cleared with them
    //    (unpinning is part of tidying a sub-model — otherwise the next
    //    tidy skips it again);
    //  - some sub-models hidden from the View menu: every visible lane,
    //    anchored where it sits, so hidden ones (and the space they occupy)
    //    are untouched and nothing lands on top of them when shown again;
    //  - otherwise the whole-model lane stack, as before.
    let laneIds = null;
    if (onlySubModelId !== undefined) {
      laneIds = [onlySubModelId];
      for (const v of allVariablesForLayout(model)) if (v.subModelId === onlySubModelId) pins.delete(v.id);
    } else if (hiddenSubModelIds.size > 0) {
      const used = new Set(allVariablesForLayout(model).map(v => v.subModelId || null));
      laneIds = [...used].filter(id => !hiddenSubModelIds.has(id));
    }
    if (ignorePins) {
      for (const v of allVariablesForLayout(model)) {
        if (!laneIds || laneIds.includes(v.subModelId || null)) pins.delete(v.id);
      }
    }
    // Whole-diagram packing treats a pinned group as a fixed obstacle. Keep
    // that group's internals fixed too; these temporary constraints never
    // create saved pins. Scoped Tidy and Reset keep their existing reset scope.
    const layoutPins = new Set(pins);
    if (!laneIds && !ignorePins) {
      const fixedGroups = fixedSubModels(fittedNodes, pins);
      for (const v of allVariablesForLayout(model)) if (fixedGroups.has(v.subModelId)) layoutPins.add(v.id);
    }
    let working = model;
    const positions = {};
    for (const laneId of (laneIds || [undefined])) {
      const result = runSDAwareLayoutPipeline(working, {
        pinnedIds: layoutPins,
        measuredSizeByNodeId,
        existingPositions: !laneIds && !ignorePins && layoutPins.size
          ? Object.fromEntries(Object.entries(working.graph?.nodes || {}).filter(([id]) => layoutPins.has(id)))
          : working.graph?.nodes || {},
        onlySubModelId: laneId,
        anchorIds,
      });
      Object.assign(positions, result.positions);
      working = {
        ...working,
        graph: {
          ...(working.graph || {}),
          nodes: result.mergedNodes,
        },
      };
    }
    // Clearing pins only clears them for what was laid out — a hidden
    // sub-model keeps its hand-placed members pinned. "Tidy this sub-model"
    // is the one exception: its members were already dropped from `pins`
    // above, so the same lane-scoped clear is what gets written back.
    const laneSet = laneIds && new Set(laneIds);
    const clearedPins = (!clearPins && onlySubModelId === undefined) ? null
      : unpinIds(model, allVariablesForLayout(model).filter(v => !laneSet || laneSet.has(v.subModelId || null)).map(v => v.id));
    let graph = { ...working.graph, ...(clearedPins ? { pinnedIds: clearedPins } : {}) };
    // Whole-diagram Tidy and Reset explicitly opt into visible packing.
    // Scoped/hidden-lane commands keep their existing local behaviour.
    if (!laneIds) {
      const canvas = wrapperRef.current;
      const packingGraph = flattenSubModels ? { ...graph, subModelLayout: Object.fromEntries((model.subModels || []).map(sm => [sm.id, { collapsed: false }])) } : graph;
      graph.nodes = balanceInitialSubModels({ ...working, graph: packingGraph }, {
        previousPositions: model.graph?.nodes,
        canvasAspectRatio: canvas?.clientWidth && canvas?.clientHeight ? canvas.clientWidth / canvas.clientHeight : undefined,
        measuredSizeByNodeId, visibleTypes: focusNodeId ? null : effectiveVisibleTypes, hiddenElementIds,
      });
      Object.assign(positions, graph.nodes);
    }
    const apply = () => {
      onChange({ ...working, graph });
      setNodes(ns => ns.map(n => (positions[n.id] ? { ...n, position: positions[n.id] } : n)));
    };
    if (preview) showTidyPreview('Tidy unpinned', positions, apply);
    else apply();
  }

  // Shows `positions` as a preview (B4) instead of applying them: only the
  // shown nodes that would actually move, from where they are drawn now.
  function showTidyPreview(title, positions, apply, remaining = 0) {
    const moves = [];
    for (const n of fittedNodes) {
      const to = positions[n.id];
      if (!to || n.hidden || n.data?.docked || !visibleNodeIds.has(n.id)) continue;
      if (Math.abs(to.x - n.position.x) < 0.5 && Math.abs(to.y - n.position.y) < 0.5) continue;
      moves.push({ id: n.id, from: { ...n.position, ...nodeDim(n.type, n.measured) }, to });
    }
    setTidyPreview({ title, moves, remaining, onApply: () => { setTidyPreview(null); apply(); } });
  }

  // Gentle tidy (B3): separate overlapping and crammed nodes with the
  // smallest moves (gentleTidy.js) and leave everything else where it is.
  // Whole diagram: every shown, unpinned variable may move. Selection: only
  // the selected variables move, pinned or not, since choosing them is an
  // explicit "tidy these" (as "Tidy this sub-model" is); they stay pinned if
  // they were. Everything else shown is a fixed obstacle. Always previewed.
  function handleGentleTidy({ selectionOnly = false } = {}) {
    const chipsByHost = new Map();
    for (const host of satelliteByConstantId.values()) chipsByHost.set(host, (chipsByHost.get(host) || 0) + 1);
    const collapsed = new Set((model.subModels || []).filter(sm => model.graph?.subModelLayout?.[sm.id]?.collapsed).map(sm => `subModel:${sm.id}`));
    const rects = [];
    const movableIds = [];
    for (const n of fittedNodes) {
      if (n.hidden || n.data?.docked || !visibleNodeIds.has(n.id) || !Number.isFinite(n.position?.x)) continue;
      // An expanded sub-model box wraps its members and refits around them;
      // only a collapsed one is a solid obstacle.
      if (n.type === 'subModel' && (flattenSubModels || !collapsed.has(n.id))) continue;
      const size = nodeDim(n.type === 'subModel' ? 'subModelCollapsed' : n.type, n.measured);
      // A consumer's docked chip row (ADR-026) belongs to its footprint.
      const chips = chipRowExtent(chipsByHost.get(n.id) || 0);
      rects.push({ id: n.id, x: n.position.x, y: n.position.y, width: Math.max(size.width, chips.width), height: size.height + chips.height });
      if (!VARIABLE_LIST_KEY[n.type] || isGhostNodeId(n.id)) continue;
      if (selectionOnly ? selectedNodeIds.has(n.id) : !isPinned(model, n.id, PINS_KEY)) movableIds.push(n.id);
    }
    const { positions, remaining } = computeGentleTidy(rects, { movableIds });
    showTidyPreview(selectionOnly ? 'Tidy selection gently' : 'Tidy gently', positions, () => {
      onChange({ ...model, graph: { ...(model.graph || {}), nodes: { ...(model.graph?.nodes || {}), ...positions } } });
      setNodes(ns => ns.map(n => (positions[n.id] ? { ...n, position: positions[n.id] } : n)));
    }, remaining);
  }

  // "Re-layout all" (Ticket 2, ADR-026) — the escape hatch when pins have
  // accumulated (every drag implicitly pins — see onNodeDragStop) and the
  // user wants a genuinely fresh, unconstrained layout rather than
  // fighting around whatever's already fixed in place. Confirmed via the
  // shared ConfirmDialog shell (UX-26) — this used to be a bare
  // window.confirm, the only styling inconsistency between this action and
  // ModelLibrary.jsx's model delete / HistoryPanel.jsx's run-record delete,
  // which both already used a themed dialog for the same risk class
  // (reversible via Undo, not a ConfirmDeleteDialog-grade cascade).
  function handleRelayoutAll() {
    setConfirmingRelayoutAll(true);
  }

  // All canvas nodes, edges and clouds share this visibility gate. Focus
  // may reveal other object types, but never a hidden sub-model's members.
  const visibleNodeIds = new Set([
    // Sub-model containers, like annotations, always show regardless of the
    // stock/flow/auxiliary/constant visibility toggles — they're
    // organizational chrome, not a variable kind (ADR-024).
    ...fittedNodes
      .filter(n => !n.hidden)
      .filter(n => focusNodeId || effectiveVisibleTypes.has(n.type) || n.type === 'annotation' || n.type === 'subModel')
      // A stock's value-only alias (ADR-043) only carries causal links, so
      // the Stocks & flows view, which is about pipes, leaves it out.
      .filter(n => !(structureView && n.data?.valueOnly))
      .filter(n => !isElementHidden(n.id))
      .map(n => n.id),
  ]);
  // 2G2: a cloud attached to a currently-hidden flow shouldn't float on
  // screen alone -- filter clouds down to the ones whose flow actually
  // renders, same visibleNodeIds gate every other kind already goes
  // through. No `focusNodeId ||` bypass here (there used to be one, on the
  // theory that "focusNodeId's own dimming handles that case the same way
  // it does for every other node type") -- that dimming lives in the
  // styledNodes map below, which explicitly EXCLUDES clouds from its
  // per-type decoration (they carry no model-variable data), so the
  // bypass just left every cloud in the diagram fully lit during Focus
  // regardless of relevance. Dimming for clouds is applied explicitly
  // below instead, keyed on focusNeighbors.
  const visibleCloudNodes = cloudOverlay.nodes.filter(n => visibleNodeIds.has(n.data.flowId));
  const visibleCloudNodeIds = new Set(visibleCloudNodes.map(n => n.id));
  const visibleCloudEdges = cloudOverlay.edges
    .filter(e => visibleCloudNodeIds.has(e.source) || visibleCloudNodeIds.has(e.target))
    // Same focus-neighbor gate every other edge type goes through
    // (ghostAwareEdges' own filter below) -- one endpoint is always the
    // cloud's owning flow's real id, which is what actually matters here.
    .filter(e => !focusNodeId || focusNeighbors?.has(e.source) || focusNeighbors?.has(e.target));
  // Live selected-node objects (position, measured size) re-derived from
  // fittedNodes every render — see selectedNodeIds comment above. Off the
  // re-fitted array so a selected sub-model container reports the bounds
  // it's actually drawn at (SelectionToolbar positions itself from these).
  const selectedNodesLive = fittedNodes.filter(n => selectedNodeIds.has(n.id));
  // While the "create destination" drop menu from a just-released connection
  // drag is open, keep a dashed phantom of the released connection line on
  // screen (source node → drop point) so the gesture doesn't visually vanish
  // the instant the mouse button comes up. Picking a menu item replaces the
  // phantom with the real node + pipe/causal link (createNodeFromDrop); the
  // target is the 1px invisible DropTargetNode, which getEdgePosition can
  // actually draw an edge to (real Handle + nonzero size).
  const dropPhantom = !readOnly && pendingConnectDrop && pendingConnectDrop.sourceNodeId
    ? {
        node: {
          id: '__dropTarget__',
          type: 'dropTarget',
          position: pendingConnectDrop.position,
          draggable: false, selectable: false, connectable: false, focusable: false,
          style: { opacity: 0, pointerEvents: 'none' },
        },
        edge: {
          id: '__dropGhost__',
          type: 'dropGhost',
          source: pendingConnectDrop.sourceNodeId,
          sourceHandle: pendingConnectDrop.fromHandleId,
          target: '__dropTarget__',
          selectable: false, focusable: false, reconnectable: false,
          interactionWidth: 0,
        },
      }
    : null;
  const edgesWithH = useStableItems([
    ...ghostAwareEdges
      // A docked satellite constant's own causal link to its consumer
      // (ADR-026) is never drawn — the chip's physical proximity IS the
      // connection now, and this is the actual declutter payoff Ticket 2
      // exists for ("a third of the edges doing no structural work").
      // Unconditional, not gated behind the 🔗 toggle below: even with
      // causal links shown, this specific edge stays absorbed. The link
      // itself is untouched in model.causalLinks — this is a render-only
      // suppression, same as every other docking transform (reversible the
      // moment the constant gains a second consumer and un-docks).
      .filter(e => !isDockedSatelliteEdge(e.source, e.target, satelliteByConstantId))
      .filter(e => effectiveShowCausalLinks || e.type !== 'causalLink')
      .filter(e => keepEdgeForLoopFilter(e, { loopOnly: loopEdgesOnly && !showingOneLoop, loopLinkIds }))
      .filter(e => !focusNodeId || focusNeighbors?.has(e.source) && focusNeighbors?.has(e.target))
      .filter(e => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target))
      .map(e => {
        // Cross-lane causal links render visually distinct (Ticket 3,
        // ADR-027) — muted, so the eye separates a lane's own local
        // structure from a long-range reference at a glance. Ticket 4's
        // auto-ghosting (ADR-028) absorbs most SINGLE widely-referenced
        // variables' worth of these into a nearby placement instead; a
        // cross-lane edge that's still here after that either has too few
        // consumers to trigger auto-ghosting, or (see ADR-028's "What this
        // does NOT fix") is stock-sourced and can never be ghosted at all
        // — bundling (Ticket 5, ADR-029, bundlePoint below) is what
        // declutters THOSE. Both ends need a REAL (non-null) subModelId
        // and they must differ — same "never crosses" rule
        // layoutMetrics.js's crossesSubModel column already uses.
        const sourceSubModel = subModelIdByVariableId.get(resolveVariableId(e.source, model));
        const targetSubModel = subModelIdByVariableId.get(resolveVariableId(e.target, model));
        const crossesLane = edgeCrossesLane(sourceSubModel, targetSubModel);
        const bundlePoint = bundlePointByEdgeId.get(e.id) || null;
        // A picked loop only fades the links outside it. A hovered loop's
        // links take loopHighlight (stroke and arrowhead), a hue of their
        // own, so they stand out without fading anything.
        const hovered = !!hovLoop && edgeInHoveredLoop(e);
        const loopStyle = {
          ...(pickedLoopNodes && !edgeInPickedLoop(e) ? { opacity: 0.15 } : {}),
          ...(hovered ? { stroke: d.loopHighlight, ...(e.type === 'causalLink' ? { strokeWidth: 3.5 } : {}), strokeOpacity: 1, opacity: 1 } : {}),
        };
        const inReplayLoop = e.type === 'causalLink' && !hovered && !!edgeInReplayLoop && edgeInReplayLoop(e);
        if (inReplayLoop) {
          loopStyle.stroke = replayLoopColor; loopStyle.strokeWidth = 2.5; loopStyle.strokeOpacity = 1;
        }
        const styled = { ...e, selected: selectedType === 'causalLink' && selectedId === e.id,
          ...(Object.keys(loopStyle).length ? { style: { ...e.style, ...loopStyle } } : {}),
          ...(hovered ? { markerEnd: { ...(e.markerEnd || PIPE_DEFAULT_MARKER_END), color: d.loopHighlight } } : {}) };
        return e.type === 'causalLink'
          ? { ...styled, data: { ...e.data, hidePolarity: !!pickedLoopNodes && !edgeInPickedLoop(e), onTogglePolarity: stable('togglePolarity', togglePolarity), onOpenEditor: readOnly ? null : stable('openEdgeEditor', openEdgeEditor), crossesLane, bundlePoint,
            ...(inReplayLoop ? { loopPulseSpeed: replayLoopSpeed, loopPulseColor: replayLoopColor, loopPulsePlaying: replayPlaying } : {}) } }
          : withFlowMotion(styled);
      }),
    ...(dropPhantom ? [dropPhantom.edge] : []),
    // 2G2: cloud<->flow pipe edges — same synthetic, never-persisted
    // overlay as cloudOverlay.nodes above.
    // Clouds are external sources/sinks, never members of a closed loop.
    // These synthetic pipes bypass the main edge styling above.
    ...visibleCloudEdges.map(e => withFlowMotion(pickedLoopNodes
      ? { ...e, style: { ...e.style, opacity: 0.15 } }
      : e)),
  ]);

  const causalLinkCount = edges.filter(e => e.type === 'causalLink').length;
  // Flat list of every individual causal link (not loops -- a discovered
  // cycle among links), for the Model tab's "Links" list: tapping a
  // specific link's curve on a crowded canvas (many overlapping/crossing
  // causal links, common once a model has more than a handful of cross-
  // referencing equations) is unreliable on a phone even with the edge's
  // own widened hit-target (CausalLinkEdge.jsx) -- a scrollable list with a
  // direct delete button sidesteps needing to hit the right curve at all.
  // Derived straight from model.causalLinks (not the rendered/filtered
  // edges above), so every link is manageable here regardless of the
  // current view's visibility filters.
  // fromKind/toKind (Step 4): resolved via getNodeType, same helper
  // onNodeClick/duplicateSubModel/etc. already use — lets LinksSection's
  // row clicks call select(id, kind) without LinksSection itself needing
  // to know how a variable's kind is looked up. Not in this memo's own
  // dependency array (getNodeType is a plain closure over `model`, not a
  // useCallback) — an endpoint's kind changing independent of
  // model.causalLinks itself changing would need the same id to be
  // deleted from one variable collection and recreated in another, which
  // doesn't happen in practice.
  const causalLinksList = useMemo(() => {
    const backedIds = new Set((model.backingLinks || []).filter(bl => bl.targetType === 'causal_link').map(bl => bl.targetId));
    const variableNames = new Map([...allVariables, ...(model.tableFunctions || [])].map(v => [v.id, v.name]));
    return (model.causalLinks || []).map(l => ({
      id: l.id, polarity: l.polarity || '+', unbacked: !backedIds.has(l.id),
      fromId: l.fromId, toId: l.toId,
      fromName: variableNames.get(l.fromId) || 'Missing variable',
      toName: variableNames.get(l.toId) || 'Missing variable',
      fromKind: getNodeType(l.fromId), toKind: getNodeType(l.toId),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.causalLinks, model.backingLinks, allVariables, model.tableFunctions]);
  // Built once per evidence change and shared by every node, not rebuilt per
  // node per render (hundreds of nodes × dozens of records on a large model).
  const evidenceById = useMemo(() => Object.fromEntries((model.evidence || []).map(e => [e.id, e])), [model.evidence]);
  // Node callbacks go through stable() so an unchanged node keeps the same
  // object and React Flow skips re-rendering it (see stableRenderItems.js).
  const styledNodes = useStableItems([
    ...fittedNodes
      .filter(n => visibleNodeIds.has(n.id))
      .map(n => {
      // A ghost node's replay/scrub data and rename must resolve through
      // its underlying variableId — the simulation's timeSeries and the
      // model's name/equation are both keyed by the real variable id, never
      // by the ghost's own React Flow node id.
      const realId = resolveVariableId(n.id, model);
      return {
        ...n,
        data: n.type === 'annotation'
          ? { ...n.data, onTextChange: stable(`annText:${n.id}`, text => updateAnnotation(n.id, { text })), onColorChange: stable(`annColor:${n.id}`, color => updateAnnotation(n.id, { color })) }
          : n.type === 'subModel'
            ? {
                ...n.data,
                // A view action, not a model edit — stays live even in
                // readOnly mode (Run/Flow-replay), unlike every other
                // interactive callback threaded onto a node below. See
                // ADR-024's Run View Mechanics.
                onToggleCollapsed: stable(`smToggle:${n.id}`, () => toggleSubModelCollapsed(n.data.id)),
                onOpenMenu: stable(`smMenu:${n.id}`, event => onNodeContextMenu(event, n)),
                menuOpen: nodeMenu?.nodeId === n.id,
                onRename: readOnly ? null : stable(`smRename:${n.id}`, name => renameSubModel(n.data.id, name)),
                onGroupDragStart: readOnly ? null : stable(`smDragStart:${n.id}`, () => startGroupDrag(n.id)),
                onGroupDrag: readOnly ? null : stable(`smDrag:${n.id}`, (dx, dy) => moveGroupDrag(dx, dy)),
                onGroupDragEnd: readOnly ? null : stable(`smDragEnd:${n.id}`, () => endGroupDrag()),
                startEditing: n.id === renameTriggerId, onEditingStarted: stable('editingStarted', () => setRenameTriggerId(null)),
                // Headline sparkline (ADR-024) — reuses the exact same
                // scrubValues/scrubHistory every other node's value badge
                // already reads below; empty in Design view (no
                // simulationResult), so the collapsed box naturally falls
                // back to name + member count with no extra branching.
                headlineScrubValue: n.data.headlineVariableId ? scrubValues[n.data.headlineVariableId] : undefined,
                headlineScrubHistory: n.data.headlineVariableId ? (scrubHistory[n.data.headlineVariableId] || NO_HISTORY) : NO_HISTORY,
                headlineVariableName: n.data.headlineVariableId ? nameOf(n.data.headlineVariableId) : null,
              }
            : {
              ...n.data, onRename: stable(`rename:${n.id}:${realId}:${n.type}`, name => renameNode(realId, n.type, name)),
              startEditing: n.id === renameTriggerId, onEditingStarted: stable('editingStarted', () => setRenameTriggerId(null)),
              pulse: n.id === pulseNodeId,
              scrubValue: scrubValues[realId],
              // Subscripted outputs: the live min–max range across elements
              // (each element's value in its tooltip), same as the Variable
              // Explorer — one number can't stand for every region.
              scrubRange: scrubValues[realId] === undefined && scrubElementValues[realId] ? elementRangeValue(scrubElementValues[realId]) : null,
              scrubTrend: stockTrends[realId] || null,
              scrubHistory: scrubHistory[realId] || NO_HISTORY, scrubMin: globalRange[realId]?.min, scrubMax: globalRange[realId]?.max, readOnly,
              referenceMode: (model.referenceModes || []).find(rm => rm.variableId === realId) || null,
              onSelectReferenceMode: stable('selectReferenceMode', rmId => { select(rmId, 'referenceMode'); }),
              evidenceById,
              hiddenDeps: hiddenDepsByNodeId.get(n.id) || null,
              onFocusHiddenDeps: stable(`focusDeps:${n.id}`, () => setFocusNodeId(n.id)),
              hiddenNeighbours: hiddenNeighboursByNodeId.get(n.id) || null,
              onShowHiddenNeighbours: stable(`showHidden:${n.id}`, () => setElementsHidden((hiddenNeighboursByNodeId.get(n.id) || []).map(h => h.id), false)),
              // Keyed by this node's own id (not realId) -- a ghost pins
              // independently of its primary (see onNodeDragStop). A docked
              // satellite chip is never pinnable (the context menu omits
              // Pin/Unpin for it too — applySatelliteDocking overrides its
              // position every render regardless), so it never shows this
              // badge even if a stale pinnedIds entry somehow lingered.
              isPinned: !n.data?.docked && isPinned(model, n.id, pinsKeyFor(n.type, structureView)),
            },
        style: {
          // Sub-model containers carry their computed {width,height} in
          // n.style (buildSubModelContainers) — every other node type sizes
          // itself from its own component's inline CSS instead, so this
          // spread was previously a no-op for them and is only load-bearing
          // here.
          ...n.style,
          ...(focusNodeId && !focusNeighbors?.has(n.id) ? { opacity: 0.08, pointerEvents: 'none' } : {}),
          ...(!inPickedLoop(n.id) ? { opacity: 0.15 } : {}),
          // A hovered loop's variables glow in the same colour as its links,
          // at full strength even outside a picked loop. drop-shadow follows
          // the node's shape (circle, box, valve), unlike a box-shadow on
          // React Flow's square wrapper.
          ...(ghostMarked.has(n.id) ? { filter: `drop-shadow(0 0 2px ${d.accent}) drop-shadow(0 0 5px ${d.accent})` } : {}),
          // Replay: the loop in charge glows in its R/B colour, so it reads
          // even with causal links switched off.
          ...(replayLoopNodeSet?.has(realId) && VARIABLE_LIST_KEY[n.type] !== undefined
            ? { filter: `drop-shadow(0 0 3px ${replayLoopColor}) drop-shadow(0 0 6px ${replayLoopColor})` } : {}),
          ...(hilited.has(realId) && VARIABLE_LIST_KEY[n.type] !== undefined
            ? { opacity: 1, filter: `drop-shadow(0 0 3px ${d.loopHighlight}) drop-shadow(0 0 6px ${d.loopHighlight})` } : {}),
          // "Add causal link…" in progress — a ring on every other node
          // marks them as valid click targets; the armed source itself gets
          // a dimmer, non-interactive look instead so it reads as "already
          // picked" rather than another target.
          ...(linkingFromId && n.id !== linkingFromId ? { boxShadow: `0 0 0 3px ${d.accent}66`, borderRadius: '8px', cursor: 'pointer' } : {}),
          ...(linkingFromId && n.id === linkingFromId ? { boxShadow: `0 0 0 4px ${d.accent}`, borderRadius: '8px' } : {}),
        },
      };
    }),
    ...(dropPhantom ? [dropPhantom.node] : []),
    // 2G2: clouds render alongside every other node but bypass the
    // per-type DATA decoration above — they carry no model-variable data
    // to decorate (no onRename, no scrubValue, nothing) — though they
    // still need the same focus-mode opacity STYLE every other node type
    // gets (a cloud's own id is never itself a focusNeighbors member,
    // since clouds aren't part of ghostAwareEdges, but its owning flow's
    // real id is, and IS in focusNeighbors whenever that flow is the
    // focused node or a direct neighbor -- see visibleCloudNodes' own
    // comment above for why the dimming moved here instead of a bypass).
    ...visibleCloudNodes.map(n => ({
      ...n,
      style: {
        ...n.style,
        ...(focusNodeId && !focusNeighbors?.has(n.data.flowId) ? { opacity: 0.08, pointerEvents: 'none' } : {}),
        ...(pickedLoopNodes ? { opacity: 0.15 } : {}),
      },
    })),
    // 2G4: R/B loop-label chips, same bypass-per-type-DATA-decoration
    // treatment as clouds above (a loop spans multiple variables, so
    // onRename/scrubValue/etc. don't apply to it) — but same focus-mode
    // opacity STYLE, dimmed unless the loop touches the focus
    // neighborhood (any one of its member node ids is the focused node or
    // a direct neighbor), via loopNodeIdsByStableId above.
    ...loopLabelOverlayNodes.map(n => {
      const touchesFocus = (loopNodeIdsByStableId.get(n.data.stableId) || []).some(id => focusNeighbors?.has(id));
      return {
        ...n,
        style: {
          ...n.style,
          ...(focusNodeId && !touchesFocus ? { opacity: 0.08, pointerEvents: 'none' } : {}),
        },
      };
    }),
  ]);

  // Pending-center companion effect (pendingFocusCenterRef / focusCenterTick
  // declared up at focusOnCanvas; deliberately placed here, AFTER
  // styledNodes, because it keys off styledNodes and deps are evaluated
  // during render).
  //
  // `nodes`/rfInstance: the original triggers (graph rebuild, init);
  // focusCenterTick: a focus request on a steady-state canvas, which
  // changes neither; styledNodes: visibility/rendering caught even when
  // nothing else moved. Guarding on styledNodes — exactly what React Flow's
  // store receives — means an individually hidden element (focus must not
  // unhide it), a collapsed sub-model's member, or a kind unticked from the
  // View menu keeps the request pending instead of letting fitView target
  // an id the store can't find: empty bounds would zoom/pan the viewport to
  // the origin instead of to the element (and later renders retry via the
  // pending ref, so showing it again does bring it into view).
  //
  // Perf: the body is O(1) whenever no focus is pending (the ref check
  // returns first), and although styledNodes' per-render identity re-runs
  // this every render, the node objects themselves stay identical
  // (useStableItems), so no canvas node re-renders because of this.
  useEffect(() => {
    const id = pendingFocusCenterRef.current;
    if (!id || !rfInstance) return;
    // Frame the drawn instances when ghost routing substitutes an endpoint.
    const edge = Array.isArray(id) ? edgesWithH.find(edge => edge.id === selectedId) : null;
    const ids = edge ? [...new Set([edge.source, edge.target])] : Array.isArray(id) ? id : [id];
    if (!ids.length || !ids.every(id => styledNodes.some(n => n.id === id))) return; // not rendered this frame
    pendingFocusCenterRef.current = null;
    rfInstance.fitView({ padding: 0.25, nodes: ids.map(id => ({ id })), duration: 300 });
  }, [nodes, rfInstance, focusCenterTick, styledNodes, edgesWithH, selectedId]);

  // 12px explorer offset + its current width (44px collapsed / explorerWidth
  // px expanded) + 12px gap — keeps the node palette hugging VariableExplorer's
  // edge either way, and tracks the drag-resized width live instead of
  // assuming it's always the 220px default.
  const paletteLeft = explorerCollapsed ? '68px' : `${explorerWidth + 24}px`;
  // Replay time badge sits on the left but always to the right of VariableExplorer
  // so it never covers the explorer button or expanded panel (mobile or desktop).
  const badgeLeft = explorerCollapsed
    ? '68px'
    : isMobile
      ? 'calc(min(220px, 78vw) + 24px)'
      : `${explorerWidth + 24}px`;

  const fixedConflicts = useMemo(() => {
    const pinnedIds = new Set(model.graph?.[structureView ? STRUCTURE_PINS_KEY : PINS_KEY] || []);
    if (!pinnedIds.size) return [];
    const rendered = new Map(nodes.map(n => [n.id, n.position]));
    const measuredSizeByNodeId = new Map(nodes.filter(n => n.measured).map(n => [n.id, n.measured]));
    const layoutNodes = modelLayoutNodes(model, { existingPositions: Object.fromEntries(rendered), measuredSizeByNodeId, satelliteByConstantId });
    const names = new Map(nodes.map(n => [n.id, `${n.data?.name || 'Unnamed variable'}${isGhostNodeId(n.id) ? ' (ghost)' : ''}`]));
    return pinnedConflicts(layoutNodes, pinnedIds).map(([a, b]) => [names.get(a) || 'Unnamed variable', names.get(b) || 'Unnamed variable']);
  }, [model, nodes, structureView, satelliteByConstantId]);

  const subModelConflicts = useMemo(() => containerConflicts(containerRects(fittedNodes))
    .map(([a, b]) => [a.name || 'Unnamed sub-model', b.name || 'Unnamed sub-model']), [fittedNodes]);

  // Layout-quality hint (Design, Full diagram only): assessed on the same
  // stored positions and visible/node rules the canvas draws, so hidden
  // elements, hidden or collapsed sub-models and unpositioned variables are
  // ignored. Never writes: "Preview tidy" goes through handleSDAwareLayout's
  // own preview path.
  const layoutQuality = useMemo(() => {
    if (readOnly || structureView) return null;
    const hidden = new Set(hiddenElementIds);
    const collapsed = new Set((displayModel.subModels || [])
      .filter(sm => !flattenSubModels && displayModel.graph?.subModelLayout?.[sm.id]?.collapsed)
      .map(sm => sm.id));
    for (const listKey of ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']) {
      for (const variable of model[listKey] || []) {
        const sm = variable.subModelId ?? variable.sectorId ?? null;
        if (hiddenSubModelIds.has(sm) || (sm && collapsed.has(sm))) hidden.add(variable.id);
      }
    }
    const chips = new Map();
    for (const host of satelliteByConstantId.values()) chips.set(host, (chips.get(host) || 0) + 1);
    return assessLayoutQuality(displayModel, {
      hiddenIds: hidden,
      visibleKinds: effectiveVisibleTypes,
      pinnedIds: model.graph?.[PINS_KEY] || [],
      satelliteByConstantId,
      chipCountByConsumerId: chips,
    });
  }, [readOnly, structureView, displayModel, model, hiddenElementIds, hiddenSubModelIds, flattenSubModels, effectiveVisibleTypes, satelliteByConstantId]);

  function closeMobileInspector() {
    setMobileInspectorOpen(false);
    deselect();
    requestAnimationFrame(() => mobileInspectorTrigger.current?.focus());
  }
  const inspectorContent = (
    <RightPanel
      scope={rightPanelScope} onScopeChange={scope => { setRightPanelScope(scope); if (isMobile) setMobileInspectorOpen(true); }}
      isMobile={isMobile}
      onCollapse={isMobile ? closeMobileInspector : () => setInspectorOpen(false)}
      model={model} onChange={onChange}
      showCausalLinks={effectiveShowCausalLinks}
      allLoops={structuralLoops} causalLinks={causalLinksList}
      variables={allVariables}
      onHoverLoop={(_id, loop) => setHoveredLoop(loop ? { model, loop } : null)}
      onSelectLoop={(stableId, loop) => { if (loop) setExploredLoop({ model, loop }); select(stableId, 'feedbackLoop'); }}
      selectedLoop={selectedType === 'feedbackLoop' ? allLoops.find(loop => loop.stableId === selectedId) : null}
      selectedLoopId={selectedType === 'feedbackLoop' ? selectedId : null}
      onFocusLoop={readOnly ? null : openLoopFocus}
      nameOf={nameOf}
      onDeleteLink={deleteCausalLink}
      focusHealth={focusHealth}
      focusProvenance={focusProvenance}
      selectedId={selectedId} selectedType={selectedType}
      onClose={isMobile ? closeMobileInspector : selectedId ? deselect : null}
      onDuplicate={(id, kind) => duplicateNode(id, kind)}
      onDelete={(id) => { onNodesDelete([{ id }]); deselect(); }}
      onSwitchToForms={onSwitchToForms}
      onExplore={openFocus}
      onShowInExplorer={revealInExplorer}
      onAddGhost={!readOnly ? addGhostHere : undefined}
      hiddenIds={hiddenElementIds}
      onToggleHidden={!readOnly ? toggleElementHidden : undefined}
      onReveal={focusOnCanvas}
      onSelect={selectAndNotify}
      onAskAboutModel={onAskAboutModel}
      validation={validation}
      fixedConflicts={fixedConflicts}
      subModelConflicts={subModelConflicts}
      onRequestRename={() => setRenameTriggerId(selectedId)}
      onOpenMenu={(x, y) => setNodeMenu({ x, y, nodeId: selectedId, nodeType: selectedType, fromInspector: true })}
      focusField={focusInspectorField} onClearFocusField={() => setFocusInspectorField(null)}
    />
  );

  return (
    <LoopRankingContext.Provider value={loopRankingValue}><LoopCodesContext.Provider value={loopCodes}>
    {/* minHeight: a host that sizes the canvas itself (Run → Dominance's
         resizable diagram) passes 0, or this floor overflows its slot and
         covers the host's own resize handle. */}
     <div style={{ display: 'flex', height: '100%', minHeight, background: d.bg }}>

      {/* ── Canvas (with floating palette + loops panel) ──────────────────── */}
      <div ref={wrapperRef} data-testid="design-canvas" aria-busy={measuringFold || undefined} style={{ flex: 1, position: 'relative', pointerEvents: measuringFold ? 'none' : undefined }}>
        {/* Keep the authoring Flow mounted, including its viewport and Focus. */}
        <div style={{ height: '100%', visibility: dependencyTargetId ? 'hidden' : undefined }} aria-hidden={dependencyTargetId ? true : undefined}>

        {/* Variable Explorer — full authoring panel in Design, a read-only
            auxiliaries/constants list (restricted SECTIONS, no add/layout
            affordances, see VariableExplorer's readOnly prop) in Flow/Replay.
            filterIds narrows it to just the focused node's hidden inputs
            while a focus is active (see focusedHiddenDepIds above). */}
        <VariableExplorer
          model={model}
          // What's actually drawn right now (Stocks & flows forces it to the
          // backbone) — the explorer only uses it to dim off-canvas rows.
          visibleTypes={effectiveVisibleTypes}
          onSelect={readOnly ? focusExplorerOnCanvas : (id, kind) => select(id, kind)}
          onAdd={readOnly ? null : addNode}
          scrubValues={scrubValues}
          scrubElementValues={scrubElementValues}
          onClearFocus={focusNodeId ? () => setFocusNodeId(null) : null}
          hasAutoLayout={!readOnly && nodes.length > 1}
          hasFocus={!!focusNodeId}
          collapsed={explorerCollapsed} onCollapsedChange={setExplorerCollapsed}
          width={explorerWidth}
          onResizeStart={isMobile ? null : onExplorerResizeStart}
          onResizeKeyDown={isMobile ? null : (e => {
            if (e.key === 'ArrowRight') { e.preventDefault(); adjustExplorerWidth(20); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); adjustExplorerWidth(-20); }
          })}
          isMobile={isMobile}
          readOnly={readOnly}
          filterIds={focusedHiddenDepIds}
          selectedId={selectedId}
          selectedType={selectedType}
          onFocusOnCanvas={focusExplorerOnCanvas}
          focusableKinds={structureView ? STRUCTURE_VIEW_KINDS : null}
          hiddenIds={hiddenElementIds}
          onToggleHidden={toggleElementHidden}
          onExplore={readOnly ? null : openFocus}
          revealRequest={explorerReveal}
        />

        {/* Floating node-add palette — hidden in read-only mode / on phones
            (VariableExplorer's own per-section "+" buttons cover mobile).
            Always visible (no collapse step) and tracks VariableExplorer's
            edge via paletteLeft — see lens's NodePalette for the pattern. */}
        {!readOnly && !isMobile && (
          <NodePalette
            items={items} left={paletteLeft} onAdd={addNode}
            guidedOpen={guidedOpen} onOpenGuided={() => setGuidedOpen(true)} onCloseGuided={() => setGuidedOpen(false)}
          />
        )}

        {/* Replay time badge — only in Flow/Replay readOnly mode, positioned
            on the left but always clearing the Variable Explorer. */}
        {replayTimeBadge && (
          <div
            style={{
              position: 'absolute', top: '12px', left: badgeLeft, zIndex: 20,
              background: d.surfaceAlt, border: `1px solid ${d.accent}44`,
              borderRadius: t.radius.md, padding: '6px 4px',
              // Fixed width AND a single non-wrapping line: without both, a
              // digit count that changes as t scrubs (or a date suffix
              // that only sometimes fits) occasionally wraps onto a second
              // line, growing/shrinking the pill's height every few frames
              // -- distracting during playback. Overflow just clips with an
              // ellipsis rather than resizing the box.
              width: '110px', textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              fontSize: '15px', fontWeight: 'bold', color: d.accent,
              fontFamily: t.fontMono, fontVariantNumeric: 'tabular-nums', boxShadow: t.shadow.sm, pointerEvents: 'none',
            }}
          >{replayTimeBadge}</div>
        )}
        {/* Replay: which loop is in charge right now, under the time badge.
            Coloured by loop type (the same R/B colours as polarity), wraps
            to two lines on a phone rather than covering the canvas. */}
        {replayTimeBadge && replayLoop?.caption && (
          <div
            data-testid="replay-loop-caption"
            style={{
              position: 'absolute', top: '56px', left: badgeLeft, zIndex: 20,
              maxWidth: `min(320px, calc(100% - ${badgeLeft} - 72px))`,
              background: d.surfaceAlt, border: `1px solid ${replayLoopColor}66`, borderLeft: `4px solid ${replayLoopColor}`,
              borderRadius: t.radius.md, padding: '5px 8px', boxShadow: t.shadow.sm, pointerEvents: 'none',
              fontSize: '12px', lineHeight: 1.3, color: d.text,
            }}
          >
            <div style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              <span style={{ fontWeight: 700, color: replayLoopColor }}>{replayLoop.caption.lead}</span>{' '}{replayLoop.caption.name}
            </div>
          </div>
        )}

        {/* "Add causal link…" in-progress banner — top-center so it doesn't
            collide with the Variable Explorer (left) or the analysis/loops
            overlay stack (right). Matches the ringed nodes in styledNodes
            above; the Cancel button and Escape both back out the same way. */}
        {(linkingFromId || linkMode) && !readOnly && (
          <div
            role="status"
            style={{
              // On phones the toolbar (with the Link button) sits top-right,
              // so the prompt goes just under it rather than over it.
              position: 'absolute', top: isMobile ? '64px' : '12px', left: '50%', transform: 'translateX(-50%)', zIndex: 20,
              display: 'flex', alignItems: 'center', gap: t.space.sm, maxWidth: 'calc(100% - 24px)',
              background: d.surfaceAlt, border: `1px solid ${d.accent}`,
              borderRadius: t.radius.md, padding: '6px 8px 6px 14px',
              fontSize: t.fontSize.sm, color: d.text, boxShadow: t.shadow.sm,
            }}
          >
            <span>{linkingFromId
              ? `Now tap what ${linkSourceName} affects. Tap ${linkSourceName} again to cancel.`
              : 'Link mode: tap a variable to start a link.'}</span>
            <button
              onClick={() => { if (linkingFromId) setLinkingFromId(null); else setLinkMode(false); }}
              style={{ minHeight: 44, padding: '4px 10px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, cursor: 'pointer', fontSize: t.fontSize.xs, flexShrink: 0 }}
            >{linkingFromId ? 'Cancel' : 'Done'}</button>
          </div>
        )}

        {/* Guided variable creation — the "+ Add" button in NodePalette opens
            this; the guided questions resolve to a variable kind, then route
            through addNode (auto-place + select) like a palette click would. */}
        {guidedOpen && !readOnly && (
          <GuidedAddFlow onAdd={addNode} onClose={() => setGuidedOpen(false)} />
        )}

        {/* Top-right floating overlay stack — the canvas toolbar. Design
            mode's Links/Loops/Patterns live in RightPanel's Model tab
            (ModelTab.jsx); the readOnly Run diagram no longer shows them
            at all (user request, 2026-10-15) — loops still read on canvas
            through the View menu's Loop labels. */}
        <div
          data-testid="canvas-toolbar-container"
          style={{
            position: 'absolute', top: '12px', right: '12px', zIndex: 10,
            // On a phone the toolbar's buttons wrap into a row as wide as the
            // whole canvas; anchored only at `right`, that row sat on top of
            // the Variable Explorer's collapsed ">>" button (left: 12px, 44px
            // wide) and swallowed every tap on it. Stopping the container at
            // paletteLeft keeps it to the right of that button (the expanded
            // explorer is lifted above it instead — see VariableExplorer).
            ...(isMobile ? { left: '68px' } : null),
            display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: t.space.sm,
            maxHeight: 'calc(100% - 24px)',
          }}
        >
          {/* Canvas toolbar — two menus with a clear split: View (what the
              canvas shows; display-only, never edits the model) and Layout
              (actions that move nodes; undoable). View replaced the old
              Design/S+F switcher, Sub-models dropdown, Causal links / Loop
              labels toggles and the Variable Explorer's per-kind icons —
              see ViewMenu.jsx. Both Design and the readOnly Run diagram get
              the same View menu, each with its own remembered settings
              (viewPrefsKey); Layout is Design-only, and in the Stocks &
              flows diagram offers only that diagram's own tidy, since it
              has a separate layout. */}
          <CanvasToolbar compact={isMobile}>
            {isMobile && !readOnly && !selectedId && <button ref={mobileInspectorTrigger} type="button"
              aria-label="Open model inspector" title="Model inspector" aria-expanded={mobileInspectorOpen}
              onClick={() => { setRightPanelScope('model'); setMobileInspectorOpen(true); }}
              style={{ width: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                background: d.surfaceAlt, color: d.text, border: `1px solid ${d.border}`, borderRadius: t.radius.md, cursor: 'pointer' }}>
              <IconInfo size={18} />
            </button>}
            {!readOnly && <button type="button" aria-pressed={linkMode}
              aria-label="Link variables" title="Link variables: tap one variable, then another"
              onClick={() => { setLinkMode(m => !m); setLinkingFromId(null); }}
              style={{ minWidth: 44, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexShrink: 0, padding: '0 10px',
                background: linkMode ? d.accent : d.surfaceAlt, color: linkMode ? d.surface : d.text, border: `1px solid ${linkMode ? d.accent : d.border}`, borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.sm }}>
              <IconLink size={18} />{!isMobile && <span>Link</span>}
            </button>}
            {hiddenSubModelIds.size > 0 && (
              <div role="status" aria-label="Sub-model filter" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px', borderRadius: t.radius.md, background: d.surfaceAlt, color: d.text, border: `1px solid ${d.border}`, fontSize: t.fontSize.sm }}>
                <span>{hiddenSubModelIds.has(null) && sectors.filter(sm => !hiddenSubModelIds.has(sm.id)).length === 1
                  ? `Showing only: ${sectors.find(sm => !hiddenSubModelIds.has(sm.id)).name}`
                  : 'Sub-model filter active'}</span>
                <button type="button" onClick={() => applyViewPreset('everything')} style={{ minHeight: 44, background: 'none', border: 'none', color: d.accent, cursor: 'pointer' }}>Show all</button>
              </div>
            )}
            {!readOnly && (loopPicked || focusNodeId) && (() => {
              const what = loopPicked
                ? `Showing loop ${loopNameWithCode(pickedLoop?.name, loopCodeOf(pickedLoop) || pickedLoop?.label) || ''}`.trim()
                : 'Showing a variable and its neighbours';
              return <div role="status" aria-label="Highlight filter" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px', borderRadius: t.radius.md, background: d.surfaceAlt, color: d.text, border: `1px solid ${d.border}`, fontSize: t.fontSize.sm }}>
                <span>{what}</span>
                {loopPicked && <button type="button" aria-label="Open in Explore" title="Open this loop on its own in Explore"
                  onClick={() => openLoopFocus(selectedId)}
                  style={{ minHeight: 44, background: 'none', border: 'none', color: d.accent, cursor: 'pointer' }}>Open in Explore</button>}
                <button type="button" onClick={() => { setFocusNodeId(null); if (loopPicked) deselect(); }}
                  style={{ minHeight: 44, background: 'none', border: 'none', color: d.accent, cursor: 'pointer' }}>Show all</button>
              </div>;
            })()}
            {!readOnly && selectedId && VARIABLE_LIST_KEY[selectedType] && (() => {
              const exploreLabel = 'Explore connections';
              return <button type="button" style={{ padding: t.space.sm, background: d.surfaceAlt, color: d.text,
                border: `1px solid ${d.border}`, borderRadius: t.radius.md, cursor: 'pointer',
                ...(isMobile ? { width: 44, minHeight: 44, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' } : null) }}
                aria-label={exploreLabel} title={exploreLabel} onClick={() => openFocus(selectedId)}>
                {isMobile ? <IconTarget size={18} /> : exploreLabel}</button>;
            })()}
            <ViewMenu
              compact={isMobile}
              structureView={structureView}
              onSelectFull={handleSelectFullView}
              onSelectStocksFlows={handleSwitchToAmountsFlowsView}
              visibleTypes={visibleTypes}
              onToggleType={toggleType}
              showOverlays={causalLinkCount > 0 || allLoops.length > 0}
              showCausalLinks={effectiveShowCausalLinks}
              onToggleCausalLinks={handleToggleCausalLinks}
              causalLinkCount={causalLinkCount}
              hasLoops={allLoops.length > 0}
              loopEdgesOnly={loopEdgesOnly}
              onToggleLoopEdgesOnly={setLoopEdgesOnly}
              showLoopLabels={effectiveShowLoopLabels}
              onToggleLoopLabels={handleToggleLoopLabels}
              loopLabelMode={loopLabelMode}
              onChangeLoopLabelMode={setLoopLabelMode}
              loopLabelTopN={loopLabelTopN}
              onChangeLoopLabelTopN={n => setLoopLabelTopN(normalizeLoopLabelTopN(n))}
              loopLabelNote={effectiveShowLoopLabels ? loopLabelNote : null}
              sectors={sectors}
              hiddenSubModelIds={hiddenSubModelIds}
              onToggleSubModelHidden={toggleSubModelHidden}
              flattenSubModels={flattenSubModels}
              onToggleFlattenSubModels={setFlattenSubModels}
              collapsedSubModelIds={collapsedSubModelIdsForMenu}
              onToggleSubModelCollapsed={toggleSubModelCollapsed}
              onCollapseAllSubModels={() => setAllSubModelsCollapsed(true)}
              onExpandAllSubModels={() => setAllSubModelsCollapsed(false)}
              hasSubModelFoldOverride={hasSubModelFoldOverride}
              onResetSubModelFolds={readOnly ? resetSubModelFolds : null}
              onManageSubModels={!readOnly && onNavigateToTab ? () => onNavigateToTab('model', 'forms', 'sectors') : null}
              hiddenElementCount={hiddenElementCount}
              onShowHiddenElements={() => setHiddenElementIds(new Set())}
              onApplyViewPreset={applyViewPreset}
            />
            {!readOnly && nodes.length > 1 && (
              <LayoutMenu
                compact={isMobile}
                items={structureView
                  ? [{ label: 'Tidy stocks & flows', onClick: handleAutoLayoutAmountsFlows, title: 'Reset positions and pins for shown stocks and flows in this diagram only; hidden sub-models are preserved' }]
                  : [
                      ...(selectedType === 'subModel' && selectedId ? [{
                        label: `Tidy “${sectors.find(sm => `subModel:${sm.id}` === selectedId)?.name || 'sub-model'}”`,
                        onClick: () => handleSDAwareLayout({ onlySubModelId: selectedId.slice('subModel:'.length) }),
                        title: 'Re-arrange just this sub-model, where it sits, including anything in it you placed by hand (and unpin it)',
                      }] : []),
                      { label: hiddenSubModelIds.size > 0 ? 'Tidy unpinned (shown sub-models)' : 'Tidy unpinned', onClick: () => handleSDAwareLayout(), title: 'Re-arrange everything you have not dragged by hand. Hidden sub-models are not moved.' },
                      { label: 'Preview tidy unpinned…', onClick: () => handleSDAwareLayout({ preview: true }), title: 'Show where Tidy unpinned would move things, then apply or cancel' },
                      ...(selectedNodeIds.size > 1 ? [{ label: 'Tidy selection gently…', onClick: () => handleGentleTidy({ selectionOnly: true }), title: 'Separate overlapping or crammed nodes in the selection with the smallest moves; nothing else moves. Previewed first.' }] : []),
                      { label: 'Tidy gently…', onClick: () => handleGentleTidy(), title: 'Separate only overlapping or crammed nodes with the smallest moves; everything else stays where it is. Previewed first.' },
                      { label: 'Tidy stocks & flows', onClick: handleAutoLayoutAmountsFlows, title: 'Re-arrange only the stocks and flows' },
                      { label: 'Reset all (includes pinned…)', onClick: handleRelayoutAll, danger: true, title: 'Reset shown primary-variable positions and pins. Hidden sub-models and ghost pins are preserved.' },
                    ]}
              />
            )}
            {/* Save the model canvas as a PNG. The capture existed for the
                HTML report's Figure 1 but there was no way to get the
                diagram out on its own — which is the thing a consultant
                actually wants. Design-only: the Run diagram is the replay
                canvas and shows something different.
                wrapperRef scopes the capture to THIS canvas: the page can
                hold more than one React Flow canvas, and the old
                document-wide query grabbed whichever came first in the
                DOM rather than the one on screen. */}
            {!readOnly && <DownloadDiagramButton compact={isMobile} modelName={model?.name} canvasRoot={wrapperRef} />}
            {/* The document about the MODEL — every variable, with the
                evidence and assumptions behind it. It lives here, beside
                the diagram export, because that is the model's own
                picture of itself; the Run tab's document is about a run,
                and two buttons that both open a print window and both
                look like a report are how a reader ends up holding the
                wrong one. */}
            {!readOnly && <ModelDocumentationButton compact={isMobile} model={model} />}
            {!readOnly && <DocumentationPackButton compact={isMobile} model={model} />}
          </CanvasToolbar>
        </div>

        <ReactFlow
          nodes={styledNodes} edges={edgesWithH}
          nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onConnectEnd={onConnectEnd}
          onNodeClick={onNodeClick} onPaneClick={onPaneClick} onNodeDrag={onNodeDrag} onNodeDragStop={onNodeDragStop}
          onSelectionDrag={onSelectionDrag} onSelectionDragStop={onSelectionDragStop} onNodesDelete={onNodesDelete}
          onBeforeDelete={onBeforeDelete}
          onSelectionChange={onSelectionChange}
          onInit={onFlowInit}
          onPaneContextMenu={onPaneContextMenu} onNodeContextMenu={onNodeContextMenu}
          onReconnect={onReconnect} onDragOver={onDragOver} onDrop={onDrop}
          // Amounts+Flows view has its own persisted layout now (same as
          // Design view), so it's fully draggable in Design mode too --
          // onNodeDragStop already routes the drag to the right map (see
          // structurePositionMapKey). Only readOnly Flow/Replay stays
          // non-draggable: its canvas is look-only regardless of which
          // view it's rendering.
          nodesDraggable={!readOnly}
          // Cull off-screen nodes and edges from the DOM. Read-only only
          // (the Run/Results replay path, where a large model is panned
          // around constantly while the scrub ticks): during playback every
          // scrub tick rebuilds node `data` (value badges), and with a
          // 100+-node model most of those nodes are outside the viewport —
          // React Flow re-renders them all anyway with the flag off. Nodes
          // React Flow hasn't measured yet always render first
          // (getNodesInside's forceInitialRender), so nothing needs
          // measuring twice, and fitView/centering work off node positions,
          // not the DOM. Design keeps everything mounted: editing, drag and
          // selection there have long relied on node elements existing.
          onlyRenderVisibleElements={readOnly}
          // markerEnd puts an arrowhead on every edge that doesn't override
          // it — PipeFlowEdge.jsx forwards it onto the pipe's <BaseEdge>,
          // and CausalLinkEdge.jsx forwards it onto its own path, so both
          // edge kinds get one, alongside causal links' existing +/-
          // polarity badge (standard CLD notation shows both). Color
          // matches the pipe stroke's own fixed (non-theme-reactive) color
          // rather than a theme token, so the arrowhead never mismatches
          // the line it terminates. markerUnits: 'userSpaceOnUse' keeps the
          // arrowhead a fixed size regardless of the edge's own stroke
          // width (SVG's own default, 'strokeWidth', scales the marker
          // proportionally to it — harmless today since pipe stroke width
          // is now always fixed, but kept as a defensive, correct default).
          defaultEdgeOptions={{
            style: { stroke: PIPE_STROKE_COLOR, strokeWidth: 2 },
            markerEnd: PIPE_DEFAULT_MARKER_END,
          }}
          fitView fitViewOptions={{ padding: 0.2 }}
          // MIN_ZOOM is low enough for Fit view (which never goes below
          // minZoom) to show a large model whole. Labels can't be read that
          // far out, so below LOW_DETAIL_ZOOM onMove switches the canvas to
          // its overview look (see updateZoomDetail).
          minZoom={MIN_ZOOM}
          onMove={onViewportMove}
          style={{ background: d.bg }}
        >
          <Background color={d.border} gap={20} variant="dots" />
          <TidyPreviewOverlay preview={tidyPreview} />
          {/* Zoom controls are always useful (read-only Flow/Replay too). */}
          {/* bottom-right on phones (default bottom-left sits on top of
              auto-laid-out nodes on a narrow canvas) — MiniMap is already
              hidden on mobile so that corner is otherwise empty there. */}
          <Controls
            position={isMobile ? 'bottom-right' : 'bottom-left'}
            // showInteractive controls React Flow's own lock/unlock button,
            // which toggles nodesDraggable/nodesConnectable/elementsSelectable
            // in its OWN internal store, independent of the nodesDraggable={!
            // readOnly} prop above (that prop only syncs on change, not every
            // render). Left at its default (visible) in read-only Flow/Replay,
            // a viewer could click it and start dragging nodes or drawing new
            // causal links in a view that's supposed to be look-only.
            showInteractive={!readOnly}
            style={{ background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md }}
          />
          {!isMobile && !readOnly && (
            <MiniMap
              style={{ background: d.surface, border: `1px solid ${d.border}` }}
              // Sub-model containers are big regions behind their members: a
              // solid fill hid the variables and, where containers overlap,
              // stacked into dark grey. Their own colour, faint, with an
              // outline keeps them readable as regions. Other helper nodes
              // (clouds, notes, loop labels) are drawn light, not dark.
              nodeColor={n => n.type === 'subModel'
                ? (n.data?.color || '#3498DB') + '22'
                : ({ stock: d.sdStock.border, flow: d.sdFlow.border, auxiliary: d.sdAux.border, constant: d.sdConstant.border, tableFunction: d.sdTable.border }[n.type] || d.border)}
              nodeStrokeColor={n => n.type === 'subModel' ? (n.data?.color || '#3498DB') : 'transparent'}
              nodeStrokeWidth={2}
            />
          )}
        </ReactFlow>
        {nodes.length === 0 && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', color: d.textMuted, fontSize: t.fontSize.sm, textAlign: 'center', padding: t.space.lg }}>
            {isMobile ? `Use the + buttons in Variables to add ${NODE_LABELS.stock.plural.toLowerCase()}, ${NODE_LABELS.flow.plural.toLowerCase()}, and other variables, or use Details` : `Click + to add your first ${NODE_LABELS.stock.singular}, or drag from the Variables panel — or use Details`}
          </div>
        )}

        {!readOnly && (
          <SelectionToolbar
            selectedNodes={selectedNodesLive} reactFlowInstance={rfInstance}
            sectors={sectors} onAssignSector={assignSelectedToSector}
            onDuplicate={duplicateSelectedNodes} onDelete={deleteSelectedNodes}
          />
        )}

        {!readOnly && (
          <AlignmentGuidesOverlay guides={alignmentGuides} reactFlowInstance={rfInstance} wrapperRef={wrapperRef} />
        )}

        {!readOnly && paneMenu && (
          <ContextMenu
            x={paneMenu.x} y={paneMenu.y} onClose={() => setPaneMenu(null)}
            items={[
              ...items.map(item => ({ label: item.label, onClick: () => addNode(item.kind, paneMenu.flowPos) })),
              'divider',
              { label: 'Fit view', onClick: () => rfInstance?.fitView({ padding: 0.2 }) },
              // In the Stocks & flows diagram the tidy must go through
              // handleStructureTidy — handleSDAwareLayout writes the FULL
              // map (graph.nodes), which this view reads only as a
              // fallback, so the right tidy either snapped back on the next
              // rebuild or leaked Full-diagram positions into view.
              { label: 'Re-layout', onClick: () => (structureView ? handleStructureTidy() : handleSDAwareLayout()) },
            ]}
          />
        )}

        {/* Connection dropped on empty canvas → offer to create the missing
            destination there. Inferred kind (per dropConnect.js) is listed
            first; the rest are one click away too. */}
        {!readOnly && pendingConnectDrop && (
          <ContextMenu
            x={pendingConnectDrop.x} y={pendingConnectDrop.y}
            onClose={() => setPendingConnectDrop(null)}
            items={dropConnectMenu(pendingConnectDrop.sourceKind).map(kind => ({
              label: `Add ${NODE_LABELS[kind]?.singular || kind}`,
              onClick: () => createNodeFromDrop(kind),
            }))}
          />
        )}

        {nodeMenu && (!readOnly || nodeMenu.nodeType === 'subModel') && (() => {
          const isGhost = isGhostNodeId(nodeMenu.nodeId);
          const variableId = resolveVariableId(nodeMenu.nodeId, model);
          const filterItems = nodeMenu.nodeType === 'subModel' ? [
            { label: 'Show only this sub-model', title: 'Filter the diagram to this sub-model', onClick: () => applyViewPreset('oneSubModel', nodeMenu.nodeId.slice('subModel:'.length)) },
            ...(hiddenSubModelIds.size > 0 ? [{ label: 'Show all', onClick: () => applyViewPreset('everything') }] : []),
          ] : [];
          if (readOnly) return <ContextMenu x={nodeMenu.x} y={nodeMenu.y} onClose={() => setNodeMenu(null)} items={filterItems} />;
          const items = [
            ...filterItems,
            ...(filterItems.length ? ['divider'] : []),
            ...(VARIABLE_LIST_KEY[nodeMenu.nodeType] || nodeMenu.nodeType === 'subModel'
              ? (nodeMenu.fromInspector ? [] : [{ label: 'Locate on canvas', onClick: () => focusOnCanvas(nodeMenu.nodeId, nodeMenu.nodeType) }])
              : []),
            ...(VARIABLE_LIST_KEY[nodeMenu.nodeType]
              ? [
                // The Inspector header already offers Explore, so its More
                // menu does not repeat it; the canvas menu still needs it.
                ...(nodeMenu.fromInspector ? [] : [{ label: 'Explore connections', onClick: () => openFocus(nodeMenu.nodeId) }]),
                { label: 'Highlight neighbours', onClick: () => setFocusNodeId(nodeMenu.nodeId) },
              ]
              : []),
            // Arms linkingFromId — the next node clicked completes the link
            // (onNodeClick above). The only other way to add a causal link
            // is an undiscoverable drag-from-node-edge gesture; this is the
            // discoverable, click-based, touch-friendly equivalent.
            { label: 'Add causal link…', onClick: () => setLinkingFromId(nodeMenu.nodeId) },
          ];
          // Hides the variable (with its ghosts) from this view, or every
          // selected variable when this node is part of a multi-selection.
          if (VARIABLE_LIST_KEY[nodeMenu.nodeType] !== undefined) {
            const inSelection = selectedNodeIds.size > 1 && selectedNodeIds.has(nodeMenu.nodeId);
            const ids = [...new Set((inSelection ? [...selectedNodeIds] : [nodeMenu.nodeId])
              .filter(id => VARIABLE_LIST_KEY[nodeTypeById.get(id)] !== undefined)
              .map(id => resolveVariableId(id, model)))];
            items.push({
              label: ids.length > 1 ? `Hide ${ids.length} from canvas` : 'Hide from canvas',
              onClick: () => setElementsHidden(ids, true),
            });
          }
          if (isGhost) {
            // "Add ghost" anchored at this ghost's own position — same
            // logic duplicateNode already special-cases for a ghost id.
            if (ghostableKind(model, variableId)) {
              items.push({ label: 'Add ghost', onClick: () => duplicateNode(nodeMenu.nodeId, nodeMenu.nodeType) });
            }
            const pinned = isPinned(model, nodeMenu.nodeId);
            items.push({ label: pinned ? 'Unpin' : 'Pin', onClick: () => onChange({
              ...model, graph: { ...(model.graph || {}), [PINS_KEY]: pinned ? unpinIds(model, [nodeMenu.nodeId]) : pinIds(model, [nodeMenu.nodeId]) },
            }) });
          } else {
            items.push({
              label: nodeMenu.nodeType === 'subModel' ? 'Duplicate sub-model' : 'Duplicate',
              onClick: () => duplicateNode(nodeMenu.nodeId, nodeMenu.nodeType),
            });
            // Per-submodel re-layout (Ticket 3, ADR-027) — recomputes only
            // this lane's own internal spine/auxiliary layout, anchored in
            // place; every other lane is untouched. subModel: prefix
            // stripped the same way every other subModel-id-from-nodeId
            // call site in this file already does (e.g. toggleSubModelCollapsed).
            if (nodeMenu.nodeType === 'subModel') {
              // Same map split as the pane menu's Re-layout: this view has
              // its own layout map, so this view's tidy writes (and reads)
              // it — see handleStructureTidy's onlySubModelId passthrough.
              items.push({ label: 'Tidy this sub-model', title: 'Reset positions and clear primary-variable pins in this sub-model only; ghost pins are preserved', onClick: () => (structureView ? handleStructureTidy({ onlySubModelId: nodeMenu.nodeId.slice('subModel:'.length) }) : handleSDAwareLayout({ onlySubModelId: nodeMenu.nodeId.slice('subModel:'.length) })) });
              // D1: pin (or unpin) every member at once. Members pin under
              // the same key they would individually, so a later tidy treats
              // them exactly like hand-pinned nodes.
              const memberIds = subModelVariableIds(model, nodeMenu.nodeId.slice('subModel:'.length), { structureView });
              if (memberIds.length > 0) {
                const memberKey = structureView ? STRUCTURE_PINS_KEY : PINS_KEY;
                const allPinned = memberIds.every(id => isPinned(model, id, memberKey));
                items.push({
                  label: allPinned ? 'Unpin all in this sub-model' : 'Pin all in this sub-model',
                  onClick: () => onChange({ ...model, graph: { ...(model.graph || {}), [memberKey]: allPinned ? unpinIds(model, memberIds, memberKey) : pinIds(model, memberIds, memberKey) } }),
                });
              }
            }
            // Creation eligibility is also enforced by addGhostEntry.
            const kindToGhost = ghostableKind(model, variableId);
            if (kindToGhost) {
              items.push({ label: 'Add ghost here', onClick: () => addGhostHere(variableId, nodeMenu.nodeType) });
            }
            // A docked satellite constant (ADR-026) has no independent
            // position to freeze — applySatelliteDocking overrides it every
            // render regardless of pin state — so Pin is omitted rather
            // than offered as a no-op. Once it's promoted back to a full
            // node (a second consumer, or the sole one deleted) it becomes
            // pinnable again like any other node. A sub-model container is
            // excluded the same way — it's never draggable/independently
            // positioned either (ADR-024).
            // D1: with several variables selected, the menu pins or unpins
            // the whole selection in one change (each under its own key).
            if (selectedNodeIds.size > 1 && selectedNodeIds.has(nodeMenu.nodeId)) {
              const picked = [...selectedNodeIds].filter(id => VARIABLE_LIST_KEY[nodeTypeById.get(id)] !== undefined);
              const pinSelection = unpin => {
                let graph = model.graph || {};
                for (const key of [PINS_KEY, STRUCTURE_PINS_KEY]) {
                  const ids = [...new Set(picked.filter(id => pinsKeyFor(nodeTypeById.get(id), structureView) === key))];
                  if (ids.length > 0) graph = { ...graph, [key]: unpin ? unpinIds({ graph }, ids, key) : pinIds({ graph }, ids, key) };
                }
                onChange({ ...model, graph });
              };
              if (picked.length > 0) {
                items.push({ label: `Pin ${picked.length} selected`, onClick: () => pinSelection(false) });
                items.push({ label: `Unpin ${picked.length} selected`, onClick: () => pinSelection(true) });
              }
            }
            const isDocked = !!fittedNodes.find(n => n.id === nodeMenu.nodeId)?.data?.docked;
            if (!isDocked && nodeMenu.nodeType !== 'subModel') {
              const pinsKey = pinsKeyFor(nodeMenu.nodeType, structureView);
              const pinned = isPinned(model, nodeMenu.nodeId, pinsKey);
              items.push({
                label: pinned ? 'Unpin' : 'Pin',
                onClick: () => onChange({ ...model, graph: { ...(model.graph || {}), [pinsKey]: pinned ? unpinIds(model, [nodeMenu.nodeId], pinsKey) : pinIds(model, [nodeMenu.nodeId], pinsKey) } }),
              });
            }
          }
          items.push('divider');
          items.push({
            label: isGhost ? 'Delete ghost' : nodeMenu.nodeType === 'subModel' ? 'Ungroup & delete sub-model' : 'Delete', danger: true,
            onClick: () => onNodesDelete([{ id: nodeMenu.nodeId }]),
          });
          return <ContextMenu x={nodeMenu.x} y={nodeMenu.y} onClose={() => setNodeMenu(null)} items={items} />;
        })()}

        {!readOnly && edgeMenu && (() => {
          const link = (model.causalLinks || []).find(l => l.id === edgeMenu.edgeId);
          if (!link) return null;
          // Ticket 4 (ADR-028): which physical instance of the SOURCE this
          // link currently resolves to, right now, the same nearest-instance
          // machinery ghostAwareEdges already uses to actually draw it —
          // reusing it here (rather than re-deriving) guarantees the popover
          // agrees with what's on screen.
          const { sourceNodeId, targetNodeId } = resolveNearestInstancePair(link.fromId, link.toId, ghostInstancesByVariableId);
          const resolvedViaGhost = isGhostNodeId(sourceNodeId);
          const canGhost = !resolvedViaGhost && !!ghostableKind(model, link.fromId);
          return (
            <CausalLinkEditPopover
              x={edgeMenu.x} y={edgeMenu.y} polarity={link.polarity || '+'}
              onSetPolarity={p => togglePolarity(edgeMenu.edgeId, p)}
              onDelete={() => { deleteCausalLink(edgeMenu.edgeId); setEdgeMenu(null); }}
              onReplaceWithGhost={canGhost ? () => { replaceEdgeWithGhost(link, targetNodeId); setEdgeMenu(null); } : null}
              onRestoreDirectEdge={resolvedViaGhost ? () => { restoreDirectEdge(sourceNodeId); setEdgeMenu(null); } : null}
              onClose={() => setEdgeMenu(null)}
            />
          );
        })()}

        {!readOnly && pendingDelete && (
          <ConfirmDeleteDialog
            items={pendingDelete.items}
            summary={pendingDelete.summary}
            onClose={() => setPendingDelete(null)}
            onConfirm={() => onChange(resolveNodesDelete(model, pendingDelete.ids))}
            onGoTo={id => {
              const kind = getNodeType(id);
              if (kind) { select(id, kind); setFocusNodeId(id); }
            }}
          />
        )}

        {!readOnly && <TidyPreviewBar preview={tidyPreview} onCancel={cancelTidyPreview} />}
        {!readOnly && !structureView && !tidyPreview && (
          <LayoutQualityHint
            assessment={layoutQuality}
            onPreviewTidy={() => handleSDAwareLayout({ preview: true })}
          />
        )}

        {!readOnly && confirmingRelayoutAll && (
          <ConfirmDialog
            title="Reset all positions?" confirmLabel="Reset all" danger
            onClose={() => setConfirmingRelayoutAll(false)}
            onConfirm={() => handleSDAwareLayout({ ignorePins: true, clearPins: true })}
          >Reset positions and clear primary-variable pins for shown sub-models? Hidden sub-models and ghost pins are preserved.</ConfirmDialog>
        )}

        </div>
        {!readOnly && dependencyTargetId && (
          <FocusedDependencyView model={model} targetId={dependencyTargetId} selectedId={selectedId} palette={d} loops={allLoops}
            onRefocus={setDependencyTargetId}
            onShowInExplorer={revealInExplorer}
            onSelect={selectAndNotify} onExit={() => {
              setDependencyTargetId(null);
              if (dependencyViewport.current) rfInstance?.setViewport(dependencyViewport.current);
              const origin = dependencySelection.current;
              if (origin) {
                setSelectedId(origin.selectedId);
                setSelectedType(origin.selectedType);
                setRightPanelScope(origin.rightPanelScope);
                setInspectorOpen(origin.inspectorOpen);
                setSelectedNodeIds(origin.selectedNodeIds);
                origin.trigger?.focus({ preventScroll: true });
              }
            }} />
        )}
      </div>

      {/* ── Inspector (hidden in read-only mode) ───────────────────────────── */}
      {readOnly ? null : isMobile
        ? ((selectedId || mobileInspectorOpen) && (
            <div ref={mobileInspectorPanel} role="region" aria-label="Mobile inspector"
              onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); closeMobileInspector(); } }}
              style={{
                position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: t.zIndex.overlay,
                height: '60dvh', maxHeight: '100dvh', paddingBottom: 'env(safe-area-inset-bottom, 0px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: d.surfaceAlt,
                borderTop: `1px solid ${d.border}`, borderTopLeftRadius: t.radius.lg, borderTopRightRadius: t.radius.lg,
                boxShadow: t.shadow.xl,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'center', padding: '8px 0 0' }}>
                <div style={{ width: '36px', height: '4px', borderRadius: t.radius.full, background: d.border }} />
              </div>
              {inspectorContent}
            </div>
          ))
        // Tablet/desktop: persistent collapsible, horizontally resizable
        // sidebar. Collapsed state (Step 3) is a ~44px rail
        // (RightPanelRail.jsx) rather than width 0 — the canvas still
        // reclaims most of the space, but there's always a sliver of
        // chrome there to expand back from, instead of the panel fully
        // vanishing. The resize-drag transition is suppressed so it
        // doesn't fight the drag with a lagging animation.
        : (
          <div
            style={{
              width: inspectorOpen ? `${inspectorWidth}px` : '44px',
              overflow: 'hidden', transition: resizingInspector ? 'none' : 'width 0.15s', flexShrink: 0,
              borderLeft: `1px solid ${d.border}`,
              background: d.surfaceAlt, position: 'relative',
            }}
          >
            {inspectorOpen && (
              <div
                onPointerDown={onInspectorResizeStart}
                onKeyDown={e => {
                  // Handle sits on the panel's LEFT edge (docked right) — Left grows it, mirroring the drag direction above.
                  if (e.key === 'ArrowLeft') { e.preventDefault(); adjustInspectorWidth(20); }
                  else if (e.key === 'ArrowRight') { e.preventDefault(); adjustInspectorWidth(-20); }
                }}
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize inspector panel"
                tabIndex={0}
                title="Drag to resize (or use ← →)"
                // Purely an invisible hit target (the visible seam is the
                // panel's own borderLeft, drawn by the parent) — widening it
                // costs nothing visually, so it's sized for a comfortable
                // touch drag rather than the 6px a mouse alone would need.
                // Centered on the panel edge (-2px..+8px) so it doesn't eat
                // into the resized panel's own content-click area.
                style={{ position: 'absolute', left: '-2px', top: 0, bottom: 0, width: '10px', cursor: 'col-resize', zIndex: 5, touchAction: 'none' }}
              />
            )}
            {inspectorOpen ? (
              <div style={{ width: `${inspectorWidth}px`, height: '100%', overflowY: 'auto' }}>
                {inspectorContent}
              </div>
            ) : (
              <RightPanelRail
                model={model} selectedId={selectedId} selectedType={selectedType}
                scope={rightPanelScope}
                onExpand={scope => { setRightPanelScope(scope); setInspectorOpen(true); }}
              />
            )}
          </div>
        )}
    </div>
    </LoopCodesContext.Provider></LoopRankingContext.Provider>
  );
}
