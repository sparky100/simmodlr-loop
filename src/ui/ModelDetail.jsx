import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useMediaQuery } from './shared/useMediaQuery.js';
import { getModel, updateModel, updateModelField, createModelVersion, getScenarios, updateScenario, getMyCollaboratorRole, duplicateModel } from '../db/models.js';
import * as dbModels from '../db/models.js';
import { interviewDraftSummary, draftCoveredByModel } from '../llm/interview/draftStatus.js';
import { getSimulatorSettings, saveSimulatorSettings } from '../db/publishedSimulators.js';
import { renameOverrideKeys, renameOverrideKeyList } from '../engine/subscriptElements.js';
import { createModelExport } from '../db/modelTransfer.js';
import { validateModel } from '../engine/validator.js';
import { aiProvenanceSummary } from '../engine/provenance.js';
import { simulationSignature } from '../engine/modelTests.js';
import { loadLastSavedRun } from './execute/lastSavedRun.js';
import { normalizeSubModels } from '../engine/modelNormalize.js';
import { ensureImportedModelLayout } from './visual-designer/layoutPipeline.js';
import { modelJsonToXmileWithReport } from '../engine/xmile.js';
const FormsEditor = lazyScreen(() => import('./editors/FormsEditor.jsx'));
const TableTab = lazyScreen(() => import('./editors/TableTab.jsx'));
const VisualDesigner = lazyScreen(() => import('./visual-designer/VisualDesigner.jsx'));
const AIDesigner = lazyScreen(() => import('./ai-designer/AIDesigner.jsx'));
const InterviewDesigner = lazyScreen(() => import('./interview-designer/InterviewDesigner.jsx'));
const SharedInterviewDraft = lazyScreen(() => import('./interview-designer/SharedInterviewDraft.jsx'));
const AskPanel = lazyScreen(() => import('./ask-designer/AskPanel.jsx'));
const ExecuteShell = lazyScreen(() => import('./execute/ExecuteShell.jsx'));
const ResultsShell = lazyScreen(() => import('./execute/ResultsShell.jsx'));
import { useRunComparison } from './execute/useRunComparison.js';
import { useSimulation } from './execute/useSimulation.js';
import { runConfigFor } from './execute/FitToDataPanel.jsx';
const VersionHistoryPanel = lazyScreen(() => import('./shared/VersionHistoryPanel.jsx'));
const CollaboratorsPanel = lazyScreen(() => import('./shared/CollaboratorsPanel.jsx'));
import SaveConflictDialog from './shared/SaveConflictDialog.jsx';
import ModelHealthBanner from './shared/ModelHealthBanner.jsx';
import OverviewTab from './overview/OverviewTab.jsx';
import { useModelHistory } from './shared/useModelHistory.js';
import TopBarActions from './shared/TopBarActions.jsx';
import ModelNavigation from './shared/ModelNavigation.jsx';
import { lazyScreen } from './shared/lazyScreen.jsx';
import t from './shared/tokens.js';
import { useTheme } from './shared/ThemeContext.jsx';
import { IconLock, IconUndo, IconRedo, IconSave } from './shared/Icon.jsx';
import DismissibleHint from './shared/DismissibleHint.jsx';
import ConfirmDialog from './shared/ConfirmDialog.jsx';
import AIProvenanceReviewDialog from './shared/AIProvenanceReviewDialog.jsx';
import { CommentsProvider } from './shared/CommentsContext.jsx';

// Recursively finds every non-finite number (NaN/Infinity) in a model,
// reporting its path — JSON.stringify silently turns any of these into
// `null`, which is easy to miss since the export otherwise "succeeds".
// A transient invalid numeric input (e.g. TableTab's bare Number(e.target.
// value) producing NaN for a lone "-" mid-edit) can end up saved this way.
export function findNonFiniteNumbers(value, path = '') {
  const bad = [];
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) bad.push(path || '(root)');
    return bad;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => bad.push(...findNonFiniteNumbers(v, `${path}[${i}]`)));
    return bad;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      bad.push(...findNonFiniteNumbers(v, path ? `${path}.${k}` : k));
    }
  }
  return bad;
}

// Turns a findNonFiniteNumbers path like "constants[2].value" into
// "kappa (value)" — the array index alone means nothing to a user staring
// at an export-blocked dialog; the variable's own name (looked up the same
// way integrator.js builds its id->name map, just keyed by array index
// here since the path already gives us that) does.
function describeBadPath(exportable, path) {
  const m = /^([a-zA-Z]+)\[(\d+)\]\.?(.*)$/.exec(path);
  if (!m) return path;
  const [, arrayKey, indexStr, rest] = m;
  const item = exportable[arrayKey]?.[Number(indexStr)];
  if (!item?.name) return path;
  return rest ? `${item.name} (${rest})` : item.name;
}

// The Help Assistant's tab vocabulary (src/ui/shared/HelpAssistant.jsx's
// SUGGESTED_QUESTIONS keys and getWorkflowMode): one key per Design
// sub-tab, one per Run sub-tab, and the top-level tab's own key for the
// tabs that have no sub-tabs worth telling apart. Exported for unit
// testing — see tests/ui/ModelDetail.helpAssistantTab.test.js.
const HELP_TAB_BY_AUTHORING_MODE = { table: 'table', visual: 'draw', forms: 'define', ai: 'describe', ask: 'ask' };
const HELP_TAB_BY_EXECUTE_TAB = { run: 'run', sensitivity: 'sensitivity', scenarios: 'scenarios', fit: 'fit', tests: 'tests', loops: 'dominance', ai: 'aiInsights' };
export function helpAssistantTab(activeView, authoringMode, executeTab) {
  if (activeView === 'model') return HELP_TAB_BY_AUTHORING_MODE[authoringMode] || 'draw';
  if (activeView === 'interview') return 'interview';
  if (activeView === 'execute') return HELP_TAB_BY_EXECUTE_TAB[executeTab] || 'run';
  return activeView || null;
}

// The Design sub-tab last picked on this device for a model, so Design
// reopens where you left off. Only a click on a sub-tab is remembered.
const DESIGN_TABS = ['ai', 'visual', 'table', 'forms', 'ask'];
const designTabStorageKey = modelId => `sd.designTab.${modelId}`;
function loadDesignTab(modelId) {
  try { const v = localStorage.getItem(designTabStorageKey(modelId)); return DESIGN_TABS.includes(v) ? v : null; } catch { return null; }
}
function saveDesignTab(modelId, mode) {
  try { localStorage.setItem(designTabStorageKey(modelId), mode); } catch { /* best effort */ }
}

const interviewBannerStorageKey = modelId => `sd.interviewDraftDismissed.${modelId}`;
function loadDismissedInterviewKey(modelId) {
  try { return localStorage.getItem(interviewBannerStorageKey(modelId)) || null; } catch { return null; }
}
const interviewBannerKey = pending => (pending ? `${pending.id}:${pending.updatedAt}` : null);
// Some ModelDetail tests replace db/models.js with only the calls they exercise;
// reading a missing mock export throws in Vitest, so keep this optional lookup
// defensive rather than making every unrelated test mock the interview queries.
function optionalDbExport(name) {
  try { return dbModels[name]; } catch { return null; }
}

// Matches a keydown event against the global model-level undo/redo
// shortcut, returning 'undo' | 'redo' | null. Exported for unit testing —
// see tests/ui/ModelDetail.undoRedoShortcut.test.js.
//
// e.key is 'Z' (uppercase) when Shift is held, not 'z' — comparing against
// the lowercase literal directly used to make Ctrl+Shift+Z (redo) silently
// do nothing. Also exempts text-editing targets (input/textarea/
// contentEditable): without that, Ctrl+Z while typing in an equation or
// description field triggered a model-level undo instead of the field's
// own native undo, with no way to get the native behavior back.
export function matchUndoRedoShortcut(e) {
  if (!(e.ctrlKey || e.metaKey)) return null;
  const key = e.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return null;
  const target = e.target;
  const tag = target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return null;
  return (key === 'y' || e.shiftKey) ? 'redo' : 'undo';
}

// PR 2E2 (D4): autosave debounce/backoff timing.
const AUTOSAVE_DEBOUNCE_MS = 2500;
const AUTOSAVE_RETRY_DELAYS_MS = [5000, 15000, 60000]; // 5s / 15s / 60s, capped

// "Saved" -> "Saved · 2m ago", lazily -- exported for unit testing.
export function formatSavedAgo(savedAtMs, nowMs) {
  if (!savedAtMs) return 'Saved';
  const mins = Math.floor((nowMs - savedAtMs) / 60000);
  if (mins < 1) return 'Saved';
  if (mins < 60) return `Saved · ${mins}m ago`;
  return `Saved · ${Math.floor(mins / 60)}h ago`;
}

// 3B (CR-17): re-hydrates a restored version checkpoint into the same
// flattened shape the mount-time loader and handleConflictTakeTheirs build.
// A checkpoint's raw model_json carries name/description but NOT
// id/is_public/is_locked (they're row-level state, not versioned content),
// so passing it bare to handleModelChange left the Public/Locked badges and
// the lock guard running against undefined until a reload — the exact
// hazard the loader's own comment documents, fixed for the conflict path
// but previously missed here. The CURRENT row's values are the correct
// ones to keep: restoring an old checkpoint must not flip a model's
// visibility or lock state.
export function rehydrateRestoredModel(restored, current) {
  return normalizeSubModels({ ...restored, id: current.id, is_public: current.is_public, is_locked: current.is_locked });
}

export default function ModelDetail({ modelId, userId, userEmail, userName, userAvatar, isAdmin, initialAuthoringMode, initialModelView, onSignOut, onBackToLibrary, onOpenModel }) {
  const { C: d } = useTheme();
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const [rawModel, setRawModel]     = useState(null);
  const [savedModel, setSavedModel] = useState(null);
  // Optimistic-concurrency token (ADR-023) — deliberately NOT folded into
  // `model`/`model_json`. handleSave's destructure below (and
  // VersionHistoryPanel.jsx's own, similar destructure) would otherwise bake
  // an unlisted rowVersion straight into the persisted model_json blob and
  // every saved checkpoint. It's a row-revision counter, not model content.
  const [rowVersion, setRowVersion] = useState(null);
  // { mine, latest } when handleSave hits SD_VERSION_CONFLICT — someone else
  // saved this model since it was loaded. See handleConflictKeepMine/
  // handleConflictTakeTheirs below and SaveConflictDialog.jsx.
  const [conflict, setConflict]           = useState(null);
  const [conflictBusy, setConflictBusy]   = useState(false);
  const [conflictError, setConflictError] = useState('');
  // Every model opens on Overview, on every device -- the tab isn't
  // remembered or picked by screen size. initialModelView is for callers
  // that open a specific tab on purpose (Recent runs -> Run History, a
  // card's sharing button -> Access).
  const [activeView, setActiveView] = useState(initialAuthoringMode === 'interview' ? 'interview' : (initialModelView || 'overview'));
  // Zen mode — hides the app bar/title row/pill tabs and the active
  // shell's own sub-tab row + toolbar, leaving just the Flow canvas (plus
  // a floating exit affordance, see ResultsFlowReplay.jsx). Named
  // "zenMode" rather than "focus mode" -- VisualDesigner.jsx already has
  // an unrelated concept called focus (focusNodeId, hidden-dependency
  // highlighting) and reusing the word would collide when grepping later.
  // Session-only (no localStorage persistence) -- unlike the chart-resize
  // width, this hides the Save button/validation context too, which is a
  // worse thing to have silently re-activate on a fresh page load than a
  // remembered pixel width.
  const [zenMode, setZenMode] = useState(false);
  // Design lands on the sub-tab last picked for this model, else Draw (the canvas, authoringMode 'visual'), which opens
  // on its Stocks & flows diagram (see loadStructureViewPref in
  // VisualDesigner.jsx) on every device. initialAuthoringMode overrides
  // this, e.g. ModelLibrary's create dialog opening the start option picked.
  const [authoringMode, setAuthoringMode] = useState(initialAuthoringMode && initialAuthoringMode !== 'interview' ? initialAuthoringMode : (loadDesignTab(modelId) || 'visual'));
  // The Interview's "Formalise model in Describe" hand-off: a one-shot
  // prompt Describe sends as soon as it mounts, with the interview draft
  // merged into its candidate. { id, display, prompt, handoffDraft }.
  const [describeHandoff, setDescribeHandoff] = useState(null);
  // Latest unformalised Interview draft, for the banner on the Draw map.
  // Loaded only while the map is visible so switching tabs picks up new turns.
  const [pendingInterview, setPendingInterview] = useState(null);
  const [dismissedInterviewKey, setDismissedInterviewKey] = useState(null);
  const formalisedInterviewIdsRef = useRef(new Set());
  const modelRef = useRef(null);
  const handleInterviewFormalisedRef = useRef(null);
  // A question handed from the Draw canvas's "How this works" section to
  // the Ask tab: { question, elementName }. The same shape as
  // describeHandoff — a one-shot prefill, consumed by the panel.
  const [askHandoff, setAskHandoff] = useState(null);
  // Which variable (any type FormsEditor edits — stock/flow/auxiliary/
  // constant/tableFunction) to switch to and scroll to in Define. One-shot:
  // FormsEditor clears it via onClearFocusVariable once handled.
  const [focusDefineId, setFocusDefineId] = useState(null);
  const [focusDefineFormula, setFocusDefineFormula] = useState(null);
  // Which of FormsEditor's OWN tabs (stocks/flows/.../sectors/evidence/
  // assumptions) to jump straight to — distinct from focusDefineId above,
  // which names a VARIABLE (whose tab is inferred from where it lives).
  // 'sectors' has no variable of its own to focus by id, so the
  // Sub-models dropdown's "Manage sub-models…" link (onNavigateToTab
  // below) needs this instead. Same one-shot "focus prop + onClear" shape.
  const [focusFormsTab, setFocusFormsTab] = useState(null);
  // Set when a simulation error names a variable (ExecutePanel's error
  // banner "Locate ... on canvas" link) -- switches to Draw and tells
  // VisualDesigner which node to select/focus. Same one-shot "focus prop +
  // onClear" shape as focusDefineId above, just jumping to Draw instead of
  // Define.
  const [focusVariableId, setFocusVariableId] = useState(null);
  // The Model-health banner's "review in Model panel" link (Step 5,
  // design-panel-consolidation sprint) — a monotonically increasing
  // counter rather than a boolean, so a second click while VisualDesigner
  // is already showing Health still re-fires the scroll-into-view effect
  // (a plain boolean re-set to the same `true` value would be a no-op
  // state update, React bails out, and the effect watching it wouldn't
  // re-run). VisualDesigner.jsx reads it as a one-shot "focus" signal, same
  // shape as focusVariableId above, just without a per-target id to carry.
  const [focusHealthToken, setFocusHealthToken] = useState(0);
  const [reviewProvenanceOpen, setReviewProvenanceOpen] = useState(false);
  const [loading, setLoading]       = useState(true);
  // Someone else's model (public, or shared as a viewer) opens view-only:
  // they can explore and run it but nothing is saved, and "Make a copy"
  // gives them their own editable copy. The database already refuses their
  // saves (sd_models RLS: owner or invited editor only); this makes the
  // screen say so instead of letting edits fail silently.
  const [viewOnly, setViewOnly] = useState(false);
  // Whether the signed-in user owns the model (not merely an invited
  // editor). Publishing a simulator is the owner's call — see
  // PublishedSimulatorSection.
  const [isOwner, setIsOwner] = useState(true);
  const [copyState, setCopyState] = useState(null); // null | 'copying' | 'error'
  const [loadError, setLoadError]   = useState(null);
  const [saving, setSaving]         = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [tempName, setTempName]     = useState('');
  // UX-26: the four window.confirm/window.alert sites this file used to
  // have, now all routed through the shared ConfirmDialog shell (see
  // ConfirmDialog.jsx and its render sites near the bottom of this
  // component's return). confirmingLeave is a plain boolean (its message
  // never varies); the other three carry whatever text the failure/warning
  // produced, doubling as their own "is a dialog open" flag.
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [saveError, setSaveError]         = useState('');
  const [exportBadPaths, setExportBadPaths] = useState(null);
  // What an XMILE export could not carry over exactly (shown after download).
  const [xmileExportWarnings, setXmileExportWarnings] = useState(null);
  const [exportError, setExportError] = useState('');
  const [nameSaveError, setNameSaveError] = useState('');

  // PR 2E2 (D4): autosave. 'idle' | 'saving' | 'saved' | 'retrying' — drives
  // the header status chip (see its render site below), which replaces the
  // old plain "unsaved changes" dot. lastSavedAt is updated by ANY
  // successful save (auto or manual) so the chip never lies about freshness
  // just because the two paths differ. autoSaveRetryCount both drives the
  // 5s/15s/60s backoff schedule (see the retry effect below) and, via its
  // presence in that effect's deps, re-arms the timer on every consecutive
  // failure (a plain 'retrying'->'retrying' transition wouldn't re-fire a
  // dependency-array effect on its own).
  const [autoSaveState, setAutoSaveState] = useState('idle');
  const [autoSaveRetryCount, setAutoSaveRetryCount] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState(null);
  // Bumped every 30s while autoSaveState is 'saved', purely to force
  // formatSavedAgo's re-render as the "Xm ago" text goes stale — the value
  // itself is never read.
  const [, forceSavedAgoTick] = useState(0);
  // Prevents two overlapping persistModel calls (e.g. the debounce timer
  // and a flush-on-Run landing within the same tick of each other) from
  // both hitting the network — whichever starts first wins, the other is a
  // no-op that the next debounce cycle will retry if still needed.
  const saveInFlightRef = useRef(false);

  // Simulation result — produced by Run/Sensitivity/Scenarios sub-tabs.
  // Consumed by Draw (for editor reference) and Run's Diagram view.
  const [simulationResult, setSimulationResult] = useState(null);
  // The existing Assess half-step result shares the main run's lifetime.
  const [stepRun, setStepRun] = useState(null);
  const [executeTab, setExecuteTab] = useState('run');
  // Where simulationResult came from: whether it was a slider preview,
  // and the signature of the model it ran. The Tests tab uses it to say
  // when its verdicts are about a preview or an older version of the
  // model, rather than the model as it is.
  const [resultContext, setResultContext] = useState(null);
  function handleSimulationResult(result, ctx) {
    setSimulationResult(result);
    // `model` is kept too: Design ranks the run's loops against the model
    // that produced it, so a run from before an edit is still read correctly
    // (and labelled as older).
    setResultContext(result ? { sliderRun: !!ctx?.sliderRun, scenarioName: ctx?.scenarioName || null, signature: simulationSignature(model), model } : null);
  }

  // The saved-run comparison selection, hoisted here (same reasoning as
  // simulationResult above) so the Run tab's picker and Run History's
  // picker/Compare buttons share ONE set — and so the selection survives
  // switching between those tabs, which unmounts each shell entirely.
  const runComparison = useRunComparison();

  const historyHook = useModelHistory(null);

  useEffect(() => {
    // 3B (CR-18): cancelled flag + .catch — a rejected promise used to
    // leave "Loading model…" up forever with an unhandled rejection, and
    // a navigation mid-load could apply a stale model's state. (App.jsx
    // also keys this component by modelId now, making the
    // unmount-between-models guarantee explicit — this flag is the
    // belt-and-braces for any future path that changes modelId in place.)
    let cancelled = false;
    setLoading(true);
    getModel(modelId).then(async ({ data, error }) => {
      if (cancelled) return;
      if (error || !data) { setLoadError('Failed to load model.'); setLoading(false); return; }
      // normalizeSubModels: one-time additive migration of legacy
      // sectors/sectorId to subModels/subModelId (ADR-024) — every other
      // file downstream of `model` state only ever has to know the new
      // field names.
      //
      // ensureImportedModelLayout (ADR-030): a legacy model saved before
      // auto-layout-on-import existed, or one that only ever had a few
      // variables backfilled one at a time, can still have no (or a
      // degenerate — e.g. all-(0,0)) layout. Applying the SAME SD-aware
      // pipeline used everywhere else here — rather than leaving it to
      // buildGraphFromModel's crude index-stacking fallback — means the
      // model looks right the moment it opens, not only after the user
      // notices and clicks "⇄ Auto" themselves. Applying it to `fullModel`
      // BEFORE it becomes both `rawModel` AND `savedModel` keeps isDirty
      // (below) false on open — the computed layout only actually
      // persists on the user's own next save, same as any other pending
      // edit; a read-only viewer just sees it laid out for that session.
      const canvasBounds = document.querySelector('[data-testid="design-canvas"]')?.getBoundingClientRect();
      const canvasAspectRatio = canvasBounds?.width && canvasBounds?.height
        ? canvasBounds.width / canvasBounds.height : window.innerWidth / window.innerHeight;
      const fullModel = ensureImportedModelLayout(normalizeSubModels({ ...data.model_json, id: data.id, name: data.name, description: data.description, is_public: data.is_public, is_locked: data.is_locked }), { canvasAspectRatio });
      setRawModel(fullModel);
      setSavedModel(fullModel);
      setRowVersion(data.row_version ?? null);
      historyHook.pushChange(fullModel);
      setIsOwner(!data.user_id || data.user_id === userId);
      if (data.user_id && data.user_id !== userId) {
        const role = await getMyCollaboratorRole(modelId).catch(() => null);
        if (cancelled) return;
        setViewOnly(role !== 'editor');
      }
      setLoading(false);
    }).catch(() => {
      if (cancelled) return;
      setLoadError('Failed to load model.');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [modelId]);

  const model = historyHook.model || rawModel;

  // Open on the last saved run: once the model has loaded, fetch its most
  // recent saved run so the Run screen (and Assess, Tests, Loops, Design's
  // replay) show it instead of an empty state. A run made this session
  // before the fetch returns wins — the prev ?? guards keep it.
  const modelLoaded = !loading && !!rawModel;
  useEffect(() => {
    if (!modelLoaded) return;
    let cancelled = false;
    loadLastSavedRun(modelId).then(saved => {
      if (cancelled || !saved) return;
      setSimulationResult(prev => prev ?? saved.result);
      setResultContext(prev => prev ?? saved.context);
    });
    return () => { cancelled = true; };
  }, [modelId, modelLoaded]);

  useEffect(() => {
    setDismissedInterviewKey(loadDismissedInterviewKey(modelId));
  }, [modelId]);

  // On the Draw map, point someone back to a saved but unformalised Interview
  // draft. RLS means this returns nothing for view-only visitors anyway; the
  // viewOnly guard avoids even asking.
  useEffect(() => {
    if (!modelLoaded || viewOnly) {
      setPendingInterview(null);
      return undefined;
    }
    let cancelled = false;
    async function checkInterviewDraft() {
      const fetchLatest = optionalDbExport('getLatestInterviewSession');
      if (typeof fetchLatest !== 'function') return;
      try {
        const { data } = await fetchLatest(modelId);
        if (cancelled) return;
        if (!data || data.formalised_at || formalisedInterviewIdsRef.current.has(data.id)) {
          setPendingInterview(null);
          return;
        }
        const summary = interviewDraftSummary(data.extracted_state);
        if (summary.hasDraft && draftCoveredByModel(data.extracted_state, modelRef.current)) {
          // Already in the model by another route (pasted into Describe, MCP,
          // import): not unfinished. Record it so the library label clears too.
          handleInterviewFormalisedRef.current?.(data.id);
          return;
        }
        if (!summary.hasDraft) {
          setPendingInterview(null);
          return;
        }
        setPendingInterview({ id: data.id, updatedAt: data.updated_at || '', ...summary });
      } catch {
        if (!cancelled) setPendingInterview(null);
      }
    }
    checkInterviewDraft();
    return () => { cancelled = true; };
  }, [modelId, modelLoaded, activeView, authoringMode, viewOnly]);

  // An empty model with an unfinished Interview opens on that Interview, not
  // on an empty Overview. Only when nothing asked for a specific tab, and only
  // once per model, so leaving the Interview is never undone.
  const autoOpenedInterviewRef = useRef(null);
  modelRef.current = model;
  useEffect(() => {
    if (!pendingInterview || viewOnly || initialModelView || initialAuthoringMode) return;
    if (autoOpenedInterviewRef.current === modelId) return;
    autoOpenedInterviewRef.current = modelId;
    const hasElements = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']
      .some(key => (model?.[key] || []).length > 0);
    if (hasElements) return;
    setActiveView('interview');
  }, [pendingInterview, modelId, viewOnly, initialModelView, initialAuthoringMode, model]);

  // An empty model has nothing to draw or list yet, so Design opens on
  // Describe (the plain-language way in) the first time it is entered. Only
  // from the default Draw tab, never over a tab chosen by the app or the
  // user, and never for a read-only viewer or when the app navigated here on purpose.
  const emptyLandingRef = useRef(null);
  useEffect(() => {
    if (activeView !== 'model' || !modelLoaded || viewOnly || initialAuthoringMode || initialModelView) return;
    if (emptyLandingRef.current === modelId) return;
    emptyLandingRef.current = modelId;
    const hasElements = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']
      .some(key => (model?.[key] || []).length > 0);
    if (!hasElements && !loadDesignTab(modelId)) setAuthoringMode(mode => (mode === 'visual' ? 'ai' : mode));
  }, [activeView, modelLoaded, modelId, viewOnly, initialAuthoringMode, initialModelView, model]);

  // Keyboard undo/redo
  useEffect(() => {
    function onKey(e) {
      const action = matchUndoRedoShortcut(e);
      if (!action) return;
      e.preventDefault();
      if (action === 'redo') historyHook.redo();
      else historyHook.undo();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [historyHook]);

  // Memoised on [model, savedModel] rather than recomputed every render —
  // ModelDetail re-renders on every unrelated state change too (tab
  // switches, panel toggles, hover state), and stringifying the whole
  // model twice on each of those was pure waste for a model of any size.
  const isDirty = useMemo(
    () => model && savedModel && JSON.stringify(model) !== JSON.stringify(savedModel),
    [model, savedModel]
  );

  // Warn before an accidental reload/close/tab-close drops unsaved work.
  // Browsers ignore any custom message text here for security reasons and
  // just show their own generic "leave site?" prompt — the preventDefault +
  // returnValue combo is what actually triggers it, not the string itself.
  //
  // PR 2E2 (D4): now that autosave exists, most edits are persisted within
  // AUTOSAVE_DEBOUNCE_MS on their own — warning on every `isDirty` tick
  // (as before) would nag on the routine, harmless case of "closed the tab
  // a second after typing," which autosave already covers. Only warn when
  // a save is actually in flight or has failed and is awaiting retry —
  // exactly the two states where closing right now could genuinely lose
  // something.
  useEffect(() => {
    if (autoSaveState !== 'saving' && autoSaveState !== 'retrying') return;
    function onBeforeUnload(e) { e.preventDefault(); e.returnValue = ''; }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [autoSaveState]);

  function handleBackToLibrary() {
    if (isDirty) { setConfirmingLeave(true); return; }
    onBackToLibrary();
  }

  async function handleMakeCopy() {
    setCopyState('copying');
    const { data, error } = await duplicateModel(modelId, userId);
    if (error || !data) { setCopyState('error'); return; }
    setCopyState(null);
    if (onOpenModel) onOpenModel(data.id); else onBackToLibrary();
  }

  function handleDismissInterviewDraft() {
    if (!pendingInterview) return;
    const key = interviewBannerKey(pendingInterview);
    setDismissedInterviewKey(key);
    try { localStorage.setItem(interviewBannerStorageKey(modelId), key); } catch { /* best effort */ }
  }

  const handleInterviewFormalised = useCallback(sessionId => {
    if (!sessionId) return;
    formalisedInterviewIdsRef.current.add(sessionId);
    setPendingInterview(prev => (prev?.id === sessionId ? null : prev));
    const mark = optionalDbExport('markInterviewSessionFormalised');
    if (typeof mark === 'function') {
      Promise.resolve(mark(sessionId)).catch(() => { /* advisory banner; retry next open */ });
    }
  }, []);

  handleInterviewFormalisedRef.current = handleInterviewFormalised;

  // A subscript element was renamed in Define. The model itself has already
  // been updated (renameSubscriptElement); this carries the rename to what
  // lives OUTSIDE the model JSON and stores per-element keys
  // ("<id>::<element>"): the saved scenarios, and the published simulator's
  // exposed parameters. Returns the parts that could not be updated, so the
  // editor can say so rather than leave them silently stale.
  async function handleSubscriptElementRenamed(rangeId, oldEl, newEl) {
    if (viewOnly || model?.is_locked) return { failed: [] };
    const failed = [];
    try {
      const { data: rows } = await getScenarios(modelId);
      for (const sc of rows || []) {
        const renamed = renameOverrideKeys(sc.overrides, model, rangeId, oldEl, newEl);
        if (JSON.stringify(renamed) === JSON.stringify(sc.overrides)) continue;
        const { error } = await updateScenario(sc.id, { overrides: renamed });
        if (error) failed.push(`saved scenario "${sc.name}"`);
      }
    } catch { failed.push('saved scenarios'); }
    if (isOwner) {
      try {
        const { data: sim } = await getSimulatorSettings(modelId);
        if (sim) {
          const params = renameOverrideKeyList(sim.exposed_params, model, rangeId, oldEl, newEl);
          if (JSON.stringify(params) !== JSON.stringify(sim.exposed_params)) {
            const { error } = await saveSimulatorSettings(modelId, {
              title: sim.title, description: sim.description, exposedParams: params,
              exposedOutputs: sim.exposed_outputs, exposedScenarios: sim.exposed_scenarios, enabled: sim.enabled,
            });
            if (error) failed.push('the published simulator');
          }
        }
      } catch { failed.push('the published simulator'); }
    }
    return { failed };
  }

  function handleModelChange(updated) {
    if (model?.is_locked || viewOnly) return;
    historyHook.pushChange(updated);
  }

  // Jump to Draw and tell VisualDesigner which node to select/focus/center.
  // Callers: ExecutePanel's error-banner "Locate ... on canvas" link and
  // TableTab's per-row "Locate on canvas" (the model-health banner now has
  // its own, more general handleReviewHealth below — it doesn't resolve
  // to any one variable, so it never called this one).
  function handleFocusVariable(variableId) {
    setFocusVariableId(variableId);
    setAuthoringMode('visual');
    setActiveView('model');
  }

  // ModelHealthBanner's "review in Model panel" link (Step 5) — same
  // "switch to Draw/visual, no flush needed on the way in" shape as
  // handleFocusVariable above, plus bumping focusHealthToken so
  // VisualDesigner expands the right panel into Model scope and opens+
  // scrolls to Health once it's mounted/showing.
  function handleReviewHealth() {
    setAuthoringMode('visual');
    setActiveView('model');
    setFocusHealthToken(x => x + 1);
  }

  // The header's "AI-generated · N to review" chip opens the review queue
  // over the current page, so reviewing links never navigates away from
  // Define -> Causal Links (or any other surface).
  function handleReviewProvenance() {
    setReviewProvenanceOpen(true);
  }

  // Jump to Define and tell FormsEditor which variable's card to switch to,
  // expand, and scroll into view. Mirrors handleFocusVariable above, just
  // targeting Define instead of Draw. Caller: TableTab's per-row "Edit in
  // Define". No setActiveView needed -- Table only renders when
  // activeView === 'model' already.
  function handleFocusVariableInDefine(variableId) {
    setFocusDefineFormula(null);
    setFocusDefineId(variableId);
    setAuthoringMode('forms');
  }

  // Switches the top-level tab. Only wraps setActiveView (rather than
  // calling it directly everywhere) so leaving Design can flush a pending
  // autosave immediately (UX/D4: "immediate flush on tab switch away from
  // Design") — arriving AT Design (handleFocusVariable, below) doesn't need
  // this, there's nothing stale to flush on the way in.
  function changeActiveView(next) {
    if (activeView === 'model' && next !== 'model') handleSaveRef.current?.('auto');
    setActiveView(next);
  }

  // Interview is a top-level tab, Describe and the rest are Design sub-tabs.
  // The Interview/Describe hand-offs and "Continue Interview" go through here.
  function switchAuthoringMode(mode) {
    if (mode === 'interview') { changeActiveView('interview'); return; }
    setAuthoringMode(mode);
    changeActiveView('model');
  }

  // Shared by handleSave and handleConflictKeepMine — both ultimately write
  // the same shape, just with a different expected row_version.
  async function persistModel(m, expectedVersion) {
    const { id, name, description, is_public, is_locked, ...model_json } = m;
    return updateModel(modelId, { model_json, name, description, is_public }, expectedVersion);
  }

  // PR 2E2 (D4): the one save path, used by both the manual "Save now"
  // button (source: 'manual', the default) and every autosave trigger
  // (source: 'auto' — the debounce timer, the retry backoff, and the
  // flush points on tab-switch/visibilitychange/Run, all via
  // handleSaveRef so they never close over a stale model/rowVersion). Only
  // the failure-handling and in-flight bookkeeping differ by source — a
  // manual failure surfaces the existing alert-style ConfirmDialog, since
  // the user is right there watching; an auto failure never alert-spams,
  // it just flips the header chip to "Not saved — retrying" and schedules
  // a backoff retry. Success is handled identically either way, so the
  // chip always reflects reality regardless of which path last saved.
  async function handleSave(source = 'manual') {
    if (!isDirty || !model || model.is_locked || viewOnly) return;
    // Autosave defers to the conflict dialog once it's open — repeatedly
    // retrying underneath it would just race whatever the user is about to
    // choose there. A manual Save can't reach this branch: the Save button
    // is only rendered/enabled outside of that flow to begin with.
    if (source === 'auto' && conflict) return;
    // Guards against two overlapping attempts (e.g. the debounce timer and
    // a flush-on-Run landing close together) both hitting the network —
    // whichever got here first wins; if the other one still has something
    // to save once this settles, the next debounce cycle picks it up.
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    if (source === 'auto') setAutoSaveState('saving'); else setSaving(true);
    const { data, error } = await persistModel(model, rowVersion);
    saveInFlightRef.current = false;
    if (source !== 'auto') setSaving(false);
    if (error?.code === 'SD_VERSION_CONFLICT') {
      setConflict({ mine: model, latest: error.latest });
      if (source === 'auto') setAutoSaveState('idle');
      return;
    }
    if (error) {
      if (source === 'auto') {
        setAutoSaveState('retrying');
        setAutoSaveRetryCount(c => c + 1);
      } else {
        setSaveError(error.message || 'unknown error');
      }
      return;
    }
    setSavedModel(model);
    setRowVersion(data.row_version);
    setAutoSaveState('saved');
    setAutoSaveRetryCount(0);
    setLastSavedAt(Date.now());
  }

  // Timers (debounce, backoff retry) live across renders and must never
  // call a stale closure of handleSave — this ref is repointed to the
  // freshest one after every render (see the plain useEffect below with no
  // dependency array) so a timer firing several renders after it was
  // scheduled still saves the CURRENT model/rowVersion, not the ones that
  // existed when the timer was armed.
  const handleSaveRef = useRef(handleSave);
  useEffect(() => { handleSaveRef.current = handleSave; });

  // Debounced autosave trigger: (re)armed on every model change, cancelled
  // and restarted by the effect cleanup if another edit lands before it
  // fires — this is what collapses N rapid edits into a single save. Also
  // re-evaluates whenever the guard conditions themselves change (locked,
  // conflict dialog open/closed) so e.g. a conflict opening mid-countdown
  // cancels the pending timer outright rather than letting it fire into a
  // guard that will just reject it.
  useEffect(() => {
    if (!model || model.is_locked || viewOnly || conflict) return;
    if (!isDirty) return;
    // A fresh edit landing while the chip still reads "Saved · Xm ago"
    // would keep showing that stale, now-inaccurate label for up to
    // AUTOSAVE_DEBOUNCE_MS — clear it the moment we know there's something
    // new to save, rather than waiting for the save itself to flip it.
    if (autoSaveState === 'saved') setAutoSaveState('idle');
    const timer = setTimeout(() => { handleSaveRef.current('auto'); }, AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isDirty is
    // derived from model+savedModel, both already deps; autoSaveState is
    // read but deliberately excluded, or the setAutoSaveState('idle')
    // above would re-trigger this same effect.
  }, [model, savedModel, conflict]);

  // Backoff retry: only armed while a prior autosave attempt just failed.
  // Depends on autoSaveRetryCount (not just autoSaveState) because two
  // consecutive failures both land on autoSaveState === 'retrying' — a
  // dependency array only re-fires on a value that actually CHANGES, so
  // without the counter a second failure wouldn't re-arm this effect at
  // all.
  useEffect(() => {
    if (autoSaveState !== 'retrying') return;
    const delayMs = AUTOSAVE_RETRY_DELAYS_MS[Math.min(autoSaveRetryCount - 1, AUTOSAVE_RETRY_DELAYS_MS.length - 1)];
    const timer = setTimeout(() => { handleSaveRef.current('auto'); }, delayMs);
    return () => clearTimeout(timer);
  }, [autoSaveState, autoSaveRetryCount]);

  // Flush on visibilitychange (best-effort stand-in for beforeunload, per
  // the spec — an async fetch kicked off inside an actual `beforeunload`
  // handler is not reliably given time to complete by the browser, while a
  // tab being backgrounded/hidden is the same real-world moment with none
  // of that risk).
  useEffect(() => {
    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') handleSaveRef.current('auto');
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Keeps the "Saved · Xm ago" chip from going stale mid-session — the tick
  // value itself is unused, this just forces a re-render every 30s while
  // there's a relative timestamp on screen to update.
  useEffect(() => {
    if (autoSaveState !== 'saved') return;
    const interval = setInterval(() => forceSavedAgoTick(x => x + 1), 30000);
    return () => clearInterval(interval);
  }, [autoSaveState]);

  // Checkpoints the model_json shape VersionHistoryPanel.jsx's own "Save
  // version" already uses (see its handleSave) so a restore from either path
  // behaves identically — is_public/is_locked stay baked into the blob for
  // the in-memory side; explicitly added for the DB-row side, whose
  // model_json column never carries them (they're separate sd_models columns).
  function checkpointJsonFor(m, isDbRow) {
    if (isDbRow) return { ...m.model_json, name: m.name, description: m.description, is_public: m.is_public, is_locked: m.is_locked };
    const { id, name, description, ...model_json } = m;
    return { ...model_json, name, description };
  }

  // ADR-046: adopting a proposal. Checkpoint the model as it is, then save the
  // adopted values with the same compare-and-swap as any save, and only then
  // show them in the editor. A conflict opens no dialog and overwrites
  // nothing: the owner reloads and adopts again. The proposal is marked
  // adopted by the caller, after this returns without an error.
  async function handleAdoptProposal(adopted, label) {
    if (!isOwner || viewOnly || model?.is_locked) return { error: 'Only the owner can adopt a proposal, and not while the model is locked.' };
    if (saveInFlightRef.current) return { error: 'A save is in progress. Try again in a moment.' };
    saveInFlightRef.current = true;
    try {
      const backup = await createModelVersion(modelId, userId, label, checkpointJsonFor(model, false));
      if (backup.error) return { error: 'Could not save a checkpoint of the model, so nothing was changed. Try again.' };
      const { data, error } = await persistModel(adopted, rowVersion);
      if (error?.code === 'SD_VERSION_CONFLICT') return { error: 'The model was saved by someone else since you opened it. Reload it, then adopt again; nothing was changed.' };
      if (error) return { error: `Could not save the model: ${error.message || 'unknown error'}` };
      historyHook.pushChange(adopted);
      setSavedModel(adopted);
      setRowVersion(data.row_version);
      setAutoSaveState('saved');
      setAutoSaveRetryCount(0);
      setLastSavedAt(Date.now());
      return { error: null };
    } finally {
      saveInFlightRef.current = false;
    }
  }

  // "Keep mine": their about-to-be-overwritten save is checkpointed first —
  // if that fails, abort without touching either side's data (silently
  // proceeding here would be strictly worse than the old silent-LWW bug,
  // since the user was explicitly told a backup would exist).
  async function handleConflictKeepMine() {
    setConflictBusy(true);
    setConflictError('');
    const { latest, mine } = conflict;
    const backup = await createModelVersion(
      modelId, userId,
      `Conflict backup — server copy at ${new Date(latest.updated_at || Date.now()).toLocaleString()}`,
      checkpointJsonFor(latest, true),
    );
    if (backup.error) {
      setConflictBusy(false);
      setConflictError('Could not save a backup of the other version — nothing was overwritten. Try again.');
      return;
    }
    const { data, error } = await persistModel(mine, latest.row_version);
    setConflictBusy(false);
    if (error?.code === 'SD_VERSION_CONFLICT') {
      // A third racer landed in the gap — re-open against the newer copy
      // rather than failing outright.
      setConflict({ mine, latest: error.latest });
      return;
    }
    if (error) {
      setConflictError(`Failed to save: ${error.message || 'unknown error'}`);
      return;
    }
    setSavedModel(mine);
    setRowVersion(data.row_version);
    // The conflict path is its own persistModel call, outside handleSave —
    // mirror its post-success chip bookkeeping so "Saved · Xm ago" reflects
    // this save too, and any stale "retrying" state from before the
    // conflict opened doesn't linger.
    setAutoSaveState('saved');
    setAutoSaveRetryCount(0);
    setLastSavedAt(Date.now());
    setConflict(null);
  }

  // "Discard mine": the user's own about-to-be-discarded edits are
  // checkpointed first, same abort-on-failure rule as handleConflictKeepMine.
  async function handleConflictTakeTheirs() {
    setConflictBusy(true);
    setConflictError('');
    const { latest, mine } = conflict;
    const backup = await createModelVersion(
      modelId, userId,
      'Conflict backup — your changes, replaced by the latest saved version',
      checkpointJsonFor(mine, false),
    );
    if (backup.error) {
      setConflictBusy(false);
      setConflictError('Could not save a backup of your changes — nothing was replaced. Try again.');
      return;
    }
    // Same flattened shape the mount-time loader builds (see the getModel
    // effect above) — raw model_json alone would leave model.id/is_locked
    // undefined and silently disable handleModelChange's lock guard.
    const theirs = normalizeSubModels({ ...latest.model_json, id: latest.id, name: latest.name, description: latest.description, is_public: latest.is_public, is_locked: latest.is_locked });
    // Note: pushChange doesn't bump historyHook.restoreToken, so if the
    // discarded local edits and `theirs` differ only in canvas node
    // position, VisualDesigner won't visually resync until the next
    // interaction — the same boundary ADR-006's own version-restore ships
    // with today, not a new one introduced here.
    historyHook.pushChange(theirs);
    setSavedModel(theirs);
    setRowVersion(latest.row_version);
    // No persistModel call on this branch (the server copy is already
    // saved as-is) — but the local model now exactly matches it, so the
    // chip should say so, same reasoning as handleConflictKeepMine above.
    setAutoSaveState('saved');
    setAutoSaveRetryCount(0);
    setLastSavedAt(Date.now());
    setConflictBusy(false);
    setConflict(null);
  }

  function handleExportXmile() {
    if (!model) return;
    let result;
    try {
      result = modelJsonToXmileWithReport(model);
    } catch (err) {
      setExportError(err.message || 'XMILE export failed.');
      return;
    }
    const xml = result.xml;
    if (result.warnings.length) setXmileExportWarnings(result.warnings);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(model.name || 'model').replace(/[^a-z0-9]+/gi, '_').toLowerCase()}.xmile`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleExportJson() {
    if (!model) return;
    // Strip the same row-level fields handleSave keeps out of model_json —
    // they're this DB row's own metadata (id, visibility, lock state), not
    // part of the model itself. Left in, re-importing the file would carry
    // the OLD model's id/is_public/is_locked as ordinary-looking (but
    // meaningless once re-imported) top-level fields, which a user
    // hand-editing the exported JSON could easily misread as significant.
    const { id, is_public, is_locked, ...exportable } = model;
    const badPaths = findNonFiniteNumbers(exportable);
    if (badPaths.length > 0) {
      setExportBadPaths(badPaths.map(p => describeBadPath(exportable, p)));
      return;
    }
    // Do not silently publish an incomplete file if scenarios cannot load.
    let complete;
    try { complete = await createModelExport(model, getScenarios); }
    catch { setExportError('Saved scenarios could not be loaded. Please try exporting again.'); return; }
    const json = JSON.stringify(complete, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(model.name || 'model').replace(/[^a-z0-9]+/gi, '_').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleNameBlur() {
    setEditingName(false);
    if (tempName.trim() && model && !model.is_locked && tempName !== model.name) {
      const newName = tempName.trim();
      const updated = { ...model, name: newName };
      historyHook.pushChange(updated);
      // A narrow, single-field, absolute-value patch — safe to retry once
      // silently against the fresh row rather than surfacing a conflict
      // dialog for a rename (see updateModelField's doc comment). A
      // concurrent rename by someone else can still be overwritten here;
      // that's an accepted, named exception, not an oversight — see
      // docs/decisions/ADR-023-optimistic-concurrency.md.
      const { data, error } = await updateModelField(modelId, { name: newName }, rowVersion);
      if (error) {
        setNameSaveError(error.message || 'unknown error');
        return; // leave the local rename in place — isDirty picks it up for the normal Save flow
      }
      setRowVersion(data.row_version);
      setSavedModel(prev => prev ? { ...prev, name: newName } : prev);
    }
  }

  // Memoised on [model] — validateModel re-parses every equation, runs a
  // full topological sort, loop detection (DFS from every node), and unit
  // inference. Recomputing that on every render (tab switches, panel
  // toggles, any state change unrelated to the model) rather than only
  // when the model itself changes was the dominant cost on any
  // reasonably-sized model.
  // The current model's signature, for "is the last run of this model as it
  // is now?". Only what a run depends on, so a node drag doesn't recompute it.
  const currentSignature = useMemo(
    () => (model ? simulationSignature(model) : ''),
    [model?.stocks, model?.flows, model?.auxiliaries, model?.constants, model?.tableFunctions, model?.subscriptRanges, model?.experimentDefaults], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Design's "Run the model to rank its loops": a background run with the
  // model's own settings, handed in as the latest result like any other run.
  const loopsSim = useSimulation();
  useEffect(() => {
    if (loopsSim.status === 'complete' && loopsSim.result) handleSimulationResult(loopsSim.result);
  }, [loopsSim.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const validationResult = useMemo(
    () => model ? validateModel(model) : { errors: [], warnings: [] },
    [model]
  );
  const provenanceSummary = useMemo(
    () => aiProvenanceSummary(model || {}),
    [model]
  );
  const { errors: validationErrors } = validationResult;

  if (loading) return React.createElement('div', {
    style: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100dvh', color: d.textMuted, fontFamily: t.fontFamily, background: d.bg },
  }, 'Loading model…');

  if (loadError) return React.createElement('div', {
    style: { padding: t.space.xxl, textAlign: 'center', background: d.bg, minHeight: '100vh', color: d.text, fontFamily: t.fontFamily },
  },
    React.createElement('p', { style: { color: d.danger } }, loadError),
    React.createElement('button', { onClick: () => location.reload(), style: { marginTop: t.space.md, color: d.accent, background: 'none', border: `1px solid ${d.accent}`, borderRadius: t.radius.md, padding: '6px 14px', cursor: 'pointer' } }, 'Retry'),
  );

  if (!model) return null;

  const TABS = [
    { key: 'overview', label: 'Overview' },
    // Interview works out what the problem is; Design builds the model. It
    // sits before Design because it is where a model can start, and so the
    // saved picture can be reopened after the model exists.
    { key: 'interview', label: 'Interview' },
    { key: 'model',    label: 'Design',   badge: validationErrors.length, badgeTitle: `${validationErrors.length} validation error${validationErrors.length === 1 ? '' : 's'}` },
    // No badge on Run. It used to carry the goal count (UX-16), so goals were
    // discoverable without opening the tab's Goals toggle — but that is a
    // feature count, not a status, and sitting next to Design's amber error
    // count it read as one. Goals are reachable inside the tab; the only
    // badge in this row is Design's, and it always means "there is a problem".
    { key: 'execute',  label: 'Run' },
    { key: 'history',  label: 'Run History' },
    // Sharing and version history are the owner's; a view-only visitor
    // can't change either.
    ...(viewOnly ? [] : [
      { key: 'access',   label: 'Access & Sharing' },
      { key: 'versions', label: 'Versions' },
    ]),
  ];

  // UX-35: undo/redo used to be gated on activeView === 'model', but every
  // tab except Run History wires an onChange (or, for Versions, onRestore)
  // straight into the same historyHook — Overview's name/description/notes
  // fields, Access & Sharing's visibility/lock toggles, and Run's
  // RunSettingsPanel/GoalsPanel all mutate the model just as Design does,
  // and the global Ctrl+Z listener already fires there regardless of
  // whether the buttons are visible. Run History (ResultsShell) is the one
  // read-only-with-respect-to-the-model tab.
  const showUndoRedo = activeView !== 'history';

  const modelHasElements = ['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']
    .some(key => (model?.[key] || []).length > 0);
  const pendingInterviewKey = interviewBannerKey(pendingInterview);
  const showInterviewDraftBanner = !viewOnly
    && (activeView === 'overview' || activeView === 'model')
    && !!pendingInterview && dismissedInterviewKey !== pendingInterviewKey;

  // 100dvh (not 100vh) — on mobile, the browser's address-bar chrome makes
  // 100vh taller than the actually-visible viewport, which pushed the
  // ReactFlow canvas's bottom-left zoom controls below the fold.
  return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', height: '100dvh', fontFamily: t.fontFamily, background: d.bg, color: d.text } },

    // ── Row 1: app bar (wordmark + account cluster) — same furniture as
    // ModelLibrary's header, so it persists whether or not a model is open,
    // matching DES Studio's pattern of always showing this row. Hidden in
    // zen mode along with rows 2/3 below. ────────────────────────────────
    !zenMode && React.createElement('header', {
      style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.md, padding: `${t.space.sm} ${t.space.lg}`, background: d.surfaceAlt, borderBottom: `1px solid ${d.border}`, flexShrink: 0, overflowX: 'auto' },
    },
      React.createElement('button', {
        onClick: handleBackToLibrary, title: 'Back to library',
        style: { background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: t.space.xs, padding: 0, flexShrink: 0 },
      },
        React.createElement('span', { style: { fontWeight: t.fontWeight.bold, fontSize: t.fontSize.xl, color: d.accent, letterSpacing: '-0.02em' } }, 'Loop'),
      ),
      React.createElement(TopBarActions, {
        userEmail, userName, userAvatar, userId, isAdmin, onSignOut, currentView: 'model',
        currentTab: helpAssistantTab(activeView, authoringMode, executeTab),
        model,
      }),
    ),

    // ── Row 2: back / title / visibility badge / undo-redo / export / save ─
    !zenMode && React.createElement('div', {
      style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm, padding: `${t.space.sm} ${t.space.lg}`, borderBottom: `1px solid ${d.border}`, flexShrink: 0 },
    },
      React.createElement('button', {
        onClick: handleBackToLibrary,
        style: { background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: t.fontSize.sm, display: 'flex', alignItems: 'center', gap: '4px', padding: 0, flexShrink: 0 },
      }, '← Back'),

      // Editable model name
      editingName
        ? React.createElement('input', {
            autoFocus: true, value: tempName,
            onChange: e => setTempName(e.target.value),
            onBlur: handleNameBlur,
            onKeyDown: e => e.key === 'Enter' && e.target.blur(),
            style: { fontWeight: t.fontWeight.bold, fontSize: t.fontSize.lg, background: d.inputBg, border: `1px solid ${d.accent}`, borderRadius: t.radius.sm, padding: '2px 8px', color: d.text, minWidth: isMobile ? '100px' : '200px', flexShrink: 0 },
          })
        : React.createElement('span', {
            onClick: () => { if (model.is_locked || viewOnly) return; setTempName(model.name); setEditingName(true); },
            style: { fontWeight: t.fontWeight.bold, fontSize: t.fontSize.lg, cursor: model.is_locked || viewOnly ? 'default' : 'text', color: d.text, whiteSpace: 'nowrap', flexShrink: isMobile ? 1 : 0, minWidth: isMobile ? 0 : undefined, overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: isMobile ? '160px' : 'none', flex: isMobile ? '1 1 90px' : undefined },
          }, model.name),

      React.createElement('span', {
        style: {
          fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, letterSpacing: '0.06em', textTransform: 'uppercase',
          color: d.accent, border: `1px solid ${d.accent}`, borderRadius: t.radius.sm, padding: '2px 8px', flexShrink: 0,
        },
      }, model.is_public ? 'Public' : 'Private'),

      provenanceSummary.needsReview > 0 && React.createElement('button', {
        type: 'button',
        onClick: handleReviewProvenance,
        'data-testid': 'review-ai-provenance',
        title: 'This model contains AI-generated structure that still needs review. Open the review queue without leaving this page.',
        style: {
          fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, letterSpacing: '0.04em',
          color: d.warning, border: `1px solid ${d.warning}`, borderRadius: t.radius.sm, padding: '2px 8px',
          background: 'none', cursor: 'pointer', flexShrink: 0, minHeight: 24,
        },
      }, `AI-generated · ${provenanceSummary.needsReview} to review`),

      model.is_locked && React.createElement('span', {
        title: 'This model is locked — edits are disabled until it is unlocked from the library.',
        style: {
          fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, letterSpacing: '0.06em', textTransform: 'uppercase',
          color: d.warning, border: `1px solid ${d.warning}`, borderRadius: t.radius.sm, padding: '2px 8px', flexShrink: 0,
          display: 'inline-flex', alignItems: 'center', gap: '4px',
        },
      }, React.createElement(IconLock, { size: 11 }), 'Locked'),

      // PR 2E2 (D4): replaces the old plain "unsaved changes" dot with a
      // text status chip that actually says what's happening — the dot
      // alone couldn't distinguish "about to autosave" from "autosave is
      // failing," which matters a lot more once autosave means most users
      // rarely touch the Save button at all.
      autoSaveState !== 'idle' && React.createElement('span', {
        title: autoSaveState === 'retrying' ? 'Autosave is failing and retrying — your changes are safe locally; use Save now to retry immediately.' : undefined,
        style: {
          fontSize: t.fontSize.xs, fontWeight: t.fontWeight.medium, whiteSpace: 'nowrap', flexShrink: 0,
          color: autoSaveState === 'retrying' ? d.warning : d.textMuted,
        },
      }, autoSaveState === 'saving' ? 'Saving…' : autoSaveState === 'retrying' ? 'Not saved — retrying' : formatSavedAgo(lastSavedAt, Date.now())),

      // Mobile: Save is the one action people reach for constantly (every
      // edit dirties the model) and used to be buried a tap deep inside the
      // ⋮ menu alongside Undo/Redo/Export XMILE — pull it out as its own
      // always-visible button, matching desktop's layout below. Undo/Redo
      // are just as essential on a phone (no Ctrl+Z) and were the menu's
      // only remaining contents after Export XMILE moved to Access &
      // Sharing, so they come out beside Save too and the ⋮ menu is gone
      // entirely.
      isMobile
        ? React.createElement(React.Fragment, null,
            showUndoRedo && React.createElement('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexShrink: 0 } },
              React.createElement('button', {
                onClick: historyHook.undo, disabled: !historyHook.canUndo, title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo',
                style: { background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '7px 10px', minHeight: '36px', display: 'flex', alignItems: 'center', cursor: historyHook.canUndo ? 'pointer' : 'default', opacity: historyHook.canUndo ? 1 : 0.3, color: d.textMuted },
              }, React.createElement(IconUndo, { size: 15 })),
              React.createElement('button', {
                onClick: historyHook.redo, disabled: !historyHook.canRedo, title: 'Redo (Ctrl+Y)', 'aria-label': 'Redo',
                style: { background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '7px 10px', minHeight: '36px', display: 'flex', alignItems: 'center', cursor: historyHook.canRedo ? 'pointer' : 'default', opacity: historyHook.canRedo ? 1 : 0.3, color: d.textMuted },
              }, React.createElement(IconRedo, { size: 15 })),
            ),
            // On a phone Save is an icon beside Undo/Redo, so the title row stays
            // one row (the full "Save now" label wrapped onto a row of its own).
            React.createElement('button', {
              onClick: () => handleSave(), disabled: !isDirty || saving,
              'aria-label': 'Save now', title: saving ? 'Saving…' : 'Save now',
              style: { padding: '7px 10px', minHeight: '36px', display: 'flex', alignItems: 'center', background: isDirty ? d.accent : 'transparent', color: isDirty ? d.accentText : d.textMuted, border: `1px solid ${isDirty ? d.accent : d.border}`, borderRadius: t.radius.sm, cursor: isDirty ? 'pointer' : 'default', flexShrink: 0, opacity: saving ? 0.6 : 1 },
            }, React.createElement(IconSave, { size: 15 })),
          )
        : React.createElement('div', { style: { display: 'flex', gap: t.space.sm, alignItems: 'center', marginLeft: 'auto', flexShrink: 0 } },
            // Undo / Redo
            showUndoRedo && React.createElement('div', { style: { display: 'flex', gap: '2px' } },
              React.createElement('button', {
                onClick: historyHook.undo, disabled: !historyHook.canUndo, title: 'Undo (Ctrl+Z)',
                style: { background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '3px 8px', display: 'flex', alignItems: 'center', cursor: historyHook.canUndo ? 'pointer' : 'default', opacity: historyHook.canUndo ? 1 : 0.3, color: d.textMuted },
              }, React.createElement(IconUndo, { size: 14 })),
              React.createElement('button', {
                onClick: historyHook.redo, disabled: !historyHook.canRedo, title: 'Redo (Ctrl+Y)',
                style: { background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '3px 8px', display: 'flex', alignItems: 'center', cursor: historyHook.canRedo ? 'pointer' : 'default', opacity: historyHook.canRedo ? 1 : 0.3, color: d.textMuted },
              }, React.createElement(IconRedo, { size: 14 })),
            ),
            React.createElement('button', {
              onClick: () => handleSave(), disabled: !isDirty || saving,
              style: { padding: '7px 14px', minHeight: '36px', background: isDirty ? d.accent : 'transparent', color: isDirty ? d.accentText : d.textMuted, border: `1px solid ${isDirty ? d.accent : d.border}`, borderRadius: t.radius.md, cursor: isDirty ? 'pointer' : 'default', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, whiteSpace: 'nowrap' },
            }, saving ? 'Saving…' : 'Save now'),
          ),
    ),

    // ── Model health banner — visible on every tab, not just Define, so a
    // model with broken equations/references is never silently opened
    // without the user seeing why it can't run. Superseded FormsEditor's
    // own copy of this same banner (removed there to avoid showing it
    // twice on the Define sub-tab). Step 5 (design-panel-consolidation
    // sprint) simplified this from ValidationPanel's own expandable
    // header+list to one line with no expander — see ModelHealthBanner.jsx
    // for why: every message this used to list inline already has a
    // permanent home in the Model tab's Health section (Step 1). Clicking
    // it (handleReviewHealth) switches to Draw/visual and bumps
    // focusHealthToken, which VisualDesigner reads to expand the panel,
    // switch to Model scope, and open+scroll to Health. ─────────────────
    viewOnly && React.createElement('div', {
      role: 'status', 'data-testid': 'view-only-banner',
      style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm, padding: `${t.space.sm} ${t.space.lg}`, background: d.accent + '14', borderBottom: `1px solid ${d.border}`, flexShrink: 0, fontSize: t.fontSize.sm, color: d.text },
    },
      React.createElement('span', { style: { flex: '1 1 280px' } },
        React.createElement('b', null, 'View only. '),
        'This is someone else\u2019s model. You can explore and run it, but changes aren\u2019t saved. Make a copy to edit your own version.'),
      copyState === 'error' && React.createElement('span', { role: 'alert', style: { color: d.danger, fontSize: t.fontSize.xs } }, 'Couldn\u2019t make a copy. Try again.'),
      React.createElement('button', {
        onClick: handleMakeCopy, disabled: copyState === 'copying',
        style: { padding: '6px 14px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.sm },
      }, copyState === 'copying' ? 'Copying\u2026' : 'Make a copy'),
    ),

    validationErrors.length > 0 && React.createElement('div', {
      style: { padding: `${t.space.xs} ${t.space.lg}`, flexShrink: 0 },
    },
      React.createElement(ModelHealthBanner, {
        errors: validationErrors,
        onReviewHealth: handleReviewHealth,
      }),
    ),

    // Mobile keeps the three primary destinations visible; owner-only tabs
    // still come from TABS so the More menu preserves existing permissions.
    !zenMode && React.createElement(ModelNavigation, { tabs: TABS, activeView, onChange: changeActiveView, isMobile }),
    // ── Authoring-mode sub-tabs (only in Detail view) ──────────────────────
    // Authoring sub-tabs retain their existing wrapping behaviour.
    activeView === 'model' && React.createElement('div', {
      style: { display: 'flex', flexWrap: 'wrap', background: d.surfaceAlt, borderBottom: `1px solid ${d.border}`, paddingLeft: t.space.lg, flexShrink: 0 },
    },
      ...['ai', 'visual', 'table', 'forms', 'ask'].map(mode =>
        React.createElement('button', {
          key: mode, onClick: () => { saveDesignTab(modelId, mode); setAuthoringMode(mode); },
          style: {
            padding: isMobile ? '7px 10px' : '7px 16px', border: 'none', background: 'none', cursor: 'pointer',
            fontSize: t.fontSize.sm, whiteSpace: 'nowrap', flexShrink: 0,
            fontWeight: authoringMode === mode ? t.fontWeight.semibold : t.fontWeight.normal,
            color: authoringMode === mode ? d.accent : d.textMuted,
            borderBottom: authoringMode === mode ? `2px solid ${d.accent}` : '2px solid transparent',
            marginBottom: '-1px',
          },
        }, mode === 'table' ? 'Variables' : mode === 'forms' ? 'Details' : mode === 'visual' ? 'Draw' : mode === 'ai' ? 'Describe' : 'Ask'),
      ),
    ),

    // R11: these five sub-tabs all edit the SAME model with no stated
    // relationship between them — worth being explicit about once, rather
    // than leaving a first-time user to infer it. Shown at most once ever
    // (DismissibleHint's localStorage bookkeeping), any device/tab.
    // Tab label is "Define" (see the ['table','visual','forms','ai','interview']
    // map below) — the copy used to say "Forms", the internal authoringMode
    // key, not what's actually printed on the tab. Also no longer calls
    // both AI tabs "from scratch": Describe greets with a summary of the
    // current model and is explicitly built for editing it (AIDesigner.jsx),
    // only Interview is a from-scratch guided elicitation.
    // Tab label is "Edit", not "Table" -- the internal authoringMode key
    // (also 'table', still used for routing/tests) stayed put, only the
    // printed label changed: "Table" named the UI widget instead of the
    // activity like every sibling tab does, and collided with "Table
    // Functions" one level deeper in Define.
    activeView === 'model' && React.createElement(DismissibleHint, { storageKey: 'tabsExplainedV2' },
      'Describe, Draw, and Variables are three ways to build the same model - pick whichever fits the task. Describe drafts or edits it from your plain-language description (or formalises an Interview), Draw sketches it on a canvas, and Variables lists every variable to edit. Details has the full forms and records (evidence, assumptions, sub-models) for precision. Interview, in its own tab, is a guided Q&A for exploring the problem.',
    ),

    // R6: Draw's node sizes are fixed regardless of viewport, so a
    // model with more than a handful of variables means heavy pan/zoom on
    // a phone-width screen — Table (Edit) is the
    // better phone-first authoring surface for that. Gated to isMobile so
    // it never shows on a tablet/desktop where Draw is comfortable, and to
    // authoringMode === 'visual' so it only appears when actually relevant,
    // not burning its one-time showing on a session that never opens Draw.
    activeView === 'model' && authoringMode === 'visual' && isMobile && React.createElement(DismissibleHint, { storageKey: 'drawOnPhoneTable' },
      'Draw works well for viewing structure on a small screen — for heavy editing, Table is usually faster here.',
    ),

    // ── Content area ───────────────────────────────────────────────────────
    // ADR-045: one comment store for everything in the content area.
    React.createElement(CommentsProvider, { modelId, userId, role: isOwner ? 'owner' : viewOnly ? 'viewer' : 'editor', rowVersion, model },
    React.createElement('div', { style: { flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 } },
      showInterviewDraftBanner && React.createElement('div', {
          role: 'status', 'data-testid': 'interview-draft-banner',
          style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm, padding: `${t.space.xs} ${t.space.lg}`, background: d.accent + '14', borderBottom: `1px solid ${d.border}`, flexShrink: 0, fontSize: t.fontSize.sm, color: d.text },
        },
          React.createElement('span', { style: { flex: '1 1 280px' } },
            React.createElement('b', null, modelHasElements ? 'Unfinished Interview draft. ' : 'No model yet. '),
            modelHasElements
              ? 'It hasn’t been added to this model yet.'
              : 'Your Interview draft is saved, but it hasn’t been formalised into this model yet.'),
          React.createElement('button', {
            type: 'button', onClick: () => changeActiveView('interview'),
            style: { padding: '6px 14px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.sm },
          }, 'Continue Interview'),
          React.createElement('button', {
            type: 'button', onClick: () => handleInterviewFormalised(pendingInterview?.id),
            title: 'Keeps the Interview; clears this banner and the library label until you add to it again.',
            style: { padding: '6px 10px', background: 'transparent', color: d.text, border: `1px solid ${d.border}`, borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.sm },
          }, 'Mark as finished'),
          React.createElement('button', {
            type: 'button', onClick: handleDismissInterviewDraft,
            style: { padding: '6px 10px', background: 'transparent', color: d.textMuted, border: `1px solid ${d.border}`, borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.sm },
          }, 'Dismiss'),
        ),
      activeView === 'overview' && React.createElement(OverviewTab, {
        model, onChange: handleModelChange,
        validation: validationResult, result: simulationResult, resultContext, stepRun, onStepRun: setStepRun,
        onReviewHealth: handleReviewHealth,
        onNavigateToTab: (tab, subTab) => {
          if (subTab) setExecuteTab(subTab);
          changeActiveView(tab);
        },
      }),
      activeView === 'model' && authoringMode === 'table'  && React.createElement(TableTab, { model, onChange: handleModelChange, onFocusVariableInDefine: handleFocusVariableInDefine, onLocateVariable: handleFocusVariable }),
      activeView === 'model' && authoringMode === 'forms'  && React.createElement(FormsEditor, {
        model, onChange: handleModelChange,
        focusVariableId: focusDefineId, onClearFocusVariable: () => setFocusDefineId(null),
        focusFormula: focusDefineFormula,
        onClearFocusFormula: () => setFocusDefineFormula(null),
        onFocusVariable: handleFocusVariable,
        focusTab: focusFormsTab, onClearFocusTab: () => setFocusFormsTab(null),
        onSubscriptElementRenamed: handleSubscriptElementRenamed,
      }),
      activeView === 'model' && authoringMode === 'visual' && React.createElement('div', { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
        React.createElement('div', { style: { flex: 1, minHeight: 0 } },
        React.createElement(VisualDesigner, {
          model, onChange: handleModelChange, openOnStocksAndFlows: true,
          // The Inspector's "How this works" section reports the
          // validator's findings about the selected element, and the
          // explanation engine deliberately does not run the validator
          // itself — so the result is handed down. ModelDetail already
          // keeps one, memoised on the model.
          validation: validationResult,
          // The latest run, for ranking the loops on the Design canvas (which
          // loops matter). `current` says whether it is a run of the model as
          // it is now; `model` is the model that produced it.
          loopRun: simulationResult ? {
            result: simulationResult,
            model: resultContext?.model || model,
            current: resultContext?.signature === currentSignature,
          } : null,
          onRunForLoops: validationErrors.length === 0
            ? () => loopsSim.run(JSON.parse(JSON.stringify(model)), runConfigFor(model))
            : null,
          runningForLoops: loopsSim.status === 'running',
          // "Ask about this" — the Explain panel's handoff to the Ask tab
          // (Phase 2, slice 3). The Draw canvas does not own the Ask tab,
          // so the handoff goes up to here and the tab is switched.
          onAskAboutModel: (handoff) => { setAskHandoff(handoff); setAuthoringMode('ask'); },
          historyRestoreToken: historyHook.restoreToken,
          onSwitchToForms: (id, formula = null) => { setFocusDefineId(id); setFocusDefineFormula(formula); setAuthoringMode('forms'); },
          focusVariableId, onClearFocusVariable: () => setFocusVariableId(null),
          // Design-panel-consolidation sprint: a general "jump to another
          // top-level tab, optionally a Define authoring mode and/or one of
          // FormsEditor's OWN tabs" callback. Step 1's Leverage Points
          // "add a goal" link uses onNavigateToTab('execute') to reach Run;
          // Step 2's Sub-models "Manage sub-models…" link uses
          // onNavigateToTab('model', 'forms', 'sectors') to land on
          // Define's sub-models list specifically (authoringMode alone only
          // gets to Define, not to which of ITS tabs is showing).
          onNavigateToTab: (tab, authoringModeTarget, formsTab) => {
            if (authoringModeTarget) setAuthoringMode(authoringModeTarget);
            if (formsTab && tab === 'execute') setExecuteTab(formsTab);
            else if (formsTab) setFocusFormsTab(formsTab);
            changeActiveView(tab);
          },
          // Step 5: the model-health banner's "review in Model panel" link
          // (handleReviewHealth, above) already got us to this tab/mode —
          // this one-shot token tells VisualDesigner to also expand the
          // panel, switch to Model scope, and open+scroll to Health.
          focusHealth: focusHealthToken,
        }),
        ),
      ),
      activeView === 'model' && authoringMode === 'ai'     && React.createElement(AIDesigner, { model, onChange: handleModelChange, userId, pendingPrompt: describeHandoff, onSwitchMode: switchAuthoringMode, onInterviewFormalised: handleInterviewFormalised }),
      activeView === 'model' && authoringMode === 'ask'    && React.createElement(AskPanel, { model, modelId, run: simulationResult ? { result: simulationResult, model: resultContext?.model || model, current: resultContext?.signature === currentSignature } : null, pendingQuestion: askHandoff, onConsumePending: () => setAskHandoff(null) }),
      activeView === 'interview' && !isOwner && React.createElement(SharedInterviewDraft, { modelId }),
      activeView === 'interview' && isOwner && React.createElement(InterviewDesigner, { model, onChange: handleModelChange, userId, modelId, onSwitchMode: switchAuthoringMode, onHandoffToDescribe: (handoff) => { setDescribeHandoff({ ...handoff, id: Date.now() }); switchAuthoringMode('ai'); } }),
      activeView === 'execute' && React.createElement(ExecuteShell, {
        model, modelId, validationErrors, userId, onChange: handleModelChange,
        simulationResult, onResult: handleSimulationResult, resultContext,
        activeTab: executeTab, onTabChange: setExecuteTab, stepRun, onStepRun: setStepRun,
        onFocusVariable: handleFocusVariable,
        zenMode, onZenModeChange: setZenMode,
        // PR 2E2 (D4): "a run should never execute against unsaved
        // structure" — the run itself already simulates the live in-memory
        // `model` regardless (ExecutePanel snapshots it directly), so this
        // isn't about correctness of THIS run; it's about the persisted
        // record matching what ran, for anyone who looks at Run History
        // later. Threaded down to ExecutePanel's handleRun via ExecuteShell.
        onBeforeRun: () => handleSaveRef.current('auto'),
        runComparison,
        // Scenarios' "Comparing saved runs instead?" pointer — same
        // thread-a-navigation-callback pattern as handleFocusVariable above.
        onOpenRunHistory: () => changeActiveView('history'),
        viewOnly,
        onAdoptProposal: isOwner ? handleAdoptProposal : undefined,
        // Fit to data's empty state: straight to Design, Details, Evidence, where data is typed in or imported.
        onOpenEvidence: viewOnly ? undefined : () => { setAuthoringMode('forms'); setFocusFormsTab('evidence'); changeActiveView('model'); },
      }),
      activeView === 'history' && React.createElement(ResultsShell, { modelId, model, userId, zenMode, onZenModeChange: setZenMode, runComparison }),
      activeView === 'access' && React.createElement('div', { style: { flex: 1, overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch', display: 'flex', justifyContent: 'center' } }, React.createElement('div', { style: { width: '100%', maxWidth: '800px' } }, React.createElement(CollaboratorsPanel, { modelId, userId, model, isOwner, onChange: handleModelChange, onExportXmile: handleExportXmile, onExportJson: handleExportJson, inline: true, rowVersion, onVersionChange: setRowVersion }))),
      activeView === 'versions' && React.createElement('div', { style: { flex: 1, overflowY: 'auto', display: 'flex', justifyContent: 'center' } }, React.createElement('div', { style: { width: '100%', maxWidth: '800px' } }, React.createElement(VersionHistoryPanel, { modelId, userId, model,
        onRestore: restored => handleModelChange(rehydrateRestoredModel(restored, model)),
      }))),
    )),

    reviewProvenanceOpen && React.createElement(AIProvenanceReviewDialog, {
      model,
      onChange: handleModelChange,
      readOnly: viewOnly || model.is_locked,
      onClose: () => setReviewProvenanceOpen(false),
    }),

    // ADR-023: someone else saved this model since it was loaded.
    conflict && React.createElement(SaveConflictDialog, {
      theirName: conflict.latest.name, theirUpdatedAt: conflict.latest.updated_at,
      busy: conflictBusy, error: conflictError,
      onKeepMine: handleConflictKeepMine, onTakeTheirs: handleConflictTakeTheirs,
      onClose: () => setConflict(null),
    }),

    // UX-26: the four window.confirm/window.alert sites this component
    // used to have — see the state declarations and their setters above.
    confirmingLeave && React.createElement(ConfirmDialog, {
      title: 'Leave without saving?', confirmLabel: 'Leave without saving', danger: true,
      onClose: () => setConfirmingLeave(false),
      onConfirm: onBackToLibrary,
    }, 'You have unsaved changes. Leave without saving?'),

    saveError && React.createElement(ConfirmDialog, {
      title: 'Failed to save', cancelLabel: null, confirmLabel: 'OK',
      onClose: () => setSaveError(''),
    }, `Failed to save: ${saveError}`),

    nameSaveError && React.createElement(ConfirmDialog, {
      title: 'Failed to save the name', cancelLabel: null, confirmLabel: 'OK',
      onClose: () => setNameSaveError(''),
    }, `Failed to save the name: ${nameSaveError}`),

    exportError && React.createElement(ConfirmDialog, {
      title: "Can't export", cancelLabel: null, confirmLabel: 'OK',
      onClose: () => setExportError(''),
    }, exportError),

    xmileExportWarnings && React.createElement(ConfirmDialog, {
      title: 'XMILE exported, with notes', cancelLabel: null, confirmLabel: 'OK',
      onClose: () => setXmileExportWarnings(null),
    },
      React.createElement('p', { style: { margin: 0 } }, 'The file was downloaded. These parts may not read the same way in another tool:'),
      React.createElement('ul', { style: { margin: 0, paddingLeft: '20px' } },
        ...xmileExportWarnings.map((w, i) => React.createElement('li', { key: i }, w)),
      ),
    ),

    exportBadPaths && React.createElement(ConfirmDialog, {
      title: "Can't export", cancelLabel: null, confirmLabel: 'OK',
      onClose: () => setExportBadPaths(null),
    },
      React.createElement('p', { style: { margin: 0 } }, 'The following field(s) have an invalid number (NaN or Infinity), which would silently turn into null:'),
      React.createElement('ul', { style: { margin: 0, paddingLeft: '20px' } },
        ...exportBadPaths.map((p, i) => React.createElement('li', { key: i }, p)),
      ),
      React.createElement('p', { style: { margin: 0 } }, 'Fix them first, then export again.'),
    ),
  );
}
