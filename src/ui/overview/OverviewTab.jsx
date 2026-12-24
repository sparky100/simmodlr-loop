import { useState } from 'react';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import Markdown from '../shared/Markdown.jsx';
import { hintSeen, markSeen } from '../shared/DismissibleHint.jsx';
import { NODE_LABELS } from '../../shared/nodeLabels.js';
import AssessPanel from '../execute/AssessPanel.jsx';
import DiscussionCard from './DiscussionCard.jsx';
import { useComments } from '../shared/CommentsContext.jsx';

// R12: a freshly created, still-empty model has no guided entry point —
// HelpAssistant is reactive-only (the user has to know to open it), and
// nothing else on this landing view (Overview, the default tab for a new
// model) points a first-time user at what to do next. Gated on the model
// actually being empty, not just "have I seen this before" — so it stays
// out of the way for anyone who deletes back down to empty on an
// established model, not only genuinely new ones... except that's exactly
// what "empty" means here, so the two cases are indistinguishable and
// both legitimately want the same nudge.
function isEmptyModel(model) {
  return (model?.stocks?.length || 0) === 0 && (model?.flows?.length || 0) === 0 && (model?.auxiliaries?.length || 0) === 0;
}

function StartChecklist({ d }) {
  const [dismissed, setDismissed] = useState(() => hintSeen('startChecklist'));
  if (dismissed) return null;

  const steps = [
    'Interview: answer a few questions to work out the problem first',
    'Design → Describe: say what you want in plain words and let AI draft it',
    `Design → Draw: add ${NODE_LABELS.stock.article} ${NODE_LABELS.stock.singular.toLowerCase()}, then connect ${NODE_LABELS.flow.article} ${NODE_LABELS.flow.singular.toLowerCase()} to fill or drain it`,
  ];

  return (
    <div style={{ border: `1px solid ${t.alpha(d.accent, 0.3)}`, background: t.alpha(d.accent, 0.08), borderRadius: t.radius.md, padding: t.page.gutter }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: t.space.sm, marginBottom: t.space.sm }}>
        <div style={{ fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, color: d.text }}>New model — three ways to start</div>
        <button
          onClick={() => { markSeen('startChecklist'); setDismissed(true); }}
          title="Got it, don't show this again" aria-label="Dismiss checklist"
          style={{ flexShrink: 0, background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, padding: '2px', display: 'flex', borderRadius: t.radius.sm }}
        >✕</button>
      </div>
      <ul style={{ margin: 0, paddingLeft: '20px', fontSize: t.fontSize.sm, color: d.textMuted, lineHeight: 1.8 }}>
        {steps.map((s, i) => <li key={i}>{s}</li>)}
      </ul>
      <div style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginTop: t.space.xs }}>Then use the Run tab to see it change over time. Stuck? The Help button in the top bar can walk you through it.</div>
    </div>
  );
}

// The heading is drawn only when comments are available, so a model without
// them looks exactly as it did.
function DiscussionSection({ labelStyle }) {
  const c = useComments();
  if (!c) return null;
  return (
    <div>
      <h2 style={{ ...labelStyle, marginTop: 0 }}>Discussion</h2>
      <DiscussionCard />
    </div>
  );
}

export default function OverviewTab({ model, onChange, onNavigateToTab, validation, result, resultContext, stepRun, onStepRun, onReviewHealth }) {
  const { C: d } = useTheme();
  const readOnly = !!model?.is_locked;
  const [notesEditing, setNotesEditing] = useState(false);

  function updateField(field, value) {
    if (readOnly || !model) return;
    onChange({ ...model, [field]: value });
  }

  const inputStyle = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px 12px',
    background: d.inputBg,
    border: `1px solid ${d.inputBorder}`,
    borderRadius: t.radius.md,
    fontFamily: t.fontFamily,
    fontSize: t.fontSize.base,
    color: d.text,
      };

  const labelStyle = {
    display: 'block',
    fontSize: t.fontSize.xs,
    fontWeight: t.fontWeight.bold,
    marginBottom: t.space.sm,
    color: d.textMuted,
    textTransform: 'uppercase',
    letterSpacing: '0.08em',
  };

  return (
    <div style={{ flex: 1, minWidth: 0, overflowY: 'auto', overflowWrap: 'anywhere', padding: `${t.space.xl} ${t.space.lg}` }}>
      <div style={{ maxWidth: t.page.prose, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: t.space.lg }}>

        {!readOnly && isEmptyModel(model) && <StartChecklist d={d} />}

        <div>
          <label htmlFor="overview-model-name" style={labelStyle}>Name</label>
          {readOnly ? (
            <div style={{ fontSize: t.fontSize.xxl, fontWeight: t.fontWeight.bold, color: d.text }}>{model.name || 'Untitled model'}</div>
          ) : (
            <input
              id="overview-model-name"
              type="text"
              value={model.name || ''}
              placeholder="Model name"
              onChange={e => updateField('name', e.target.value)}
              style={{ ...inputStyle, fontSize: t.fontSize.lg, fontWeight: t.fontWeight.bold }}
            />
          )}
        </div>

        <div>
          <label style={labelStyle}>Description</label>
          {readOnly ? (
            <div style={{ fontSize: t.fontSize.base, color: d.text, lineHeight: t.lineHeight.loose, whiteSpace: 'pre-wrap' }}>{model.description || 'No description.'}</div>
          ) : (
            <textarea
              value={model.description || ''}
              placeholder="Describe what this model represents — context, scope, key assumptions…"
              rows={6}
              onChange={e => updateField('description', e.target.value)}
              style={{ ...inputStyle, resize: 'vertical', lineHeight: t.lineHeight.loose }}
            />
          )}
        </div>

        {!isEmptyModel(model) && <div>
          <h2 style={{ ...labelStyle, marginTop: 0 }}>Model Assessment</h2>
          <div data-testid="assessment-card" aria-label="Model Assessment">
            <AssessPanel model={model} result={result} stepRun={stepRun} onStepRun={onStepRun} />
          </div>
        </div>}

        <DiscussionSection labelStyle={labelStyle} />

        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: t.space.sm }}>
            <label style={labelStyle}>Notes</label>
            {!readOnly && (
              <button
                onClick={() => setNotesEditing(v => !v)}
                style={{ background: 'none', border: 'none', color: d.accent, cursor: 'pointer', fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold }}
              >
                {notesEditing ? 'Preview' : 'Edit'}
              </button>
            )}
          </div>
          {readOnly || !notesEditing ? (
            <div
              onClick={() => !readOnly && setNotesEditing(true)}
              style={{ cursor: readOnly ? 'default' : 'text' }}
            >
              {model?.notes ? (
                <Markdown text={model.notes} d={d} style={{ fontSize: t.fontSize.base, lineHeight: t.lineHeight.loose }} />
              ) : (
                <div style={{ color: d.textMuted, fontSize: t.fontSize.sm }}>{readOnly ? 'No notes yet.' : 'No notes yet. Click to add some.'}</div>
              )}
            </div>
          ) : (
            <textarea
              value={model.notes || ''}
              placeholder="Internal notes — assumptions, caveats, context for collaborators. Markdown supported."
              rows={8}
              autoFocus
              onChange={e => updateField('notes', e.target.value)}
              style={{ ...inputStyle, resize: 'vertical', lineHeight: t.lineHeight.loose }}
            />
          )}
          {!readOnly && (
            <div style={{ marginTop: t.space.xs, fontSize: t.fontSize.xs, color: d.textMuted }}>
              Markdown is supported: # headers, **bold**, *italic*, `code`, lists, tables.
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
