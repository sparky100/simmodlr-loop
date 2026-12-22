// AI provenance for model structure: which elements and causal links were
// produced by an AI assistant, whether the source stated or the AI inferred
// them, and whether a person has reviewed them. Stored as a top-level,
// id-keyed map in model_json, not on each element object:
//
//   provenance: {
//     elements:    { [elementId]: { feature, basis, review } },
//     causalLinks: { [linkId]:    { feature, basis, review } },
//   }
//
// Keeping it top-level leaves element schemas and the engine untouched, lets
// structural diffs ignore it, and keeps it out of the published simulator
// payload (whose SQL copies only a fixed list of top-level keys). Absence
// means no AI provenance recorded — legacy, manual and untagged imports are
// never guessed at.
//
// Pure: no React, no DOM, no storage.

export const PROVENANCE_FEATURES = Object.freeze(['describe', 'interview', 'mcp', 'external-ai']);
export const PROVENANCE_BASES = Object.freeze(['stated', 'inferred', 'unknown']);
export const PROVENANCE_REVIEWS = Object.freeze(['accepted', 'unreviewed', 'verified']);

export const PROVENANCE_ELEMENT_KEYS = Object.freeze([
  'stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions',
]);

const EMPTY = Object.freeze({ elements: Object.freeze({}), causalLinks: Object.freeze({}) });
const COLLECTIONS = ['elements', 'causalLinks'];

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function cleanEntry(raw) {
  if (!isObject(raw)) return null;
  const { feature, basis, review } = raw;
  if (!PROVENANCE_FEATURES.includes(feature)) return null;
  if (!PROVENANCE_BASES.includes(basis)) return null;
  if (!PROVENANCE_REVIEWS.includes(review)) return null;
  return { feature, basis, review };
}

/** A clean { elements, causalLinks } map; invalid entries are dropped. */
export function normaliseProvenance(raw) {
  if (!isObject(raw)) return { elements: {}, causalLinks: {} };
  const out = { elements: {}, causalLinks: {} };
  for (const collection of COLLECTIONS) {
    if (!isObject(raw[collection])) continue;
    for (const [id, rawEntry] of Object.entries(raw[collection])) {
      const entry = cleanEntry(rawEntry);
      if (entry) out[collection][id] = entry;
    }
  }
  return out;
}

function existingIds(model) {
  const elements = new Set();
  for (const key of PROVENANCE_ELEMENT_KEYS) {
    for (const item of model?.[key] || []) if (item?.id != null) elements.add(item.id);
  }
  const causalLinks = new Set();
  for (const link of model?.causalLinks || []) if (link?.id != null) causalLinks.add(link.id);
  return { elements, causalLinks };
}

/** The entry for one element or causal link, or null. */
export function provenanceFor(model, collection, id) {
  if (!COLLECTIONS.includes(collection) || id == null) return null;
  return cleanEntry(model?.provenance?.[collection]?.[id]);
}

export function hasProvenance(model) {
  const p = normaliseProvenance(model?.provenance);
  return Object.keys(p.elements).length > 0 || Object.keys(p.causalLinks).length > 0;
}

function withMap(model, map) {
  const next = { ...model };
  const entries = [...Object.values(map.elements), ...Object.values(map.causalLinks)];
  if (entries.length === 0) delete next.provenance;
  else next.provenance = map;
  return next;
}

/** Replace (or add) one entry. Invalid values leave the model unchanged. */
export function setProvenance(model, collection, id, entry) {
  if (!COLLECTIONS.includes(collection) || id == null) return model;
  const clean = cleanEntry(entry);
  if (!clean) return model;
  const map = normaliseProvenance(model?.provenance);
  map[collection] = { ...map[collection], [id]: clean };
  return withMap(model, map);
}

/** Mark an AI-tagged item as verified by the user. */
export function markProvenanceReviewed(model, collection, id) {
  const entry = provenanceFor(model, collection, id);
  if (!entry) return model;
  return setProvenance(model, collection, id, { ...entry, review: 'verified' });
}

/** Drop entries for elements or links that no longer exist. */
export function pruneProvenance(model) {
  if (!model?.provenance) return model;
  const before = normaliseProvenance(model.provenance);
  const ids = existingIds(model);
  const map = { elements: {}, causalLinks: {} };
  let changed = !isObject(model.provenance) || !isObject(model.provenance.elements) || !isObject(model.provenance.causalLinks);
  for (const collection of COLLECTIONS) {
    for (const [id, entry] of Object.entries(before[collection])) {
      if (!ids[collection].has(id)) { changed = true; continue; }
      map[collection][id] = entry;
      const raw = model.provenance?.[collection]?.[id];
      if (!raw || raw.feature !== entry.feature || raw.basis !== entry.basis || raw.review !== entry.review) changed = true;
    }
  }
  if (!changed) return model;
  return withMap(model, map);
}

/** Remove one entry (used when a link is deleted outside resolveNodesDelete). */
export function removeProvenance(model, collection, id) {
  if (!COLLECTIONS.includes(collection) || !model?.provenance?.[collection]?.[id]) return model;
  const map = normaliseProvenance(model.provenance);
  delete map[collection][id];
  return withMap(model, map);
}

// ── Summary and review list ─────────────────────────────────────────────────

export function entryNeedsReview(entry) {
  return !!entry && entry.review !== 'verified'
    && (entry.basis === 'inferred' || entry.basis === 'unknown' || entry.review === 'unreviewed');
}

export function aiProvenanceSummary(model) {
  const map = normaliseProvenance(model?.provenance);
  const ids = existingIds(model || {});
  const summary = {
    total: 0, elements: 0, causalLinks: 0,
    stated: 0, inferred: 0, unknown: 0,
    accepted: 0, unreviewed: 0, verified: 0,
    needsReview: 0,
    byFeature: Object.fromEntries(PROVENANCE_FEATURES.map(f => [f, 0])),
  };
  for (const collection of COLLECTIONS) {
    for (const [id, entry] of Object.entries(map[collection])) {
      if (model && !ids[collection].has(id)) continue;
      summary.total += 1;
      summary[collection] += 1;
      summary[entry.basis] += 1;
      summary[entry.review] += 1;
      summary.byFeature[entry.feature] += 1;
      if (entryNeedsReview(entry)) summary.needsReview += 1;
    }
  }
  return summary;
}

const ELEMENT_KIND_BY_KEY = {
  stocks: 'stock', flows: 'flow', auxiliaries: 'auxiliary',
  constants: 'constant', tableFunctions: 'tableFunction',
};

/**
 * Existing tagged elements and links with their entries, in review-first
 * order: items needing review (inferred/unknown/unreviewed and not verified)
 * first, then by name. Used by the Model panel and documentation.
 */
export function aiProvenanceItems(model) {
  const map = normaliseProvenance(model?.provenance);
  const ids = existingIds(model || {});
  const names = new Map();
  for (const key of PROVENANCE_ELEMENT_KEYS) {
    for (const item of model?.[key] || []) {
      if (item?.id != null) names.set(item.id, item.name || item.id);
    }
  }
  const items = [];
  for (const key of PROVENANCE_ELEMENT_KEYS) {
    for (const item of model?.[key] || []) {
      const entry = item?.id != null ? map.elements[item.id] : null;
      if (!entry || !ids.elements.has(item.id)) continue;
      items.push({
        kind: 'element', collection: 'elements', elementKind: ELEMENT_KIND_BY_KEY[key],
        id: item.id, name: item.name || item.id, entry, needsReview: entryNeedsReview(entry),
      });
    }
  }
  for (const link of model?.causalLinks || []) {
    const entry = link?.id != null ? map.causalLinks[link.id] : null;
    if (!entry || !ids.causalLinks.has(link.id)) continue;
    const from = names.get(link.fromId) || link.fromId;
    const to = names.get(link.toId) || link.toId;
    items.push({
      kind: 'causalLink', collection: 'causalLinks', elementKind: 'causalLink',
      id: link.id, name: `${from} → ${to}`, entry, needsReview: entryNeedsReview(entry),
    });
  }
  const order = item => (item.needsReview ? 0 : 1);
  return items.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
}

// ── Capturing provenance from AI output ────────────────────────────────────

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function sameItem(a, b) {
  return stableStringify(a) === stableStringify(b);
}

/**
 * Strip the transient `basis` field from every element and causal link,
 * returning a cleaned model plus the per-id basis map. AI responses carry
 * `"basis": "stated"|"inferred"` per item; it is never a saved model field.
 */
export function extractBasisFields(model) {
  if (!isObject(model)) return { model, basis: { elements: {}, causalLinks: {} } };
  const next = { ...model };
  const basis = { elements: {}, causalLinks: {} };
  for (const key of PROVENANCE_ELEMENT_KEYS) {
    if (!Array.isArray(model[key])) continue;
    next[key] = model[key].map(item => {
      if (!isObject(item) || !Object.prototype.hasOwnProperty.call(item, 'basis')) return item;
      const { basis: rawBasis, ...rest } = item;
      if (item.id != null && (rawBasis === 'stated' || rawBasis === 'inferred')) {
        basis.elements[item.id] = rawBasis;
      }
      return rest;
    });
  }
  if (Array.isArray(model.causalLinks)) {
    next.causalLinks = model.causalLinks.map(item => {
      if (!isObject(item) || !Object.prototype.hasOwnProperty.call(item, 'basis')) return item;
      const { basis: rawBasis, ...rest } = item;
      if (item.id != null && (rawBasis === 'stated' || rawBasis === 'inferred')) {
        basis.causalLinks[item.id] = rawBasis;
      }
      return rest;
    });
  }
  return { model: next, basis };
}

function mergeBasis(a, b) {
  return {
    elements: { ...(a?.elements || {}), ...(b?.elements || {}) },
    causalLinks: { ...(a?.causalLinks || {}), ...(b?.causalLinks || {}) },
  };
}

/** Keys of elements/links that are new or changed in `after` relative to `before`. */
export function changedTargetKeys(before, after) {
  const changed = { elements: {}, causalLinks: {} };
  for (const key of PROVENANCE_ELEMENT_KEYS) {
    const prev = new Map((before?.[key] || []).filter(x => x?.id != null).map(x => [x.id, x]));
    const seen = new Set();
    for (const item of after?.[key] || []) {
      if (item?.id == null) continue;
      seen.add(item.id);
      const old = prev.get(item.id);
      if (!old || !sameItem(old, item)) changed.elements[item.id] = true;
    }
    // Removed ids are not in the result; they need no entry. Entries are
    // pruned by the caller.
    void seen;
  }
  const prevLinks = new Map((before?.causalLinks || []).filter(x => x?.id != null).map(x => [x.id, x]));
  for (const link of after?.causalLinks || []) {
    if (link?.id == null) continue;
    const old = prevLinks.get(link.id);
    if (!old || !sameItem(old, link)) changed.causalLinks[link.id] = true;
  }
  return changed;
}

function entryFor(feature, basis, review) {
  return {
    feature,
    basis: PROVENANCE_BASES.includes(basis) ? basis : 'unknown',
    review: PROVENANCE_REVIEWS.includes(review) ? review : 'unreviewed',
  };
}

/**
 * Build the provenance map for a model accepted from an AI proposal, saved
 * from MCP, or imported with AI tags. Inline `basis` fields are stripped and
 * lifted into entries. New or changed items get a fresh entry; unchanged
 * items keep the source model's entry (including its review status).
 *
 *   source    — the model before the change (or null when there is none)
 *   model     — the model after the change
 *   feature   — 'describe' | 'interview' | 'mcp' | 'external-ai'
 *   review    — initial review state for new/changed items
 *   defaultBasis — used when an item carries no basis hint
 *   basis     — optional explicit { elements, causalLinks } hints (from ops)
 *   stampMissing — when true (default), items with no source and no existing
 *                  entry are stamped too. Set false for an untagged import
 *                  that was not declared AI-generated.
 */
export function withChangeProvenance({
  source = null, model, feature, review = 'unreviewed', defaultBasis = 'inferred',
  basis = null, stampMissing = true,
}) {
  const extracted = extractBasisFields(model);
  const next = extracted.model;
  const hints = mergeBasis(basis, extracted.basis);
  const src = source && isObject(source) ? source : null;
  const srcMap = normaliseProvenance(src?.provenance);
  const incoming = normaliseProvenance(next.provenance);
  const nextIds = existingIds(next);
  const changed = changedTargetKeys(src || {}, next);
  const map = { elements: {}, causalLinks: {} };

  for (const collection of COLLECTIONS) {
    for (const id of nextIds[collection]) {
      const isChanged = !src || changed[collection][id];
      const sameAsSource = src && !isChanged;
      if (sameAsSource && srcMap[collection][id]) {
        map[collection][id] = srcMap[collection][id];
        continue;
      }
      if (!src && incoming[collection][id]) {
        // A brand-new file/import that already carries provenance.
        map[collection][id] = incoming[collection][id];
        continue;
      }
      if (isChanged) {
        if (!src && !hints[collection][id] && !stampMissing && !incoming[collection][id]) continue;
        map[collection][id] = entryFor(feature, hints[collection][id] || defaultBasis, review);
        continue;
      }
      if (src && incoming[collection][id]) {
        map[collection][id] = incoming[collection][id];
      }
    }
  }
  return withMap(next, map);
}

/**
 * Normalise provenance on an imported model. Existing provenance entries are
 * kept; inline `basis` fields become external-ai entries; and when the user
 * declared the file AI-generated, every untagged element and link is stamped
 * as AI-generated with an unknown basis.
 */
export function applyImportProvenance(model, { aiGenerated = false, feature = 'external-ai' } = {}) {
  if (!isObject(model)) return model;
  const extracted = extractBasisFields(model);
  let next = extracted.model;
  const map = normaliseProvenance(next.provenance);
  const ids = existingIds(next);
  for (const collection of COLLECTIONS) {
    for (const id of Object.keys(extracted.basis[collection])) {
      if (!ids[collection].has(id) || map[collection][id]) continue;
      map[collection][id] = entryFor(feature, extracted.basis[collection][id], 'unreviewed');
    }
    if (aiGenerated) {
      for (const id of ids[collection]) {
        if (!map[collection][id]) map[collection][id] = entryFor(feature, 'unknown', 'unreviewed');
      }
    }
  }
  next = withMap(next, map);
  return pruneProvenance(next);
}
