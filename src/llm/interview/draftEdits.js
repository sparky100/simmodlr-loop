// Direct edits to a saved Interview draft (the person correcting the picture
// as the interview builds it). Pure and immutable: the UI saves the returned
// state to sd_interview_sessions; the live model is not touched until the
// normal Describe formalisation is accepted.

import { normaliseDraftRole } from './formalisation.js';

const ELEMENT_KEYS = ['variables', 'stocks', 'flows', 'auxiliaries', 'constants'];
const LINK_POLARITIES = new Set(['+', '-', 'unknown']);
const LINK_DELAYS = new Set(['none', 'short', 'long']);

export function editDraftElement(state, id, changes) {
  if (!state || !id || !changes) return state;
  let changed = false;
  const next = { ...state };
  for (const key of ELEMENT_KEYS) {
    if (!Array.isArray(state[key])) continue;
    let keyChanged = false;
    const items = state[key].map(item => {
      if (item?.id !== id) return item;
      const updated = { ...item };
      let fieldChanged = false;
      if (typeof changes.name === 'string') {
        const name = changes.name.trim();
        if (name && name !== updated.name) { updated.name = name; fieldChanged = true; }
      }
      if (typeof changes.description === 'string') {
        const description = changes.description.trim();
        if (description !== (updated.description || '')) { updated.description = description; fieldChanged = true; }
      }
      if (changes.role !== undefined) {
        const role = normaliseDraftRole(changes.role);
        if (role !== (updated.role || 'factor')) { updated.role = role; fieldChanged = true; }
      }
      if (!fieldChanged) return item;
      updated.basis = 'stated';
      keyChanged = true;
      return updated;
    });
    if (keyChanged) {
      next[key] = items;
      changed = true;
    }
  }
  return changed ? next : state;
}

export function removeDraftElement(state, id) {
  if (!state || !id) return state;
  const exists = ELEMENT_KEYS.some(key => (state[key] || []).some(item => item?.id === id));
  if (!exists) return state;
  const removedLinkIds = new Set((state.causalLinks || [])
    .filter(link => link && (link.fromId === id || link.toId === id))
    .map(link => link.id)
    .filter(Boolean));
  const removedTargetIds = new Set([id, ...removedLinkIds]);
  const next = { ...state };
  for (const key of ELEMENT_KEYS) {
    if (Array.isArray(state[key])) next[key] = state[key].filter(item => item?.id !== id);
  }
  next.causalLinks = (state.causalLinks || []).filter(link => !removedLinkIds.has(link?.id) && link?.fromId !== id && link?.toId !== id);
  next.referenceModes = (state.referenceModes || []).map(mode => (mode?.variableId === id ? { ...mode, variableId: null } : mode));
  next.goals = (state.goals || []).map(goal => (goal?.variableId === id ? { ...goal, variableId: null } : goal));
  next.backingLinks = (state.backingLinks || []).filter(link => !removedTargetIds.has(link?.targetId));
  return next;
}

export function editDraftLink(state, linkId, changes) {
  if (!state || !linkId || !changes) return state;
  const link = (state.causalLinks || []).find(item => item?.id === linkId);
  if (!link) return state;
  const updated = { ...link };
  if (LINK_POLARITIES.has(changes.polarity)) updated.polarity = changes.polarity;
  if (LINK_DELAYS.has(changes.delay)) updated.delay = changes.delay;
  updated.basis = 'stated';
  if (JSON.stringify(updated) === JSON.stringify(link)) return state;
  return { ...state, causalLinks: state.causalLinks.map(item => (item?.id === linkId ? updated : item)) };
}

export function removeDraftLink(state, linkId) {
  if (!state || !linkId) return state;
  if (!(state.causalLinks || []).some(link => link?.id === linkId)) return state;
  return {
    ...state,
    causalLinks: (state.causalLinks || []).filter(link => link?.id !== linkId),
    backingLinks: (state.backingLinks || []).filter(link => link?.targetId !== linkId),
  };
}

// "This is right" on an inferred item: the person has checked it, so it is
// now stated. Nothing else about the item changes.
export function confirmDraftElement(state, id) {
  if (!state || !id) return state;
  let changed = false;
  const next = { ...state };
  for (const key of ELEMENT_KEYS) {
    if (!Array.isArray(state[key])) continue;
    if (!state[key].some(item => item?.id === id && item.basis !== 'stated')) continue;
    next[key] = state[key].map(item => (item?.id === id ? { ...item, basis: 'stated' } : item));
    changed = true;
  }
  return changed ? next : state;
}

export function confirmDraftLink(state, id) {
  if (!state || !id || !Array.isArray(state.causalLinks)) return state;
  if (!state.causalLinks.some(link => link?.id === id && link.basis !== 'stated')) return state;
  return { ...state, causalLinks: state.causalLinks.map(link => (link?.id === id ? { ...link, basis: 'stated' } : link)) };
}
