import { resolveVariableId } from './ghosts.js';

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
