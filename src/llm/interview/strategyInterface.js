// Shared shape + defaults for interview elicitation strategy modules.
// See docs/decisions/ADR-017-interview-elicitation.md.
//
// A strategy module (src/llm/interview/strategies/*.js) exports:
//   { id, label, buildTurnPrompt(sessionState, userAnswer), isConverged(sessionState), extractModel(sessionState) }
// buildTurnPrompt is the only genuinely strategy-specific piece — it's the
// prompt scaffold that makes reference-mode-first different from GMB
// causal-mapping. isConverged/extractModel are identical across strategies
// (the ExtractedState shape below is shared), so every strategy module
// re-exports the defaults here rather than reimplementing them.
//
// Evidence/assumption tracking uses a generic polymorphic "backingLinks"
// array — {id, recordType: 'evidence'|'assumption', recordId, targetType,
// targetId} — connecting evidence/assumption content records to any target
// element (stock/flow/variable/causal_link/reference_mode/feedback_loop),
// rather than embedding evidenceIds/assumptionIds on each target type. One
// record can back multiple targets via multiple backing-link rows. (Named
// "backingLinks" rather than "annotations" - that name is already taken by
// the unrelated sticky-note canvas feature, model.annotations.)

import { assumptionNameFromText } from '../../engine/recordName.js';

/**
 * @typedef {Object} ExtractedState
 * @property {Array<{id: string, name: string, type: 'exogenous'|'auxiliary'}>} variables
 *   Pre-formalization candidates. Promoted on extractModel(): 'auxiliary' → a
 *   real auxiliaries entry, 'exogenous' → a constants entry.
 * @property {Array<{id: string, name: string}>} stocks
 * @property {Array<{id: string, name: string, sourceId: ?string, destId: ?string}>} flows
 * @property {Array<{id: string, fromId: string, toId: string, polarity: '+'|'-'|'unknown', delay?: 'none'|'short'|'long', confidence?: number}>} causalLinks
 * @property {Array<{id: string, variableId: ?string, description: string, trendSketch: string}>} referenceModes
 * @property {Array<{id: string, label: string, variableId: ?string, metric: string, operator: string, target: number}>} goals
 * @property {Array<{id: string, name?: string, type: 'data'|'literature'|'expert_judgment'|'anecdote', description: string, source: string, strength: number, dateCaptured: string, lastVerified?: string}>} evidence
 * @property {Array<{id: string, name?: string, text: string, contested: boolean, confidence: number}>} assumptions
 * @property {Array<{id: string, recordType: 'evidence'|'assumption', recordId: string, targetType: string, targetId: string}>} backingLinks
 * @property {Array<{id: string, text: string}>} openQuestions
 */

/**
 * @typedef {Object} SessionState
 * @property {Array<{role: 'user'|'assistant', content: string}>} transcript
 * @property {ExtractedState} extractedState
 * @property {number[]} recentDeltaSizes - count of new/changed elements per
 *   recent turn, most recent last (maintained by the caller, e.g.
 *   InterviewDesigner.jsx, via mergeExtractedStateDelta's returned deltaSize)
 */

export const STRATEGY_IDS = Object.freeze({
  REFERENCE_MODE_FIRST: 'reference_mode_first',
  CAUSAL_MAPPING: 'causal_mapping',
  STRUCTURAL_ICEBERG: 'structural_iceberg',
});

const EXTRACTED_STATE_LIST_KEYS = [
  'variables', 'stocks', 'flows', 'causalLinks', 'referenceModes', 'goals',
  'evidence', 'assumptions', 'backingLinks', 'openQuestions',
];

export function emptyBoundary() {
  return { inside: '', outside: '', leftOut: '' };
}

export function emptyExtractedState() {
  return {
    variables: [], stocks: [], flows: [], causalLinks: [],
    boundary: emptyBoundary(), dynamicHypothesis: '', purpose: '',
    referenceModes: [], goals: [],
    evidence: [], assumptions: [], backingLinks: [], openQuestions: [],
  };
}

// Merges a turn's extractedDelta into the accumulated ExtractedState.
// A delta item with an id matching an existing item replaces it in place
// (correction); a new id is appended. Only genuinely changed items count as
// progress; repeating unchanged entries must not indefinitely defer the
// interview's convergence suggestion.
// Order-independent JSON equality: the LLM may emit the exact same fields
// in a different key order on successive turns. Array order still matters.
function sameExtractedItem(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b || typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((value, index) => sameExtractedItem(value, b[index]));
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  return keysA.length === keysB.length
    && keysA.every(key => Object.prototype.hasOwnProperty.call(b, key) && sameExtractedItem(a[key], b[key]));
}

export function mergeExtractedStateDelta(current, delta) {
  const merged = { ...emptyExtractedState(), ...(current || {}) };
  let deltaSize = 0;
  const touchedVariables = new Set();
  for (const key of EXTRACTED_STATE_LIST_KEYS) {
    const items = delta?.[key];
    if (!Array.isArray(items) || items.length === 0) continue;
    const byId = new Map((merged[key] || []).map(item => [item.id, item]));
    for (const item of items) {
      if (!item?.id) continue;
      const previous = byId.get(item.id);
      // Correct only the fields supplied in a delta. An LLM may omit fields
      // it is not changing (such as a stock's units or a link's endpoints).
      // Retaining them also prevents accidental loss on repeated turns.
      const next = previous ? { ...previous, ...item } : item;
      if (previous && sameExtractedItem(previous, next)) continue;
      byId.set(item.id, next);
      deltaSize++;
      if (key === 'variables') touchedVariables.add(item.id);
    }
    merged[key] = [...byId.values()];
  }
  // Qualitative boundary and hypothesis are draft-level context, not lists.
  // Accept a partial correction and count only real changes as progress.
  if (delta?.boundary && typeof delta.boundary === 'object') {
    const nextBoundary = { ...emptyBoundary(), ...(merged.boundary || {}) };
    let changed = false;
    for (const field of ['inside', 'outside', 'leftOut']) {
      const value = typeof delta.boundary[field] === 'string' ? delta.boundary[field].trim() : '';
      if (value && value !== nextBoundary[field]) {
        nextBoundary[field] = value;
        changed = true;
      }
    }
    if (changed) {
      merged.boundary = nextBoundary;
      deltaSize++;
    }
  }
  if (typeof delta?.purpose === 'string') {
    const value = delta.purpose.trim();
    if (value && value !== merged.purpose) {
      merged.purpose = value;
      deltaSize++;
    }
  }
  if (typeof delta?.dynamicHypothesis === 'string') {
    const value = delta.dynamicHypothesis.trim();
    if (value && value !== merged.dynamicHypothesis) {
      merged.dynamicHypothesis = value;
      deltaSize++;
    }
  }
  // A concept the interview first captured as a variable and then
  // formalised as a stock is one element, not two (see
  // collapseFormalisedVariables). A candidate the delta itself proposed and
  // then loses to its stock is not progress, so it does not defer the
  // convergence suggestion; a candidate already held from an earlier turn
  // was counted then and is left alone here.
  const collapsed = collapseFormalisedVariables(merged);
  const keptVariableIds = new Set((collapsed.variables || []).map(v => v.id));
  const droppedThisTurn = [...touchedVariables].filter(id => !keptVariableIds.has(id)).length;
  return { state: collapsed, deltaSize: Math.max(0, deltaSize - droppedThisTurn) };
}

// Convergence = the last 3 turns each contributed zero new/changed elements
// — "diminishing new elements per turn, not a fixed question count." Requires
// at least 3 turns of history so a session can't converge before it's
// meaningfully started.
const CONVERGED_STREAK = 3;
export function defaultIsConverged(sessionState) {
  const recent = sessionState?.recentDeltaSizes || [];
  if (recent.length < CONVERGED_STREAK) return false;
  return recent.slice(-CONVERGED_STREAK).every(n => n === 0);
}

// AI builders choose an element's kind in the response JSON. These guards
// keep an unexpected or mislabeled kind from losing an element or leaving a
// stock/flow in the wrong list. They never guess from a name or units — only
// from what the AI itself said (an explicit kind, or a flow pointing at the
// id of a candidate variable).
export function normaliseExtractedKinds(state) {
  const s = { ...emptyExtractedState(), ...(state || {}) };
  const stocks = [...(s.stocks || [])];
  const flows = [...(s.flows || [])];
  const variables = [];
  const kindOf = variable => {
    const type = String(variable?.type || '').trim().toLowerCase();
    if (type === 'stock') return 'stock';
    if (type === 'flow') return 'flow';
    if (type === 'exogenous' || type === 'constant' || type === 'parameter') return 'exogenous';
    return 'auxiliary';
  };
  for (const variable of s.variables || []) {
    if (!variable) continue;
    const kind = kindOf(variable);
    const { type: _type, ...rest } = variable;
    if (kind === 'stock') {
      if (!stocks.some(stock => stock?.id === variable.id)) {
        stocks.push({ ...rest, initialEquation: variable.initialEquation || '0' });
      }
    } else if (kind === 'flow') {
      if (!flows.some(flow => flow?.id === variable.id)) {
        flows.push({ ...rest, equation: variable.equation || '0' });
      }
    } else {
      variables.push({ ...variable, type: kind });
    }
  }

  // A flow can only fill or drain a stock. If a flow names the id of a
  // candidate variable as an endpoint, the AI has already told us that
  // quantity is a stock — promote it rather than leaving the flow dangling.
  const variableById = new Map(variables.map(v => [v.id, v]));
  const stockById = new Set(stocks.map(stock => stock?.id));
  const stockByName = new Map();
  for (const stock of stocks) {
    if (stock?.name) stockByName.set(normalizeElementName(stock.name), stock.id);
  }
  const promoted = new Set();
  for (const flow of flows) {
    if (!flow) continue;
    for (const end of ['sourceId', 'destId']) {
      const id = flow[end];
      if (id == null || stockById.has(id) || promoted.has(id)) continue;
      const variable = variableById.get(id);
      if (!variable) continue;
      // A same-named stock already exists: leave the variable for
      // collapseFormalisedVariables, which also remaps the flow endpoint.
      if (variable.name && stockByName.has(normalizeElementName(variable.name))) continue;
      const { type: _type, ...rest } = variable;
      stocks.push({ ...rest, initialEquation: variable.initialEquation || '0' });
      stockById.add(variable.id);
      if (variable.name) stockByName.set(normalizeElementName(variable.name), variable.id);
      promoted.add(variable.id);
    }
  }
  const kept = promoted.size > 0 ? variables.filter(v => !promoted.has(v.id)) : variables;
  return { ...s, stocks, flows, variables: kept };
}

// One concept is one element. The interview first captures a candidate
// "variable" from what the person says, then may formalise the same concept
// as a stock (or a flow). Both used to be promoted, so an interview about
// population produced an auxiliary "Population" beside a stock "Population"
// — a duplicate name, a placeholder 0 equation, and the causal links left
// pointing at the auxiliary instead of the stock.
//
// Formalisation supersedes the candidate: the stock/flow wins, its
// description is taken from the candidate when it has none of its own, and
// every reference to the dropped variable's id (causal links, flow endpoints,
// reference modes, backing links) is pointed at the stock/flow. A variable
// re-emitted under the same id as a stock/flow is collapsed the same way.
export function collapseFormalisedVariables(state) {
  const s = normaliseExtractedKinds(state);
  const variables = s.variables || [];
  if (variables.length === 0) return s;

  const formalByName = new Map();
  const formalIds = new Set();
  for (const key of ['stocks', 'flows']) {
    for (const item of s[key] || []) {
      if (!item) continue;
      if (item.id != null) formalIds.add(item.id);
      if (!item.name) continue;
      const name = normalizeElementName(item.name);
      if (!formalByName.has(name)) formalByName.set(name, item.id);
    }
  }

  const dropped = new Map();          // variable id -> formal element id
  const carriedDescriptions = new Map(); // formal element id -> description
  const kept = [];
  for (const variable of variables) {
    if (!variable) continue;
    const byName = variable.name ? formalByName.get(normalizeElementName(variable.name)) : undefined;
    const sameId = variable.id != null && formalIds.has(variable.id);
    if (byName == null && !sameId) { kept.push(variable); continue; }
    const target = byName ?? variable.id;
    if (variable.id != null) dropped.set(variable.id, target);
    const description = typeof variable.description === 'string' ? variable.description.trim() : '';
    if (target != null && description) carriedDescriptions.set(target, description);
  }
  if (dropped.size === 0) return s;

  const remap = id => (id != null && dropped.has(id) ? dropped.get(id) : id);
  const withCarriedDescription = item => {
    const carried = carriedDescriptions.get(item?.id);
    if (!carried || String(item?.description || '').trim() !== '') return item;
    return { ...item, description: carried };
  };

  return {
    ...s,
    variables: kept,
    stocks: (s.stocks || []).map(withCarriedDescription),
    flows: (s.flows || []).map(f => {
      const carried = withCarriedDescription(f);
      let next = carried;
      if (carried.sourceId != null && dropped.has(carried.sourceId)) next = { ...next, sourceId: dropped.get(carried.sourceId) };
      if (carried.destId != null && dropped.has(carried.destId)) next = { ...next, destId: dropped.get(carried.destId) };
      return next;
    }),
    causalLinks: (s.causalLinks || []).map(l => ({ ...l, fromId: remap(l.fromId), toId: remap(l.toId) })),
    referenceModes: (s.referenceModes || []).map(r => ({ ...r, variableId: remap(r.variableId) })),
    goals: (s.goals || []).map(g => ({ ...g, variableId: remap(g.variableId) })),
    backingLinks: (s.backingLinks || []).map(a => (
      a.targetType === 'feedback_loop' ? a : { ...a, targetId: remap(a.targetId) }
    )),
  };
}

// Maps accumulated ExtractedState onto the promotable subset of the live
// Loop model schema. This produces a structural skeleton — stocks/flows
// without equations, causal links with delay/confidence but no equations —
// not a simulate-ready model; equations still get written in Draw/Define/
// Describe afterward. backingLinks/evidence/assumptions pass through as-is
// (their ids get remapped alongside everything else on promotion, see
// remapDraftIds below).
export function defaultExtractModel(sessionState) {
  // Also collapses an older saved session, whose state may still hold the
  // auxiliary a stock was later formalised from.
  const s = collapseFormalisedVariables(sessionState?.extractedState || emptyExtractedState());
  const text = value => (typeof value === 'string' ? value.trim() : '');

  const withBasis = (item, source) => (source?.basis === 'stated' || source?.basis === 'inferred' ? { ...item, basis: source.basis } : item);
  // New drafts tag qualitative roles; legacy saved drafts used stocks/flows
  // and type auxiliary/exogenous. Both formalise to the same model shape.
  const roleOf = v => {
    const raw = String(v?.role || '').trim().toLowerCase();
    if (['accumulates', 'accumulate', 'accumulation', 'accumulating', 'stock'].includes(raw)) return 'accumulates';
    if (['rate', 'flow'].includes(raw)) return 'rate';
    if (['outside', 'exogenous', 'external', 'input', 'constant', 'parameter'].includes(raw)) return 'outside';
    if (raw) return 'factor';
    if (v?.type === 'exogenous' || v?.type === 'constant' || v?.type === 'parameter') return 'outside';
    if (v?.type === 'stock') return 'accumulates';
    if (v?.type === 'flow') return 'rate';
    return 'factor';
  };
  const stocks = [
    ...(s.stocks || []).map(v => ({ v, role: 'accumulates' })),
    ...(s.variables || []).filter(v => roleOf(v) === 'accumulates').map(v => ({ v, role: 'accumulates' })),
  ].map(({ v }) => withBasis({
    id: v.id, name: v.name, units: v.units || '',
    initialEquation: v.initialEquation || (v.value !== undefined && v.value !== null && v.value !== '' ? String(v.value) : '0'),
    nonNegative: false,
    description: text(v.description),
    ...(v.initialEquation || (v.value !== undefined && v.value !== null && v.value !== '') ? {} : { placeholder: true }),
  }, v));
  const flows = [
    ...(s.flows || []).map(v => ({ v, role: 'rate' })),
    ...(s.variables || []).filter(v => roleOf(v) === 'rate').map(v => ({ v, role: 'rate' })),
  ].map(({ v }) => withBasis({
    id: v.id, name: v.name, units: v.units || '', equation: v.equation || '0',
    sourceStockId: v.sourceStockId || v.sourceId || null, destStockId: v.destStockId || v.destId || null, biflow: false,
    description: text(v.description),
    ...(v.equation ? {} : { placeholder: true }),
  }, v));
  const auxiliaries = (s.variables || [])
    .filter(v => roleOf(v) === 'factor')
    .map(v => withBasis({ id: v.id, name: v.name, units: v.units || '', equation: v.equation || '0', description: text(v.description), ...(v.equation ? {} : { placeholder: true }) }, v));
  const constants = (s.variables || [])
    .filter(v => roleOf(v) === 'outside')
    .map(v => withBasis({ id: v.id, name: v.name, units: v.units || '', value: v.value ?? 0, description: text(v.description), ...(v.value === undefined || v.value === null || v.value === '' ? { placeholder: true } : {}) }, v));

  const assumptions = (s.assumptions || []).map(a => ({
    ...a,
    name: (typeof a.name === 'string' && a.name.trim()) || assumptionNameFromText(a.text, 'Assumption'),
  }));

  return {
    stocks, flows, auxiliaries, constants,
    causalLinks: s.causalLinks || [],
    referenceModes: s.referenceModes || [],
    goals: s.goals || [],
    evidence: s.evidence || [],
    assumptions,
    backingLinks: s.backingLinks || [],
    openQuestions: s.openQuestions || [],
  };
}

function freshId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// Promoting a draft (from extractModel) into an existing model is additive
// — merge, not replace, unlike Describe mode's full-model regeneration —
// since Interview is a separate authoring tab and shouldn't blow away
// whatever's already drawn. But the draft's ids came from the interview
// session's own id space, generated independently of the live model's, so a
// raw concatenation risks silent id collisions. This assigns every draft
// element a fresh id and rewrites every cross-reference to match, so the
// draft is always safe to concatenate onto a live model afterward.
//
// Because evidence/assumption linking is generic (the backingLinks array),
// this is simpler than it would be with type-specific embedded id fields:
// one pass remapping backingLinks[].recordId/.targetId through the same
// idMap used for everything else, rather than special-casing which target
// types carry which id-list fields.
//
// Defensive fallback: sharedInstructions.js now shows the LLM every
// element's real id and tells it to reuse them exactly, but an LLM can
// still invent one (observed in practice: a referenceModes.variableId that
// never matched any variable the interview had actually created). via()
// treats an id that isn't in idMap as unresolved rather than passing the
// invented value through — a null-safe field (flows' source/dest,
// referenceModes.variableId) degrades to null/unattached; a field with no
// null-safe representation (a causalLink's or backingLink's endpoints)
// causes that whole entry to be dropped rather than promoted broken. The
// returned `dropped` counts let the caller report this instead of it
// silently vanishing.
export function remapDraftIds(draft, preMapped = new Map(), existingCausalLinks = []) {
  // preMapped: draft id -> an EXISTING model element's id, for draft
  // elements that matchDraftToExisting() found already in the model. Their
  // references (flows' stocks, causal links, reference modes, backing
  // links) resolve to the existing element instead of being dropped.
  const idMap = new Map(preMapped);
  const remap = (kind, items) => items.map(item => {
    const id = freshId(kind);
    idMap.set(item.id, id);
    return { ...item, id };
  });
  // Normalizes both "no id given" and "id given but doesn't resolve to
  // anything this draft ever created" to null — see comment above.
  const via = id => (id == null ? null : (idMap.get(id) ?? null));

  const stocks = remap('stock', draft.stocks || []);
  const auxiliaries = remap('aux', draft.auxiliaries || []);
  const constants = remap('const', draft.constants || []);
  const evidence = remap('ev', draft.evidence || []);
  const assumptions = remap('as', draft.assumptions || []);
  const referenceModes = remap('rm', draft.referenceModes || []);
  const openQuestions = remap('oq', draft.openQuestions || []);
  // A goal names the variable it measures; one that cannot be resolved is
  // dropped (a goal on nothing checks nothing) and counted.
  let droppedGoals = 0;
  const goals = remap('goal', draft.goals || [])
    .map(g => ({ ...g, variableId: via(g.variableId) }))
    .filter(g => {
      const keep = g.variableId != null;
      if (!keep) droppedGoals++;
      return keep;
    });
  // flows and causalLinks reference other elements' ids, so remap them last
  // (after idMap is fully populated by everything they might point to).
  const flows = remap('flow', draft.flows || []).map(f => ({
    ...f, sourceStockId: via(f.sourceStockId), destStockId: via(f.destStockId),
  }));

  // Live causal links by endpoint pair. An Interview link that duplicates
  // one of these is not added, and anything backing it is pointed at the
  // live link instead (see keptCausalLinks below).
  const existingPairs = new Map(existingCausalLinks.map(link => [`${link.fromId}->${link.toId}`, link.id]));

  let droppedCausalLinks = 0;
  const causalLinks = remap('cl', draft.causalLinks || [])
    .map(l => ({ ...l, fromId: via(l.fromId), toId: via(l.toId) }))
    .filter(l => {
      const keep = l.fromId != null && l.toId != null;
      if (!keep) droppedCausalLinks++;
      return keep;
    });

  // Without this, backing records would target the fresh ID remap() gave
  // the duplicate, which dropDuplicateLinks() then removes. Redirect them to
  // the live link before backingLinks are resolved.
  const keptCausalLinks = causalLinks.filter(link => {
    const existingId = existingPairs.get(`${link.fromId}->${link.toId}`);
    if (existingId == null) return true;
    const original = (draft.causalLinks || []).find(d =>
      via(d.fromId) === link.fromId && via(d.toId) === link.toId);
    if (original) idMap.set(original.id, existingId);
    return false;
  });

  let unattachedReferenceModes = 0;
  for (const r of referenceModes) {
    const hadOriginal = r.variableId != null;
    r.variableId = via(r.variableId);
    if (hadOriginal && r.variableId == null) unattachedReferenceModes++;
  }

  // backingLinks remapped last (references everything above). A
  // feedback_loop target's id is content-derived from causal-link ids
  // (loops.js's stableId), not itself a "draft id" — the interview never
  // produces one of these (conversational capture is scoped to causal
  // links and reference modes only), but pass it through unresolved
  // defensively rather than assume it can never appear.
  let droppedBackingLinks = 0;
  const backingLinks = remap('bl', draft.backingLinks || [])
    .map(a => ({
      ...a,
      recordId: via(a.recordId),
      targetId: a.targetType === 'feedback_loop' ? a.targetId : via(a.targetId),
    }))
    .filter(a => {
      const keep = a.recordId != null && a.targetId != null;
      if (!keep) droppedBackingLinks++;
      return keep;
    });

  return {
    stocks, flows, auxiliaries, constants, causalLinks: keptCausalLinks, referenceModes, goals, evidence, assumptions, backingLinks, openQuestions,
    dropped: { goals: droppedGoals, causalLinks: droppedCausalLinks, backingLinks: droppedBackingLinks, unattachedReferenceModes },
    idMap,
  };
}

// Name match used to recognise a draft element the model already has
// ("Population", "population" and "population " are the same thing; so are
// "birth rate" and "birth_rate").
export function normalizeElementName(name) {
  return String(name || '').trim().toLowerCase().replace(/[\s_-]+/g, '_');
}

const MODEL_ELEMENT_KEYS = ['stocks', 'flows', 'auxiliaries', 'constants'];

// Promote used to append every draft element, so an interview about an
// existing model created duplicates. This takes out every draft
// stock/flow/auxiliary/constant whose name the model already has and
// returns the draft-id -> existing-id mapping for remapDraftIds, so links
// to it attach to the real element. Matching is by name across all four
// kinds (a variable the interview called "auxiliary" may be a constant in
// the model — it's still the same thing to the person).
export function matchDraftToExisting(draft, model, fullDraft = draft, previouslyPromoted = new Map()) {
  const existing = new Map();
  for (const key of MODEL_ELEMENT_KEYS) {
    for (const v of model?.[key] || []) existing.set(normalizeElementName(v.name), v.id);
  }
  // Exact mappings recorded by earlier promotions also cover evidence,
  // assumptions, reference modes and causal-link records. Check the live
  // model before reusing one, since elements might have been deleted.
  const liveIds = new Set([
    'stocks', 'flows', 'auxiliaries', 'constants', 'causalLinks',
    'referenceModes', 'goals', 'evidence', 'assumptions', 'openQuestions',
  ].flatMap(key => (model?.[key] || []).map(item => item.id)));
  const preMapped = new Map([...previouslyPromoted].filter(([, id]) => liveIds.has(id)));
  // In a later promotion, new links and flows can refer to items promoted
  // earlier in the same interview. Those draft IDs are not in the filtered
  // new-only draft, so seed their IDs from the full extracted snapshot.
  for (const key of MODEL_ELEMENT_KEYS) {
    for (const item of fullDraft[key] || []) {
      const id = existing.get(normalizeElementName(item.name));
      if (id != null) preMapped.set(item.id, id);
    }
  }
  const matchedNames = [];
  const filtered = { ...draft };
  for (const key of MODEL_ELEMENT_KEYS) {
    filtered[key] = (draft[key] || []).filter(item => {
      const id = existing.get(normalizeElementName(item.name));
      if (!id) return true;
      preMapped.set(item.id, id);
      matchedNames.push(item.name);
      return false;
    });
  }
  return { draft: filtered, preMapped, matchedNames };
}

// Causal links the model already has (same from/to) aren't added again.
export function dropDuplicateLinks(links, existingLinks) {
  const seen = new Set((existingLinks || []).map(l => `${l.fromId}->${l.toId}`));
  return (links || []).filter(l => {
    const key = `${l.fromId}->${l.toId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
