// The canvas's pop-up menus: right-click on empty canvas, right-click on a
// node (also the Inspector's More), a link dropped on empty canvas, and the
// causal-link popover. The canvas owns which one is open.
import ContextMenu from './ContextMenu.jsx';
import CausalLinkEditPopover from './edges/CausalLinkEditPopover.jsx';
import { dropConnectMenu } from './dropConnect.js';
import { isGhostNodeId, resolveVariableId, ghostableKind, resolveNearestInstancePair } from './ghosts.js';
import { isPinned, pinIds, unpinIds, pinsKeyFor, subModelVariableIds, PINS_KEY, STRUCTURE_PINS_KEY } from './pinning.js';
import { VARIABLE_LIST_KEY } from '../shared/variableFactory.js';
import { NODE_LABELS } from '../../shared/nodeLabels.js';

export function PaneMenu({
  items, paneMenu, setPaneMenu, addNode, rfInstance, structureView, handleStructureTidy, handleSDAwareLayout,
}) {
  return (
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
  );
}

// Connection dropped on empty canvas → offer to create the missing
// destination there. Inferred kind (per dropConnect.js) is listed
// first; the rest are one click away too.
export function ConnectDropMenu({
  pendingConnectDrop, setPendingConnectDrop, createNodeFromDrop,
}) {
  return (
    <ContextMenu
      x={pendingConnectDrop.x} y={pendingConnectDrop.y}
      onClose={() => setPendingConnectDrop(null)}
      items={dropConnectMenu(pendingConnectDrop.sourceKind).map(kind => ({
        label: `Add ${NODE_LABELS[kind]?.singular || kind}`,
        onClick: () => createNodeFromDrop(kind),
      }))}
    />
  );
}

export function NodeMenu({
  model, onChange, readOnly, structureView, nodeMenu, setNodeMenu, selectedNodeIds, nodeTypeById, fittedNodes, hiddenSubModelIds,
  applyViewPreset, focusOnCanvas, openFocus, setFocusNodeId, setLinkingFromId, setElementsHidden, duplicateNode, addGhostHere,
  onNodesDelete, handleStructureTidy, handleSDAwareLayout,
}) {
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
}

export function EdgeMenu({
  model, edgeMenu, setEdgeMenu, ghostInstancesByVariableId, togglePolarity, deleteCausalLink, replaceEdgeWithGhost, restoreDirectEdge,
}) {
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
}
