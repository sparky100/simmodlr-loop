// Feedback loop detection: R (reinforcing) and B (balancing) classification.
// Johnson's algorithm over the graph the equations and drawn links define.

import { parseEquation, getComputeDependencies } from './equations.js';
import { inferPolarity, modelPolarityContext, tableMonotonicity } from './polarityInference.js';
import { enumerateElementaryCycles, DEFAULT_MAX_CYCLES } from './cycles.js';

/**
 * detectLoops(model) → { reinforcing: Loop[], balancing: Loop[], truncated, maxLoops, groups }
 * `groups` is the number of distinct cycles when the search was grouped
 * (the element model, ADR-041), otherwise null.
 * Loop: { id, label, nodeIds, linkIds, stableId, type: 'R' | 'B' }
 *
 * Graph (what a loop is made of):
 *  - an edge from each variable an equation reads to the flow/auxiliary
 *    that reads it (taken from the EQUATIONS, so a model with no drawn
 *    causal links still has its loops);
 *  - flow → destination stock (inflow, +) and flow → source stock
 *    (outflow, −). A cloud end has no edge;
 *  - every drawn causal link. When a drawn link covers the same
 *    (from, to) pair as an equation edge it is THE edge: its id and
 *    polarity are used and no second parallel edge is added;
 *  - TIME, DATE and constants are not nodes of any cycle (nothing flows
 *    into a constant);
 *  - a drawn link for a variable a stock's INITIAL value names is not an
 *    edge: the initial value is read once and is not feedback;
 *  - a standalone table function (a Table variable or XMILE graphical
 *    function, `inputVariableId` set, read by name) is a node: input →
 *    table (signed by the curve's shape) → each equation that reads it;
 *  - a drawn link the equations don't contain is not an edge
 *    (`staleLinkIds`): into a flow/auxiliary whose readable equation doesn't
 *    read the source, or into a constant. The model can't feed back along
 *    it, so it can't close a loop. Drawn links stay the edges of a sketch
 *    (no equation yet, or a placeholder that reads no variable), and a
 *    drawn arrow into a stock is kept as before.
 *
 * Enumeration is Johnson's algorithm (cycles.js): every elementary cycle,
 * once. It stops at MAX_LOOPS and says so (`truncated`) rather than
 * silently dropping loops.
 *
 * stableId is a content-derived identifier (sorted, joined linkIds) used to
 * target a loop from the generic backingLinks layer — unlike id/label
 * (R1/B2, discovery-order, can shift if unrelated links are added
 * elsewhere in the model), stableId only changes if THIS loop's own link
 * membership changes, which is the correct time for an attached backing
 * link to go stale rather than silently reattaching to a different loop.
 *
 * linkIds mixes real causalLinks ids with synthetic ids for edges that come
 * from structure: "__pipe__{flow}__out" (flow → destination stock),
 * "__pipe__{flow}__feedback" (flow → source stock), "__pipe__{flow}__in"
 * (source stock → flow, read from the flow's equation) and
 * "__eq__{from}__{to}" (any other equation read with no drawn link).
 *
 * Polarity (R/B) is structural: the product of the edge polarities. An
 * equation edge's polarity is the drawn link's, else inferred from the
 * equation's sign (polarityInference.js), else a provisional '+' with polarityUncertain set. Unknown signs are never
 * presented as definitive classifications.
 *
 * History: CR-12 made classification walk the edges actually traversed and
 * dedup by edge set. The enumeration itself was a per-start DFS with a
 * shared `visited` set that could miss cycles (documented here until now);
 * it only read drawn causal links, so loops that exist in the equations but
 * not on the canvas were never found at all (loop dominance on an SIR model
 * with no drawn links reported two of its three loops).
 */
export const MAX_LOOPS = DEFAULT_MAX_CYCLES;
// The element model (ADR-041) enumerates one copy of a loop per element, so
// the cap that matters is the number of DISTINCT loops, counted once each
// (`designCycleKey`), with these two as safety valves: one mechanism's
// element copies, and the total instances enumerated. A segmented model
// whose mechanisms fit the cap is analysed however many segments it has; a
// cross-element explosion does not turn one mechanism into 100,000 rows.
export const MAX_LOOP_INSTANCES = 4096;
export const MAX_ELEMENT_LOOPS = 24000;

// ── Cache ───────────────────────────────────────────────────────────────────
// Finding loops is the costly part of several screens (the canvas, the
// validator, every AI prompt, the reports), and the canvas asks again on
// EVERY change to the model object — including a node drag, which replaces
// `model.graph` and nothing the loops depend on. So the result is cached
// under a key made of only what the search reads: the variables' ids, names,
// equations and flow ends, the drawn causal links, and the value of each
// constant, including element values: bounds such as 1 - a capped response
// depend on magnitudes, not just signs, and the table functions' curves
// (their shape signs the links through them). Positions, notes, descriptions, goals,
// tests and run settings are not in the key.
// Results are frozen because they are shared between callers.
const CACHE_SIZE = 16;
const loopCache = new Map();

function structureKey(model, maxLoops, grouping) {
  const { stocks = [], flows = [], auxiliaries = [], constants = [], causalLinks = [], tableFunctions = [] } = model;
  return JSON.stringify([
    maxLoops,
    grouping,
    stocks.map(v => [v.id, v.name, v.initialEquation, v.nonNegative]),
    flows.map(v => [v.id, v.name, v.equation, v.exceptEquations, v.sourceStockId, v.destStockId]),
    auxiliaries.map(v => [v.id, v.name, v.equation, v.exceptEquations]),
    constants.map(v => [v.id, v.name, v.value]),
    causalLinks.map(l => [l.id, l.fromId, l.toId, l.polarity, l.polaritySource]),
    tableFunctions.map(t => [t.id, t.name, t.inputVariableId, t.xyData, t.exceptTables, t.interpolation, t.extrapolation]),
  ]);
}

function deepFreeze(result) {
  for (const loops of [result.reinforcing, result.balancing]) {
    for (const l of loops) { Object.freeze(l.nodeIds); Object.freeze(l.linkIds); Object.freeze(l.unsignedLinkIds); for (const u of l.unsignedLinks) Object.freeze(u); Object.freeze(l.unsignedLinks); Object.freeze(l); }
    Object.freeze(loops);
  }
  Object.freeze(result.staleLinkIds);
  return Object.freeze(result);
}

export function clearLoopCache() { loopCache.clear(); recent.length = 0; }

// How much real work has been done, for tests: `keyBuilds` is structural keys
// built (a whole-model pass), `searches` is actual loop searches.
const stats = { keyBuilds: 0, searches: 0 };
export function loopWorkStats() { return { ...stats }; }

// First, cheaper check: a node drag replaces `model` and `model.graph` but
// keeps the very same variable and link arrays (models are replaced, never
// mutated, on edit), so if all six are the objects of an earlier call the
// answer is that call's, without even building the key.
const STRUCTURE_FIELDS = ['stocks', 'flows', 'auxiliaries', 'constants', 'causalLinks', 'tableFunctions'];
const recent = [];

export function detectLoops(model, {
  maxLoops = MAX_LOOPS,
  groupKeyOf = null,
  maxGroups = null,
  maxInstancesPerGroup = null,
  hardMaxCycles = null,
} = {}) {
  const refs = STRUCTURE_FIELDS.map(f => model[f]);
  // The grouping is part of the answer: a grouped search stops on distinct
  // keys, an ungrouped one on cycles, so the two must not share a cache hit.
  const grouping = groupKeyOf ? `g:${maxGroups ?? ''}:${maxInstancesPerGroup ?? ''}:${hardMaxCycles ?? ''}` : '';
  const seen = recent.find(e => e.maxLoops === maxLoops && e.grouping === grouping && e.refs.every((r, i) => r === refs[i]));
  if (seen) return seen.result;
  const result = detectLoopsByStructure(model, maxLoops, {
    grouping, groupKeyOf, maxGroups, maxInstancesPerGroup, hardMaxCycles,
  });
  recent.unshift({ refs, maxLoops, grouping, result });
  if (recent.length > CACHE_SIZE) recent.pop();
  return result;
}

function detectLoopsByStructure(model, maxLoops, search) {
  stats.keyBuilds++;
  const key = structureKey(model, maxLoops, search.grouping);
  const hit = loopCache.get(key);
  if (hit) { loopCache.delete(key); loopCache.set(key, hit); return hit; }
  stats.searches++;
  const result = deepFreeze(findLoops(model, maxLoops, search));
  loopCache.set(key, result);
  while (loopCache.size > CACHE_SIZE) loopCache.delete(loopCache.keys().next().value);
  return result;
}

function findLoops(model, maxLoops, {
  groupKeyOf = null, maxGroups = null, maxInstancesPerGroup = null, hardMaxCycles = null,
} = {}) {
  const { stocks = [], flows = [], auxiliaries = [], constants = [], causalLinks = [], tableFunctions = [] } = model;

  // Standalone table functions are variables: their value is the curve read
  // at their input variable, and equations read them by name.
  const scalarIds = new Set([...stocks, ...flows, ...auxiliaries, ...constants].map(v => v.id));
  const tableVars = tableFunctions.filter(t => t.id && t.inputVariableId && scalarIds.has(t.inputVariableId) && t.inputVariableId !== t.id);
  const nodeIds = [...stocks, ...flows, ...auxiliaries, ...constants, ...tableVars].map(v => v.id);
  const nodeSet = new Set(nodeIds);
  const adj = {};
  for (const id of nodeIds) adj[id] = [];
  const push = (from, edge) => { edge.from = from; (adj[from] || (adj[from] = [])).push(edge); };

  const byName = new Map();
  for (const v of [...stocks, ...flows, ...auxiliaries, ...constants, ...tableVars]) byName.set(v.name, v);
  const allNames = new Set(byName.keys());
  for (const tf of tableFunctions) allNames.add(tf.name);
  allNames.add('TIME');
  allNames.add('DATE');

  // A stock's initial value is read once, at the start: it sets where the
  // stock begins, not how it changes, so it is never part of a loop. The
  // equation sync draws an arrow for each variable an initial value names
  // (Inventory starting at desired_inventory), and counting that arrow made
  // loops that don't exist. Those arrows are skipped here.
  const initialRefs = new Set(); // "from>stock"
  for (const s of stocks) {
    if (!s.id || !s.initialEquation || !String(s.initialEquation).trim()) continue;
    const parsed = parseEquation(String(s.initialEquation), allNames);
    if (!parsed.ok) continue;
    for (const name of getComputeDependencies(parsed.ast)) {
      const x = byName.get(name);
      if (x) initialRefs.add(`${x.id}>${s.id}`);
    }
  }

  const constantValues = modelPolarityContext(model);
  const variablesById = new Map([...byName.values()].map(v => [v.id, v]));
  const equationAsts = new Map([...flows, ...auxiliaries].map(v => [v.id, v.equation ? parseEquation(v.equation, allNames) : null]));
  const inferredDrawnSign = link => {
    const source = variablesById.get(link.fromId);
    const parsed = equationAsts.get(link.toId);
    if (!source || !parsed) return null;
    return parsed.ok ? inferPolarity(parsed.ast, source.name, constantValues) : 'unknown';
  };
  // What each flow/auxiliary equation reads ("from>to"), so a drawn link
  // the equations don't contain can be told apart from a real one.
  const equationReads = new Set();
  const readsChecked = new Set(); // targets whose equation could be read
  for (const v of [...flows, ...auxiliaries]) {
    const formulas = [v.equation, ...Object.values(v.exceptEquations || {})].filter(eq => eq && String(eq).trim());
    if (!formulas.length) continue; // a sketch: its drawn links are its edges
    const parsed = formulas.map(eq => parseEquation(String(eq), allNames));
    if (parsed.some(p => !p.ok)) continue; // unreadable: can't tell, keep drawn links
    // An equation that reads no variable at all (a placeholder such as the
    // 0 a pattern starts with) is not written yet: its drawn links stand.
    let readsAny = false;
    for (const p of parsed) for (const name of getComputeDependencies(p.ast)) {
      const x = byName.get(name);
      if (x) { equationReads.add(`${x.id}>${v.id}`); readsAny = true; }
    }
    if (readsAny) readsChecked.add(v.id);
  }
  for (const t of tableVars) { readsChecked.add(t.id); equationReads.add(`${t.inputVariableId}>${t.id}`); }
  const constantIds = new Set(constants.map(c => c.id));
  const staleLinkIds = [];
  const isStale = link => {
    const key = `${link.fromId}>${link.toId}`;
    if (!nodeSet.has(link.fromId) || !nodeSet.has(link.toId)) return false; // not a variable (e.g. a LOOKUP table): never an edge anyway
    if (constantIds.has(link.toId)) return true;
    return readsChecked.has(link.toId) && !equationReads.has(key);
  };

  // Causal links first: they win over an equation edge for the same pair.
  const drawn = new Map(); // "from>to" -> true
  for (const link of causalLinks) {
    if (initialRefs.has(`${link.fromId}>${link.toId}`)) continue;
    if (isStale(link)) { staleLinkIds.push(link.id); continue; }
    push(link.fromId, { to: link.toId, negative: link.polarity === '-', uncertain: (link.polarity !== '+' && link.polarity !== '-') || (link.polaritySource !== 'manual' && inferredDrawnSign(link) === 'unknown'), linkId: link.id });
    drawn.set(`${link.fromId}>${link.toId}`, true);
  }

  // Pipes: flow → destination stock (+), flow → source stock (−).
  const stockById = Object.fromEntries(stocks.map(s => [s.id, s]));
  for (const flow of flows) {
    if (!flow.id) continue;
    if (flow.destStockId && stockById[flow.destStockId]) {
      const key = `${flow.id}>${flow.destStockId}`;
      if (!drawn.has(key)) {
        push(flow.id, { to: flow.destStockId, negative: false, linkId: `__pipe__${flow.id}__out` });
        drawn.set(key, 'pipe');
      }
    }
    if (flow.sourceStockId && stockById[flow.sourceStockId]) {
      const key = `${flow.id}>${flow.sourceStockId}`;
      if (!drawn.has(key)) {
        push(flow.id, { to: flow.sourceStockId, negative: true, linkId: `__pipe__${flow.id}__feedback` });
        drawn.set(key, 'pipe');
      }
    }
  }

  // Equation edges: every variable a flow/auxiliary reads.
  const flowIds = new Set(flows.map(f => f.id));
  for (const z of [...flows, ...auxiliaries]) {
    if (!z.id || !z.equation || !String(z.equation).trim()) continue;
    const parsed = parseEquation(z.equation, allNames);
    if (!parsed.ok) continue;
    for (const name of getComputeDependencies(parsed.ast)) {
      const x = byName.get(name);
      if (!x || x.id === z.id || !nodeSet.has(x.id)) continue;
      if (constants.includes(x)) continue; // constants can't sit on a cycle
      if (drawn.has(`${x.id}>${z.id}`)) continue; // the drawn link is the edge
      drawn.set(`${x.id}>${z.id}`, true);
      const sign = inferPolarity(parsed.ast, name, constantValues);
      const isSourceStock = flowIds.has(z.id) && x.id === z.sourceStockId;
      push(x.id, {
        to: z.id,
        negative: sign === '-',
        uncertain: sign === 'unknown',
        linkId: isSourceStock ? `__pipe__${z.id}__in` : `__eq__${x.id}__${z.id}`,
      });
    }
  }

  // Table function variables: input → table, signed by the curve's shape.
  for (const t of tableVars) {
    const key = `${t.inputVariableId}>${t.id}`;
    if (drawn.has(key)) continue;
    drawn.set(key, true);
    const sign = tableMonotonicity(t);
    push(t.inputVariableId, { to: t.id, negative: sign === '-', uncertain: sign === 'unknown', linkId: `__eq__${t.inputVariableId}__${t.id}` });
  }

  const { cycles, truncated, truncatedBy, groups } = enumerateElementaryCycles(nodeIds, adj, {
    maxCycles: maxLoops, groupKeyOf, maxGroups, maxInstancesPerGroup, hardMaxCycles,
  });

  // Two edges can share an id only if the model has duplicate causal link
  // ids; a cycle is identified by its edge-id set (= stableId), as before.
  const seenCycleKeys = new Set();
  const uniqueCycles = [];
  for (const cycle of cycles) {
    const key = cycle.edges.map(e => e.linkId).sort().join('|');
    if (seenCycleKeys.has(key)) continue;
    seenCycleKeys.add(key);
    uniqueCycles.push(cycle);
  }

  // Classify cycles by the edges actually walked.
  const reinforcing = [];
  const balancing = [];
  let rCount = 0, bCount = 0;

  for (const cycle of uniqueCycles) {
    let negativeCount = 0;
    const linkIds = [];
    const unsignedLinkIds = [];
    const unsignedLinks = [];
    for (const edge of cycle.edges) {
      if (edge.negative) negativeCount++;
      linkIds.push(edge.linkId);
      if (edge.uncertain) {
        unsignedLinkIds.push(edge.linkId);
        unsignedLinks.push({ id: edge.linkId, fromId: edge.from, toId: edge.to });
      }
    }

    const isBalancing = negativeCount % 2 !== 0;
    const loop = {
      id: isBalancing ? `B${++bCount}` : `R${++rCount}`,
      label: isBalancing ? `B${bCount}` : `R${rCount}`,
      polarityUncertain: unsignedLinkIds.length > 0,
      unsignedLinkIds,
      // The same links with their ends, so a report can name them even when
      // the id is synthetic (an equation-only dependency has no drawn arrow).
      unsignedLinks,
      nodeIds: cycle.nodeIds,
      linkIds,
      stableId: linkIds.slice().sort().join('|'),
      type: isBalancing ? 'B' : 'R',
    };

    if (isBalancing) balancing.push(loop);
    else reinforcing.push(loop);
  }

  for (const loop of [...reinforcing, ...balancing]) if (loop.polarityUncertain) loop.label += '?';
  return { reinforcing, balancing, truncated, truncatedBy, maxLoops, staleLinkIds, groups };
}
