// Pure summary of an Interview draft for surfaces outside the Interview tab
// (the Design map's "unfinished Interview draft" banner).

import { draftElementList, mergeDraftExtras } from './formalisation.js';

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
const EXTRA_KEYS = ['causalLinks', 'referenceModes', 'goals', 'evidence', 'assumptions', 'openQuestions', 'backingLinks'];
const normaliseName = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

// True when the model already holds everything the Interview draft would add,
// however it got there: pasted into Describe, built by the MCP, imported, or
// drawn by hand. Only the Interview's own handoff marks a session formalised,
// so this covers every other route. "Everything" means every named variable,
// every causal link, reference mode, goal, assumption, evidence record and
// open question (checked by running the same merge the handoff uses and seeing
// whether it would add anything), and a model description where the draft has
// a purpose. A draft that only reuses the model's variable names while adding
// links, a purpose or reference modes is still unfinished.
export function draftCoveredByModel(state, model) {
  const draftNames = draftElementList(state).map(el => normaliseName(el.name)).filter(Boolean);
  if (draftNames.length === 0) return false;
  const present = new Set();
  for (const key of MODEL_ELEMENT_KEYS) {
    for (const el of model?.[key] || []) {
      if (el?.name) present.add(normaliseName(el.name));
    }
  }
  if (!draftNames.every(name => present.has(name))) return false;
  const purpose = typeof state?.purpose === 'string' ? state.purpose.trim() : '';
  if (purpose && !(typeof model?.description === 'string' && model.description.trim())) return false;
  const merged = mergeDraftExtras(model, state, model);
  return EXTRA_KEYS.every(key => (merged?.[key] || []).length === (model?.[key] || []).length);
}
