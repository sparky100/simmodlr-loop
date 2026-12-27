import React, { useState, useEffect } from 'react';
import { getModelVersions, createModelVersion, renameModelVersion, deleteModelVersion, getModelVersion } from '../../db/models.js';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';

// Persisted model version history — distinct from the session-only undo/redo
// (useModelHistory.js) and from run snapshots (sd_runs, a by-product of
// running). See docs/decisions/ADR-006-model-version-history.md.
export function relativeTime(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const h = Math.floor(diff / 3600000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  return new Date(dateStr).toLocaleDateString();
}

// The model as a checkpoint stores it (same shape as "Save Version").
export function checkpointJson(model) {
  const { id, name, description, ...model_json } = model;
  return { ...model_json, name, description };
}

export default function VersionHistoryPanel({ modelId, userId, model, onRestore }) {
  const { C: d } = useTheme();
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saveLabel, setSaveLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [restoreConfirmId, setRestoreConfirmId] = useState(null);
  const [restoreError, setRestoreError] = useState('');
  const [actionError, setActionError] = useState('');

  function reload() {
    setLoading(true);
    getModelVersions(modelId).then(({ data }) => { setVersions(data || []); setLoading(false); });
  }
  useEffect(reload, [modelId]);

  async function handleSave() {
    setSaving(true);
    const label = saveLabel.trim() || `Version — ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`;
    setActionError('');
    const { error } = (await createModelVersion(modelId, userId, label, checkpointJson(model))) || {};
    setSaving(false);
    if (error) {
      // Keep the label they typed so they can try again.
      setActionError(`Could not save the version, so it is not in the list: ${error.message || 'the change was refused'}.`);
      return;
    }
    setSaveLabel('');
    reload();
  }

  async function handleRename(id, label) {
    setActionError('');
    const { error } = (await renameModelVersion(id, label)) || {};
    if (error) {
      setActionError(`Could not rename the version: ${error.message || 'the change was refused'}.`);
      reload(); // the name box shows what is really saved
      return;
    }
    setVersions(vs => vs.map(v => v.id === id ? { ...v, label } : v));
  }

  async function handleDelete(id) {
    setActionError('');
    const { error } = (await deleteModelVersion(id)) || {};
    if (error) {
      setActionError(`Could not delete the version: ${error.message || 'the change was refused'}.`);
      return;
    }
    setVersions(vs => vs.filter(v => v.id !== id));
  }

  // Restore is applied through the normal edit path, so autosave will write it
  // over the current model. Checkpoint the current model first, and stop if
  // that fails, so nothing is lost.
  async function handleRestore(id) {
    setRestoreError('');
    const { data } = await getModelVersion(id);
    if (!data) { setRestoreConfirmId(null); return; }
    const target = versions.find(v => v.id === id);
    const stamp = new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    const { error } = await createModelVersion(modelId, userId, `Before restoring "${target?.label || 'version'}" — ${stamp}`, checkpointJson(model));
    if (error) {
      setRestoreError('Could not save a checkpoint of the current model, so nothing was restored. Try again.');
      setRestoreConfirmId(null);
      return;
    }
    onRestore(data.model_json);
    setRestoreConfirmId(null);
    reload();
  }

  return React.createElement('div', { style: { padding: t.space.lg, maxWidth: '640px' } },
    React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: t.space.sm, marginBottom: t.space.xl } },
      React.createElement('input', {
        type: 'text', value: saveLabel, onChange: e => setSaveLabel(e.target.value),
        placeholder: 'Version label (optional)',
        style: { flex: 1, minWidth: '160px', boxSizing: 'border-box', padding: '9px 12px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, background: d.inputBg, color: d.text },
      }),
      React.createElement('button', {
        onClick: handleSave, disabled: saving,
        style: { padding: '8px 18px', minHeight: '38px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, whiteSpace: 'nowrap' },
      }, saving ? 'Saving…' : 'Save Version'),
    ),

    actionError && React.createElement('p', { role: 'alert', style: { fontSize: t.fontSize.xs, color: d.danger, margin: `0 0 ${t.space.md}` } }, actionError),

    loading
      ? React.createElement('p', { style: { color: d.textMuted, fontSize: t.fontSize.sm } }, 'Loading versions…')
      : versions.length === 0
        ? React.createElement('p', { style: { color: d.textMuted, fontSize: t.fontSize.sm } }, 'No saved versions yet. Save a checkpoint you can come back to.')
        : React.createElement('div', null,
          ...versions.map(v => React.createElement('div', {
            key: v.id,
            style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm, padding: '10px 0', borderBottom: `1px solid ${d.border}` },
          },
            React.createElement('input', {
              type: 'text', defaultValue: v.label, onBlur: e => e.target.value !== v.label && handleRename(v.id, e.target.value),
              style: { flex: 1, minWidth: '120px', boxSizing: 'border-box', padding: '7px 8px', border: '1px solid transparent', borderRadius: t.radius.sm, fontSize: t.fontSize.sm, background: 'none', color: d.text },
              onFocus: e => { e.target.style.border = `1px solid ${d.border}`; },
            }),
            React.createElement('span', { style: { fontSize: t.fontSize.xs, color: d.textMuted, flexShrink: 0 } }, relativeTime(v.created_at)),
            restoreConfirmId === v.id
              ? React.createElement('span', { style: { display: 'flex', gap: '4px', flexShrink: 0 } },
                React.createElement('button', {
                  onClick: () => handleRestore(v.id),
                  style: { padding: '6px 10px', minHeight: '32px', background: d.danger, color: '#fff', border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.xs },
                }, 'Confirm'),
                React.createElement('button', {
                  onClick: () => setRestoreConfirmId(null),
                  style: { padding: '6px 10px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', fontSize: t.fontSize.xs, color: d.text },
                }, 'Cancel'),
              )
              : React.createElement('button', {
                onClick: () => setRestoreConfirmId(v.id),
                style: { padding: '6px 10px', minHeight: '32px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', fontSize: t.fontSize.xs, flexShrink: 0, color: d.text },
              }, 'Restore'),
            React.createElement('button', {
              onClick: () => handleDelete(v.id),
              style: { background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '15px', minWidth: '32px', minHeight: '32px', flexShrink: 0 },
            }, '×'),
          )),
        ),
    restoreConfirmId && React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.warning, marginTop: t.space.sm } },
      'Restoring replaces the working model with this version and autosave will save it. Your current model is saved as a new version first, so you can come back to it.'),
    restoreError && React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.danger, marginTop: t.space.sm } }, restoreError),
  );
}
