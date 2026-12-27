// The Layout menu's actions: tidy, gentle tidy, reset all and the preview.
// Each one works out new positions and applies them in one onChange.
import { avoidPinnedObstacles, modelLayoutNodes } from './fixedObstacles.js';
import { fixedSubModels } from './subModelCollisions.js';
import { computeGentleTidy } from './gentleTidy.js';
import { computeAutoLayout, nodeDim } from './autoLayout.js';
import { isGhostNodeId } from './ghosts.js';
import { VARIABLE_LIST_KEY } from '../shared/variableFactory.js';
import { chipRowExtent } from './satellites.js';
import { isPinned, unpinIds, PINS_KEY, STRUCTURE_PINS_KEY } from './pinning.js';
import { runSDAwareLayoutPipeline } from './layoutPipeline.js';
import { balanceInitialSubModels, computeBalancedStructureLayout } from './initialSubModelLayout.js';
import { STRUCTURE_VIEW_KINDS } from './canvasConstants.js';
import { allVariablesForLayout, structureNodesOrSeed } from './modelGraph.js';

export function useTidyLayout({
  model, onChange, structureView, flattenSubModels, nodes, setNodes, edges, fittedNodes, visibleNodeIds, wrapperRef,
  satelliteByConstantId, hiddenSubModelIds, hiddenElementIds, effectiveVisibleTypes, focusNodeId, selectedNodeIds,
  setTidyPreview, setConfirmingRelayoutAll,
}) {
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

  return {
    handleAutoLayoutAmountsFlows, handleStructureTidy, handleSDAwareLayout, handleGentleTidy, handleRelayoutAll,
  };
}
