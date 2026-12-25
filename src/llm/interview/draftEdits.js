// Direct edits to a saved Interview draft (the person correcting the picture
// as the interview builds it). Pure and immutable: the UI saves the returned
// state to sd_interview_sessions; the live model is not touched until the
// normal Describe formalisation is accepted.

import { normaliseDraftRole, cleanGroupName } from './formalisation.js';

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
      if (changes.group !== undefined) {
        const group = cleanGroupName(changes.group);
        if (group !== (updated.group || '')) {
          if (group) updated.group = group; else delete updated.group;
          fieldChanged = true;
        }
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
  if (state.layout && state.layout[id]) { const { [id]: _gone, ...rest } = state.layout; next.layout = rest; }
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

// ---- Drawing by hand -------------------------------------------------------
// The person adds variables and links directly, without the chat. Everything
// drawn is stated (they said it); only the AI's own additions stay inferred.

function allDraftIds(state) {
  const ids = new Set();
  for (const key of [...ELEMENT_KEYS, 'causalLinks']) {
    for (const item of state?.[key] || []) if (item?.id) ids.add(item.id);
  }
  return ids;
}

function nextHandId(state, prefix) {
  const ids = allDraftIds(state);
  let n = ids.size + 1;
  while (ids.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

const nameKey = value => String(value || '').trim().toLowerCase().replace(/[\s_]+/g, ' ');

export function draftNameTaken(state, name) {
  const key = nameKey(name);
  if (!key) return false;
  return ELEMENT_KEYS.some(k => (state?.[k] || []).some(item => nameKey(item?.name) === key));
}

// True when a DIFFERENT element already has this name (renaming must not
// merge two variables into one).
export function draftNameTakenByOther(state, id, name) {
  const key = nameKey(name);
  if (!key) return false;
  return ELEMENT_KEYS.some(k => (state?.[k] || []).some(item => item?.id !== id && nameKey(item?.name) === key));
}

// A drawn variable is a plain "factor" unless the person says it comes from
// outside the model; levels and rates are settled later, in Describe.
export function addDraftElement(state, { name, outside = false } = {}) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (!state || !clean || draftNameTaken(state, clean)) return state;
  const item = { id: nextHandId(state, 'hand_v'), name: clean, role: outside ? 'outside' : 'factor', basis: 'stated' };
  return { ...state, variables: [...(state.variables || []), item] };
}

export function draftLinkExists(state, fromId, toId) {
  return (state?.causalLinks || []).some(l => l?.fromId === fromId && l?.toId === toId);
}

export function addDraftLink(state, { fromId, toId, polarity = 'unknown', delay = 'none' } = {}) {
  if (!state || !fromId || !toId || fromId === toId) return state;
  const known = new Set();
  for (const key of ELEMENT_KEYS) for (const item of state[key] || []) if (item?.id) known.add(item.id);
  if (!known.has(fromId) || !known.has(toId) || draftLinkExists(state, fromId, toId)) return state;
  const link = {
    id: nextHandId(state, 'hand_l'), fromId, toId,
    polarity: LINK_POLARITIES.has(polarity) ? polarity : 'unknown',
    delay: LINK_DELAYS.has(delay) ? delay : 'none',
    basis: 'stated',
  };
  return { ...state, causalLinks: [...(state.causalLinks || []), link] };
}


// ---- Moving by hand --------------------------------------------------------
// Positions are saved on the draft as `layout`: { [elementId]: { x, y } },
// fractions (0 to 1) of the map's width and height, so the compact and full
// maps and a report all place a variable in the same relative spot.
const clamp01 = n => Math.min(1, Math.max(0, n));

export function moveDraftElement(state, id, { x, y } = {}) {
  if (!state || !id || !Number.isFinite(x) || !Number.isFinite(y)) return state;
  const known = ELEMENT_KEYS.some(key => (state[key] || []).some(item => item?.id === id));
  if (!known) return state;
  const spot = { x: Math.round(clamp01(x) * 1000) / 1000, y: Math.round(clamp01(y) * 1000) / 1000 };
  const old = state.layout?.[id];
  if (old && old.x === spot.x && old.y === spot.y) return state;
  return { ...state, layout: { ...(state.layout || {}), [id]: spot } };
}

// "Arrange for me": forget every hand-placed spot and go back to Loop's layout.
export function clearDraftLayout(state) {
  if (!state?.layout || Object.keys(state.layout).length === 0) return state;
  const { layout: _layout, ...rest } = state;
  return rest;
}
