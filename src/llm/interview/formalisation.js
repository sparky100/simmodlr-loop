// Pure helpers for turning an interview's qualitative map into display text,
// loop chains and a formal Describe handoff. The interview draft stores
// concepts + causal links; stock/flow/auxiliary/constant kinds are assigned
// only when formalising into a model (see defaultExtractModel).

import { defaultExtractModel } from './strategyInterface.js';
import { assumptionNameFromText } from '../../engine/recordName.js';

export const DRAFT_ROLE_LABELS = {
  accumulates: 'Accumulates',
  rate: 'Rate',
  outside: 'Outside input',
  factor: 'Factor',
};

const ROLE_ALIASES = new Map([
  ['accumulates', 'accumulates'],
  ['accumulate', 'accumulates'],
  ['accumulation', 'accumulates'],
  ['accumulating', 'accumulates'],
  ['stock', 'accumulates'],
  ['rate', 'rate'],
  ['flow', 'rate'],
  ['outside', 'outside'],
  ['exogenous', 'outside'],
  ['external', 'outside'],
  ['input', 'outside'],
  ['constant', 'outside'],
  ['parameter', 'outside'],
  ['factor', 'factor'],
  ['auxiliary', 'factor'],
  ['variable', 'factor'],
]);

// An optional section name ("Policy and funding") a variable belongs to, used
// only to organise the picture. Short, single line, no case folding.
export const MAX_GROUP_NAME = 40;
export function cleanGroupName(raw) {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  return s.length > MAX_GROUP_NAME ? s.slice(0, MAX_GROUP_NAME).trim() : s;
}

export function normaliseDraftRole(raw) {
  const key = String(raw || '').trim().toLowerCase();
  return ROLE_ALIASES.get(key) || 'factor';
}

// Unified element list for the interview draft pane and review preview. It
// accepts a new-style draft (variables with role hints), a legacy draft
// (stocks/flows/variables) or a formalised model fragment, so an old saved
// interview keeps working without showing model-schema headings.
export function draftElementList(state) {
  const out = [];
  const seen = new Set();
  const add = (item, rawRole, key) => {
    if (!item?.id || seen.has(item.id)) return;
    seen.add(item.id);
    const role = normaliseDraftRole(item.role || (key === 'stocks' ? 'stock' : key === 'flows' ? 'flow' : item.type || rawRole));
    out.push({
      id: item.id,
      name: item.name || item.id,
      description: typeof item.description === 'string' ? item.description.trim() : '',
      role,
      roleLabel: DRAFT_ROLE_LABELS[role],
      basis: item.basis === 'stated' || item.basis === 'inferred' ? item.basis : null,
      units: typeof item.units === 'string' ? item.units.trim() : '',
      value: item.value,
      group: cleanGroupName(item.group),
    });
  };
  for (const item of state?.variables || []) add(item, item.role || item.type, 'variables');
  for (const item of state?.stocks || []) add(item, 'accumulates', 'stocks');
  for (const item of state?.flows || []) add(item, 'rate', 'flows');
  for (const item of state?.auxiliaries || []) add(item, 'factor', 'auxiliaries');
  for (const item of state?.constants || []) add(item, 'outside', 'constants');
  return out;
}

export function draftElementNameMap(state) {
  const map = new Map();
  for (const item of draftElementList(state)) map.set(item.id, item.name);
  return map;
}

// Closed causal loops in the draft, deterministic from the captured links.
// Only simple elementary cycles are returned, starting at their first node
// in element order so each loop appears once.
export function draftLoops(state, { limit = 12 } = {}) {
  const elements = draftElementList(state);
  const byId = new Map(elements.map(e => [e.id, e]));
  const indexOf = new Map(elements.map((e, i) => [e.id, i]));
  const adj = new Map(elements.map(e => [e.id, []]));
  for (const link of state?.causalLinks || []) {
    if (!link?.fromId || !link?.toId || link.fromId === link.toId) continue;
    if (!byId.has(link.fromId) || !byId.has(link.toId)) continue;
    adj.get(link.fromId).push({ to: link.toId, link });
  }
  const loops = [];
  const seen = new Set();
  const counters = { reinforcing: 0, balancing: 0, unknown: 0 };
  const make = (pathNodeIds, edges) => {
    const nodeIds = [...pathNodeIds];
    const key = `${nodeIds.join('>')}|${edges.map(e => e.link?.id || `${e.link?.fromId}->${e.link?.toId}`).join(',')}`;
    if (seen.has(key)) return;
    seen.add(key);
    let unknown = false;
    let negatives = 0;
    let inferred = 0;
    for (const edge of edges) {
      const polarity = edge.link?.polarity;
      if (polarity === '-') negatives += 1;
      else if (polarity !== '+') unknown = true;
      if (edge.link?.basis === 'inferred') inferred += 1;
    }
    const kind = unknown ? 'unknown' : (negatives % 2 === 1 ? 'balancing' : 'reinforcing');
    counters[kind] += 1;
    const prefix = kind === 'reinforcing' ? 'R' : kind === 'balancing' ? 'B' : '?';
    const names = nodeIds.map(id => byId.get(id)?.name || id);
    loops.push({
      id: `${prefix}${counters[kind]}`,
      kind,
      kindLabel: kind === 'unknown' ? 'polarity unresolved' : kind,
      chain: `${names.join(' → ')} → ${names[0]}`,
      signedChain: `${names.map((n, i) => `${n} -(${edges[i].link?.polarity === '+' || edges[i].link?.polarity === '-' ? edges[i].link.polarity : '?'})->`).join(' ')} ${names[0]}`,
      nodeIds,
      linkIds: edges.map(e => e.link?.id).filter(Boolean),
      inferredCount: inferred,
      unknownSign: unknown,
      nodeNames: names,
      signs: edges.map(e => (e.link?.polarity === '+' || e.link?.polarity === '-' ? e.link.polarity : '?')),
    });
  };
  for (let si = 0; si < elements.length && loops.length < limit; si++) {
    const start = elements[si].id;
    const pathNodes = [start];
    const pathEdges = [];
    const visited = new Set([start]);
    const dfs = current => {
      if (loops.length >= limit) return;
      for (const edge of adj.get(current) || []) {
        if (edge.to === start) {
          make(pathNodes, [...pathEdges, edge]);
          if (loops.length >= limit) return;
          continue;
        }
        const ti = indexOf.get(edge.to);
        if (ti === undefined || ti < si || visited.has(edge.to)) continue;
        visited.add(edge.to);
        pathNodes.push(edge.to);
        pathEdges.push(edge);
        dfs(edge.to);
        pathNodes.pop();
        pathEdges.pop();
        visited.delete(edge.to);
      }
    };
    dfs(start);
  }
  return loops;
}

// Shape sent to Describe for formalisation. Keeps ids, names, descriptions,
// role hints, causal links, boundary/hypothesis and provenance so Describe can
// build the formal model without inventing or losing the interview's picture.
export function draftSnapshot(state, {
  maxElements = 150,
  maxLinks = 300,
  maxLoops = 20,
  maxRecords = 40,
  descriptionLimit = 240,
} = {}) {
  const clip = (value, length) => {
    const s = String(value ?? '').replace(/\s+/g, ' ').trim();
    return s.length > length ? `${s.slice(0, length - 1)}…` : s;
  };
  const allElements = draftElementList(state);
  const elements = allElements.slice(0, maxElements).map(e => ({
    id: e.id,
    name: e.name,
    description: clip(e.description, descriptionLimit),
    role: e.role,
    ...(e.units ? { units: e.units } : {}),
    ...(e.value !== undefined && e.value !== null && e.value !== '' ? { value: e.value } : {}),
    ...(e.basis ? { basis: e.basis } : {}),
  }));
  const names = new Map(allElements.map(e => [e.id, e.name]));
  const allLinks = (state?.causalLinks || []).filter(l => l?.id);
  const causalLinks = allLinks.slice(0, maxLinks).map(l => ({
    id: l.id,
    fromId: l.fromId,
    toId: l.toId,
    from: names.get(l.fromId) || l.fromId,
    to: names.get(l.toId) || l.toId,
    polarity: l.polarity || 'unknown',
    ...(l.delay && l.delay !== 'none' ? { delay: l.delay } : {}),
    ...(typeof l.confidence === 'number' ? { confidence: l.confidence } : {}),
    ...(l.basis ? { basis: l.basis } : {}),
  }));
  const allLoops = draftLoops(state);
  const loops = allLoops.slice(0, maxLoops).map(l => ({
    id: l.id,
    kind: l.kind,
    chain: l.chain,
    inferredLinks: l.inferredCount,
  }));
  const slice = (items, cap) => (Array.isArray(items) ? items.slice(0, cap) : []);
  const referenceModes = slice(state?.referenceModes, maxRecords).map(r => ({
    ...r,
    description: clip(r.description, descriptionLimit),
    trendSketch: clip(r.trendSketch, 160),
  }));
  const goals = slice(state?.goals, maxRecords);
  const evidence = slice(state?.evidence, maxRecords).map(e => ({
    ...e,
    description: clip(e.description, descriptionLimit),
    source: clip(e.source, 160),
  }));
  const assumptions = slice(state?.assumptions, maxRecords).map(a => ({ ...a, text: clip(a.text, descriptionLimit) }));
  const backingLinks = slice(state?.backingLinks, maxRecords * 3);
  const openQuestions = slice(state?.openQuestions, maxRecords).map(q => ({ ...q, text: clip(q.text, descriptionLimit) }));
  const omitted = {};
  const note = (key, all, kept) => { if (all.length > kept.length) omitted[key] = all.length - kept.length; };
  note('elements', allElements, elements);
  note('causalLinks', allLinks, causalLinks);
  note('loops', allLoops, loops);
  note('referenceModes', state?.referenceModes || [], referenceModes);
  note('goals', state?.goals || [], goals);
  note('evidence', state?.evidence || [], evidence);
  note('assumptions', state?.assumptions || [], assumptions);
  note('backingLinks', state?.backingLinks || [], backingLinks);
  note('openQuestions', state?.openQuestions || [], openQuestions);
  return {
    boundary: {
      inside: state?.boundary?.inside || '',
      outside: state?.boundary?.outside || '',
      leftOut: state?.boundary?.leftOut || '',
    },
    dynamicHypothesis: state?.dynamicHypothesis || '',
    purpose: state?.purpose || '',
    elements,
    causalLinks,
    loops,
    referenceModes,
    goals,
    evidence,
    assumptions,
    backingLinks,
    openQuestions,
    ...(Object.keys(omitted).length ? { omitted } : {}),
  };
}

const ELEMENT_KEYS = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions'];
const normName = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

function uniqueId(preferred, used) {
  const base = String(preferred || 'item');
  if (!used.has(base)) return base;
  for (let i = 2; i < 10000; i++) {
    const next = `${base}_${i}`;
    if (!used.has(next)) return next;
  }
  return `${base}_x`;
}

// Merge the qualitative draft's non-element records (reference modes, goals,
// assumptions, evidence, backing links, open questions) into a Describe
// candidate, and carry the draft's stated/inferred basis onto mapped
// elements and links. Elements themselves are built by Describe (with kinds,
// units and equations); any draft causal link Describe omitted is restored when
// both ends still exist so the interview's structure is not silently dropped.
export function mergeDraftExtras(candidate, draftState, sourceModel = null) {
  if (!candidate || !draftState) return candidate;
  const draftModel = defaultExtractModel({ extractedState: draftState });
  const source = sourceModel || {};
  const out = { ...candidate };
  const usedElementIds = new Set();
  const candidateByName = new Map();
  const candidateById = new Map();
  for (const key of ELEMENT_KEYS) {
    out[key] = (candidate[key] || []).map(item => ({ ...item }));
    for (const item of out[key]) {
      if (!item?.id) continue;
      usedElementIds.add(item.id);
      candidateById.set(item.id, { key, item });
      if (item.name) candidateByName.set(normName(item.name), { key, item });
    }
  }
  const sourceElementIds = new Set();
  const sourceByName = new Map();
  for (const key of ELEMENT_KEYS) {
    for (const item of source[key] || []) {
      if (!item?.id) continue;
      sourceElementIds.add(item.id);
      if (item.name) sourceByName.set(normName(item.name), item.id);
    }
  }
  const elementMap = new Map();
  const draftBasis = new Map();
  for (const key of ['stocks', 'flows', 'auxiliaries', 'constants']) {
    for (const item of draftModel[key] || []) {
      if (!item?.id) continue;
      const matched = candidateById.get(item.id)
        || (item.name ? candidateByName.get(normName(item.name)) : null)
        || (item.name && sourceByName.has(normName(item.name)) ? candidateById.get(sourceByName.get(normName(item.name))) : null);
      if (matched) elementMap.set(item.id, matched.item.id);
      if (item.basis === 'stated' || item.basis === 'inferred') draftBasis.set(item.id, item.basis);
    }
  }
  // Carry the draft's basis onto new candidate elements (never re-tag an
  // element that existed in the source model).
  for (const [draftId, basis] of draftBasis) {
    const targetId = elementMap.get(draftId);
    if (!targetId || sourceElementIds.has(targetId)) continue;
    const found = candidateById.get(targetId);
    if (found) found.item.basis = basis;
  }

  // Existing candidate/source links by id and endpoint pair.
  out.causalLinks = (candidate.causalLinks || []).map(link => ({ ...link }));
  const usedLinkIds = new Set(out.causalLinks.map(l => l?.id).filter(Boolean));
  const sourceLinkIds = new Set((source.causalLinks || []).map(l => l?.id).filter(Boolean));
  const linkById = new Map(out.causalLinks.filter(l => l?.id).map(l => [l.id, l]));
  const linkByPair = new Map(out.causalLinks.filter(l => l?.fromId && l?.toId).map(l => [`${l.fromId}->${l.toId}`, l]));
  const linkMap = new Map();
  for (const draftLink of draftModel.causalLinks || []) {
    if (!draftLink?.fromId || !draftLink?.toId) continue;
    const fromId = elementMap.get(draftLink.fromId);
    const toId = elementMap.get(draftLink.toId);
    if (!fromId || !toId) continue;
    const pair = `${fromId}->${toId}`;
    let target = (draftLink.id && linkById.get(draftLink.id))
      || linkByPair.get(pair)
      || null;
    if (!target) {
      const id = uniqueId(draftLink.id || `cl_${fromId}_${toId}`, usedLinkIds);
      const { basis: _basis, ...rest } = draftLink;
      target = { ...rest, id, fromId, toId, polarity: draftLink.polarity || 'unknown' };
      out.causalLinks.push(target);
      usedLinkIds.add(id);
      linkById.set(id, target);
      linkByPair.set(pair, target);
    }
    if (draftLink.id) linkMap.set(draftLink.id, target.id);
    if ((draftLink.basis === 'stated' || draftLink.basis === 'inferred') && !sourceLinkIds.has(target.id)) {
      linkById.get(target.id).basis = draftLink.basis;
    }
  }

  // Reference modes, goals, evidence/assumptions and their backing links.
  const mergeById = (existing, incoming, { prepare, same }) => {
    const list = Array.isArray(existing) ? existing.map(item => ({ ...item })) : [];
    const used = new Set(list.map(i => i?.id).filter(Boolean));
    const byId = new Map(list.filter(i => i?.id).map(i => [i.id, i]));
    for (const raw of incoming || []) {
      if (!raw) continue;
      const item = prepare(raw);
      if (!item) continue;
      if (item.id && byId.has(item.id)) continue;
      if (same && list.some(e => same(e, item))) continue;
      if (item.id) {
        item.id = uniqueId(item.id, used);
        used.add(item.id);
      }
      list.push(item);
      if (item.id) byId.set(item.id, item);
    }
    return list;
  };

  const draftRecordIds = new Map();
  const existingEvidenceIds = new Set((out.evidence || []).map(e => e?.id).filter(Boolean));
  const existingAssumptionIds = new Set((out.assumptions || []).map(a => a?.id).filter(Boolean));
  for (const ev of draftState.evidence || []) if (ev?.id && existingEvidenceIds.has(ev.id)) draftRecordIds.set(ev.id, ev.id);
  for (const as of draftState.assumptions || []) if (as?.id && existingAssumptionIds.has(as.id)) draftRecordIds.set(as.id, as.id);

  out.evidence = mergeById(out.evidence, draftState.evidence, {
    prepare: ev => (ev?.id ? { ...ev } : null),
    same: (a, b) => a.description === b.description && a.source === b.source && a.type === b.type,
  });
  out.assumptions = mergeById(out.assumptions, draftState.assumptions, {
    prepare: a => (a?.id ? {
      ...a,
      name: (typeof a.name === 'string' && a.name.trim()) || assumptionNameFromText(a.text, 'Assumption'),
    } : null),
    same: (a, b) => a.text === b.text && a.name === b.name,
  });
  // If an incoming record was given a fresh id on collision, map it from its
  // original id so backing links still find it.
  for (const raw of draftState.evidence || []) {
    if (!raw?.id || draftRecordIds.has(raw.id)) continue;
    const found = out.evidence.find(e => e.description === raw.description && e.source === raw.source && e.type === raw.type);
    if (found?.id) draftRecordIds.set(raw.id, found.id);
  }
  for (const raw of draftState.assumptions || []) {
    if (!raw?.id || draftRecordIds.has(raw.id)) continue;
    const found = out.assumptions.find(a => a.text === raw.text);
    if (found?.id) draftRecordIds.set(raw.id, found.id);
  }

  out.referenceModes = mergeById(out.referenceModes, draftState.referenceModes, {
    prepare: rm => (rm ? { ...rm, variableId: rm.variableId == null ? null : (elementMap.get(rm.variableId) ?? null) } : null),
    same: (a, b) => a.variableId === b.variableId && (a.description || a.trendSketch) === (b.description || b.trendSketch),
  });
  out.goals = mergeById(out.goals, draftState.goals, {
    prepare: g => {
      if (!g) return null;
      const variableId = elementMap.get(g.variableId);
      return variableId ? { ...g, variableId } : null;
    },
    same: (a, b) => a.variableId === b.variableId && a.label === b.label && a.metric === b.metric && a.operator === b.operator && a.target === b.target,
  });
  out.openQuestions = mergeById(out.openQuestions, draftState.openQuestions, {
    prepare: q => (q?.id ? { ...q } : null),
    same: (a, b) => a.text === b.text,
  });

  const targetMap = new Map([...elementMap]);
  for (const [draftId, liveId] of linkMap) targetMap.set(draftId, liveId);
  out.backingLinks = mergeById(out.backingLinks, draftState.backingLinks, {
    prepare: bl => {
      if (!bl) return null;
      const recordId = draftRecordIds.get(bl.recordId) || bl.recordId;
      const targetId = bl.targetType === 'feedback_loop' ? bl.targetId : (targetMap.get(bl.targetId) ?? null);
      if (!recordId || !targetId) return null;
      return { ...bl, recordId, targetId };
    },
    same: (a, b) => a.recordType === b.recordType && a.recordId === b.recordId && a.targetType === b.targetType && a.targetId === b.targetId,
  });

  return out;
}
