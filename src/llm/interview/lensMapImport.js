// A causal map handed over from Lens (the sibling problem-framing app) as a
// file: variables and signed links, plus a name and what the map is about.
// Loop turns it into an Interview draft so the person can check the picture,
// add stocks, flows and numbers, and build a model. The file format is
// produced by Lens's "Build a model in Loop" button; keep `version` 1 reading
// as it is and add a new version rather than change this one.

export const LENS_MAP_FORMAT = 'lens-causal-map';
export const LENS_MAP_VERSION = 1;

export function isLensCausalMap(parsed) {
  return !!parsed && typeof parsed === 'object' && parsed.format === LENS_MAP_FORMAT;
}

const clean = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

// Returns { name, description, state, warnings } or { error }. The state is
// the shape an Interview session keeps in extracted_state.
export function lensMapToDraft(parsed) {
  if (!isLensCausalMap(parsed)) return { error: 'This is not a causal map file from Lens.' };
  if (parsed.version !== LENS_MAP_VERSION) {
    return { error: `This file is version ${parsed.version} of the Lens map format; this copy of Loop reads version ${LENS_MAP_VERSION}.` };
  }
  const warnings = [];
  const variables = [];
  const seen = new Set();
  for (const v of Array.isArray(parsed.variables) ? parsed.variables : []) {
    const id = clean(String(v?.id ?? ''));
    const name = clean(v?.name);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const description = clean(v.description);
    variables.push({ id, name, role: 'factor', basis: 'stated', ...(description ? { description } : {}) });
  }
  if (variables.length === 0) return { error: 'The file has no variables to start from.' };

  const causalLinks = [];
  const linkIds = new Set();
  let skipped = 0;
  for (const l of Array.isArray(parsed.causalLinks) ? parsed.causalLinks : []) {
    const fromId = clean(String(l?.fromId ?? ''));
    const toId = clean(String(l?.toId ?? ''));
    if (!seen.has(fromId) || !seen.has(toId) || fromId === toId) { skipped += 1; continue; }
    const polarity = l.polarity === '-' || l.polarity === '−' ? '-' : '+';
    let id = clean(String(l.id ?? '')) || `lens_l${causalLinks.length + 1}`;
    if (linkIds.has(id)) id = `${id}_${causalLinks.length + 1}`;
    linkIds.add(id);
    causalLinks.push({ id, fromId, toId, polarity, basis: 'stated' });
  }
  if (skipped > 0) warnings.push(`${skipped} link${skipped === 1 ? '' : 's'} in the file pointed at a missing variable and ${skipped === 1 ? 'was' : 'were'} left out.`);

  const description = clean(parsed.description);
  const state = { variables, causalLinks, ...(description ? { purpose: description } : {}) };
  return { name: clean(parsed.name) || 'Causal map from Lens', description, state, warnings };
}
