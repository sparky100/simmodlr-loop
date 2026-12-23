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
