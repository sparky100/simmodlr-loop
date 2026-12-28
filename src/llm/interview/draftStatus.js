// Pure summary of an Interview draft for surfaces outside the Interview tab
// (the Design map's "unfinished Interview draft" banner).

import { draftElementList } from './formalisation.js';

export function interviewDraftSummary(state) {
  const s = state || {};
  const elements = draftElementList(s);
  const links = Array.isArray(s.causalLinks) ? s.causalLinks.length : 0;
  const count = value => (Array.isArray(value) ? value.length : 0);
  const items = elements.length + links
    + count(s.referenceModes) + count(s.goals) + count(s.assumptions)
    + count(s.evidence) + count(s.openQuestions);
  const boundary = s.boundary || {};
  const hasBoundary = ['inside', 'outside', 'leftOut'].some(key => typeof boundary[key] === 'string' && boundary[key].trim());
  const hasHypothesis = ['dynamicHypothesis', 'purpose'].some(key => typeof s[key] === 'string' && s[key].trim().length > 0);
  return {
    hasDraft: items > 0 || hasBoundary || hasHypothesis,
    elements: elements.length,
    links,
    items,
  };
}

const MODEL_ELEMENT_KEYS = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions'];
const normaliseName = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

// True when the model already holds (nearly) every variable the Interview
// draft names, however it got there: pasted into Describe, built by the MCP,
// imported, or drawn by hand. Such a draft is not "unfinished", so the banner
// and library label must not claim it is. Only the Interview's own handoff
// marks a session formalised; this covers every other route.
export function draftCoveredByModel(state, model, threshold = 0.8) {
  const draftNames = draftElementList(state).map(el => normaliseName(el.name)).filter(Boolean);
  if (draftNames.length === 0) return false;
  const present = new Set();
  for (const key of MODEL_ELEMENT_KEYS) {
    for (const el of model?.[key] || []) {
      if (el?.name) present.add(normaliseName(el.name));
      if (el?.id) present.add(normaliseName(el.id));
    }
  }
  if (present.size === 0) return false;
  const matched = draftNames.filter(name => present.has(name)).length;
  return matched / draftNames.length >= threshold;
}
