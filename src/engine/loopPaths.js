import { parseEquation, getComputeDependencies, getReferencedVariables } from './equations.js';
import { inferPolarity, modelPolarityContext } from './polarityInference.js';
import { enumerateElementaryCycles } from './cycles.js';

const graphs = new WeakMap();
// Same graph semantics as Design: equation dependencies, accumulation, and
// conceptual drawn links; constants and initialization are not feedback paths.
function browserGraph(model) {
  if (graphs.has(model)) return graphs.get(model);
  const stocks = model.stocks || [], flows = model.flows || [], auxiliaries = model.auxiliaries || [];
  const variables = [...stocks, ...flows, ...auxiliaries];
  const byId = new Map(variables.map(v => [v.id, v]));
  const byName = new Map(variables.map(v => [v.name, v]));
  const names = new Set([...byName.keys(), ...(model.constants || []).map(v => v.name), ...(model.tableFunctions || []).map(v => v.name), 'TIME', 'DATE']);
  const context = modelPolarityContext(model);
  const parsed = new Map([...flows, ...auxiliaries].map(v => [v.id, parseEquation(v.equation, names)]));
  const initial = new Set();
  for (const stock of stocks) {
    const p = parseEquation(stock.initialEquation, names);
    if (p.ok) for (const name of getReferencedVariables(p.ast)) {
      if (byName.has(name)) initial.add(`${byName.get(name).id}>${stock.id}`);
    }
  }
  const adj = Object.fromEntries(variables.map(v => [v.id, []]));
  const edges = new Map(), drawn = new Set();
  const add = (from, to, id, sign, uncertain = false) => {
    const edge = { from, to, linkId: id, negative: sign === '-', uncertain: uncertain || (sign !== '+' && sign !== '-') };
    adj[from].push(edge); edges.set(id, edge);
  };
  for (const link of model.causalLinks || []) {
    if (!byId.has(link.fromId) || !byId.has(link.toId) || initial.has(`${link.fromId}>${link.toId}`)) continue;
    const p = parsed.get(link.toId);
    const inference = p ? (p.ok ? inferPolarity(p.ast, byId.get(link.fromId).name, context) : 'unknown') : null;
    add(link.fromId, link.toId, link.id, link.polarity, link.polaritySource !== 'manual' && inference === 'unknown');
    drawn.add(`${link.fromId}>${link.toId}`);
  }
  for (const flow of flows) {
    const destKey = `${flow.id}>${flow.destStockId}`;
    if (byId.has(flow.destStockId) && !drawn.has(destKey)) {
      add(flow.id, flow.destStockId, `__pipe__${flow.id}__out`, '+');
      drawn.add(destKey);
    }
    const sourceKey = `${flow.id}>${flow.sourceStockId}`;
    if (byId.has(flow.sourceStockId) && !drawn.has(sourceKey)) {
      add(flow.id, flow.sourceStockId, `__pipe__${flow.id}__feedback`, '-');
      drawn.add(sourceKey);
    }
  }
  for (const variable of [...flows, ...auxiliaries]) {
    const p = parsed.get(variable.id);
    if (!p.ok) continue;
    for (const name of getComputeDependencies(p.ast)) {
      const source = byName.get(name);
      if (!source || source.id === variable.id || drawn.has(`${source.id}>${variable.id}`)) continue;
      const id = source.id === variable.sourceStockId ? `__pipe__${variable.id}__in` : `__eq__${source.id}__${variable.id}`;
      add(source.id, variable.id, id, inferPolarity(p.ast, name, context));
    }
  }
  const graph = { nodeIds: variables.map(v => v.id), adj, edges };
  graphs.set(model, graph);
  return graph;
}

function describe(nodes, edges, stableId = null) {
  const type = edges.filter(e => e.negative).length % 2 ? 'B' : 'R';
  const polarityUncertain = edges.some(e => e.uncertain);
  const key = stableId || edges.map(e => e.linkId).sort().join('|');
  return { id: key, stableId: key, label: type + (polarityUncertain ? '?' : ''), type, polarityUncertain,
    nodeIds: nodes, linkIds: edges.map(e => e.linkId) };
}

// Saved loopNames already carry stable edge IDs. Resolve that exact cycle
// directly, without requiring it to occur in the capped catalogue again.
export function namedMechanisms(model, knownLoops = []) {
  const known = new Map(knownLoops.map(l => [l.stableId, l]));
  let graph;
  return Object.entries(model.loopNames || {}).filter(([, name]) => typeof name === 'string' && name.trim()).map(([stableId, name]) => {
    if (known.has(stableId)) return { ...known.get(stableId), mechanismName: name.trim() };
    graph ||= browserGraph(model);
    const edges = stableId.split('|').map(id => graph.edges.get(id));
    if (edges.length >= 1 && edges.every(Boolean) && new Set(edges.map(e => e.from)).size === edges.length) {
      const from = new Map(edges.map(e => [e.from, e])), nodes = [], ordered = [];
      let current = edges[0].from;
      while (from.has(current) && !nodes.includes(current)) { nodes.push(current); const edge = from.get(current); ordered.push(edge); current = edge.to; }
      if (current === nodes[0] && ordered.length === edges.length) return { ...describe(nodes, ordered, stableId), mechanismName: name.trim() };
    }
    return { stableId, mechanismName: name.trim(), unavailable: true };
  });
}

export function exploreLoopsThrough(model, variableId, maxCycles = 25) {
  const graph = browserGraph(model);
  const found = enumerateElementaryCycles(graph.nodeIds, graph.adj, { throughNodeId: variableId, maxCycles });
  return { loops: found.cycles.map(c => describe(c.nodeIds, c.edges)), truncated: found.truncated };
}

export class LoopNameError extends Error {}

export function resolveLoopPath(model, target) {
  const hasStable = target?.stableId !== undefined;
  const hasPath = target?.path !== undefined;
  if (hasStable === hasPath) throw new LoopNameError('Specify exactly one of stableId or path for a loop.');
  if (hasStable) {
    if (typeof target.stableId !== 'string' || !target.stableId.trim()) throw new LoopNameError('stableId must be a nonempty verified loop identity, not a display label such as R1.');
    const loop = namedMechanisms({ ...model, loopNames: { [target.stableId]: 'Verified path' } })[0];
    if (loop?.unavailable) throw new LoopNameError(`No closed feedback path matches stableId ${JSON.stringify(target.stableId)}. Use a verified stableId or an ordered path.`);
    const { mechanismName: _name, ...resolved } = loop;
    return resolved;
  }
  if (!Array.isArray(target.path) || !target.path.length || target.path.some(v => typeof v !== 'string' || !v.trim())) throw new LoopNameError('path must be a nonempty array of variable names or IDs in cycle order.');
  const variables = [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || [])];
  const nodes = target.path.map(token => {
    const matches = variables.filter(v => v.id === token || v.name === token);
    if (matches.length !== 1) throw new LoopNameError(`Loop member ${JSON.stringify(token)} is missing or ambiguous. Use exact stock, flow or auxiliary names or IDs.`);
    return matches[0].id;
  });
  if (nodes.length > 1 && nodes.at(-1) === nodes[0]) nodes.pop();
  if (new Set(nodes).size !== nodes.length) throw new LoopNameError('A loop path must not repeat a variable except to close at its first member.');
  const graph = browserGraph(model);
  const edges = nodes.map((from, i) => {
    const to = nodes[(i + 1) % nodes.length];
    const matches = graph.adj[from].filter(edge => edge.to === to);
    if (matches.length !== 1) throw new LoopNameError(`Loop step ${from} → ${to} is ${matches.length ? 'ambiguous; use its verified stableId' : 'not a feedback dependency'}.`);
    return matches[0];
  });
  return describe(nodes, edges);
}

// Atomic, explicit changes: omission preserves existing author names; null
// removes only the requested name. Naming never changes equations or arrows.
export function applyLoopNameChanges(model, changes) {
  if (!Array.isArray(changes)) throw new LoopNameError('loopNameChanges must be an array.');
  const resolved = changes.map(change => {
    if (!change || (change.name !== null && (typeof change.name !== 'string' || !change.name.trim()))) throw new LoopNameError('A loop name must be nonempty text, or null to remove that name.');
    const staleRemoval = change.name === null && change.path === undefined && typeof change.stableId === 'string' && Object.hasOwn(model.loopNames || {}, change.stableId);
    return { loop: staleRemoval ? { stableId: change.stableId } : resolveLoopPath(model, change), name: change.name === null ? null : change.name.trim() };
  });
  const seen = new Set(), loopNames = { ...(model.loopNames || {}) };
  for (const { loop, name } of resolved) {
    if (seen.has(loop.stableId)) throw new LoopNameError('A naming proposal targets the same loop more than once.');
    seen.add(loop.stableId);
    if (name === null) delete loopNames[loop.stableId]; else loopNames[loop.stableId] = name;
  }
  return changes.length ? { ...model, loopNames } : model;
}

export function consumeLoopNameChanges(model, before = model) {
  if (!Object.hasOwn(model, 'loopNameChanges')) return model;
  const { loopNameChanges, ...rest } = model;
  if (!Array.isArray(loopNameChanges)) return applyLoopNameChanges(rest, loopNameChanges);
  const changes = loopNameChanges.map(change => {
    if (!change?.stableId || change.path !== undefined || before === model) return change;
    if (change.name === null && Object.hasOwn(rest.loopNames || {}, change.stableId)) return change;
    try { resolveLoopPath(rest, change); return change; }
    catch {
      // Only an exact previously verified path may bridge regenerated arrows.
      const loop = resolveLoopPath(before, change);
      const { stableId: _old, ...fields } = change;
      return { ...fields, path: loop.nodeIds };
    }
  });
  return applyLoopNameChanges(rest, changes);
}

// Import adds arrows for equation-only edges. Transfer names only when the
// exact ordered cycle still exists; never guess an alternative path.
export function rebaseLoopNames(before, after) {
  if (!Object.keys(before?.loopNames || {}).length) return after;
  const loopNames = { ...(after.loopNames || {}) };
  let changed = false;
  const current = new Map(namedMechanisms(after).map(loop => [loop.stableId, loop]));
  for (const loop of namedMechanisms(before)) {
    if (loop.unavailable || !current.get(loop.stableId)?.unavailable) continue;
    try {
      const updated = resolveLoopPath(after, { path: loop.nodeIds });
      if (Object.hasOwn(loopNames, updated.stableId)) continue;
      loopNames[updated.stableId] = loopNames[loop.stableId];
      delete loopNames[loop.stableId];
      changed = true;
    } catch { /* Keep an unresolved author name for explicit review. */ }
  }
  return changed ? { ...after, loopNames } : after;
}
