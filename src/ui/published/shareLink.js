// The address of a published view, so a visitor can send exactly what they
// are looking at: the case they picked, and the slider values they moved.
//
//   ?case=<case id>&set=<constant id>:<value>&set=…
//
// Only the sliders the visitor moved are written, not every slider, so the
// link stays short and a change to the model's own defaults still shows.

// The values in the query string, as the page reads them on load. A `set`
// without a usable number is dropped rather than failing the page.
export function readShareParams(search) {
  const params = new URLSearchParams(search || '');
  const caseId = params.get('case') || null;
  const values = {};
  for (const entry of params.getAll('set')) {
    const cut = entry.lastIndexOf(':');
    if (cut <= 0) continue;
    const key = entry.slice(0, cut);
    const value = Number(entry.slice(cut + 1));
    if (key && Number.isFinite(value)) values[key] = value;
  }
  return { caseId, values };
}

// The query string for a case and the moved slider values. Empty when there
// is nothing to share (the baseline, untouched).
export function buildShareSearch(caseId, values) {
  const params = new URLSearchParams();
  if (caseId) params.set('case', caseId);
  for (const [key, value] of Object.entries(values || {})) {
    if (Number.isFinite(value)) params.append('set', `${key}:${value}`);
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

// The slider values that differ from the model's own: a slider the visitor
// set back to its default is not worth a link entry. `constants` is the
// model's constant list, and the keys are the slider ids (an element of a
// subscripted constant is keyed as `id::element`, so it is compared by id).
export function movedValues(overrides, constants) {
  const baseById = new Map((constants || []).map(c => [c.id, c.value]));
  const moved = {};
  for (const [key, value] of Object.entries(overrides || {})) {
    const id = key.split('::')[0];
    const base = baseById.get(id);
    if (typeof value === 'number' && value !== base) moved[key] = value;
  }
  return moved;
}

// Keeps only the slider values the author exposed. A link's `set` entries are
// typed into the address bar by whoever made the link, so without this a link
// could change a parameter the author chose NOT to expose (no slider, no
// note on the page) and the page would still say "the model as published".
// `exposedIds` is a Set of variable ids; an element key `id::element` is
// compared by its id.
export function onlyExposedValues(values, exposedIds) {
  const kept = {};
  for (const [key, value] of Object.entries(values || {})) {
    if (exposedIds?.has(key.split('::')[0])) kept[key] = value;
  }
  return kept;
}
