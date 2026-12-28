// The canvas's edits to the model: add, connect, delete, duplicate, ghost,
// rename and assign. Each one builds a new model and calls onChange once.
import { useCallback } from 'react';
import { removeProvenance } from '../../engine/provenance.js';
import { buildDropConnectModel, releasePoint } from './dropConnect.js';
import { renameVariableEverywhere, planVariableDelete } from '../../engine/variableUsage.js';
import { parseCloudNodeId } from './cloudOverlay.js';
import { parseLoopLabelNodeId } from './loopLabelOverlay.js';
import { resolveNodesDelete } from './resolveNodesDelete.js';
import { isGhostNodeId, resolveVariableId, ghostEntryIdFromNodeId, ghostableKind, addGhostEntry, removeGhostEntry } from './ghosts.js';
import { VARIABLE_LIST_KEY, createVariable, uniqueVariableName } from '../shared/variableFactory.js';
import { autoPosition } from './nodeShapes.js';
import { unpinIds } from './pinning.js';
import { buildMovedNodesGraphPatch } from './graphPatches.js';
import { resolveReconnect } from './resolveReconnect.js';

let _idCounter = 0;
function uid(prefix) { return `${prefix}_${Date.now()}_${_idCounter++}`; }

export function useCanvasEdits({
  model, onChange, readOnly, structureView, flattenSubModels, nodes, fittedNodes, rfInstance, getNodeType, select,
  linkMode, setLinkingFromId, pendingConnectDrop, setPendingConnectDrop, setPendingDelete, setPulseNodeId,
  selectedNodesLive, setSelectedNodeIds,
}) {
  // Every delete entry point on the canvas (Inspector's Delete button, the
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
    // Screen point of the release: a touch release has no clientX/Y.
    const at = releasePoint(event, {
      x: connectionState.pointer.x, y: connectionState.pointer.y,
    });
    setPendingConnectDrop({
      x: at.x,
      y: at.y,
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

  function renameSubModel(subModelId, newName) {
    onChange({ ...model, subModels: (model.subModels || []).map(sm => sm.id === subModelId ? { ...sm, name: newName } : sm) });
  }

  const onReconnect = useCallback((oldEdge, newConnection) => {
    const patch = resolveReconnect(model, oldEdge, newConnection);
    if (patch) onChange({ ...model, ...patch });
  }, [model, onChange]);

  function updateAnnotation(id, patch) {
    onChange({ ...model, annotations: (model.annotations || []).map(an => an.id === id ? { ...an, ...patch } : an) });
  }

  return {
    onNodesDelete, onBeforeDelete, onConnect, onConnectEnd, onReconnect, createNodeFromDrop,
    togglePolarity, deleteCausalLink, completeCausalLink, addNode, placeExistingNode,
    addGhostHere, replaceEdgeWithGhost, restoreDirectEdge, duplicateNode, duplicateSelectedNodes, deleteSelectedNodes,
    assignSelectedToSector, renameNode, renameSubModel, updateAnnotation,
  };
}
