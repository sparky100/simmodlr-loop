import { VARIABLE_LIST_KEY, createVariable } from '../shared/variableFactory.js';

// Pure helpers for "drag a connection onto empty canvas → create a new
// destination variable there". Kept out of VisualDesigner.jsx (like
// variableUsage.js, ghosts.js, autoLayout.js) so the inference and wiring
// rules can be tested directly without rendering the canvas.
//
// Rule set mirrors VisualDesigner's onConnect exactly:
//   stock → flow   : pipe — the new flow's sourceStockId = the stock
//   flow  → stock  : pipe — the new stock is the flow's destination (or its
//                    source when the drag started from the flow's TARGET
//                    handle, i.e. the line was being aimed INTO the flow)
//   anything else  : causal link from the source to the new variable
//
// All creation paths funnel through the same one-change `updated` model so
// the new variable and its edge land atomically (single onChange).

const SUBMODEL_MEMBER_KINDS = new Set(['stock', 'flow', 'auxiliary', 'constant', 'tableFunction']);

const KIND_ORDER = ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'];

// The kind a drag from `sourceKind` most likely wants as its destination.
export function inferDropConnectKind(sourceKind) {
  if (sourceKind === 'stock') return 'flow';
  if (sourceKind === 'flow') return 'stock';
  return 'auxiliary';
}

// The menu shown at the drop point: all variable kinds with the inferred one
// first (it's the recommended pick), the rest in palette order.
// Where a connection drag was released, in screen pixels. A mouse release
// carries clientX/Y, but a finger lifting is a `touchend`, which has none:
// the lifted point is in changedTouches. Without this the drop menu got an
// undefined position and opened off-screen on phones.
export function releasePoint(event, fallback = { x: 0, y: 0 }) {
  const touch = event?.changedTouches?.[0] || event?.touches?.[0];
  const x = Number.isFinite(event?.clientX) ? event.clientX : touch?.clientX;
  const y = Number.isFinite(event?.clientY) ? event.clientY : touch?.clientY;
  return {
    x: Number.isFinite(x) ? x : fallback.x,
    y: Number.isFinite(y) ? y : fallback.y,
  };
}

export function dropConnectMenu(sourceKind) {
  const inferred = inferDropConnectKind(sourceKind);
  return [inferred, ...KIND_ORDER.filter(k => k !== inferred)];
}

// Offset so the new node lands just down-right of the drop point instead of
// its top-left corner sitting exactly on the cursor.
const DROP_POSITION_OFFSET = { x: -40, y: -20 };

let _idCounter = 0;
function uid(prefix) { return `${prefix}_${Date.now()}_${_idCounter++}`; }

function findVariable(model, id) {
  return (model.stocks || []).find(v => v.id === id)
    || (model.flows || []).find(v => v.id === id)
    || (model.auxiliaries || []).find(v => v.id === id)
    || (model.constants || []).find(v => v.id === id)
    || (model.tableFunctions || []).find(v => v.id === id);
}

// Creates `targetKind` at `position` (flow coordinates) wired to
// `sourceId`/`sourceKind` per the rules above. Returns
// { model, id } — `id` is the freshly created variable for the caller to
// select. `handleType` is the React Flow handle the drag started from
// ('source' | 'target'); it only matters for the flow→stock pipe direction.
export function buildDropConnectModel(model, { sourceId, sourceKind, targetKind, position, handleType = 'source' }) {
  const listKey = VARIABLE_LIST_KEY[targetKind];
  const existing = model[listKey] || [];
  const id = uid(targetKind[0]);
  const variable = createVariable(targetKind, id, existing.length, model);

  // Keep quick-built structure inside the source's sub-model, if it has one.
  const sourceVariable = findVariable(model, sourceId);
  if (sourceVariable?.subModelId && SUBMODEL_MEMBER_KINDS.has(targetKind)) {
    variable.subModelId = sourceVariable.subModelId;
  }

  const pos = { x: position.x + DROP_POSITION_OFFSET.x, y: position.y + DROP_POSITION_OFFSET.y };
  let updated = { ...model, [listKey]: [...existing, variable] };
  updated.graph = { ...(updated.graph || {}), nodes: { ...(updated.graph?.nodes || {}), [id]: pos } };
  // Same "already seeded" gate as VisualDesigner.addNode — only keep
  // graph.structureNodes in lockstep once Amounts+Flows view is populated.
  if ((targetKind === 'stock' || targetKind === 'flow') && Object.keys(model.graph?.structureNodes || {}).length > 0) {
    updated.graph = { ...updated.graph, structureNodes: { ...(updated.graph.structureNodes || {}), [id]: pos } };
  }

  if (sourceKind === 'flow' && targetKind === 'stock') {
    // Dragging from the flow's TARGET handle aims the pipe INTO the flow, so
    // the new stock becomes its source; a source-handle drag makes it the
    // destination. Matches onConnect's flow→stock branch semantics.
    const key = handleType === 'target' ? 'sourceStockId' : 'destStockId';
    updated.flows = (updated.flows || []).map(f => f.id === sourceId ? { ...f, [key]: id } : f);
  } else if (sourceKind === 'stock' && targetKind === 'flow') {
    updated.flows = (updated.flows || []).map(f => f.id === id ? { ...f, sourceStockId: sourceId } : f);
  } else {
    // Plain causal link (same guard completeCausalLink uses — can only be
    // tripped in pathological cases since the target id is freshly minted).
    const duplicate = (model.causalLinks || []).some(l => l.fromId === sourceId && l.toId === id);
    if (!duplicate) {
      updated.causalLinks = [...(updated.causalLinks || []), { id: uid('cl'), fromId: sourceId, toId: id, polarity: '+' }];
    }
  }

  return { model: updated, id };
}
