// How this browser remembers each model's canvas view (Design and Run) and
// right panel, in localStorage. Every per-model read and write is here.
import { normalizeLoopLabelMode, normalizeLoopLabelTopN, DEFAULT_LOOP_LABEL_TOP_N } from './loopLabelOverlay.js';

// 2G4 (ADR-031/UX-05): loop labels default OFF (a canvas full of R/B chips
// on top of an already-busy diagram is a lot to opt INTO, not out of) --
// same localStorage-preference convention GuidedAddFlow.jsx's own
// SHOW_ALL_KINDS_KEY already uses (a plain lazy useState initializer +
// one write-through effect, not the four-preference showCausalLinks/
// visibleTypes/structureView/flattenSubModels bundle further down, since
// this is the only one of its kind).
const LOOP_LABELS_KEY = 'sd.pref.loopLabels';

// Per-model "how I like to look at this" view preferences -- the causal-
// link overlay on/off, which kinds are shown on canvas, and the Design vs
// Amounts+Flows view. Local to this browser/device only, in localStorage
// next to explorerWidth/inspectorWidth above -- deliberately NOT part of
// the model itself: toggling "let me peek at Calculations for a second"
// shouldn't mark the model dirty, need a Save click, enter undo/redo, or
// change what a collaborator sees by default. Keyed per model.id (unlike
// explorerWidth/inspectorWidth's single global key) so different models
// remember different preferences. A model with no id yet (never saved)
// can't be meaningfully keyed -- reads/writes are both no-ops in that
// case, falling back to today's plain defaults.
// Design and the readOnly Run diagram each keep their own per-model prefs
// under sibling keys for kinds, overlays, hidden elements and folds - a
// filter set in Design should not silently change the Run diagram. The
// diagram/layout choice is the deliberate exception: both read Design's
// shared `structureView` pref (see loadStructureViewPref) so they always
// render the same position map (structureNodes vs nodes) and coordinates.
function viewPrefsKey(modelId, readOnly = false) {
  if (!modelId) return null;
  return readOnly ? `sd.runViewPrefs.${modelId}` : `sd.viewPrefs.${modelId}`;
}
// Stocks and flows are always shown (they're the backbone, and locking them
// means the canvas can never be filtered to nothing) — enforced here on
// read as well as in toggleType, so an older saved pref that hid them is
// healed rather than honoured.
export const ALWAYS_VISIBLE_KINDS = ['stock', 'flow'];
export function withBackbone(types) {
  const next = new Set(types);
  for (const k of ALWAYS_VISIBLE_KINDS) next.add(k);
  return next;
}
export function loadViewPrefs(modelId, readOnly = false) {
  const key = viewPrefsKey(modelId, readOnly);
  if (!key) return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(key));
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      showCausalLinks: !!parsed.showCausalLinks,
      visibleTypes: Array.isArray(parsed.visibleTypes) ? withBackbone(parsed.visibleTypes) : null,
      structureView: !!parsed.structureView,
      flattenSubModels: !!parsed.flattenSubModels,
      hiddenSubModelIds: Array.isArray(parsed.hiddenSubModelIds) ? new Set(parsed.hiddenSubModelIds) : null,
      showLoopLabels: typeof parsed.showLoopLabels === 'boolean' ? parsed.showLoopLabels : null,
      hiddenElementIds: Array.isArray(parsed.hiddenElementIds) ? new Set(parsed.hiddenElementIds) : null,
      loopEdgesOnly: !!parsed.loopEdgesOnly,
      // ADR-050: which loops get a label, and how many top loops.
      loopLabelMode: normalizeLoopLabelMode(parsed.loopLabelMode),
      loopLabelTopN: normalizeLoopLabelTopN(parsed.loopLabelTopN ?? DEFAULT_LOOP_LABEL_TOP_N),
      // Run-surface sub-model fold overrides: { [subModelId]: collapsed }.
      // Only read/written by a readOnly canvas (see withFoldOverride); an
      // unknown shape is ignored rather than trusted.
      subModelFoldOverride: parsed.subModelFoldOverride && typeof parsed.subModelFoldOverride === 'object' && !Array.isArray(parsed.subModelFoldOverride)
        ? Object.fromEntries(Object.entries(parsed.subModelFoldOverride).filter(([, v]) => typeof v === 'boolean'))
        : null,
    };
  } catch { return null; }
}

export function saveViewPrefs(modelId, readOnly, prefs) {
  const key = viewPrefsKey(modelId, readOnly);
  if (!key) return;
  try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* ignore */ }
}

// A read-only canvas's own fold state, applied over the model's. The model
// keeps the author's `graph.subModelLayout` (Design's fold state, and the
// default for every surface); the override records only where a reviewer
// deviated in Run — "open this box to see how it works" — so collapsing a
// box there never edits the model, adds undo history, or changes Design.
// Returns `model` unchanged when there is no override, so Design (which never
// writes one) is byte-for-byte the old path.
export const NO_FOLD_OVERRIDE = {};
export function withFoldOverride(model, override) {
  const ids = override ? Object.keys(override) : [];
  if (ids.length === 0) return model;
  const layout = { ...(model.graph?.subModelLayout || {}) };
  for (const id of ids) layout[id] = { ...layout[id], collapsed: !!override[id] };
  return { ...model, graph: { ...(model.graph || {}), subModelLayout: layout } };
}

// Legacy fallback, read only when a surface has no saved bundle yet, so
// nobody loses a setting on upgrade: the old single global loop-labels switch.
function loadLegacyLoopLabels() {
  try { return localStorage.getItem(LOOP_LABELS_KEY) === 'true'; } catch { return false; }
}

// Design and the read-only Run diagram share ONE diagram/layout choice:
// Stocks & flows renders graph.structureNodes, Full renders graph.nodes.
// Other view prefs (kinds, overlays, hidden elements, folds) stay per-surface,
// but the diagram must not be independent -- otherwise Design opens its
// arranged Stocks & flows layout while Run silently defaults to Full and
// reads the other position map, so the same model looks misaligned.
// Read from Design's view prefs for both surfaces (ignoring any older Run
// bundle's own structureView). Design's tab passes openOnStocksAndFlows, which
// is only the default for a model with no saved choice: it reopens on the
// diagram the modeller last used; a read-only canvas with no saved Design
// choice mirrors that default rather than falling back to Full.
export function loadStructureViewPref(modelId, readOnly, openOnStocksAndFlows = false) {
  const fallback = readOnly || openOnStocksAndFlows;
  if (!modelId) return fallback;
  const designPrefs = loadViewPrefs(modelId, false);
  if (designPrefs && typeof designPrefs.structureView === 'boolean') return designPrefs.structureView;
  return fallback;
}

// Run's View menu can still switch diagrams for the session; save that
// choice onto Design's shared pref (preserving every other Design setting)
// so returning to Run remembers the same diagram instead of snapping back.
export function saveSharedStructureViewPref(modelId, structureView) {
  if (!modelId) return;
  const key = viewPrefsKey(modelId, false);
  if (!key) return;
  try {
    const existing = JSON.parse(localStorage.getItem(key) || '{}');
    const base = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
    localStorage.setItem(key, JSON.stringify({ ...base, structureView: !!structureView }));
  } catch { /* ignore */ }
}
// Design always opens with loop labels off (product decision, October 2026:
// on a model with many loops they crowd the canvas); they can be switched on
// for the session from the View menu. The Run diagram keeps remembering its
// own setting.
export function loadLoopLabelsPref(modelId, readOnly) {
  if (!readOnly) return false;
  return loadViewPrefs(modelId, readOnly)?.showLoopLabels ?? loadLegacyLoopLabels();
}

// Causal links and loop labels are a coupled pair (labels annotate the
// links): links off ⇒ labels off, labels on ⇒ links on. Saved prefs from
// before the coupling — and the old global loop-labels switch — can still
// say "labels on, links off"; heal those to links ON at load, so the
// labels the user asked for are actually visible. One read returns both
// values, so the showCausalLinks/showLoopLabels initializers and the
// model.id re-sync effect can never disagree with each other.
export function loadLinkedOverlayPrefs(modelId, readOnly = false) {
  const labels = loadLoopLabelsPref(modelId, readOnly);
  // Design and the read-only Run diagram open with causal links shown when
  // the surface has no saved view yet; a saved choice (including turning
  // them off) always wins.
  const saved = loadViewPrefs(modelId, readOnly);
  const links = (saved ? !!saved.showCausalLinks : true) || labels;
  return { links, labels };
}

// Right panel (RightPanel.jsx — the unified Model/Variable tab panel) UI
// prefs: its own per-model localStorage key, sibling to viewPrefsKey above
// but deliberately separate from it — this is right-panel CHROME (width,
// open/closed, which tab was last active), not canvas rendering
// preferences, so it stays out of the viewPrefs blob and its effect deps.
// Only `width` is read/written as of Step 1; `open`/`scope` land in Step 3
// under the same key (merge-write via loadRightPanelPrefs + spread, same
// idiom loadViewPrefs uses, so an earlier-saved field
// never gets clobbered by a later save that doesn't know about it yet).
function rightPanelPrefsKey(modelId) { return modelId ? `sd.rightPanel.${modelId}` : null; }
export function loadRightPanelPrefs(modelId) {
  const key = rightPanelPrefsKey(modelId);
  if (!key) return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(key));
    return (parsed && typeof parsed === 'object') ? parsed : null;
  } catch { return null; }
}
export function saveRightPanelPrefs(modelId, patch) {
  const key = rightPanelPrefsKey(modelId);
  if (!key) return;
  try { localStorage.setItem(key, JSON.stringify({ ...loadRightPanelPrefs(modelId), ...patch })); } catch { /* ignore */ }
}
