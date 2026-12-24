import React, { useState, useEffect, useRef, useMemo } from 'react';
import SubscriptElementsEditor from './SubscriptElementsEditor.jsx';
import EquationEditor from '../shared/EquationEditor.jsx';
import TableCurveEditor from './TableCurveEditor.jsx';
import TableFunctionPreview from './TableFunctionPreview.jsx';
import CausalLinksTab from './CausalLinksTab.jsx';

import { getVariableNames } from './variableNames.js';
import { planVariableDelete, isNameTaken } from '../../engine/variableUsage.js';
import { LIST_KEY, VARIABLE_TABS, updateVariableField } from './variableFieldUpdate.js';
import ConfirmDeleteDialog from '../shared/ConfirmDeleteDialog.jsx';
import { resolveNodesDelete } from '../visual-designer/VisualDesigner.jsx';
import SubscriptSelector, { subscriptFieldPatch } from './SubscriptSelector.jsx';
import ExceptClauseEditor from './ExceptClauseEditor.jsx';
import SectorSelector from './SectorSelector.jsx';
import DataPointsEditor from '../shared/DataPointsEditor.jsx';
import DataSeriesFields from '../shared/DataSeriesFields.jsx';
import EvidenceSource from '../shared/EvidenceSource.jsx';
import { hasEvidenceSourceLink } from '../../shared/evidenceSource.js';
import { buildCoverageItems, TARGET_TYPE_LABELS } from '../visual-designer/panels/EvidenceCoveragePanel.jsx';
import { BackingSection } from '../visual-designer/InspectorPanel.jsx';
import { ExplainSection } from '../visual-designer/panels/ExplainPanel.jsx';
import t from '../shared/tokens.js';
import SubModelFilterPills, { matchesSubModelFilter } from './SubModelFilterPills.jsx';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { NODE_LABELS } from '../../shared/nodeLabels.js';
import { IconClipboard, IconFile, IconKindStock, IconKindFlow, IconKindAux, IconKindConstant, IconTrendingUp, IconTrash, IconSearch, IconLink, IconAlertTriangle } from '../shared/Icon.jsx';
import { getSubscripts, hasSubscripts, elementsOfSubscripts } from '../../engine/subscriptUtils.js';
import { assumptionNameFromText } from '../../engine/recordName.js';
import CommentsSection, { CommentBadge } from '../shared/CommentsSection.jsx';

let idCounter = 0;
function uid(prefix) { return `${prefix}_${Date.now()}_${idCounter++}`; }

// Bridges each tab's plural list-key to the internal singular `kind` that
// NODE_LABELS is indexed by.
const TAB_KIND = {
  stocks: 'stock', flows: 'flow', auxiliaries: 'auxiliary', constants: 'constant',
  tableFunctions: 'tableFunction', subscripts: 'subscript', sectors: 'sector',
};

const TABS = [
  { key: 'stocks',         label: NODE_LABELS.stock.plural,         icon: IconKindStock,    colorKey: 'sdStock' },
  { key: 'flows',          label: NODE_LABELS.flow.plural,          icon: IconKindFlow,     colorKey: 'sdFlow' },
  { key: 'auxiliaries',    label: NODE_LABELS.auxiliary.plural,     icon: IconKindAux,      colorKey: 'sdAux' },
  { key: 'constants',      label: NODE_LABELS.constant.plural,      icon: IconKindConstant, colorKey: 'sdConstant' },
  { key: 'tableFunctions', label: NODE_LABELS.tableFunction.plural, icon: IconTrendingUp,   colorKey: 'sdTable' },
  { key: 'causalLinks', label: 'Causal Links', icon: IconLink, colorKey: null },
  { key: 'subscripts',     label: NODE_LABELS.subscript.plural,     icon: null, colorKey: null },
  { key: 'sectors',        label: NODE_LABELS.sector.plural,        icon: null, colorKey: null },
  {
    key: 'evidence', label: 'Evidence', icon: null, colorKey: null, addLabel: 'Evidence',
    explanation: 'Data, literature, or expert judgment backing a stock, flow, variable, causal link, reference mode, or feedback loop. Attach one record to as many elements as it actually backs — editing it here updates it everywhere.',
    filterPlaceholder: 'Filter by description…',
  },
  {
    key: 'assumptions', label: 'Assumptions', icon: null, colorKey: null, addLabel: 'Assumption',
    explanation: 'A belief standing in for evidence you don’t have yet. Mark one "Contested" when reasonable people could disagree — the validator flags a contested assumption that reaches 2+ feedback loops.',
    filterPlaceholder: 'Filter by text…',
  },
];

// Tabs whose items can belong to a sub-model (subModelId), and so get the
// sub-model filter.
const SUB_MODEL_FILTER_TABS = new Set(['stocks', 'flows', 'auxiliaries', 'constants', 'tableFunctions']);

const SWATCHES = ['#3498DB', '#1ABC9C', '#E74C3C', '#F39C12', '#9B59B6', '#2ECC71', '#E67E22', '#EC407A'];

// LIST_KEY (variableFieldUpdate.js) only maps the five model-variable tabs
// (renameVariableEverywhere/causal-link-sync territory — see its own
// comment) plus subscripts/sectors. Evidence/assumptions use their tab key
// as the model list key directly (model.evidence, model.assumptions), so
// this falls back to `key` itself for those rather than extending the
// shared, exported LIST_KEY (which TableTab.jsx also imports and would
// leak into unrelated rename/delete logic there).
function listKeyFor(key) { return LIST_KEY[key] || key; }

// Which tab currently holds `id`: a variable (stocks/flows/auxiliaries/
// constants/tableFunctions) or an evidence/assumption record (the
// Inspector's "Open in Details" passes a record id), or null if none does.
// Shared by the initial-tab pick and goToVariable below.
function tabForVariable(model, id) {
  for (const tabKey of VARIABLE_TABS) {
    if ((model[LIST_KEY[tabKey]] || []).some(v => v.id === id)) return tabKey;
  }
  for (const tabKey of ['causalLinks', 'evidence', 'assumptions']) {
    if ((model[tabKey] || []).some(r => r.id === id)) return tabKey;
  }
  return null;
}

// Which backingLinks targetType a Details card's item is attached under —
// the same mapping the Inspector uses (auxiliaries and constants are both
// 'variable'). Table functions, sub-models and subscripts aren't backable.
const BACKING_TARGET_TYPE = { stocks: 'stock', flows: 'flow', auxiliaries: 'variable', constants: 'variable' };

// One-line preview of an evidence/assumption record for its collapsed card.
function recordSnippet(text) {
  const s = (text || '').replace(/\s+/g, ' ').trim();
  return s.length > 140 ? `${s.slice(0, 139)}…` : s;
}

function itemSummary(item, key) {
  if (key === 'constants') return item.value && typeof item.value === 'object' ? `${Object.keys(item.value).length} element(s)` : String(item.value ?? '');
  if (key === 'stocks') return item.initialEquation || '';
  if (key === 'flows' || key === 'auxiliaries') return item.equation || '';
  if (key === 'tableFunctions') return `${item.interpolation || 'linear'} · ${(item.xyData || []).length} pts`;
  if (key === 'subscripts') return `${(item.elements || []).length} element(s)`;
  if (key === 'sectors') return item.color || '';
  return '';
}

// The card header's Name field — a plain, permanently-visible text input
// (no click-to-reveal step, unlike TableTab's desktop NameCell), so it
// mirrors TableTab's MobileCard name field instead: buffers into local
// draft state while focused, commits only on blur/Enter, Escape reverts.
// Previously this fired handleUpdate -> updateVariableField ->
// renameVariableEverywhere on EVERY keystroke, with nothing buffering the
// draft — which meant retyping a name (or trimming a default name like
// "Auxiliary 2", or a duplicated node's "<name> copy" suffix) could pass
// through an intermediate string that transiently collided with another
// existing variable's name, silently corrupting the model (see
// variableUsage.js's isNameTaken/renameVariableEverywhere for what that
// collision does to rename-propagation from that point on).
function CardNameField({ item, tabKey, model, onChange }) {
  const { C: d } = useTheme();
  const [draft, setDraft] = useState(item.name);
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState(null);

  function commit() {
    setFocused(false);
    const trimmed = draft.trim();
    if (trimmed === '') {
      setError("Name can't be empty.");
      setDraft(item.name);
      return;
    }
    if (trimmed !== item.name && isNameTaken(model, trimmed, item.id)) {
      setError(`"${trimmed}" is already used by another variable.`);
      setDraft(item.name);
      return;
    }
    setError(null);
    if (trimmed !== item.name) onChange(updateVariableField(model, tabKey, item.id, { name: trimmed }));
  }

  function cancel() {
    setError(null);
    setDraft(item.name);
    setFocused(false);
  }

  return React.createElement('span', { style: { flex: 1, minWidth: 130, position: 'relative' } },
    React.createElement('input', {
      type: 'text', value: focused ? draft : item.name, placeholder: 'Name', 'aria-label': 'Name',
      'aria-invalid': error ? true : undefined,
      onFocus: () => { setDraft(item.name); setFocused(true); setError(null); },
      onChange: e => setDraft(e.target.value),
      onBlur: commit,
      onKeyDown: e => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      },
      style: { width: '100%', boxSizing: 'border-box', background: 'transparent', border: `1px solid ${error ? d.danger : d.border}`, borderRadius: 4, color: d.text, fontSize: '12px', padding: '5px 8px' },
    }),
    error && React.createElement('div', {
      style: { position: 'absolute', marginTop: 2, fontSize: t.fontSize.xs, color: d.danger, background: d.surface, padding: '2px 6px', borderRadius: t.radius.sm, boxShadow: t.shadow.sm, whiteSpace: 'nowrap', zIndex: t.zIndex.dropdown },
    }, error),
  );
}

// The curve editor for one table function. A table function that declares
// subscript dimensions has a base curve plus one curve per element; the
// selector chooses which one is being edited. Editing an element with no
// curve creates its exception; "Use base curve" removes it.
function TableFunctionCurveEditor({ item, model, onUpdate, d, t, inStyle, selectStyle, Field }) {
  const [selected, setSelected] = useState('');
  const [csvMsg, setCsvMsg] = useState(null);
  const csvRef = useRef(null);
  const subs = Array.isArray(item.subscripts) ? item.subscripts : [];
  const rangeById = Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
  const elements = subs.length ? elementsOfSubscripts(subs, rangeById) : [];
  const isElement = !!selected && elements.includes(selected);
  const data = isElement ? (item.exceptTables?.[selected] || item.xyData || []) : (item.xyData || []);

  function setData(next) {
    if (isElement) onUpdate({ exceptTables: { ...(item.exceptTables || {}), [selected]: next } });
    else onUpdate({ xyData: next });
  }
  function updateRow(idx, field, value) {
    setData(data.map((row, i) => (i === idx ? { ...row, [field]: Number(value) } : row)));
  }
  function isXMonotone(rows) {
    for (let i = 1; i < rows.length; i++) if (rows[i].x <= rows[i - 1].x) return false;
    return true;
  }
  function parseCsv(text) {
    return text.trim().split('\n').map(line => {
      const parts = line.split(',');
      if (parts.length < 2) return null;
      const x = parseFloat(parts[0].trim());
      const y = parseFloat(parts[1].trim());
      return (isNaN(x) || isNaN(y)) ? null : { x, y };
    }).filter(Boolean);
  }

  return React.createElement('div', null,
    React.createElement(TableFunctionPreview, { item: { ...item, xyData: data }, model, curveLabel: isElement ? selected : 'Base curve' }),
    subs.length > 0 && Field({ label: 'Curve' },
      React.createElement('div', { style: { display: 'flex', gap: t.space.xs, alignItems: 'center', flexWrap: 'wrap' } },
        React.createElement('select', {
          value: selected,
          onChange: e => { setSelected(e.target.value); setCsvMsg(null); },
          'aria-label': 'Curve to edit',
          style: selectStyle,
        },
          React.createElement('option', { value: '' }, 'Base curve (default)'),
          ...elements.map(el => React.createElement('option', { key: el, value: el }, el.split('|').join(', '))),
        ),
        isElement && item.exceptTables?.[selected] && React.createElement('button', {
          type: 'button',
          onClick: () => {
            const next = { ...(item.exceptTables || {}) };
            delete next[selected];
            onUpdate({ exceptTables: next });
          },
          style: { fontSize: t.fontSize.xs, color: d.accent, background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '3px 8px', cursor: 'pointer' },
        }, 'Use base curve'),
        isElement && !item.exceptTables?.[selected] && React.createElement('span', { style: { fontSize: t.fontSize.xs, color: d.textMuted } }, 'Editing creates a curve for this element.'),
      ),
    ),
    !isXMonotone(data) && React.createElement('p', { style: { color: d.danger, fontSize: t.fontSize.xs, marginBottom: t.space.sm } }, 'X values must be strictly increasing.'),
    React.createElement('div', null,
      React.createElement('span', { style: { fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, display: 'block', marginBottom: t.space.xs } }, 'Data points'),
      React.createElement('table', { style: { width: '100%', borderCollapse: 'collapse', marginBottom: t.space.sm, fontSize: t.fontSize.xs } },
        React.createElement('thead', null,
          React.createElement('tr', null,
            React.createElement('th', { style: { textAlign: 'left', padding: '4px', borderBottom: `1px solid ${d.border}`, color: d.textMuted } }, 'X'),
            React.createElement('th', { style: { textAlign: 'left', padding: '4px', borderBottom: `1px solid ${d.border}`, color: d.textMuted } }, 'Y'),
            React.createElement('th', null),
          ),
        ),
        React.createElement('tbody', null,
          ...data.map((row, i) => React.createElement('tr', { key: i },
            React.createElement('td', { style: { padding: '2px 4px' } },
              React.createElement('input', { type: 'number', step: 'any', value: row.x, onChange: e => updateRow(i, 'x', e.target.value), style: { width: '60px', padding: '3px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text } }),
            ),
            React.createElement('td', { style: { padding: '2px 4px' } },
              React.createElement('input', { type: 'number', step: 'any', value: row.y, onChange: e => updateRow(i, 'y', e.target.value), style: { width: '60px', padding: '3px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text } }),
            ),
            React.createElement('td', { style: { padding: '2px 4px' } },
              React.createElement('button', { onClick: () => setData(data.filter((_, j) => j !== i)), disabled: data.length <= 2, style: { background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '12px' } }, '×'),
            ),
          )),
        ),
      ),
      React.createElement('div', { style: { display: 'flex', gap: t.space.sm, alignItems: 'center' } },
        React.createElement('button', { onClick: () => { const lastX = data.length > 0 ? data[data.length - 1].x + 1 : 0; setData([...data, { x: lastX, y: 0 }]); }, style: { fontSize: t.fontSize.xs, color: d.accent, background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '3px 8px', cursor: 'pointer' } }, '+ Add row'),
        React.createElement('button', { onClick: () => csvRef.current?.click(), style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: t.fontSize.xs, color: d.accent, background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '3px 8px', cursor: 'pointer' } }, React.createElement(IconFile, { size: 12 }), 'Import CSV'),
        React.createElement('input', { ref: csvRef, type: 'file', accept: '.csv', style: { display: 'none' }, onChange: e => {
          const file = e.target.files?.[0]; if (!file) return;
          const reader = new FileReader();
          reader.onload = ev => {
            const text = ev.target?.result;
            if (typeof text !== 'string') { setCsvMsg({ ok: false, text: 'Failed.' }); return; }
            const rows = parseCsv(text);
            if (rows.length < 2) { setCsvMsg({ ok: false, text: 'Need >=2 rows.' }); return; }
            setData(rows);
            setCsvMsg({ ok: true, text: `${rows.length} points.` });
          }; reader.readAsText(file); e.target.value = '';
        }}),
        csvMsg && React.createElement('span', { style: { fontSize: t.fontSize.xs, color: csvMsg.ok ? d.success : d.danger } }, csvMsg.text),
      ),
    ),
  );
}

export default function FormsEditor({ model, onChange, focusVariableId, focusFormula: externalFocusFormula, onClearFocusFormula: onClearExternalFocusFormula, onClearFocusVariable, onFocusVariable, focusTab, onClearFocusTab, onSubscriptElementRenamed }) {
  const { C: d } = useTheme();
  const [localFocusFormula, setLocalFocusFormula] = useState(null);
  const focusFormula = externalFocusFormula || localFocusFormula;
  const onClearFocusFormula = () => { setLocalFocusFormula(null); onClearExternalFocusFormula?.(); };
  const [selectedLinkId, setSelectedLinkId] = useState(null);
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const categoriesRef = useRef(null);
  const [searches, setSearches] = useState({});
  const [activeTab, setActiveTab] = useState(() => (focusVariableId && tabForVariable(model, focusVariableId)) || 'stocks');
  useEffect(() => {
    if (!isMobile) return;
    const row = categoriesRef.current;
    const selected = row?.querySelector('[aria-selected="true"]');
    if (!selected) return;
    const bounds = row.getBoundingClientRect(), tab = selected.getBoundingClientRect();
    // Scroll this row only; scrollIntoView can also move the page sideways.
    if (tab.left < bounds.left) row.scrollLeft -= bounds.left - tab.left;
    else if (tab.right > bounds.right) row.scrollLeft += tab.right - bounds.right;
  }, [activeTab, isMobile]);
  const [expandedIds, setExpandedIds] = useState(new Set());
  // Variable cards whose "Evidence & assumptions" section is open.
  const [backingOpenIds, setBackingOpenIds] = useState(new Set());
  const [csvMsg, setCsvMsg] = useState(null);
  const csvRef = useRef(null);
  const [tfView, setTfView] = useState('table');
  const cardRefs = useRef({});
  const [pendingDelete, setPendingDelete] = useState(null); // { ids, items, summary } | null
  // Sub-model filter on the variable tabs (SubModelFilterPills): [] = all,
  // ['unassigned'], or sub-model ids.
  const [subModelFilters, setSubModelFilters] = useState({});
  const search = searches[activeTab] || '';
  const setSearch = value => {
    setSearches(prev => ({ ...prev, [activeTab]: value }));
    setExpandedIds(new Set());
  };
  const subModelFilter = subModelFilters[activeTab] || [];
  const setSubModelFilter = value => {
    setSubModelFilters(prev => ({ ...prev, [activeTab]: value }));
    setExpandedIds(new Set());
  };
  // Items added on this tab since it was opened, newest first. They're shown
  // at the top of the list so a new item is in view without scrolling; the
  // model's own order is unchanged.
  const [recentIds, setRecentIds] = useState([]);
  const scrollRef = useRef(null);

  // Jump to any variable's card — switch to its tab, expand it, scroll it
  // into view. Fed either by the focusVariableId prop below (a parent
  // asking to land on a specific variable, e.g. Draw's "Edit in Details" or
  // Table's "Edit in Details") or directly by ConfirmDeleteDialog's onGoTo
  // (see its wiring further down) when a referencing variable is clicked.
  function goToVariable(id, formula = null) {
    const tabKey = tabForVariable(model, id);
    if (!tabKey) return;
    setLocalFocusFormula(formula);
    if (tabKey === 'causalLinks') setSelectedLinkId(id);
    setActiveTab(tabKey);
    setSearches(prev => ({ ...prev, [tabKey]: '' }));
    setSubModelFilters(prev => ({ ...prev, [tabKey]: [] }));
    setExpandedIds(prev => new Set([...prev, id]));
    // Formula navigation focuses and scrolls its specific editor instead.
    if ((formula || focusFormula)?.destinationId !== id) {
      requestAnimationFrame(() => cardRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
  }

  useEffect(() => {
    if (focusVariableId) {
      goToVariable(focusVariableId);
      onClearFocusVariable?.();
    }
  }, [focusVariableId]);

  // Jump straight to one of THIS component's own tabs — distinct from
  // focusVariableId above, which names a variable and infers its tab.
  // 'sectors' (Sub-models) has no single variable to focus by id, so a
  // caller that just wants "land on the Sub-models tab" (the canvas
  // toolbar's "Manage sub-models…" link) uses this instead. Same one-shot
  // "prop + onClear" shape.
  useEffect(() => {
    if (focusTab) {
      setActiveTab(focusTab);
      onClearFocusTab?.();
    }
  }, [focusTab]);

  const inStyle = { width: '100%', boxSizing: 'border-box', padding: '7px 10px', background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.md, fontSize: t.fontSize.base, color: d.text };
  const selectStyle = { ...inStyle };

  function sectionColor(key) {
    const cfg = TABS.find(t => t.key === key);
    if (!cfg || !cfg.colorKey) return d.textMuted;
    return d[cfg.colorKey]?.border || d.textMuted;
  }

  function Field({ label }, children) {
    return React.createElement('div', { style: { marginBottom: t.space.md } },
      React.createElement('label', { style: { display: 'block', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, marginBottom: t.space.xs, color: d.textMuted } }, label),
      children,
    );
  }

  function toggleExpand(id) {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function handleAdd(key) {
    const list = model[listKeyFor(key)] || [];
    // A filter could hide the new item the moment it's created ("New Stock"
    // won't match the search text), so adding clears the text filter; a
    // sub-model filter instead puts the new item in that sub-model.
    setSearch('');
    let item;
    if (key === 'stocks') item = { id: uid('s'), name: `New ${NODE_LABELS.stock.singular}`, units: '', initialEquation: '0', nonNegative: false, description: '' };
    else if (key === 'flows') item = { id: uid('f'), name: `New ${NODE_LABELS.flow.singular}`, units: '', equation: '0', sourceStockId: null, destStockId: null, biflow: false, description: '' };
    else if (key === 'auxiliaries') item = { id: uid('a'), name: `New ${NODE_LABELS.auxiliary.singular}`, units: '', equation: '0', description: '' };
    else if (key === 'constants') item = { id: uid('c'), name: `New ${NODE_LABELS.constant.singular}`, units: '', value: 1, min: null, max: null, description: '' };
    else if (key === 'tableFunctions') item = { id: uid('tf'), name: 'New Table Function', inputVariableId: null, outputUnits: '', xyData: [{x:0,y:0},{x:1,y:1}], interpolation: 'linear', extrapolation: 'clamp', description: '' };
    else if (key === 'subscripts') item = { id: uid('s'), name: 'New Range', description: '', elements: ['Element1', 'Element2'] };
    else if (key === 'sectors') {
      const used = new Set((model.subModels || []).map(s => s.color));
      const color = SWATCHES.find(c => !used.has(c)) || SWATCHES[(model.subModels || []).length % SWATCHES.length];
      item = { id: uid('sm'), name: 'New Sub-model', color, headlineVariableId: null };
    }
    // Evidence/assumptions — same record shape InspectorPanel's
    // BackingSection.addEvidence/addAssumption creates (ADR-017), just
    // created here unattached (no backingLinks row) since there's no single
    // target in this record-centric view; attach from the card's own
    // "Attach to element" picker.
    else if (key === 'evidence') item = { id: uid('ev'), name: '', type: 'data', description: '', source: '', strength: 0.5, dateCaptured: new Date().toISOString().slice(0, 10) };
    else if (key === 'assumptions') item = { id: uid('as'), name: '', text: '', contested: false, confidence: 0.5 };
    if (SUB_MODEL_FILTER_TABS.has(key) && activeSubModelFilter.length === 1 && activeSubModelFilter[0] !== 'unassigned') item = { ...item, subModelId: activeSubModelFilter[0] };
    onChange({ ...model, [listKeyFor(key)]: [...list, item] });
    setExpandedIds(prev => new Set([...prev, item.id]));
    setRecentIds(prev => [item.id, ...prev]);
    requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; });
  }

  function handleDelete(key, id) {
    if (VARIABLE_TABS.has(key)) {
      // Variable deletes route through resolveNodesDelete so the cascade the
      // canvas/table editors apply (causal links, ghosts, flows endpoints,
      // backing links, reference modes, goals) happens here too — not just a
      // bare row filter. planVariableDelete tells ConfirmDeleteDialog what
      // else is affected — but the dialog itself always shows (UX-07: a
      // one-click, no-confirm delete taught by every other ✕ on this card
      // meaning "collapse"/"clear" is exactly the mismatch that led to
      // accidental deletes; even a cascade-free delete gets a lightweight
      // "Delete?" confirm, not just silence-then-Undo).
      const { items, summary } = planVariableDelete(model, [id]);
      setPendingDelete({ ids: [id], items, summary });
      return;
    }
    // A sub-model is an organizational grouping, not an ownership
    // relationship (ADR-024, same stance resolveNodesDelete's own subModel
    // branch takes) — deleting it ungroups every member (clears their
    // subModelId) and drops its graph.subModelLayout entry, rather than
    // leaving a dangling reference behind for the validator to flag.
    if (key === 'sectors') {
      const clearSubModelId = list => (list || []).map(v => v.subModelId === id ? { ...v, subModelId: null } : v);
      onChange({
        ...model,
        stocks: clearSubModelId(model.stocks), flows: clearSubModelId(model.flows),
        auxiliaries: clearSubModelId(model.auxiliaries), constants: clearSubModelId(model.constants),
        subModels: (model.subModels || []).filter(sm => sm.id !== id),
        graph: { ...(model.graph || {}), subModelLayout: Object.fromEntries(Object.entries(model.graph?.subModelLayout || {}).filter(([k]) => k !== id)) },
      });
      return;
    }
    // Deleting an evidence/assumption record removes it everywhere — also
    // drop any backingLinks rows that reference it, or they'd dangle
    // (W10 referential-integrity warning) instead of just vanishing.
    // Contrast with detachBackingLink below, which removes only one link
    // and deliberately leaves the record itself as a re-attachable orphan.
    if (key === 'evidence' || key === 'assumptions') {
      onChange({
        ...model,
        [listKeyFor(key)]: (model[listKeyFor(key)] || []).filter(v => v.id !== id),
        backingLinks: (model.backingLinks || []).filter(bl => bl.recordId !== id),
      });
      return;
    }
    onChange({ ...model, [listKeyFor(key)]: (model[listKeyFor(key)] || []).filter(v => v.id !== id) });
  }

  function handleUpdate(key, id, patch) {
    onChange(updateVariableField(model, key, id, patch));
  }

  // getVariableNames's equation-context key differs from the tab's plural
  // list key ('stocks' -> 'stock-initial', etc.) — used by both
  // commonTrailingFields' except-clause editor below and elsewhere in this
  // file wherever an EquationEditor needs the right autocomplete context.
  const EQUATION_CONTEXT = { stocks: 'stock-initial', flows: 'flow', auxiliaries: 'auxiliary' };

  // Description/Subscript/Except-clauses/Sector are shared across stocks/
  // flows/auxiliaries/constants.
  // Subscript is omitted for constants here: unlike the other three types,
  // a subscripted constant's value is one number per (composite) element
  // rather than a single scalar, which needs its own value-shape editor —
  // that's wired in separately, inline in the 'constants' case below,
  // alongside handleConstantSubscriptChange. Except-clauses (per-element
  // equation overrides) don't apply to constants at all — a constant's
  // per-element override IS its value map, there's no separate equation to
  // override — so that section is stock/flow/auxiliary-only too.
  function descriptionField(key, item) {
    return Field({ label: 'Description (optional)' },
      React.createElement('textarea', { value: item.description || '', rows: 4, onChange: e => handleUpdate(key, item.id, { description: e.target.value }), style: { ...inStyle, resize: 'vertical' } }),
    );
  }

  function commonTrailingFields(key, item, { subscript = true } = {}) {
    return [
      subscript && React.createElement(SubscriptSelector, {
        model, subscripts: getSubscripts(item),
        onChange: rangeIds => handleUpdate(key, item.id, subscriptFieldPatch(rangeIds)),
      }),
      subscript && hasSubscripts(item) && React.createElement(ExceptClauseEditor, {
        model, item, kind: EQUATION_CONTEXT[key],
        focusFormula: focusFormula?.destinationId === item.id ? focusFormula : null,
        onClearFocusFormula,
        onChange: patch => handleUpdate(key, item.id, patch),
      }),
      React.createElement(SectorSelector, { model, value: item.subModelId, onChange: v => handleUpdate(key, item.id, { subModelId: v }) }),
    ];
  }

  // Reshapes a constant's `value` between a plain number and a per-
  // (composite) element { [elementKey]: number } object as its subscript
  // dimensions are set/cleared/reordered — ported from the old
  // ConstantsTab.jsx, which this form's constants case otherwise supersedes,
  // and extended for N dimensions (Phase 3): the value map is keyed by the
  // SAME '|'-joined composite keys elementsOfSubscripts produces everywhere
  // else (integrator.js, ExceptClauseEditor), not by a single range's bare
  // element names. Same behavior as the pre-Phase-3 single-dim version:
  // every element is uniformly filled with the CURRENT scalar/uniform value
  // on any dimension-list change (add/remove/reorder alike) — this never
  // tried to preserve individual per-element entries across a shape change,
  // only the overall "fill value," and clearing back to scalar keeps the
  // first element's value as the new scalar rather than resetting to 0.
  function handleConstantSubscriptChange(id, nextRangeIds) {
    const c = (model.constants || []).find(x => x.id === id);
    if (!c) return;
    if (nextRangeIds.length === 0) {
      const first = c.value && typeof c.value === 'object' ? Object.values(c.value)[0] : c.value;
      handleUpdate('constants', id, { ...subscriptFieldPatch([]), value: typeof first === 'number' ? first : 0 });
    } else {
      const rangeById = Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
      const base = typeof c.value === 'number' ? c.value : 0;
      const keys = elementsOfSubscripts(nextRangeIds, rangeById);
      const value = Object.fromEntries(keys.map(k => [k, base]));
      handleUpdate('constants', id, { ...subscriptFieldPatch(nextRangeIds), value });
    }
  }

  // ── Filter ──────────────────────────────────────────────────────────────
  // Evidence/assumptions have a `.name` plus their free-text field
  // (description/text) — match on either so the filter box finds a record
  // whether the user remembers its title or its body.
  const lcFilter = search.toLowerCase();
  const subModels = model.subModels || [];
  // Sub-models deleted since they were selected drop out of the filter.
  const activeSubModelFilter = SUB_MODEL_FILTER_TABS.has(activeTab) && subModels.length > 0
    ? subModelFilter.filter(id => id === 'unassigned' || subModels.some(sm => sm.id === id)) : [];
  const filteredItems = useMemo(() => {
    const key = activeTab;
    if (!listKeyFor(key)) return null;
    const matches = (model[listKeyFor(key)] || []).filter(v =>
      (!lcFilter || (v.name || v.description || v.text || '').toLowerCase().includes(lcFilter))
      && matchesSubModelFilter(v, activeSubModelFilter)
    );
    // Recently added items first, newest at the top.
    const rank = id => { const i = recentIds.indexOf(id); return i === -1 ? Infinity : i; };
    return recentIds.length ? [...matches].sort((a, b) => rank(a.id) - rank(b.id)) : matches;
  }, [model, activeTab, search, activeSubModelFilter, recentIds]);

  const allItems = model[listKeyFor(activeTab)] || [];
  const items = filteredItems || allItems;
  const isFiltered = !!lcFilter || activeSubModelFilter.length > 0;
  const color = sectionColor(activeTab);
  const activeTabConfig = TABS.find(tb => tb.key === activeTab);
  // Evidence/assumption cards open collapsed too (a large model has dozens
  // of records, each a 4-line box with its links), showing a one-line
  // preview; see renderRecordCards.
  const isRecordTab = activeTab === 'evidence' || activeTab === 'assumptions';

  // ── Expand all / collapse all ───────────────────────────────────────────
  // Filtering never opens details: expensive explanations render only on request.
  const effectiveExpanded = expandedIds;

  function renderCards() {
    if (items.length === 0) {
      const pluralLower = (NODE_LABELS[TAB_KIND[activeTab]]?.plural || activeTab).toLowerCase();
      // A filter active with zero matches means the list isn't actually
      // empty — it's just fully filtered out. "No X yet" / "Add one to get
      // started" is misleading there (there IS data, the filter just hides
      // all of it), and the Add button is a trap: a freshly-added item
      // (default name "New X") almost certainly won't match the current
      // filter text either, so it would vanish from view the instant it's
      // created. Applies to every tab uniformly since it's keyed off the
      // shared `lcFilter`/`items` computed above, not per-tab logic.
      if (isFiltered) {
        const where = activeSubModelFilter.includes('unassigned') ? ' outside any sub-model'
          : activeSubModelFilter.length ? ` in ${activeSubModelFilter.map(id => subModels.find(sm => sm.id === id)?.name || 'this sub-model').join(' or ')}` : '';
        return React.createElement('div', { style: { padding: t.space.lg } },
          React.createElement('div', { style: { background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.lg, padding: '40px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 } },
            React.createElement('div', { style: { color: d.textMuted } }, React.createElement(IconClipboard, { size: 32, strokeWidth: 1.5 })),
            React.createElement('div', { style: { fontSize: '14px', fontWeight: 600, color: d.text } }, lcFilter ? `No ${pluralLower}${where} match "${search}"` : `No ${pluralLower}${where}`),
            React.createElement('div', { style: { fontSize: '13px', color: d.textMuted, lineHeight: 1.6, maxWidth: 380 } }, 'Try a different search, or clear the filter above to see all of them.'),
          ),
        );
      }
      return React.createElement('div', { style: { padding: t.space.lg } },
        React.createElement('div', { style: { background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.lg, padding: '40px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 } },
          React.createElement('div', { style: { color: d.textMuted } }, React.createElement(IconClipboard, { size: 32, strokeWidth: 1.5 })),
          React.createElement('div', { style: { fontSize: '14px', fontWeight: 600, color: d.text } }, `No ${pluralLower} yet`),
          React.createElement('div', { style: { fontSize: '13px', color: d.textMuted, lineHeight: 1.6, maxWidth: 380 } }, `Add ${NODE_LABELS[TAB_KIND[activeTab]]?.article || 'a'} ${(NODE_LABELS[TAB_KIND[activeTab]]?.singular || activeTab).toLowerCase()} to get started.`),
          React.createElement('button', {
            onClick: () => handleAdd(activeTab),
            style: { padding: '9px 20px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.sm },
          }, `+ Add ${NODE_LABELS[TAB_KIND[activeTab]]?.singular || 'Item'}`),
        ),
      );
    }

    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, padding: t.space.md } },
      ...items.map(v => {
        const isExpanded = effectiveExpanded.has(v.id);
        const summary = itemSummary(v, activeTab);

        return React.createElement('div', {
          key: v.id, ref: el => cardRefs.current[v.id] = el,
          style: {
            background: d.bg, border: `1px solid ${color}33`,
            borderLeft: `3px solid ${color}`,
            borderRadius: 6, padding: 12,
            display: 'flex', flexDirection: 'column', gap: 8,
          },
        },
          // Header row
          React.createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            React.createElement('button', {
              onClick: () => toggleExpand(v.id),
              style: { background: 'none', border: 'none', cursor: 'pointer', padding: '2px 3px', color: isExpanded ? color : d.textMuted, fontSize: '11px', lineHeight: 1, flexShrink: 0 },
            }, isExpanded ? '▾' : '▸'),
            React.createElement('span', {
              style: { fontSize: '10px', fontWeight: 600, color, background: `${color}18`, border: `1px solid ${color}44`, borderRadius: 3, padding: '2px 7px', letterSpacing: '0.05em', textTransform: 'uppercase' },
            }, NODE_LABELS[TAB_KIND[activeTab]]?.badge || activeTab.slice(0, -1).toUpperCase()),
            React.createElement(CardNameField, { key: 'name', item: v, tabKey: activeTab, model, onChange }),
            !isExpanded && summary && React.createElement('span', { style: { fontSize: '10px', color: d.textMuted, background: `${color}18`, borderRadius: 3, padding: '2px 6px', fontFamily: t.fontMono } }, summary),
            React.createElement('button', {
              onClick: () => handleDelete(activeTab, v.id),
              title: `Delete ${v.name || NODE_LABELS[TAB_KIND[activeTab]]?.singular || 'item'}`,
              'aria-label': `Delete ${v.name || NODE_LABELS[TAB_KIND[activeTab]]?.singular || 'item'}`,
              style: { background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, display: 'flex', alignItems: 'center', padding: '2px 4px', lineHeight: 1 },
            }, React.createElement(IconTrash, { size: 14 })),
          ),
          // Expanded editing form
          isExpanded && renderForm(activeTab, v),
          isExpanded && BACKING_TARGET_TYPE[activeTab] && renderBacking(activeTab, v),
        );
      }),
    );
  }

  // The evidence and assumptions attached to this variable — the same
  // section the Draw Inspector shows, collapsed behind a count so a card
  // with many records stays short. "Open in Details" on a record jumps to
  // its card on the Evidence/Assumptions tab.
  function renderBacking(key, item) {
    const targetType = BACKING_TARGET_TYPE[key];
    const links = (model.backingLinks || []).filter(bl => bl.targetType === targetType && bl.targetId === item.id);
    const nEv = links.filter(bl => bl.recordType === 'evidence').length;
    const nAs = links.length - nEv;
    const open = backingOpenIds.has(item.id);
    const toggle = () => setBackingOpenIds(prev => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
      return next;
    });
    return React.createElement('div', { style: { borderTop: `1px solid ${d.border}`, paddingTop: t.space.sm } },
      React.createElement('button', {
        onClick: toggle, 'aria-expanded': open,
        style: { background: 'none', border: 'none', cursor: 'pointer', padding: '2px 0', color: d.textMuted, fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium, display: 'flex', gap: 6, alignItems: 'center' },
      }, `${open ? '▾' : '▸'} Evidence & assumptions`,
        React.createElement('span', { style: { fontWeight: t.fontWeight.normal } },
          links.length ? `(${nEv} evidence, ${nAs} assumption${nAs === 1 ? '' : 's'})` : '(none yet)'),
      ),
      open && React.createElement('div', { style: { marginTop: t.space.sm } },
        React.createElement(BackingSection, {
          model, onChange, d, inStyle, Field, targetType, targetId: item.id,
          onSwitchToForms: goToVariable,
        }),
      ),
    );
  }

  function renderForm(key, item) {
    switch (key) {
      case 'stocks':
        return React.createElement('div', null,
          descriptionField(key, item),
          Field({ label: 'Units' }, React.createElement('input', { type: 'text', value: item.units || '', onChange: e => handleUpdate(key, item.id, { units: e.target.value }), style: inStyle })),
          React.createElement(EquationEditor, {
            label: 'Initial Value', value: item.initialEquation,
            focusReference: focusFormula?.destinationId === item.id && focusFormula.field === 'initialEquation' ? focusFormula : null,
            onFocusReferenceHandled: onClearFocusFormula,
            onChange: v => handleUpdate(key, item.id, { initialEquation: v }),
            variableNames: getVariableNames(model, 'stock-initial'),
            model,
            placeholder: 'e.g. 100',
          }),
          React.createElement(ExplainSection, { model, variableId: item.id }),
          Field({ label: '' },
            React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: t.space.sm, cursor: 'pointer', color: d.text, fontSize: t.fontSize.sm } },
              React.createElement('input', { type: 'checkbox', checked: !!item.nonNegative, onChange: e => handleUpdate(key, item.id, { nonNegative: e.target.checked }) }),
              'Non-negative (clamp at zero)',
            ),
          ),
          ...commonTrailingFields(key, item),
        );

      case 'flows':
        return React.createElement('div', null,
          descriptionField(key, item),
          Field({ label: 'Units' },
            React.createElement('div', null,
              React.createElement('input', { type: 'text', value: item.units || '', onChange: e => handleUpdate(key, item.id, { units: e.target.value }), style: inStyle }),
              !item.units && React.createElement('p', { style: { margin: '4px 0 0', fontSize: t.fontSize.xs, color: d.warning } }, 'Units are optional but recommended — filling them in helps catch equation mistakes.'),
            ),
          ),
          React.createElement(EquationEditor, {
            label: 'Equation', value: item.equation,
            focusReference: focusFormula?.destinationId === item.id && focusFormula.field === 'equation' ? focusFormula : null,
            onFocusReferenceHandled: onClearFocusFormula,
            onChange: v => handleUpdate(key, item.id, { equation: v }),
            variableNames: getVariableNames(model, 'flow', item.id),
            model,
            placeholder: 'e.g. 0.1 * Population',
          }),
          React.createElement(ExplainSection, { model, variableId: item.id }),
          Field({ label: `Source ${NODE_LABELS.stock.singular}` },
            React.createElement('select', { value: item.sourceStockId || '', onChange: e => handleUpdate(key, item.id, { sourceStockId: e.target.value || null }), style: selectStyle },
              React.createElement('option', { value: '' }, 'Cloud'),
              ...(model.stocks || []).map(s => React.createElement('option', { key: s.id, value: s.id }, s.name)),
            ),
          ),
          Field({ label: `Destination ${NODE_LABELS.stock.singular}` },
            React.createElement('select', { value: item.destStockId || '', onChange: e => handleUpdate(key, item.id, { destStockId: e.target.value || null }), style: selectStyle },
              React.createElement('option', { value: '' }, 'Cloud'),
              ...(model.stocks || []).map(s => React.createElement('option', { key: s.id, value: s.id }, s.name)),
            ),
          ),
          Field({ label: '' },
            React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: t.space.sm, cursor: 'pointer', color: d.text, fontSize: t.fontSize.sm } },
              React.createElement('input', { type: 'checkbox', checked: !!item.biflow, onChange: e => handleUpdate(key, item.id, { biflow: e.target.checked }) }),
              'Allow negative values (flow can reverse)',
            ),
          ),
          ...commonTrailingFields(key, item),
        );

      case 'auxiliaries':
        return React.createElement('div', null,
          descriptionField(key, item),
          Field({ label: 'Units' }, React.createElement('input', { type: 'text', value: item.units || '', onChange: e => handleUpdate(key, item.id, { units: e.target.value }), style: inStyle })),
          React.createElement(EquationEditor, {
            label: 'Equation', value: item.equation,
            focusReference: focusFormula?.destinationId === item.id && focusFormula.field === 'equation' ? focusFormula : null,
            onFocusReferenceHandled: onClearFocusFormula,
            onChange: v => handleUpdate(key, item.id, { equation: v }),
            variableNames: getVariableNames(model, 'auxiliary', item.id),
            model,
            placeholder: 'e.g. birth_rate * Population',
          }),
          React.createElement(ExplainSection, { model, variableId: item.id }),
          ...commonTrailingFields(key, item),
        );

      case 'constants': {
        const itemSubs = getSubscripts(item);
        const itemHasSubs = itemSubs.length > 0;
        const rangeById = Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
        const compositeElements = itemHasSubs ? elementsOfSubscripts(itemSubs, rangeById) : [];
        return React.createElement('div', null,
          descriptionField(key, item),
          Field({ label: 'Units' }, React.createElement('input', { type: 'text', value: item.units || '', onChange: e => handleUpdate(key, item.id, { units: e.target.value }), style: inStyle })),
          React.createElement(SubscriptSelector, { model, subscripts: itemSubs, onChange: rangeIds => handleConstantSubscriptChange(item.id, rangeIds) }),
          !itemHasSubs && React.createElement('div', { style: { display: 'flex', gap: t.space.sm, alignItems: 'center', marginBottom: t.space.md } },
            React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.text, cursor: 'pointer' } },
              React.createElement('input', { type: 'checkbox', checked: !!item.isBoolean, onChange: e => handleUpdate(key, item.id, { isBoolean: e.target.checked, value: e.target.checked ? 0 : (item.value ?? 0) }) }),
              'Boolean (on/off)',
            ),
            React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: t.fontSize.xs, color: d.text, cursor: 'pointer' } },
              React.createElement('input', { type: 'checkbox', checked: !!item.displayAsPercent, onChange: e => handleUpdate(key, item.id, { displayAsPercent: e.target.checked }) }),
              'Display as %',
            ),
          ),
          itemHasSubs
            ? React.createElement('div', null,
                Field({ label: 'Value per element' },
                  React.createElement('div', null,
                    ...compositeElements.map(key2 => React.createElement('div', {
                      key: key2, style: { display: 'flex', alignItems: 'center', gap: t.space.sm, marginBottom: t.space.xs },
                    },
                      React.createElement('span', { style: { width: '140px', fontSize: t.fontSize.sm, color: d.textMuted, flexShrink: 0 } }, key2.split('|').join(', ')),
                      React.createElement('input', {
                        type: 'number', step: 'any', value: item.value?.[key2] ?? '',
                        onChange: ev => handleUpdate(key, item.id, { value: { ...(item.value || {}), [key2]: Number(ev.target.value) } }),
                        style: inStyle,
                      }),
                    )),
                  ),
                ),
                Field({ label: 'Slider bounds per element (optional)' },
                  React.createElement('details', null,
                    React.createElement('summary', { style: { cursor: 'pointer', fontSize: t.fontSize.xs, color: d.accent, marginBottom: t.space.sm } },
                      item.elementBounds && Object.keys(item.elementBounds).length
                        ? `${Object.keys(item.elementBounds).length} element${Object.keys(item.elementBounds).length === 1 ? '' : 's'} with their own bounds`
                        : 'Use the same min/max for every element',
                    ),
                    React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.sm}` } },
                      'An element with no bounds here uses the constant’s own min/max.',
                    ),
                    ...compositeElements.map(key2 => React.createElement('div', {
                      key: key2, style: { display: 'flex', alignItems: 'center', gap: t.space.sm, marginBottom: t.space.xs },
                    },
                      React.createElement('span', { style: { width: '140px', fontSize: t.fontSize.sm, color: d.textMuted, flexShrink: 0 } }, key2.split('|').join(', ')),
                      ['min', 'max'].map(field => React.createElement('input', {
                        key: field, type: 'number', step: 'any', 'aria-label': `${field} for ${key2}`,
                        placeholder: field === 'min' ? (item.min ?? 'Min') : (item.max ?? 'Max'),
                        value: item.elementBounds?.[key2]?.[field] ?? '',
                        onChange: ev => {
                          const next = { ...(item.elementBounds || {}) };
                          const bound = { ...(next[key2] || {}) };
                          if (ev.target.value === '') delete bound[field];
                          else bound[field] = Number(ev.target.value);
                          if (Object.keys(bound).length) next[key2] = bound;
                          else delete next[key2];
                          handleUpdate(key, item.id, { elementBounds: next });
                        },
                        style: { ...inStyle, width: '90px' },
                      })),
                    )),
                  ),
                ),
                Field({ label: 'Description per element (optional)' },
                  React.createElement('details', null,
                    React.createElement('summary', { style: { cursor: 'pointer', fontSize: t.fontSize.xs, color: d.accent, marginBottom: t.space.sm } },
                      item.elementDescriptions && Object.keys(item.elementDescriptions).length
                        ? `${Object.keys(item.elementDescriptions).length} element${Object.keys(item.elementDescriptions).length === 1 ? '' : 's'} with their own description`
                        : 'Use the constant’s description for every element',
                    ),
                    React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.sm}` } },
                      'An element with no description here uses the constant’s own. Evidence still attaches per element separately.',
                    ),
                    ...compositeElements.map(key2 => React.createElement('div', {
                      key: key2, style: { display: 'flex', alignItems: 'center', gap: t.space.sm, marginBottom: t.space.xs },
                    },
                      React.createElement('span', { style: { width: '140px', fontSize: t.fontSize.sm, color: d.textMuted, flexShrink: 0 } }, key2.split('|').join(', ')),
                      React.createElement('input', {
                        type: 'text', 'aria-label': `description for ${key2}`,
                        placeholder: item.description || 'No description',
                        value: item.elementDescriptions?.[key2] ?? '',
                        onChange: ev => {
                          const next = { ...(item.elementDescriptions || {}) };
                          if (ev.target.value.trim()) next[key2] = ev.target.value;
                          else delete next[key2];
                          handleUpdate(key, item.id, { elementDescriptions: next });
                        },
                        style: inStyle,
                      }),
                    )),
                  ),
                ),
              )
            : item.isBoolean
              ? Field({ label: 'Value' },
                  React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: t.space.sm, cursor: 'pointer', fontSize: t.fontSize.sm, color: d.text } },
                    React.createElement('input', { type: 'checkbox', checked: !!item.value, onChange: e => handleUpdate(key, item.id, { value: e.target.checked ? 1 : 0 }) }),
                    item.value ? 'ON' : 'OFF',
                  ),
                )
              : Field({ label: 'Value' }, React.createElement('input', { type: 'number', step: '0.01', value: item.value ?? '', onChange: e => handleUpdate(key, item.id, { value: Number(e.target.value) }), style: inStyle })),
          !itemHasSubs && !item.isBoolean && React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: t.space.md, marginBottom: t.space.md } },
            Field({ label: 'Min (optional)' }, React.createElement('input', { type: 'number', step: 'any', value: item.min ?? '', placeholder: 'None', onChange: e => handleUpdate(key, item.id, { min: e.target.value === '' ? null : Number(e.target.value) }), style: inStyle })),
            Field({ label: 'Max (optional)' }, React.createElement('input', { type: 'number', step: 'any', value: item.max ?? '', placeholder: 'None', onChange: e => handleUpdate(key, item.id, { max: e.target.value === '' ? null : Number(e.target.value) }), style: inStyle })),
          ),
          ...commonTrailingFields(key, item, { subscript: false }),
        );
      }

      case 'tableFunctions': {
        const allVars = [...(model.stocks||[]), ...(model.flows||[]), ...(model.auxiliaries||[]), ...(model.constants||[])];
        if (item.subscripts?.length) {
          return React.createElement('div', null,
            descriptionField(key, item),
            Field({ label: 'Curves by' },
              React.createElement(SubscriptSelector, {
                model, subscripts: item.subscripts || [],
                onChange: rangeIds => handleUpdate(key, item.id, { subscripts: rangeIds, ...(rangeIds.length ? { inputVariableId: null } : { exceptTables: {} }) }),
              }),
            ),
            React.createElement(TableFunctionCurveEditor, { item, model, onUpdate: patch => handleUpdate(key, item.id, patch), d, t, inStyle, selectStyle, Field }),
            React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', gap: t.space.md, marginBottom: t.space.md } },
              Field({ label: 'Output units' }, React.createElement('input', { type: 'text', value: item.outputUnits || '', onChange: e => handleUpdate(key, item.id, { outputUnits: e.target.value }), style: inStyle })),
              Field({ label: 'Interpolation' },
                React.createElement('select', { value: item.interpolation || 'linear', onChange: e => handleUpdate(key, item.id, { interpolation: e.target.value }), style: selectStyle },
                  React.createElement('option', { value: 'linear' }, 'Linear'),
                  React.createElement('option', { value: 'discrete' }, 'Discrete'),
                ),
              ),
              Field({ label: 'Outside range' },
                React.createElement('select', {
                  value: item.extrapolation || 'clamp',
                  disabled: (item.interpolation || 'linear') === 'discrete',
                  onChange: e => handleUpdate(key, item.id, { extrapolation: e.target.value }), style: selectStyle,
                },
                  React.createElement('option', { value: 'clamp' }, 'Hold endpoints'),
                  React.createElement('option', { value: 'linear' }, 'Extend slope'),
                ),
              ),
            ),
            React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.textMuted, margin: `0 0 ${t.space.md}` } },
              'An arrayed table is read with LOOKUP(tableName, x) inside an equation with the same subscript dimensions. It cannot auto-compute from an input variable.',
            ),
          );
        }
        const xyData = item.xyData || [];

        function updateRow(idx, f, val) {
          const newData = xyData.map((row, i) => i === idx ? { ...row, [f]: Number(val) } : row);
          handleUpdate(key, item.id, { xyData: newData });
        }
        function isXMonotone(data) {
          for (let i = 1; i < data.length; i++) { if (data[i].x <= data[i - 1].x) return false; }
          return true;
        }
        function parseCsv(text) {
          return text.trim().split('\n').map(line => {
            const parts = line.split(',');
            if (parts.length < 2) return null;
            const x = parseFloat(parts[0].trim()); const y = parseFloat(parts[1].trim());
            return (isNaN(x) || isNaN(y)) ? null : { x, y };
          }).filter(Boolean);
        }

        return React.createElement('div', null,
          descriptionField(key, item),
          React.createElement(TableFunctionPreview, { item, model }),
          Field({ label: 'Curves by (optional)' },
            React.createElement(SubscriptSelector, {
              model, subscripts: item.subscripts || [],
              onChange: rangeIds => handleUpdate(key, item.id, { subscripts: rangeIds, ...(rangeIds.length ? { inputVariableId: null } : { exceptTables: {} }) }),
            }),
          ),
          Field({ label: 'Input variable' },
            React.createElement('select', { value: item.inputVariableId || '', onChange: e => handleUpdate(key, item.id, { inputVariableId: e.target.value || null }), style: selectStyle },
              React.createElement('option', { value: '' }, 'Select…'),
              ...allVars.map(v => React.createElement('option', { key: v.id, value: v.id }, v.name)),
            ),
          ),
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', gap: t.space.md, marginBottom: t.space.md } },
            Field({ label: 'Output units' }, React.createElement('input', { type: 'text', value: item.outputUnits || '', onChange: e => handleUpdate(key, item.id, { outputUnits: e.target.value }), style: inStyle })),
            Field({ label: 'Interpolation' },
              React.createElement('select', { value: item.interpolation || 'linear', onChange: e => handleUpdate(key, item.id, { interpolation: e.target.value }), style: selectStyle },
                React.createElement('option', { value: 'linear' }, 'Linear'),
                React.createElement('option', { value: 'discrete' }, 'Discrete'),
              ),
            ),
            // 3F (FN-07): outside the table's x-range, hold the endpoint
            // value (default) or project the first/last segment's slope.
            // Discrete tables always hold — a step function has no slope.
            Field({ label: 'Outside range' },
              React.createElement('select', {
                value: item.extrapolation || 'clamp',
                disabled: (item.interpolation || 'linear') === 'discrete',
                title: (item.interpolation || 'linear') === 'discrete' ? 'Discrete tables always hold their endpoint values' : 'How to treat inputs outside the table\'s x-range',
                onChange: e => handleUpdate(key, item.id, { extrapolation: e.target.value }), style: selectStyle,
              },
                React.createElement('option', { value: 'clamp' }, 'Hold endpoints'),
                React.createElement('option', { value: 'linear' }, 'Extend slope'),
              ),
            ),
          ),
          !isXMonotone(xyData) && React.createElement('p', { style: { color: d.danger, fontSize: t.fontSize.xs, marginBottom: t.space.sm } }, 'X values must be strictly increasing.'),
          React.createElement('div', null,
            React.createElement('span', { style: { fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, display: 'block', marginBottom: t.space.xs } }, 'Data points'),
            React.createElement('table', { style: { width: '100%', borderCollapse: 'collapse', marginBottom: t.space.sm, fontSize: t.fontSize.xs } },
              React.createElement('thead', null,
                React.createElement('tr', null,
                  React.createElement('th', { style: { textAlign: 'left', padding: '4px', borderBottom: `1px solid ${d.border}`, color: d.textMuted } }, 'X'),
                  React.createElement('th', { style: { textAlign: 'left', padding: '4px', borderBottom: `1px solid ${d.border}`, color: d.textMuted } }, 'Y'),
                  React.createElement('th', null),
                ),
              ),
              React.createElement('tbody', null,
                ...xyData.map((row, i) =>
                  React.createElement('tr', { key: i },
                    React.createElement('td', { style: { padding: '2px 4px' } },
                      React.createElement('input', { type: 'number', step: 'any', value: row.x, onChange: e => updateRow(i, 'x', e.target.value), style: { width: '60px', padding: '3px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text } }),
                    ),
                    React.createElement('td', { style: { padding: '2px 4px' } },
                      React.createElement('input', { type: 'number', step: 'any', value: row.y, onChange: e => updateRow(i, 'y', e.target.value), style: { width: '60px', padding: '3px 6px', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, background: d.inputBg, color: d.text } }),
                    ),
                    React.createElement('td', { style: { padding: '2px 4px' } },
                      React.createElement('button', { onClick: () => { handleUpdate(key, item.id, { xyData: xyData.filter((_, j) => j !== i) }); }, disabled: xyData.length <= 2, style: { background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '12px' } }, '×'),
                    ),
                  ),
                ),
              ),
            ),
            React.createElement('div', { style: { display: 'flex', gap: t.space.sm, alignItems: 'center' } },
              React.createElement('button', { onClick: () => { const lastX = xyData.length > 0 ? xyData[xyData.length - 1].x + 1 : 0; handleUpdate(key, item.id, { xyData: [...xyData, { x: lastX, y: 0 }] }); }, style: { fontSize: t.fontSize.xs, color: d.accent, background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '3px 8px', cursor: 'pointer' } }, '+ Add row'),
              React.createElement('button', { onClick: () => csvRef.current?.click(), style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: t.fontSize.xs, color: d.accent, background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, padding: '3px 8px', cursor: 'pointer' } }, React.createElement(IconFile, { size: 12 }), 'Import CSV'),
              React.createElement('input', { ref: csvRef, type: 'file', accept: '.csv', style: { display: 'none' }, onChange: e => {
                const file = e.target.files?.[0]; if (!file) return;
                const reader = new FileReader();
                reader.onload = ev => {
                  const text = ev.target?.result;
                  if (typeof text !== 'string') { setCsvMsg({ ok: false, text: 'Failed.' }); return; }
                  const data = parseCsv(text);
                  if (data.length < 2) { setCsvMsg({ ok: false, text: 'Need >=2 rows.' }); return; }
                  handleUpdate(key, item.id, { xyData: data });
                  setCsvMsg({ ok: true, text: `${data.length} points.` });
                }; reader.readAsText(file); e.target.value = '';
              }}),
              csvMsg && React.createElement('span', { style: { fontSize: t.fontSize.xs, color: csvMsg.ok ? d.success : d.danger } }, csvMsg.text),
            ),
          ),
        );
      }

      case 'subscripts': {
        const usedBy = [...(model.stocks||[]), ...(model.flows||[]), ...(model.auxiliaries||[]), ...(model.constants||[])]
          .filter(v => getSubscripts(v).includes(item.id));
        return React.createElement('div', null,
          descriptionField(key, item),
          // Each element its own field, so a rename is carried through the
          // model (values, per-element equations, Var[Element] references)
          // rather than read as "remove one, add another" — see
          // SubscriptElementsEditor.
          Field({ label: 'Elements' },
            React.createElement(SubscriptElementsEditor, { range: item, model, onChange, onElementRenamed: onSubscriptElementRenamed, inStyle }),
          ),
          usedBy.length > 0 && React.createElement('div', { style: { marginTop: t.space.md } },
            React.createElement('span', { style: { fontSize: t.fontSize.xs, fontWeight: t.fontWeight.medium, color: d.textMuted } }, `Used by ${usedBy.length} variable(s): `),
            usedBy.map(v => React.createElement('span', { key: v.id, style: { fontSize: t.fontSize.xs, color: d.text, marginRight: '8px' } }, v.name)),
          ),
        );
      }

      case 'sectors': {
        const members = [...(model.stocks||[]), ...(model.flows||[]), ...(model.auxiliaries||[]), ...(model.constants||[]), ...(model.tableFunctions||[])]
          .filter(v => v.subModelId === item.id);
        return React.createElement('div', null,
          Field({ label: 'Color' },
            React.createElement('div', { style: { display: 'flex', gap: t.space.xs, flexWrap: 'wrap' } },
              ...SWATCHES.map(c => React.createElement('button', {
                key: c, onClick: () => handleUpdate(key, item.id, { color: c }),
                style: { width: '28px', height: '28px', borderRadius: '50%', background: c, cursor: 'pointer', border: item.color === c ? `2px solid ${d.text}` : '2px solid transparent' },
              })),
            ),
          ),
          // The description is what the run report and the published docs say
          // about the sub-model, so it is editable here.
          Field({ label: 'Description (optional)' },
            React.createElement('textarea', { value: item.description || '', rows: 3, onChange: e => handleUpdate(key, item.id, { description: e.target.value }), style: { ...inStyle, resize: 'vertical' } }),
          ),
          // Headline variable (ADR-024) — which member's value+sparkline
          // represents this sub-model when its container is collapsed in
          // Run view. Scoped to current members only, so it can never point
          // outside the sub-model (the validator's W8b warning covers a
          // hand-edited/imported model that manages to violate this).
          Field({ label: 'Headline variable (shown when collapsed in Run view)' },
            React.createElement('select', {
              value: item.headlineVariableId || '',
              onChange: e => handleUpdate(key, item.id, { headlineVariableId: e.target.value || null }),
              style: inStyle, disabled: members.length === 0,
            },
              React.createElement('option', { value: '' }, members.length === 0 ? '(no members yet)' : '(none)'),
              ...members.map(v => React.createElement('option', { key: v.id, value: v.id }, v.name)),
            ),
          ),
          React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.textMuted } }, `${members.length} variable(s) in this sub-model — assign more from each variable's own Sub-model field.`),
        );
      }

      default:
        return null;
    }
  }

  // Removes only the backing-link row — the record persists as an orphan,
  // re-attachable later (mirrors InspectorPanel's BackingSection.detach —
  // see ADR-017; W14 flags orphaned records). Contrast with handleDelete's
  // evidence/assumptions branch above, which removes the record itself.
  function detachBackingLink(blId) {
    onChange({ ...model, backingLinks: (model.backingLinks || []).filter(bl => bl.id !== blId) });
  }
  function attachBackingLink(recordType, recordId, targetKey) {
    const sep = targetKey.indexOf(':'); // targetType never contains ':'; targetId might
    const targetType = targetKey.slice(0, sep);
    let targetId = targetKey.slice(sep + 1);
    let element = null;
    let aggregate = null;
    const elementSep = targetId.lastIndexOf('::');
    if (elementSep >= 0) {
      const suffix = targetId.slice(elementSep + 2);
      targetId = targetId.slice(0, elementSep);
      if (suffix === '@sum' || suffix === '@mean') aggregate = suffix.slice(1);
      else element = suffix;
    }
    onChange({ ...model, backingLinks: [...(model.backingLinks || []), { id: uid('bl'), recordType, recordId, targetType, targetId, ...(element ? { element } : {}), ...(aggregate ? { aggregate } : {}) }] });
  }
  // Deliberately not routed through handleUpdate/updateVariableField — that
  // path's rename/causal-link-sync machinery is for stock/flow/auxiliary/
  // constant/tableFunction fields (name, equation), neither of which
  // evidence/assumption records have. Mirrors InspectorPanel's
  // BackingSection.updateEvidence/updateAssumption exactly.
  function updateRecord(key, id, patch) {
    onChange({ ...model, [listKeyFor(key)]: (model[listKeyFor(key)] || []).map(v => v.id === id ? { ...v, ...patch } : v) });
  }

  // Record-centric Evidence/Assumptions tabs — the flip side of
  // InspectorPanel's BackingSection: that shows one target's evidence/
  // assumptions; this shows one record's targets. Every record in the
  // model.evidence/model.assumptions list, each with its own fields, a
  // "Linked to" chip per backingLinks row (jump to the target on canvas,
  // or to the target's own Details card when it has one), and a picker to
  // attach a new target directly from here — without going through Draw.
  function renderRecordCards() {
    const isEvidence = activeTab === 'evidence';
    const recordType = isEvidence ? 'evidence' : 'assumption';
    const coverageItems = buildCoverageItems(model); // every backable element, for chip labels + the attach picker
    const itemByKey = Object.fromEntries(coverageItems.map(it => [`${it.targetType}:${it.id}`, it]));
    // The same targets, plus one option per subscript element. A segment's
    // evidence belongs to that segment, not to the variable as a whole.
    const rangeById = Object.fromEntries((model.subscriptRanges || []).map(r => [r.id, r]));
    const allVars = [...(model.stocks || []), ...(model.flows || []), ...(model.auxiliaries || []), ...(model.constants || [])];
    const attachOptions = [];
    for (const it of coverageItems) {
      attachOptions.push({ key: `${it.targetType}:${it.id}`, targetType: it.targetType, targetId: it.id, element: null, label: it.label });
      if (it.targetType !== 'stock' && it.targetType !== 'flow' && it.targetType !== 'variable') continue;
      const v = allVars.find(x => x.id === it.id);
      const subs = v ? getSubscripts(v) : [];
      if (subs.length === 0) continue;
      for (const element of elementsOfSubscripts(subs, rangeById)) {
        attachOptions.push({
          key: `${it.targetType}:${it.id}::${element}`,
          targetType: it.targetType,
          targetId: it.id,
          element,
          label: `${it.label}[${element.split('|').join(', ')}]`,
        });
      }
      for (const aggregate of ['sum', 'mean']) {
        attachOptions.push({
          key: `${it.targetType}:${it.id}::@${aggregate}`,
          targetType: it.targetType,
          targetId: it.id,
          aggregate,
          label: `${it.label} (${aggregate} of elements)`,
        });
      }
    }
    const hasDefineCard = selectType => ['stock', 'flow', 'auxiliary', 'constant', 'causalLink'].includes(selectType);

    if (items.length === 0) {
      return React.createElement('div', { style: { padding: t.space.md } },
        React.createElement('div', { style: { background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.lg, padding: '40px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 } },
          React.createElement('div', { style: { color: d.textMuted } }, React.createElement(IconClipboard, { size: 32, strokeWidth: 1.5 })),
          React.createElement('div', { style: { fontSize: '14px', fontWeight: 600, color: d.text } }, isEvidence ? 'No evidence yet' : 'No assumptions yet'),
          React.createElement('div', { style: { fontSize: '13px', color: d.textMuted, lineHeight: 1.6, maxWidth: 380 } },
            isEvidence ? 'Add evidence and attach it to whatever it backs — a stock, flow, causal link, or anything else.' : 'Add an assumption and attach it to whatever relies on it.'),
          React.createElement('button', {
            onClick: () => handleAdd(activeTab),
            style: { padding: '9px 20px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.sm },
          }, `+ Add ${activeTabConfig.addLabel}`),
        ),
      );
    }

    return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: t.space.sm, padding: t.space.md } },
      ...items.map(record => {
        const links = (model.backingLinks || []).filter(bl => bl.recordType === recordType && bl.recordId === record.id);
        const isExpanded = effectiveExpanded.has(record.id);
        const cardStyle = { background: d.surface, border: `1px solid ${!isEvidence && record.contested ? d.warning : d.border}`, borderLeft: `3px solid ${color}`, borderRadius: t.radius.md, padding: t.space.md, display: 'flex', flexDirection: 'column', gap: t.space.sm };
        if (!isExpanded) {
          const displayName = record.name || (isEvidence ? record.id : assumptionNameFromText(record.text || record.description, record.id));
          return React.createElement('div', { key: record.id, ref: el => cardRefs.current[record.id] = el, style: { ...cardStyle, padding: `${t.space.sm} ${t.space.md}` } },
            React.createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
              React.createElement('button', {
                onClick: () => toggleExpand(record.id), 'aria-expanded': false,
                'aria-label': `Expand ${isEvidence ? 'evidence' : 'assumption'}`,
                style: { flex: 1, minWidth: 0, display: 'flex', gap: 8, alignItems: 'center', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 0', textAlign: 'left', color: d.text },
              },
                React.createElement('span', { style: { color: d.textMuted, fontSize: '11px', flexShrink: 0 } }, '▸'),
                !isEvidence && record.contested && React.createElement('span', { title: 'Contested', style: { color: d.warning, display: 'flex', flexShrink: 0 } }, React.createElement(IconAlertTriangle, { size: 12 })),
                React.createElement('span', { style: { flex: 1, minWidth: 0, fontSize: t.fontSize.sm, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: record.name ? d.text : d.textMuted } },
                  displayName),
                React.createElement(CommentBadge, { anchorType: isEvidence ? 'evidence' : 'assumption', anchorId: record.id }),
                React.createElement('span', { style: { flexShrink: 0, fontSize: '10px', color: d.textMuted, background: d.surfaceAlt, borderRadius: 3, padding: '2px 6px' } },
                  `${links.length} link${links.length === 1 ? '' : 's'}`),
              ),
              React.createElement('button', {
                onClick: () => handleDelete(activeTab, record.id),
                title: 'Delete', 'aria-label': `Delete ${isEvidence ? 'evidence' : 'assumption'}`,
                style: { flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, display: 'flex', padding: '2px 4px' },
              }, React.createElement(IconTrash, { size: 14 })),
            ),
            // The source (and its link) stays visible without expanding the
            // card, so a reader can open the citation straight from the list.
            isEvidence && hasEvidenceSourceLink(record.source) && React.createElement('div', {
              style: { paddingLeft: 19, marginTop: 2, fontSize: '11px', minWidth: 0 },
            }, React.createElement(EvidenceSource, { source: record.source, linksOnly: true })),
          );
        }
        return React.createElement('div', {
          key: record.id, ref: el => cardRefs.current[record.id] = el,
          style: cardStyle,
        },
          React.createElement('button', {
            onClick: () => toggleExpand(record.id), 'aria-expanded': true,
            'aria-label': `Collapse ${isEvidence ? 'evidence' : 'assumption'}`,
            style: { alignSelf: 'flex-start', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 0', color, fontSize: '11px' },
          }, '▾ Collapse'),
          // Name field
          React.createElement('input', {
            type: 'text', value: record.name || '', placeholder: 'Name',
            'aria-label': `${isEvidence ? 'Evidence' : 'Assumption'} name`,
            onChange: e => updateRecord(activeTab, record.id, { name: e.target.value }),
            style: { ...inStyle, width: '100%', boxSizing: 'border-box' },
          }),
          // Main field + delete
          React.createElement('div', { style: { display: 'flex', gap: t.space.xs, alignItems: 'flex-start' } },
            React.createElement('textarea', {
              value: (isEvidence ? record.description : record.text) || '', rows: 4,
              placeholder: isEvidence ? "What's the evidence?" : "What's being assumed?",
              'aria-label': isEvidence ? 'Evidence' : 'Assumption',
              onChange: e => updateRecord(activeTab, record.id, isEvidence ? { description: e.target.value } : { text: e.target.value }),
              style: { ...inStyle, flex: 1, resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.5 },
            }),
            React.createElement('button', {
              onClick: () => handleDelete(activeTab, record.id),
              title: 'Delete', 'aria-label': `Delete ${isEvidence ? 'evidence' : 'assumption'}`,
              style: { flexShrink: 0, background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.danger, cursor: 'pointer', padding: '7px 10px', display: 'flex' },
            }, React.createElement(IconTrash, { size: 14 })),
          ),
          // Source, for an evidence record only (an assumption has no
          // citation). Free text, with any web address shown as a link.
          isEvidence && React.createElement(React.Fragment, null,
            React.createElement('input', {
              type: 'text', value: record.source || '',
              placeholder: 'Source or link (e.g. https://…)', 'aria-label': 'Evidence source',
              onChange: e => updateRecord(activeTab, record.id, { source: e.target.value }),
              style: { ...inStyle, width: '100%', boxSizing: 'border-box' },
            }),
            hasEvidenceSourceLink(record.source) && React.createElement('div', {
              style: { fontSize: t.fontSize.xs, minWidth: 0, marginTop: 2 },
            }, React.createElement(EvidenceSource, { source: record.source, linksOnly: true })),
          ),
          // Type-specific fields
          isEvidence
            ? React.createElement('div', null,
                React.createElement('select', {
                  value: record.type || 'data', onChange: e => updateRecord(activeTab, record.id, { type: e.target.value }),
                  style: { ...inStyle, marginBottom: record.type === 'data' ? t.space.xs : 0 },
                },
                  React.createElement('option', { value: 'data' }, 'Data'),
                  React.createElement('option', { value: 'literature' }, 'Literature'),
                  React.createElement('option', { value: 'expert_judgment' }, 'Expert judgment'),
                  React.createElement('option', { value: 'anecdote' }, 'Anecdote'),
                ),
                record.type === 'data' && React.createElement(DataPointsEditor, {
                  points: record.dataPoints || [], onChange: (pts, meta) => updateRecord(activeTab, record.id, { dataPoints: pts, ...(meta || {}) }),
                  label: 'Empirical data', stopTime: model.experimentDefaults?.stopTime, experimentDefaults: model.experimentDefaults,
                  provenance: record.import || null,
                }),
                record.type === 'data' && React.createElement(DataSeriesFields, {
                  record, onChange: patch => updateRecord(activeTab, record.id, patch),
                }),
              )
            : React.createElement('label', { style: { display: 'flex', alignItems: 'center', gap: t.space.xs, cursor: 'pointer', color: record.contested ? d.warning : d.text, fontSize: t.fontSize.sm } },
                React.createElement('input', { type: 'checkbox', checked: !!record.contested, onChange: e => updateRecord(activeTab, record.id, { contested: e.target.checked }) }),
                record.contested ? React.createElement(React.Fragment, null, React.createElement(IconAlertTriangle, { size: 12 }), ' Contested') : 'Contested?',
              ),
          // Linked to
          React.createElement('div', null,
            React.createElement('div', { style: { fontSize: t.fontSize.xs, fontWeight: t.fontWeight.medium, color: d.textMuted, marginBottom: t.space.xs } }, `Linked to (${links.length})`),
            links.length === 0 && React.createElement('div', { style: { fontSize: t.fontSize.xs, color: d.textMuted, marginBottom: t.space.xs } }, 'Not attached to anything yet.'),
            ...links.map(bl => {
              const item = itemByKey[`${bl.targetType}:${bl.targetId}`];
              return React.createElement('div', {
                key: bl.id,
                style: { display: 'flex', alignItems: 'center', gap: t.space.xs, padding: '4px 8px', background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.sm, marginBottom: '4px' },
              },
                React.createElement('span', { style: { flex: 1, fontSize: t.fontSize.xs, color: d.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                  item ? `${item.label}${bl.element ? `[${String(bl.element).split('|').join(', ')}]` : bl.aggregate ? ` (${bl.aggregate})` : ''}` : `${TARGET_TYPE_LABELS[bl.targetType] || bl.targetType} (deleted)`),
                item && onFocusVariable && React.createElement('button', {
                  onClick: () => onFocusVariable(item.id), title: 'Locate on canvas', 'aria-label': `Locate ${item.label} on canvas`,
                  style: { flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, padding: '2px 4px', display: 'flex' },
                }, React.createElement(IconSearch, { size: 13 })),
                item && hasDefineCard(item.selectType) && React.createElement('button', {
                  onClick: () => goToVariable(item.id), title: 'Edit in Details', 'aria-label': `Edit ${item.label} in Details`,
                  style: { flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, padding: '2px 4px', display: 'flex' },
                }, React.createElement(IconLink, { size: 13 })),
                React.createElement('button', {
                  onClick: () => detachBackingLink(bl.id), title: 'Detach', 'aria-label': 'Detach',
                  style: { flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer', color: d.danger, padding: '2px 4px', fontSize: t.fontSize.xs },
                }, '✕'),
              );
            }),
            React.createElement('select', {
              value: '', 'aria-label': 'Attach to element',
              onChange: e => { if (e.target.value) attachBackingLink(recordType, record.id, e.target.value); },
              style: { ...inStyle, fontSize: t.fontSize.xs, padding: '5px 8px' },
            },
              React.createElement('option', { value: '' }, '+ Attach to element…'),
              ...Object.entries(TARGET_TYPE_LABELS).map(([tt, label]) => {
                const alreadyLinked = new Set(links.filter(bl => bl.targetType === tt).map(bl => `${bl.targetId}::${bl.element || (bl.aggregate ? `@${bl.aggregate}` : '')}`));
                const opts = attachOptions.filter(it => it.targetType === tt && !alreadyLinked.has(`${it.targetId}::${it.element || (it.aggregate ? `@${it.aggregate}` : '')}`));
                if (opts.length === 0) return null;
                return React.createElement('optgroup', { key: tt, label },
                  ...opts.map(it => React.createElement('option', { key: it.key, value: it.key }, it.label)),
                );
              }),
            ),
          ),
          // ADR-045: the discussion about this record. A challenge never sets
          // Contested itself; whoever can edit the model gets a one-click prompt.
          React.createElement(CommentsSection, {
            anchorType: isEvidence ? 'evidence' : 'assumption', anchorId: record.id,
            anchorLabel: record.name || (isEvidence ? record.id : assumptionNameFromText(record.text || record.description, record.id)),
            contestedAction: !isEvidence && !record.contested
              ? { label: 'Mark contested', onClick: () => updateRecord(activeTab, record.id, { contested: true }) }
              : null,
          }),
        );
      }),
    );
  }

  return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', background: d.bg, ...(isMobile ? { minWidth: 0 } : null) } },
    // Only the category row scrolls horizontally on phones.
    React.createElement('div', { ref: categoriesRef, role: 'tablist', 'aria-label': 'Details categories', style: {
      display: 'flex', gap: t.space.sm, padding: `${t.space.sm} ${t.space.md}`, background: d.surfaceAlt,
      borderBottom: `1px solid ${d.border}`, flexShrink: 0, flexWrap: isMobile ? 'nowrap' : 'wrap', justifyContent: isMobile ? 'flex-start' : 'center',
      ...(isMobile ? { overflowX: 'auto', overflowY: 'hidden', maxWidth: '100%', boxSizing: 'border-box', minWidth: 0 } : null),
    } },
      ...TABS.map(tab => React.createElement('button', {
        key: tab.key, role: 'tab', 'aria-selected': activeTab === tab.key,
        onClick: () => { setActiveTab(tab.key); setExpandedIds(new Set()); setRecentIds([]); },
        style: {
          padding: '7px 14px', minHeight: isMobile ? '44px' : '36px', boxSizing: 'border-box',
          ...(isMobile ? { flexShrink: 0 } : null),
          border: `1px solid ${activeTab === tab.key ? d.accent : d.border}`, borderRadius: t.radius.full,
          background: activeTab === tab.key ? d.accent + '14' : 'none', cursor: 'pointer',
          fontSize: t.fontSize.sm, fontWeight: activeTab === tab.key ? t.fontWeight.semibold : t.fontWeight.normal,
          color: activeTab === tab.key ? d.accent : d.textMuted, whiteSpace: 'nowrap',
        },
      }, tab.label)),
    ),

    // Validation banner now lives at the ModelDetail level, visible on
    // every tab (not just Details) — see ModelDetail.jsx.

    // Content (centred) — includes section header, filter, and cards
    React.createElement('div', { ref: scrollRef, style: { flex: 1, overflowY: 'auto', display: 'flex', justifyContent: 'center' } },
      React.createElement('div', { style: { width: '100%', boxSizing: 'border-box', padding: `0 ${t.page.gutter}`, maxWidth: t.page.editor, display: 'flex', flexDirection: 'column' } },
        // Section header — left-aligned title, right-aligned Add button, plain-English explanation below
        React.createElement('div', { style: { padding: t.space.md, borderBottom: `1px solid ${d.border}22` } },
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
            React.createElement('div', null,
              React.createElement('div', { style: { fontSize: '18px', fontWeight: 700, color: d.text } }, activeTabConfig?.label || activeTab),
              React.createElement('div', { style: { fontSize: '12px', color: d.textMuted, marginTop: '2px' } }, isFiltered ? `${items.length} of ${allItems.length} item${allItems.length !== 1 ? 's' : ''}` : `${items.length} item${items.length !== 1 ? 's' : ''}`),
            ),
            activeTab !== 'causalLinks' && React.createElement('button', {
              onClick: () => handleAdd(activeTab),
              style: { padding: '9px 20px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.semibold, fontSize: t.fontSize.sm },
            }, `+ Add ${activeTabConfig?.addLabel || NODE_LABELS[TAB_KIND[activeTab]]?.singular || 'Item'}`),
          ),
          (activeTabConfig?.explanation || NODE_LABELS[TAB_KIND[activeTab]]?.explanation) && !isMobile && React.createElement('p', {
            style: { margin: `${t.space.xs} 0 0`, fontSize: t.fontSize.xs, color: d.textMuted, lineHeight: 1.5, maxWidth: '640px' },
          }, activeTabConfig?.explanation || NODE_LABELS[TAB_KIND[activeTab]].explanation),
        ),
        // Sub-model filter — variable tabs only (sub-models themselves,
        // subscripts, evidence and assumptions don't belong to one), and
        // only once the model has sub-models.
        SUB_MODEL_FILTER_TABS.has(activeTab) && subModels.length > 0 && React.createElement('div', { style: { padding: `${t.space.sm} ${t.space.sm} 0` } },
          React.createElement(SubModelFilterPills, { subModels, selected: activeSubModelFilter, onChange: setSubModelFilter }),
        ),
        // Filter + expand/collapse — gated on the UNFILTERED count (allItems),
        // not items.length (post-filter). Gating on items.length used to mean
        // that narrowing the results down to 0 or 1 match hid this whole row —
        // including the filter <input> itself — with no other way to clear
        // `search` and get back to the full list (regression report).
        activeTab !== 'causalLinks' && (allItems.length > 0 || search || activeSubModelFilter.length > 0) && React.createElement('div', { style: { display: 'flex', gap: 8, alignItems: 'center', padding: t.space.sm, flexWrap: 'wrap' } },
          React.createElement('input', {
            type: 'text', value: search, 'aria-label': `Filter ${activeTabConfig?.label || activeTab}`,
            onChange: e => setSearch(e.target.value),
            placeholder: activeTabConfig?.filterPlaceholder || 'Filter by name…',
            style: { flex: 1, minWidth: 140, background: 'transparent', border: `1px solid ${d.border}`, borderRadius: 4, color: d.text, fontSize: t.fontSize.sm, minHeight: 36, boxSizing: 'border-box', padding: '5px 8px' },
          }),
          search && React.createElement('button', {
            onClick: () => setSearch(''), 'aria-label': 'Clear filter',
            style: { background: 'none', border: 'none', color: d.accent, cursor: 'pointer', minHeight: 36 },
          }, 'Clear'),
          React.createElement('button', {
            onClick: () => setExpandedIds(new Set(items.map(v => v.id))),
            style: { minHeight: 36, padding: '4px 8px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, fontSize: '11px', cursor: 'pointer' },
          }, 'Expand all'),
          React.createElement('button', {
            onClick: () => setExpandedIds(new Set()),
            style: { minHeight: 36, padding: '4px 8px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, fontSize: '11px', cursor: 'pointer' },
          }, 'Collapse all'),
        ),
        activeTab === 'causalLinks' ? React.createElement(CausalLinksTab, {
          model, onChange, selectedId: selectedLinkId, onInspect: setSelectedLinkId,
          onOpenDefine: goToVariable, isMobile,
          renderFormulaEditor: (id, formula) => React.createElement(FormsEditor, {
            model, onChange, focusVariableId: id, focusFormula: formula, onSubscriptElementRenamed,
          }),
        }) : isRecordTab ? renderRecordCards() : renderCards(),
      ),
    ),
    pendingDelete && React.createElement(ConfirmDeleteDialog, {
      items: pendingDelete.items, summary: pendingDelete.summary,
      onClose: () => setPendingDelete(null),
      onConfirm: () => onChange(resolveNodesDelete(model, pendingDelete.ids)),
      onGoTo: goToVariable,
    }),
  );
}
