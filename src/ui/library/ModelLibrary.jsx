import React, { useState, useEffect, useRef, useMemo } from 'react';
import { getModels, getPublicModels, getSharedModels, getCollaboratedModelIds, createModel, deleteModel, duplicateModel, updateModelField, createScenario, getUnformalisedInterviewSessions, createInterviewSession, updateInterviewSession } from '../../db/models.js';
import { interviewDraftSummary } from '../../llm/interview/draftStatus.js';
import { splitImportedScenarios } from '../../db/scenarioTransfer.js';
import { referenceModels } from '../../data/referenceModels.js';
import { validateModel } from '../../engine/validator.js';
import { useModelSummaries } from './modelSummaries.js';
import { formatValidationReport, copyText } from '../../reports/validationReport.js';
import { xmileToModelJson } from '../../engine/xmile.js';
import { isLensCausalMap, lensMapToDraft } from '../../llm/interview/lensMapImport.js';
import { mdlToModelJson } from '../../engine/mdlImport.js';
import { backfillCausalLinks } from '../shared/equationCausalLinks.js';
import { prepareNewModelJson } from '../shared/prepareNewModelJson.js';
import { applyImportProvenance } from '../../engine/provenance.js';
import { resolveImportPolarities, importPolarityMessage } from '../shared/importPolarities.js';
import { buildPromptPackText } from '../../llm/prompts.js';
import t from '../shared/tokens.js';
import TopBarActions from '../shared/TopBarActions.jsx';
import ValidationPanel from '../shared/ValidationPanel.jsx';
import WelcomeModal, { welcomeModalSeen } from './WelcomeModal.jsx';
import AiAppConnectModal from './AiAppConnectModal.jsx';
import RecentRunsPanel from './RecentRunsPanel.jsx';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { NODE_LABELS } from '../../shared/nodeLabels.js';
import { IconLink, IconLock, IconUnlock, IconSparkles, IconClipboard, IconPencil, IconFile, IconDuplicate, IconTrash } from '../shared/Icon.jsx';
import ConfirmDialog from '../shared/ConfirmDialog.jsx';

function relativeTime(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function filterModels(models, search, activeTag) {
  const q = (search || '').trim().toLowerCase();
  return models.filter(m => {
    if (activeTag && !(m.tags || []).includes(activeTag)) return false;
    if (!q) return true;
    return m.name.toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q);
  });
}

export function allTags(models) {
  return [...new Set(models.flatMap(m => m.tags || []))].sort();
}

function ModelCard({ model, summary = null, interviewUnfinished = false, onOpen, onDelete, onDuplicate, onSaveTags, onToggleLock, readOnly = false, sharedByMe = false }) {
  const { C: d } = useTheme();
  const [editingTags, setEditingTags] = useState(false);
  const [tagsText, setTagsText] = useState((model.tags || []).join(', '));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Counts and health come from the card's summary (modelSummaries.js),
  // worked out in the background; until it arrives the card says so rather
  // than holding up the whole library.
  const stockCount = summary?.stocks ?? null;
  const flowCount = summary?.flows ?? null;

  const iconBtnStyle = { background: 'none', border: 'none', cursor: 'pointer', fontSize: '13px', padding: '2px 4px', lineHeight: 1 };

  function commitTags() {
    const tags = tagsText.split(',').map(s => s.trim()).filter(Boolean);
    setEditingTags(false);
    onSaveTags(model.id, tags);
  }

  // Only errors stop a model running, so only errors colour the badge. Warnings
  // and evidence gaps are assessed in the model's Overview.
  const healthLabel = !summary ? 'Checking…' : summary.errors > 0 ? 'Errors' : 'Ready';
  const healthColor = !summary ? d.textMuted : summary.errors > 0 ? d.danger : d.success;

  return React.createElement(React.Fragment, null,
  React.createElement('div', {
    onClick: () => onOpen(model.id),
    style: {
      background: d.surface, border: `1px solid ${d.border}`,
      borderLeft: `3px solid ${model.is_public ? d.success : d.accent}`,
      borderRadius: 8, padding: 16,
      cursor: 'pointer', position: 'relative',
      display: 'flex', flexDirection: 'column', gap: 10,
      transition: 'border-color 0.1s',
    },
    onMouseEnter: e => { e.currentTarget.style.borderRightColor = d.accent; e.currentTarget.style.borderTopColor = d.accent; e.currentTarget.style.borderBottomColor = d.accent; },
    onMouseLeave: e => { e.currentTarget.style.borderRightColor = d.border; e.currentTarget.style.borderTopColor = d.border; e.currentTarget.style.borderBottomColor = d.border; },
  },
    React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 } },
      React.createElement('div', { style: { fontWeight: 700, fontSize: 14, color: d.text, lineHeight: 1.3 } }, model.name),
      React.createElement('div', { style: { display: 'flex', gap: 2, flexShrink: 0, flexWrap: 'wrap', alignItems: 'center' } },
        model.is_public && React.createElement('span', { style: { fontSize: 10, fontWeight: 600, color: d.success, border: `1px solid ${d.success}44`, borderRadius: 3, padding: '1px 7px', marginRight: 3 } }, 'Public'),
        sharedByMe && React.createElement('span', { title: 'You have invited collaborators to this model', style: { fontSize: 10, fontWeight: 600, color: d.accent, border: `1px solid ${d.accent}44`, borderRadius: 3, padding: '1px 7px', marginRight: 3 } }, 'Shared'),
        !readOnly && React.createElement('button', {
          style: { ...iconBtnStyle, color: d.textMuted },
          onClick: e => { e.stopPropagation(); onOpen(model.id, undefined, 'access'); },
          title: 'Share', 'aria-label': 'Share model',
        }, React.createElement(IconLink, { size: 14 })),
        onDuplicate && React.createElement('button', {
          style: { ...iconBtnStyle, color: d.textMuted },
          onClick: e => { e.stopPropagation(); onDuplicate(model); },
          // Someone else's model (Public / Shared): copying is how you get
          // an editable version of your own.
          title: readOnly ? 'Make a copy you can edit (model and saved scenarios; not runs, versions, comments or sharing)' : 'Duplicate model and saved scenarios (not runs, versions, comments or sharing)',
          'aria-label': readOnly ? 'Make a copy' : 'Duplicate model',
        }, React.createElement(IconDuplicate, { size: 15 })),
        !readOnly && React.createElement('button', {
          style: { ...iconBtnStyle, color: model.is_locked ? d.warning : d.textMuted },
          onClick: e => { e.stopPropagation(); onToggleLock(model); },
          title: model.is_locked ? 'Unlock (allow edits)' : 'Lock (prevent edits)',
          'aria-label': model.is_locked ? 'Unlock model' : 'Lock model',
        }, model.is_locked ? React.createElement(IconLock, { size: 14 }) : React.createElement(IconUnlock, { size: 14 })),
        !readOnly && React.createElement('button', {
          style: { ...iconBtnStyle, color: d.textMuted },
          onClick: e => { e.stopPropagation(); setConfirmingDelete(true); },
          title: 'Delete', 'aria-label': 'Delete model',
        }, React.createElement(IconTrash, { size: 14 })),
      ),
    ),
    model.description && React.createElement('div', { style: { fontSize: 12, color: d.textMuted, lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, model.description),

    // Tags
    !readOnly && onSaveTags && editingTags
      ? React.createElement('input', {
          autoFocus: true, type: 'text', value: tagsText,
          onClick: e => e.stopPropagation(),
          onChange: e => setTagsText(e.target.value),
          onBlur: commitTags,
          onKeyDown: e => e.key === 'Enter' && e.target.blur(),
          placeholder: 'tags, comma, separated',
          style: { width: '100%', boxSizing: 'border-box', padding: '4px 8px', background: d.inputBg, border: `1px solid ${d.accent}`, borderRadius: 4, fontSize: 11, color: d.text },
        })
      : ((model.tags || []).length > 0 || (!readOnly && onSaveTags)) && React.createElement('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' } },
          (model.tags || []).map(tag => React.createElement('span', {
            key: tag, title: readOnly ? '' : 'Click to remove tag',
            onClick: e => { e.stopPropagation(); if (!readOnly) onSaveTags(model.id, (model.tags || []).filter(t => t !== tag)); },
            style: { padding: '2px 8px', borderRadius: 8, border: `1px solid ${d.border}`, background: 'transparent', color: d.textMuted, fontSize: 10, cursor: readOnly ? 'default' : 'pointer', lineHeight: 1.4 },
          }, `${tag} ×`)),
          !readOnly && onSaveTags && React.createElement('button', {
            onClick: e => { e.stopPropagation(); setEditingTags(true); },
            style: { padding: '2px 8px', borderRadius: 8, border: `1px dashed ${d.border}`, background: 'transparent', color: d.textMuted, fontSize: 10, cursor: 'pointer', lineHeight: 1.4 },
          }, '+ tag'),
        ),

    // Health badge + counts
    React.createElement('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      React.createElement('span', { style: { fontSize: 10, fontWeight: 600, color: healthColor, background: healthColor + '18', border: `1px solid ${healthColor}33`, borderRadius: 3, padding: '1px 7px' } }, healthLabel),
      interviewUnfinished && React.createElement('span', { 'data-testid': 'interview-unfinished', title: 'This model has an Interview draft that has not been built into the model yet', style: { fontSize: 10, fontWeight: 600, color: d.accent, background: d.accent + '18', border: `1px solid ${d.accent}33`, borderRadius: 3, padding: '1px 7px' } }, 'Interview unfinished'),
      summary && React.createElement('span', { style: { fontSize: 10, color: d.textMuted, background: d.border + '66', borderRadius: 3, padding: '1px 5px' } }, `${stockCount} ${(stockCount !== 1 ? NODE_LABELS.stock.plural : NODE_LABELS.stock.singular).toLowerCase()}`),
      summary && React.createElement('span', { style: { fontSize: 10, color: d.textMuted, background: d.border + '66', borderRadius: 3, padding: '1px 5px' } }, `${flowCount} flow${flowCount !== 1 ? 's' : ''}`),
      React.createElement('span', { style: { fontSize: 10, color: d.textMuted, marginLeft: 'auto' } }, relativeTime(model.updated_at)),
    ),
  ),
  confirmingDelete && React.createElement(ConfirmDialog, {
    title: 'Delete model?', confirmLabel: 'Delete', danger: true,
    onClose: () => setConfirmingDelete(false),
    onConfirm: () => onDelete(model.id),
  }, `Delete "${model.name}"? This cannot be undone.`),
  );
}

// `disabled` (true while a create is already in flight — see ModelLibrary's
// `creating` state) guards BOTH click targets here: the whole card and the
// "Use this template" button. createFromJson is async, and neither of these
// used to be gated on it at all, so a double-click/double-tap, or a second
// click during a slow network round trip, fired createModel twice and left
// an orphaned duplicate model in the library.
function TemplateCard({ template, onUse, disabled }) {
  const { C: d } = useTheme();
  return React.createElement('div', {
    onClick: () => { if (!disabled) onUse(template); },
    style: { background: d.surface, border: `1px solid ${d.border}`, borderRadius: 8, padding: 16, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1, display: 'flex', flexDirection: 'column', gap: 8 },
  },
    React.createElement('div', { style: { fontSize: 14, fontWeight: 700, color: d.text, lineHeight: 1.3 } }, template.name),
    React.createElement('div', { style: { fontSize: 12, color: d.textMuted, lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, template.description),
    React.createElement('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      React.createElement('span', { style: { fontSize: 10, color: d.textMuted, background: d.border + '66', borderRadius: 3, padding: '1px 5px' } }, `${template.stocks.length} ${NODE_LABELS.stock.plural.toLowerCase()}`),
      React.createElement('span', { style: { fontSize: 10, color: d.textMuted, background: d.border + '66', borderRadius: 3, padding: '1px 5px' } }, `${template.flows.length} flows`),
      ...(template.tags || []).map(tag => React.createElement('span', {
        key: tag, 'data-testid': 'template-tag',
        style: { fontSize: 10, color: d.accent, border: `1px solid ${d.accent}55`, borderRadius: 10, padding: '1px 7px' },
      }, tag)),
    ),
    React.createElement('button', {
      disabled,
      onClick: e => { e.stopPropagation(); onUse(template); },
      style: { width: '100%', padding: '8px 0', background: 'none', border: `1px solid ${d.accent}`, borderRadius: 6, color: d.accent, cursor: disabled ? 'default' : 'pointer', fontWeight: 600, fontSize: 12 },
    }, 'Use this template'),
  );
}

export default function ModelLibrary({ userId, userEmail, userName, userAvatar, isAdmin, onOpenModel, onSignOut }) {
  const { C: d } = useTheme();
  const [models, setModels]     = useState([]);
  const [publicModels, setPublicModels] = useState([]);
  const [sharedModels, setSharedModels] = useState([]);
  // Ids of the user's OWN models that have at least one collaborator invite
  // (fed from getCollaboratedModelIds) — drives the "Shared" badge on the
  // My Models cards, distinct from is_public (a model can be public without
  // ever being shared with a named collaborator, and vice versa).
  const [sharedByMe, setSharedByMe] = useState(() => new Set());
  const [loading, setLoading]   = useState(true);
  const [activeTab, setActiveTab] = useState('mymodels');
  // Card counts and health, filled in the background (modelSummaries.js);
  // the tab being looked at goes first.
  const summaryRows = useMemo(() => {
    const first = activeTab === 'public' ? publicModels : activeTab === 'shared' ? sharedModels : models;
    const seen = new Set();
    return [...first, ...models, ...sharedModels, ...publicModels].filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  }, [activeTab, models, publicModels, sharedModels]);
  const summaries = useModelSummaries(summaryRows);
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState(null);
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  // The first time this page load lands on the Library — the actual point
  // of entry, unlike OverviewTab's StartChecklist (R12) which only ever
  // shows INSIDE a model someone has already created. welcomeModalSeen()
  // is page-load-scoped, not permanent (see WelcomeModal.jsx), so this
  // reappears on every browser reload by design, not just someone's literal
  // first-ever visit. Lazy initializer so this is decided once per mount,
  // not re-evaluated on every render.
  const [showWelcome, setShowWelcome] = useState(() => !welcomeModalSeen());
  const [showConnectAi, setShowConnectAi] = useState(false);
  // Bumped (not just toggled) each time WelcomeModal's "Get Help" card is
  // used — TopBarActions owns the actual open/closed help state internally
  // and has no other way for a sibling like this modal to force it open;
  // see TopBarActions.jsx's openHelpSignal doc comment.
  const [helpSignal, setHelpSignal] = useState(0);

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName]   = useState('');
  const [newDesc, setNewDesc]   = useState('');
  const [creating, setCreating] = useState(false);
  const [startWith, setStartWith] = useState('interview');
  const [createMode, setCreateMode] = useState('start');
  const [pendingModelJson, setPendingModelJson] = useState(null);
  const [pasteText, setPasteText] = useState('');
  const [importError, setImportError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  // Set when an imported JSON fails validation: the full error/warning lists
  // plus the parsed model, so the dialog can show what is wrong, let the user
  // copy it for an LLM, or import the model anyway and fix it in the editor.
  const [importReport, setImportReport] = useState(null);
  const [importAiGenerated, setImportAiGenerated] = useState(false);
  const [polarityResult, setPolarityResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [importingXmile, setImportingXmile] = useState(false);
  // An imported XMILE/.mdl file waiting for the user to read its report
  // (what was changed, dropped, or needs review) before it is created.
  const [interchangeImport, setInterchangeImport] = useState(null);
  const jsonInputRef = useRef(null);
  const xmileInputRef = useRef(null);
  const nameInputRef = useRef(null);

  const [interviewModelIds, setInterviewModelIds] = useState(() => new Set());

  async function load() {
    setLoading(true);
    // All four views load together; each query is individually guarded so a
    // single failing fetch (network blip, RLS hiccup on one table) degrades
    // to an empty list for that tab instead of blanking the whole library.
    // `safe` awaits the raw query result (works whether the client returns a
    // real Promise or a test-chain) and coerces failures to empty data.
    const safe = async p => { try { return await p; } catch { return { data: [] }; } };
    const [mine, pub, shared, collab, interviews] = await Promise.all([
      safe(getModels(userId)),
      safe(getPublicModels(userId)),
      safe(getSharedModels(userId)),
      safe(getCollaboratedModelIds()),
      safe((async () => getUnformalisedInterviewSessions())()),
    ]);
    setInterviewModelIds(new Set((interviews?.data || [])
      .filter(sess => interviewDraftSummary(sess.extracted_state).hasDraft)
      .map(sess => sess.model_id)));
    setModels(mine?.data || []);
    setPublicModels(pub?.data || []);
    setSharedModels(shared?.data || []);
    setSharedByMe(new Set(collab?.data || []));
    setLoading(false);
  }

  useEffect(() => { load(); }, [userId]);

  function openBlankModal() {
    setPendingModelJson(null);
    setCreateMode('start');
    setStartWith('interview');
    setImportError('');
    setImportReport(null);
    setImportAiGenerated(false);
    setPasteText('');
    setNewName(''); setNewDesc('');
    setShowCreate(true);
  }

  async function openTemplateModal(template) {
    // A template's tags file the new model under the same topics; they are a
    // library column on the model, not part of its JSON.
    const { id: _id, name, description, tags, ...modelJson } = template;
    await createFromJson(modelJson, 'visual', name, description || '', tags || []);
  }

  function reportValidationFailure(parsed, errors, warnings, fallbackName) {
    setImportError('');
    setCopied(false);
    setImportReport({ parsed, errors, warnings, name: newName || parsed?.name || fallbackName || '' });
  }

  async function handleFileImport(e) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setImportReport(null);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (isLensCausalMap(parsed)) { await createFromLensMap(parsed, file.name.replace(/\.json$/i, '')); return; }
        const { errors, warnings } = validateModel(parsed);
        if (errors.length > 0) { reportValidationFailure(parsed, errors, warnings, file.name.replace(/\.json$/i, '')); return; }
        await createFromJson(parsed, 'visual', newName || parsed.name || file.name.replace(/\.json$/i, ''), newDesc || parsed.description || '');
      } catch { setImportError('Could not parse this file as JSON.'); }
      // Reset so choosing the same file again (after fixing it) re-fires onChange.
      input.value = '';
    };
    reader.readAsText(file);
  }

  // A causal map saved from Lens: becomes a new model with an Interview draft
  // holding the map, opened on the Interview so the person can check it and
  // carry on to a simulation.
  async function createFromLensMap(parsed, fallbackName) {
    const draft = lensMapToDraft(parsed);
    if (draft.error) { setImportError(draft.error); return; }
    const name = (newName || draft.name || fallbackName || '').trim();
    if (!name) { setImportError('Model name is required.'); nameInputRef.current?.focus(); return; }
    setCreating(true);
    setImportError('');
    const { data: model, error: modelError } = await createModel(userId, name, (newDesc || draft.description || '').trim());
    if (modelError || !model) { setCreating(false); setImportError('Could not create the model. Try again.'); return; }
    const { data: session, error: sessionError } = await createInterviewSession(model.id, userId, 'causal_mapping');
    const saved = session && !sessionError
      ? await updateInterviewSession(session.id, { extracted_state: draft.state })
      : { error: sessionError || new Error('no session') };
    setCreating(false);
    if (saved.error) {
      setImportError('The model was created but the map could not be added to its Interview. Open the model and try the import again.');
      return;
    }
    setShowCreate(false);
    setNewName('');
    setNewDesc('');
    setCreateMode('start');
    onOpenModel(model.id, 'interview');
  }

  async function handlePasteValidate() {
    setImportReport(null);
    try {
      const parsed = JSON.parse(pasteText);
      const { errors, warnings } = validateModel(parsed);
      if (errors.length > 0) { reportValidationFailure(parsed, errors, warnings, ''); return; }
      await createFromJson(parsed, 'visual', newName || parsed.name || '', newDesc || parsed.description || '');
    } catch { setImportError('Could not parse as valid JSON.'); }
  }

  async function handleCopyReport() {
    if (!importReport) return;
    const ok = await copyText(formatValidationReport(importReport.errors, importReport.warnings, { modelName: importReport.name }));
    setCopied(ok);
    if (!ok) setImportError('Could not copy automatically — select the text in the error list and copy it manually.');
  }

  async function handleImportAnyway() {
    if (!importReport) return;
    const { parsed } = importReport;
    const name = (newName || parsed?.name || '').trim();
    if (!name) { setImportError('Model name is required.'); nameInputRef.current?.focus(); return; }
    setImportReport(null);
    await createFromJson(parsed, 'visual', name, newDesc || parsed?.description || '');
  }

  async function createFromJson(modelJson, mode, name, description, tags = []) {
    setCreating(true);
    // prepareNewModelJson here (not just relying on ModelDetail.jsx's
    // load-time normalization) so a freshly imported model — JSON paste/
    // upload, an XMILE import (see the '.xmile' import handler below,
    // which also routes through here), or a reference template — is
    // migrated, causal-link-backfilled and auto-laid-out at the point of
    // creation rather than only the next time someone happens to open it.
    // Every create-from-content path in this file funnels through here, so
    // this is the one place that has to be right. ModelDetail.jsx's own
    // normalization stays in place as a second, redundant safety net
    // (each step is idempotent — see prepareNewModelJson.js), not replaced
    // by this. A blank new model (no JSON at all) has no variables to lay
    // out, so it passes straight through as undefined.
    // A file exported with saved scenarios carries them as `scenarios`;
    // they become scenario rows, not part of model_json.
    const { modelJson: withoutScenarios, scenarios } = splitImportedScenarios(modelJson);
    // Prepare first so equation-derived causal links exist before provenance
    // is lifted. Lift AI `basis` fields and (when the user declared an
    // untagged file AI-generated) stamp imported elements/links as unreviewed.
    // Existing provenance from a Loop export is preserved.
    const prepared = prepareNewModelJson(withoutScenarios, { canvasAspectRatio: window.innerWidth / window.innerHeight });
    const withProvenance = applyImportProvenance(prepared, { aiGenerated: importAiGenerated });
    const polarity = resolveImportPolarities(withProvenance);
    const modelJsonToCreate = polarity.model;
    const created = tags.length
      ? await createModel(userId, name.trim(), (description || '').trim(), modelJsonToCreate, tags)
      : await createModel(userId, name.trim(), (description || '').trim(), modelJsonToCreate);
    const { data } = created;
    if (data) {
      for (const s of scenarios) await createScenario(data.id, userId, s.name, s.overrides, s.description);
    }
    setCreating(false);
    setShowCreate(false);
    setPendingModelJson(null);
    setNewName('');
    setNewDesc('');
    setCreateMode('start');
    setPasteText('');
    setImportError('');
    setImportReport(null);
    setImportAiGenerated(false);
    if (data) {
      if (polarity.updated || polarity.unresolved.length) {
        const variables = [...(polarity.model.stocks || []), ...(polarity.model.flows || []), ...(polarity.model.auxiliaries || []), ...(polarity.model.constants || [])];
        const names = new Map(variables.map(v => [v.id, v.name]));
        setPolarityResult({ id: data.id, mode, updated: polarity.updated,
          unresolved: polarity.unresolved.map(l => ({ id: l.id, label: `${names.get(l.fromId) || l.fromId} → ${names.get(l.toId) || l.toId}` })) });
      } else {
        // Draw, Interview and Describe start from nothing: land on the chosen
        // mode (the Interview tab, or a Design sub-tab), not Overview. Templates and imports open on
        // Overview, like any model.
        onOpenModel(data.id, mode, modelJson ? undefined : 'model');
      }
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (!newName.trim()) {
      setImportError('Model name is required.');
      nameInputRef.current?.focus();
      return;
    }
    const mode = pendingModelJson ? 'visual' : startWith;
    await createFromJson(pendingModelJson, mode, newName, newDesc);
  }

  function requireName() {
    if (!newName.trim()) {
      setImportError('Model name is required.');
      nameInputRef.current?.focus();
      return false;
    }
    return true;
  }

  async function handleDelete(id) {
    setDeleteError('');
    const { error } = (await deleteModel(id)) || {};
    if (error) {
      // The model is still there, so its card stays.
      const name = models.find(x => x.id === id)?.name;
      setDeleteError(`Could not delete ${name ? `"${name}"` : 'that model'}: ${error.message || 'the change was refused'}.`);
      return;
    }
    setModels(m => m.filter(x => x.id !== id));
  }

  async function handleDuplicate(model) {
    const { data } = await duplicateModel(model.id, userId);
    if (data) {
      const links = backfillCausalLinks(data.model_json);
      if (links.length !== (data.model_json.causalLinks || []).length) {
        // A fresh insert's row_version is 1 (column default) — practically
        // no concurrent editor exists yet on a brand-new row, but this stays
        // consistent with every other write in this file (ADR-023).
        const { data: updated } = await updateModelField(data.id, { model_json: { ...data.model_json, causalLinks: links } }, data.row_version);
        data.model_json = { ...data.model_json, causalLinks: links };
        if (updated) data.row_version = updated.row_version;
      }
      setModels(m => [data, ...m]);
    }
    return data;
  }

  // Copying someone else's model (Public / Shared tabs) opens the copy
  // straight away, so it's obvious where it went.
  async function handleCopyAndOpen(model) {
    const data = await handleDuplicate(model);
    if (data) onOpenModel(data.id);
  }

  async function handleSaveTags(id, tags) {
    const row = models.find(x => x.id === id);
    setModels(m => m.map(x => x.id === id ? { ...x, tags } : x));
    const { data, error } = await updateModelField(id, { tags }, row?.row_version);
    if (error) { setModels(m => m.map(x => x.id === id ? { ...x, tags: row?.tags ?? [] } : x)); return; }
    setModels(m => m.map(x => x.id === id ? { ...x, row_version: data.row_version } : x));
  }

  async function handleToggleLock(model) {
    const is_locked = !model.is_locked;
    setModels(m => m.map(x => x.id === model.id ? { ...x, is_locked } : x));
    const { data, error } = await updateModelField(model.id, { is_locked }, model.row_version);
    if (error) { setModels(m => m.map(x => x.id === model.id ? { ...x, is_locked: model.is_locked } : x)); return; }
    setModels(m => m.map(x => x.id === model.id ? { ...x, row_version: data.row_version } : x));
  }

  async function handleXmileImport(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingXmile(true); setImportError('');
    // 4H (FN-20): .mdl is Vensim's own text format — a different parser
    // (mdlToModelJson) entirely, dispatched by extension, but returning the
    // SAME { model, warnings } shape xmileToModelJson does, so everything
    // below (the warning display, createFromJson) is shared.
    const isMdl = /\.mdl$/i.test(file.name);
    try {
      const text = await file.text();
      const { model: modelJson, warnings, ...rest } = isMdl ? mdlToModelJson(text) : xmileToModelJson(text);
      // No causal-link/position backfill here: createFromJson below runs
      // prepareNewModelJson over whatever it's given, which does both —
      // filling in a layout for anything without one while leaving the
      // <view> x/y coordinates xmileToModelJson already carried over (see
      // xmile.js) untouched.
      //
      // The import report is shown before the model is created, so the
      // user sees what was changed, dropped or needs a look. (Creating
      // straight away opened the model and lost the warnings.)
      const report = isMdl ? { changed: [], dropped: [], review: warnings } : (rest.report || { changed: [], dropped: [], review: warnings });
      const name = newName || modelJson.name || file.name.replace(/\.(xml|xmile|stmx|mdl)$/i, '');
      const description = newDesc || modelJson.description || '';
      if (report.changed.length || report.dropped.length || report.review.length) {
        setInterchangeImport({ modelJson, name, description, report, fileName: file.name });
      } else {
        await createFromJson(modelJson, 'visual', name, description);
      }
    } catch (err) {
      setImportError(err.message || (isMdl ? 'Failed to import .mdl.' : 'Failed to import XMILE.'));
      setInterchangeImport(null);
    } finally { setImportingXmile(false); }
  }

  function handleDownloadPromptPack() {
    const blob = new Blob([buildPromptPackText()], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'loop-ai-prompt-pack.md';
    a.click();
    URL.revokeObjectURL(url);
  }

  const inputStyle = { width: '100%', boxSizing: 'border-box', padding: '9px 12px', background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.md, fontSize: t.fontSize.base, color: d.text };
  const btnStyle = { background: 'none', border: `1px solid ${d.border}`, borderRadius: 6, color: d.text, cursor: 'pointer', padding: '8px 14px', fontSize: 12, fontWeight: 400 };
  const primaryBtn = { background: d.accent, color: d.accentText, border: 'none', borderRadius: 6, padding: '8px 18px', cursor: 'pointer', fontWeight: 700, fontSize: 12 };
  const optBtn = { background: d.bg, border: `1px solid ${d.border}`, borderRadius: 8, padding: '14px 16px', cursor: 'pointer', display: 'flex', alignItems: 'flex-start', gap: 10, textAlign: 'left', color: 'inherit', fontSize: 12 };

  // Shown when an imported JSON fails validation. Lists every error (so the
  // user can see exactly what blocked the import), summarises warnings, and
  // offers Copy (for pasting back to an LLM) and Import anyway (the model
  // opens in the editor, where the same errors stay visible until fixed).
  const importReportPanel = importReport && React.createElement('div', {
    role: 'alert', 'data-testid': 'import-validation-report',
    style: { border: `1px solid ${d.danger}`, background: t.alpha(d.danger, 0.1), borderRadius: 8, padding: 12, marginTop: 8, textAlign: 'left' },
  },
    React.createElement('div', { style: { fontSize: 12, fontWeight: 700, color: d.danger, marginBottom: 6 } },
      `${importReport.errors.length} validation error${importReport.errors.length === 1 ? '' : 's'} — the model cannot run until fixed`),
    React.createElement('ol', { style: { margin: 0, paddingLeft: 20, fontSize: 12, color: d.text, maxHeight: 180, overflowY: 'auto', userSelect: 'text' } },
      ...importReport.errors.map((e, i) => React.createElement('li', { key: i, style: { marginBottom: 4, wordBreak: 'break-word' } }, e))),
    importReport.warnings.length > 0 && React.createElement('details', { style: { marginTop: 8, fontSize: 12, color: d.textMuted } },
      React.createElement('summary', { style: { cursor: 'pointer' } }, `${importReport.warnings.length} warning${importReport.warnings.length === 1 ? '' : 's'}`),
      React.createElement('ul', { style: { margin: '6px 0 0', paddingLeft: 20, maxHeight: 140, overflowY: 'auto', userSelect: 'text' } },
        ...importReport.warnings.map((w, i) => React.createElement('li', { key: i, style: { marginBottom: 3, wordBreak: 'break-word' } }, w)))),
    React.createElement('div', { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
      React.createElement('button', { type: 'button', onClick: handleCopyReport, style: btnStyle }, copied ? 'Copied ✓' : 'Copy errors for AI'),
      React.createElement('button', { type: 'button', onClick: handleImportAnyway, disabled: creating, style: { ...btnStyle, border: `1px solid ${d.accent}`, color: d.accent } }, 'Import anyway'),
    ),
    React.createElement('div', { style: { fontSize: 10, color: d.textMuted, marginTop: 6 } },
      'Copy sends the errors plus a fix request you can paste back to the LLM. Import anyway opens the model in the editor so you can fix it there.'),
  );

  const interchangeSection = (title, items, color) => items.length > 0 && React.createElement('details', { open: true, style: { marginTop: 8 } },
    React.createElement('summary', { style: { cursor: 'pointer', fontSize: 12, fontWeight: 700, color } }, `${title} (${items.length})`),
    React.createElement('ul', { style: { margin: '6px 0 0', paddingLeft: 20, maxHeight: 160, overflowY: 'auto', fontSize: 12, color: d.text, userSelect: 'text' } },
      ...items.map((w, i) => React.createElement('li', { key: i, style: { marginBottom: 4, wordBreak: 'break-word' } }, w))));
  const interchangePanel = interchangeImport && React.createElement('div', {
    role: 'status', 'data-testid': 'interchange-import-report',
    style: { border: `1px solid ${d.border}`, background: d.bg, borderRadius: 8, padding: 12, marginTop: 8, textAlign: 'left' },
  },
    React.createElement('div', { style: { fontSize: 12, fontWeight: 700, color: d.text } }, `Import report for ${interchangeImport.fileName}`),
    React.createElement('div', { style: { fontSize: 11, color: d.textMuted, marginTop: 2 } }, 'Read what Loop changed, left out, or needs you to check, then create the model.'),
    interchangeSection('Needs review', interchangeImport.report.review, d.danger),
    interchangeSection('Not imported', interchangeImport.report.dropped, d.danger),
    interchangeSection('Changed to fit Loop', interchangeImport.report.changed, d.textMuted),
    React.createElement('div', { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
      React.createElement('button', {
        type: 'button', disabled: creating, style: primaryBtn, 'data-testid': 'interchange-import-create',
        onClick: async () => { const p = interchangeImport; setInterchangeImport(null); await createFromJson(p.modelJson, 'visual', p.name, p.description); },
      }, creating ? 'Creating…' : 'Create model'),
      React.createElement('button', { type: 'button', onClick: () => setInterchangeImport(null), style: btnStyle }, 'Cancel'),
    ),
    React.createElement('div', { style: { fontSize: 10, color: d.textMuted, marginTop: 6 } },
      'Larger arrayed models, or ones using conveyors or queues, are better brought in through the AI route: download the AI Prompt Pack, or connect an assistant through Loop\'s MCP server, and have it rebuild the model as Loop JSON.'),
  );

  const aiGeneratedImportCheckbox = React.createElement('label', {
    style: { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 11, color: d.textMuted, cursor: 'pointer', textAlign: 'left' },
  },
    React.createElement('input', {
      type: 'checkbox', checked: importAiGenerated, 'data-testid': 'import-ai-generated',
      onChange: e => setImportAiGenerated(e.target.checked), style: { marginTop: 1, flexShrink: 0 },
    }),
    React.createElement('span', null,
      'The JSON I am importing was generated by an AI assistant',
      React.createElement('span', { style: { display: 'block', fontSize: 10, color: d.textMuted, marginTop: 1 } },
        'Marks untagged elements and links as AI-generated and unreviewed. Files that already carry AI provenance are detected automatically.'),
    ),
  );

  const tabs = [
    { id: 'mymodels', label: 'My Models', count: models.length },
    { id: 'public', label: 'Public Models', count: publicModels.length },
    { id: 'shared', label: 'Shared with me', count: sharedModels.length },
    { id: 'templates', label: 'Templates', count: referenceModels.length },
    { id: 'runs', label: 'Recent runs', count: null },
  ];

  // Model id → name, for the Recent Runs list. Built from the lists the
  // Library already has loaded rather than embedded in the run query —
  // see searchRuns() in src/db/models.js for why.
  const modelNames = {};
  for (const m of [...models, ...sharedModels, ...publicModels]) {
    if (m && m.id) modelNames[m.id] = m.name;
  }

  const filteredModels = filterModels(models, search, activeTag);
  const filteredPublic = filterModels(publicModels, search, activeTag);
  const filteredShared = filterModels(sharedModels, search, activeTag);
  const filteredTemplates = filterModels(referenceModels, search, activeTag);

  // Search + tag filter row, shared by the three model-grid tabs (My /
  // Public / Shared) so each tab filters its own list with the same
  // controls. Tags come from whichever list the tab is currently showing.
  function renderSearchTags(list, placeholder = 'Search models…') {
    if (list.length === 0) return null;
    return React.createElement('div', { style: { marginBottom: 14, display: 'flex', flexDirection: 'column', gap: 8 } },
      React.createElement('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        React.createElement('div', { style: { position: 'relative', flex: '1 1 160px', minWidth: 120 } },
          React.createElement('input', {
            type: 'search', value: search, onChange: e => setSearch(e.target.value),
            placeholder,
            style: { width: '100%', padding: '6px 28px 6px 10px', background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: 4, color: d.text, fontSize: 12, boxSizing: 'border-box' },
          }),
          search && React.createElement('button', {
            onClick: () => setSearch(''),
            style: { position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: d.textMuted, cursor: 'pointer', fontSize: 12, lineHeight: 1, padding: 2 },
          }, '✕'),
        ),
      ),
      allTags(list).length > 0 && React.createElement('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' } },
        ...allTags(list).map(tag => React.createElement('button', {
          key: tag, onClick: () => setActiveTag(a => a === tag ? null : tag),
          style: { padding: '3px 9px', borderRadius: 10, fontSize: 11, cursor: 'pointer', background: activeTag === tag ? d.accent + '22' : 'transparent', color: activeTag === tag ? d.accent : d.textMuted, border: `1px solid ${activeTag === tag ? d.accent : d.border}`, fontWeight: activeTag === tag ? 700 : 400 },
        }, tag)),
        activeTag && React.createElement('button', {
          onClick: () => setActiveTag(null),
          style: { padding: '3px 9px', borderRadius: 10, fontSize: 11, cursor: 'pointer', background: 'transparent', color: d.textMuted, border: `1px solid ${d.border}` },
        }, 'Clear'),
      ),
    );
  }

  // A grid of model cards for a tab, with its own loading/empty/no-match
  // states. `readOnly` cards (Public / Shared with me) get no owner actions;
  // `list` is the tab's full list (for the empty state + tag list) and
  // `filtered` is search/tag-filtered (what actually renders).
  function renderModelGrid(list, filtered, { readOnly, loading: isLoading, emptyTitle, emptyText, emptyCta }) {
    if (isLoading) {
      return React.createElement('p', { style: { color: d.textMuted, padding: '24px 0', textAlign: 'center' } }, 'Loading models…');
    }
    if (list.length === 0) {
      return React.createElement('div', { style: { textAlign: 'center', padding: '40px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 } },
        React.createElement('div', { style: { fontSize: 14, fontWeight: 600, color: d.text } }, emptyTitle),
        React.createElement('div', { style: { fontSize: 12, color: d.textMuted, maxWidth: 380 } }, emptyText),
        emptyCta && React.createElement('div', { style: { display: 'flex', gap: 10 } }, ...emptyCta),
      );
    }
    if (filtered.length === 0) {
      return React.createElement('div', { style: { padding: '32px 0', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 } },
        React.createElement('div', { style: { fontSize: 13, color: d.textMuted } }, 'No models match your filters.'),
        React.createElement('button', { onClick: () => { setSearch(''); setActiveTag(null); }, style: btnStyle }, 'Clear filters'),
      );
    }
    return React.createElement(React.Fragment, null,
      deleteError && React.createElement('p', { role: 'alert', style: { fontSize: 12, color: d.danger, margin: '0 0 10px' } }, deleteError),
      React.createElement('div', { style: { display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${isMobile ? '280px' : '340px'}, 1fr))`, gap: 14 } },
      ...filtered.map(m => React.createElement(ModelCard, {
        key: m.id, model: m, summary: summaries.get(m.id) || null, onOpen: onOpenModel,
        interviewUnfinished: !readOnly && interviewModelIds.has(m.id),
        ...(readOnly
          ? { readOnly: true, onDuplicate: handleCopyAndOpen }
          : { onDelete: handleDelete, onDuplicate: handleDuplicate, onSaveTags: handleSaveTags, onToggleLock: handleToggleLock, sharedByMe: sharedByMe.has(m.id) }),
      })),
      ),
    );
  }

  return React.createElement('div', { style: { minHeight: '100vh', background: d.bg, fontFamily: t.fontFamily, color: d.text } },
    polarityResult && React.createElement('div', { role: 'dialog', 'aria-label': 'Import complete', 'aria-modal': true,
      style: { position: 'fixed', inset: 0, zIndex: 2000, background: '#0008', display: 'grid', placeItems: 'center', padding: 20 } },
      React.createElement('div', { style: { background: d.surface, padding: 24, borderRadius: 8, maxWidth: 560, width: '100%', maxHeight: '80vh', overflowY: 'auto' } },
        React.createElement('h2', null, 'Import complete'),
        React.createElement('p', { role: 'status' }, importPolarityMessage(polarityResult.updated, polarityResult.unresolved.length)),
        polarityResult.unresolved.length > 0 && React.createElement('details', null,
          React.createElement('summary', { style: { cursor: 'pointer' } }, 'Review links'),
          React.createElement('p', null, 'These links retain their unspecified polarity because a reliable direction could not be established.'),
          React.createElement('ul', null, ...polarityResult.unresolved.map(l => React.createElement('li', { key: l.id }, l.label)))),
        React.createElement('button', { type: 'button', autoFocus: true, onClick: () => {
          const result = polarityResult;
          setPolarityResult(null);
          onOpenModel(result.id, result.mode);
        } }, 'Open model'))),
    // Top nav
    React.createElement('header', {
      style: { background: d.surfaceAlt, borderBottom: `1px solid ${d.border}`, padding: `${t.space.md} ${t.space.xl}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
    },
      React.createElement('span', { style: { fontWeight: t.fontWeight.bold, fontSize: t.fontSize.xl, color: d.accent, letterSpacing: '-0.02em' } }, 'Loop'),
      React.createElement(TopBarActions, { userEmail, userName, userAvatar, userId, isAdmin, onSignOut, currentView: 'library', openHelpSignal: helpSignal }),
    ),

    React.createElement('main', { style: { maxWidth: '1100px', margin: '0 auto', padding: 'clamp(12px, 4vw, 24px)', boxSizing: 'border-box' } },
      // Header row
      React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isMobile ? 16 : 24 } },
        React.createElement('div', null,
          React.createElement('h1', { style: { margin: '0 0 4px', fontSize: isMobile ? 18 : 22, fontWeight: 700, color: d.text } }, 'Model Library'),
          React.createElement('p', { style: { margin: 0, fontSize: 12, color: d.textMuted } }, 'Build and share System Dynamics models.'),
        ),
        React.createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          React.createElement('button', { onClick: handleDownloadPromptPack, style: btnStyle, title: 'Download the model-generation prompt for use with an external LLM' }, '↓ AI Prompt Pack'),
          React.createElement('button', { onClick: () => setShowConnectAi(true), style: btnStyle, title: 'Let an AI app on your computer build, run and save Loop models' }, 'Connect AI app'),
          React.createElement('button', { onClick: openBlankModal, style: { ...primaryBtn, padding: '8px 18px' } }, '+ New Model'),
        ),
      ),

      // Tab bar
      React.createElement('div', { role: 'tablist', style: { display: 'flex', gap: t.space.lg, borderBottom: `1px solid ${d.border}`, marginBottom: t.space.xl, flexWrap: 'wrap' } },
        ...tabs.map(tab => React.createElement('button', {
          key: tab.id, role: 'tab', 'aria-selected': activeTab === tab.id,
          onClick: () => { setActiveTab(tab.id); setSearch(''); setActiveTag(null); },
          style: { padding: '8px 2px 10px', border: 'none', background: 'none', cursor: 'pointer', fontSize: t.fontSize.sm, fontWeight: activeTab === tab.id ? t.fontWeight.semibold : t.fontWeight.normal, color: activeTab === tab.id ? d.accent : d.textMuted, borderBottom: activeTab === tab.id ? `2px solid ${d.accent}` : '2px solid transparent', marginBottom: '-1px' },
        }, tab.count == null ? tab.label : `${tab.label} (${tab.count})`)),
      ),

      activeTab === 'runs'
        ? React.createElement(RecentRunsPanel, { modelNames, onOpenModel })
        : activeTab === 'templates'
        ? React.createElement('div', null,
            renderSearchTags(referenceModels, 'Search templates…'),
            filteredTemplates.length === 0
              ? React.createElement('div', { style: { textAlign: 'center', padding: '32px 0', color: d.textMuted, fontSize: 13 } },
                  React.createElement('p', { style: { margin: '0 0 12px' } }, 'No templates match.'),
                  React.createElement('button', { onClick: () => { setSearch(''); setActiveTag(null); }, style: btnStyle }, 'Clear filters'),
                )
              : React.createElement('div', { style: { display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${isMobile ? '250px' : '300px'}, 1fr))`, gap: 12 } },
                  ...filteredTemplates.map(rm => React.createElement(TemplateCard, { key: rm.id, template: rm, onUse: openTemplateModal, disabled: creating })),
                ),
          )
        : activeTab === 'public'
          ? React.createElement('div', null,
              renderSearchTags(publicModels),
              renderModelGrid(publicModels, filteredPublic, {
                readOnly: true, loading,
                emptyTitle: 'No public models yet',
                emptyText: 'Models other people publish with the Public visibility toggle appear here. You can make one of your own public from a model\u2019s Access & Sharing tab.',
                emptyCta: null,
              }),
            )
          : activeTab === 'shared'
            ? React.createElement('div', null,
                renderSearchTags(sharedModels),
                renderModelGrid(sharedModels, filteredShared, {
                  readOnly: true, loading,
                  emptyTitle: 'Nothing shared with you yet',
                  emptyText: 'When someone invites you to a model, it appears here. Shared models open in read-only view.',
                  emptyCta: null,
                }),
              )
            : React.createElement('div', null,
                renderSearchTags(models),
                renderModelGrid(models, filteredModels, {
                  readOnly: false, loading,
                  emptyTitle: 'Start your first model',
                  emptyText: 'Create a model from scratch or start from one of the built-in templates.',
                  emptyCta: [
                    React.createElement('button', { key: 'templates', onClick: () => setActiveTab('templates'), style: { ...btnStyle, padding: '8px 16px' } }, 'Use a Template'),
                    React.createElement('button', { key: 'create', onClick: openBlankModal, style: { ...primaryBtn, padding: '8px 16px' } }, 'Create a Model'),
                  ],
                }),
              ),
    ),

    // Create modal — DES Studio style
    showCreate && React.createElement('div', {
      style: { position: 'fixed', inset: 0, background: d.overlay || 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: t.zIndex.modal, padding: t.space.md, boxSizing: 'border-box' },
      onClick: e => { if (e.target === e.currentTarget) setShowCreate(false); },
    },
      React.createElement('div', {
        style: { background: d.surface, borderRadius: 12, padding: 'clamp(16px, 5vw, 32px)', width: '520px', maxWidth: '95vw', boxSizing: 'border-box', maxHeight: '90vh', overflowY: 'auto', boxShadow: t.shadow.xl, border: `1px solid ${d.border}` },
      },
        React.createElement('div', { style: { fontSize: 16, fontWeight: 700, color: d.text, marginBottom: 18 } }, pendingModelJson ? 'New Model from Template' : 'New Model'),

        createMode === 'paste' && !pendingModelJson
          ? React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 16 } },
              React.createElement('div', null,
                React.createElement('div', { style: { fontSize: 16, fontWeight: 700, color: d.text, marginBottom: 16 } }, 'Paste Model JSON'),
                newName && React.createElement('div', { style: { fontSize: 11, color: d.textMuted, marginBottom: 12 } }, 'Model: ', React.createElement('strong', { style: { color: d.text } }, newName)),
                React.createElement('textarea', { value: pasteText, onChange: e => setPasteText(e.target.value), placeholder: '{\n  "stocks": [...],\n  ...\n}', spellCheck: false, rows: 8, style: { ...inputStyle, fontFamily: t.fontMono, resize: 'vertical', height: 200 } }),
                importError && React.createElement('p', { style: { fontSize: 12, color: d.danger, marginTop: 8 } }, importError),
                importReportPanel,
                aiGeneratedImportCheckbox,
                React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 } },
                  React.createElement('button', { onClick: () => { setImportReport(null); setCreateMode('start'); }, style: btnStyle }, 'Back'),
                  React.createElement('button', { onClick: handlePasteValidate, style: { ...btnStyle, border: `1px solid ${d.accent}`, color: d.accent } }, 'Create'),
                ),
              ),
            )
          : React.createElement('form', { onSubmit: handleCreate, style: { display: 'flex', flexDirection: 'column', gap: 16 } },
              React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                React.createElement('div', null,
                  React.createElement('label', { style: { fontSize: 10, fontWeight: 700, color: d.textMuted, letterSpacing: 1, marginBottom: 4 } }, 'NAME *'),
                  React.createElement('input', { ref: nameInputRef, type: 'text', value: newName, onChange: e => { setNewName(e.target.value); if (importError) setImportError(''); }, placeholder: 'e.g. SIR Epidemic Model', required: true, autoFocus: true, style: inputStyle }),
                ),
                React.createElement('div', null,
                  React.createElement('label', { style: { fontSize: 10, fontWeight: 700, color: d.textMuted, letterSpacing: 1, marginBottom: 4 } }, 'DESCRIPTION'),
                  React.createElement('textarea', { value: newDesc, onChange: e => setNewDesc(e.target.value), placeholder: 'Optional', rows: 2, style: { ...inputStyle, resize: 'vertical' } }),
                ),
              ),

              !pendingModelJson && createMode === 'start' && React.createElement(React.Fragment, null,
                React.createElement('div', { style: { fontSize: 10, fontWeight: 700, color: d.textMuted, letterSpacing: 1 } }, 'START WITH'),

                // Interview is the recommended start: qualitative thinking
                // first, then formalise the model in Describe.
                React.createElement('button', {
                  type: 'button',
                  disabled: creating,
                  onClick: async () => { if (!requireName()) return; await createFromJson(null, 'interview', newName, newDesc); },
                  style: { ...optBtn, border: startWith === 'interview' ? `2px solid ${d.accent}` : `1px solid ${d.border}`, opacity: creating ? 0.5 : 1, cursor: creating ? 'default' : 'pointer' },
                },
                  React.createElement('div', { style: { width: 28, height: 28, background: d.accent + '22', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: d.accent } }, React.createElement(IconSparkles, { size: 16 })),
                  React.createElement('div', null,
                    React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                      React.createElement('span', { style: { fontSize: 12, fontWeight: 700, color: d.text } }, 'Interview'),
                      React.createElement('span', { style: { fontSize: 10, color: d.accent, background: d.accent + '18', borderRadius: 4, padding: '1px 6px', fontWeight: 600 } }, 'Recommended'),
                    ),
                    React.createElement('div', { style: { fontSize: 10, color: d.textMuted, marginTop: 2 } }, 'Explore the problem and map what affects what, one question at a time.'),
                  ),
                ),

                // Describe for people who already know the model, plus Draw.
                React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } },
                  React.createElement('button', {
                    type: 'button',
                    disabled: creating,
                    onClick: async () => { if (!requireName()) return; await createFromJson(null, 'ai', newName, newDesc); },
                    style: { ...optBtn, border: startWith === 'ai' ? `2px solid ${d.accent}` : `1px solid ${d.border}`, opacity: creating ? 0.5 : 1, cursor: creating ? 'default' : 'pointer' },
                  },
                    React.createElement('div', { style: { width: 28, height: 28, background: d.border + '44', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: d.textMuted } }, React.createElement(IconSparkles, { size: 15 })),
                    React.createElement('div', null,
                      React.createElement('div', { style: { fontSize: 12, fontWeight: 700, color: d.text } }, 'Describe'),
                      React.createElement('div', { style: { fontSize: 10, color: d.textMuted } }, 'You already know the model — let AI draft it'),
                    ),
                  ),
                  React.createElement('button', {
                    type: 'button',
                    disabled: creating,
                    onClick: async () => { if (!requireName()) return; await createFromJson(null, 'visual', newName, newDesc); },
                    style: { ...optBtn, opacity: creating ? 0.5 : 1, cursor: creating ? 'default' : 'pointer' },
                  },
                    React.createElement('div', { style: { width: 28, height: 28, background: d.border + '44', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: d.textMuted } }, React.createElement(IconPencil, { size: 15 })),
                    React.createElement('div', null,
                      React.createElement('div', { style: { fontSize: 12, fontWeight: 700, color: d.text } }, 'Draw'),
                      React.createElement('div', { style: { fontSize: 10, color: d.textMuted } }, 'Start on a blank canvas'),
                    ),
                  ),
                ),
                React.createElement('button', { type: 'button', disabled: creating, onClick: () => { setActiveTab('templates'); setShowCreate(false); }, style: { ...optBtn, opacity: creating ? 0.5 : 1, cursor: creating ? 'default' : 'pointer' } },
                  React.createElement('div', { style: { width: 28, height: 28, background: d.border + '44', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, color: d.textMuted } }, React.createElement(IconClipboard, { size: 15 })),
                  React.createElement('div', null,
                    React.createElement('div', { style: { fontSize: 12, fontWeight: 700, color: d.text } }, 'Use a template'),
                    React.createElement('div', { style: { fontSize: 10, color: d.textMuted } }, 'Start from a pre-built model'),
                  ),
                ),

                // OR IMPORT divider
                React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                  React.createElement('div', { style: { flex: 1, height: 1, background: d.border } }),
                  React.createElement('span', { style: { fontSize: 10, color: d.textMuted, letterSpacing: 1 } }, 'OR IMPORT'),
                  React.createElement('div', { style: { flex: 1, height: 1, background: d.border } }),
                ),

                // Import options
                React.createElement('div', { style: { display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, 1fr)', gap: 8 } },
                  React.createElement('label', {
                    style: { ...optBtn, alignItems: 'center' },
                    onClick: (e) => {
                      if (!requireName()) e.preventDefault();
                    },
                  },
                    React.createElement('span', { style: { display: 'flex', flexShrink: 0, color: d.textMuted } }, React.createElement(IconFile, { size: 15 })),
                    React.createElement('div', null,
                      React.createElement('div', { style: { fontSize: 12, fontWeight: 700, color: d.text } }, 'Import JSON'),
                      React.createElement('div', { style: { fontSize: 10, color: d.textMuted } }, 'Upload a .json model'),
                    ),
                    React.createElement('input', { ref: jsonInputRef, type: 'file', accept: '.json', onChange: handleFileImport, style: { display: 'none' } }),
                  ),
                  React.createElement('label', {
                    style: { ...optBtn, alignItems: 'center', opacity: importingXmile ? 0.6 : 1 },
                    onClick: (e) => {
                      if (importingXmile) {
                        e.preventDefault();
                        return;
                      }
                      if (!requireName()) e.preventDefault();
                    },
                  },
                    React.createElement('span', { style: { fontSize: '16px', flexShrink: 0 } }, '⎓'),
                    React.createElement('div', null,
                      React.createElement('div', { style: { fontSize: 12, fontWeight: 700, color: d.text } }, 'Import XMILE / Vensim'),
                      // 4H (FN-20): .mdl (Vensim's own text format) alongside XMILE.
                      React.createElement('div', { style: { fontSize: 10, color: d.textMuted } }, importingXmile ? 'Importing…' : 'Upload .xml / .xmile / .stmx / .mdl'),
                    ),
                    React.createElement('input', { ref: xmileInputRef, type: 'file', accept: '.xml,.xmile,.stmx,.mdl,text/xml', onChange: handleXmileImport, disabled: importingXmile, style: { display: 'none' } }),
                  ),
                  React.createElement('button', {
                    type: 'button',
                    onClick: () => { if (!requireName()) return; setCreateMode('paste'); },
                    style: { ...optBtn, alignItems: 'center' },
                  },
                    React.createElement('span', { style: { display: 'flex', flexShrink: 0, color: d.textMuted } }, React.createElement(IconClipboard, { size: 15 })),
                    React.createElement('div', null,
                      React.createElement('div', { style: { fontSize: 12, fontWeight: 700, color: d.text } }, 'Paste model'),
                      React.createElement('div', { style: { fontSize: 10, color: d.textMuted } }, 'JSON from clipboard'),
                    ),
                  ),
                ),
                aiGeneratedImportCheckbox,
              ),

              importError && React.createElement('p', { style: { fontSize: 12, color: d.danger, textAlign: 'left', whiteSpace: 'pre-line' } }, importError),
              importReportPanel,
              interchangePanel,

              React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 10 } },
                React.createElement('button', { type: 'button', onClick: () => setShowCreate(false), style: btnStyle }, 'Cancel'),
                React.createElement('button', { type: 'submit', disabled: creating, style: { ...primaryBtn, opacity: creating ? 0.5 : 1 } }, creating ? 'Creating…' : 'Create'),
              ),
            ),
      ),
    ),

    // Bug fix: this used to sit INSIDE the showCreate block above (before
    // its true closing paren) instead of as its own sibling here, so it
    // only ever rendered once showCreate was already true — i.e. only after
    // clicking "+ New Model", stacked on top of that dialog, never on an
    // ordinary page load. showWelcome is independent of showCreate; this
    // must be a sibling, not nested inside it.
    showWelcome && React.createElement(WelcomeModal, {
      onClose: () => setShowWelcome(false),
      onCreateModel: openBlankModal,
      onBrowseTemplates: () => setActiveTab('templates'),
      onDownloadPromptPack: handleDownloadPromptPack,
      onOpenHelp: () => setHelpSignal(s => s + 1),
    }),

    showConnectAi && React.createElement(AiAppConnectModal, { onClose: () => setShowConnectAi(false) }),

  );
}
