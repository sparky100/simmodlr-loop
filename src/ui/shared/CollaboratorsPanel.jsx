import React, { useState, useEffect } from 'react';
import { getCollaborators, inviteCollaborator, updateCollaboratorRole, removeCollaborator, updateModelField } from '../../db/models.js';
import PublishedSimulatorSection from './PublishedSimulatorSection.jsx';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';

// Access & Sharing panel: public/private visibility, collaborator invites
// (viewer/editor), and model export. Renders as a modal by default (pass
// onClose); pass inline:true to render as plain content instead — used by
// ModelDetail's "Access & Sharing" tab.
export default function CollaboratorsPanel({ modelId, userId, onClose, inline = false, model, onChange, onExportXmile, onExportJson, rowVersion, onVersionChange, isOwner = true }) {
  const { C: d } = useTheme();
  const [collaborators, setCollaborators] = useState([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('viewer');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState(null);
  const [savingVisibility, setSavingVisibility] = useState(false);

  const showManagement = !!model && !!onChange;

  function reload() {
    setLoading(true);
    getCollaborators(modelId).then(({ data }) => { setCollaborators(data || []); setLoading(false); });
  }
  useEffect(reload, [modelId]);

  async function handleInvite(e) {
    e.preventDefault();
    if (!email.trim()) return;
    setInviting(true);
    setError(null);
    const { error: err } = await inviteCollaborator(modelId, userId, email.trim().toLowerCase(), role);
    setInviting(false);
    if (err) { setError(err.message || 'Failed to invite. They may already be a collaborator.'); return; }
    setEmail('');
    reload();
  }

  async function handleRoleChange(id, newRole) {
    setError(null);
    const { error: err } = (await updateCollaboratorRole(id, newRole)) || {};
    if (err) {
      // The dropdown is controlled by `c.role`, so leaving the list alone puts it back.
      setError(`Could not change that person's role: ${err.message || 'the change was refused'}.`);
      return;
    }
    setCollaborators(cs => cs.map(c => c.id === id ? { ...c, role: newRole } : c));
  }

  async function handleRemove(id) {
    setError(null);
    const { error: err } = (await removeCollaborator(id)) || {};
    if (err) {
      // They keep their access, so they stay listed.
      setError(`Could not remove that person, so they still have access: ${err.message || 'the change was refused'}.`);
      return;
    }
    setCollaborators(cs => cs.filter(c => c.id !== id));
  }

  async function handleVisibilityChange(isPublic) {
    if (!model || !onChange || model.is_locked) return;
    setSavingVisibility(true);
    const updated = { ...model, is_public: isPublic };
    onChange(updated);
    // A narrow, single-field, absolute-value patch (ADR-023) — safe to
    // retry once silently against the fresh row rather than a conflict
    // dialog; see updateModelField's doc comment in db/models.js.
    const { data, error: err } = await updateModelField(modelId, { is_public: isPublic }, rowVersion);
    setSavingVisibility(false);
    if (err) {
      // Revert local state on save failure.
      onChange(model);
      setError(err.message || 'Failed to update visibility.');
      return;
    }
    onVersionChange?.(data.row_version);
  }

  const inputStyle = { flex: 1, minWidth: '160px', boxSizing: 'border-box', padding: '9px 12px', background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, color: d.text };

  const sectionTitle = (label) => React.createElement('h3', {
    style: { margin: '0 0 12px', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.bold, letterSpacing: '0.08em', textTransform: 'uppercase', color: d.accent }
  }, label);

  const sectionBox = (children) => React.createElement('div', {
    style: { background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.md, padding: t.space.lg, marginBottom: t.space.lg }
  }, children);

  const toggleBtn = (label, active, onClick, disabled = false) => React.createElement('button', {
    type: 'button',
    onClick,
    disabled,
    style: {
      padding: '8px 16px', minHeight: '38px', borderRadius: t.radius.md, border: `1px solid ${active ? d.accent : d.border}`,
      background: active ? d.accent + '22' : 'none', color: active ? d.accent : d.textMuted,
      cursor: disabled ? 'default' : 'pointer', fontWeight: active ? t.fontWeight.bold : t.fontWeight.normal, fontSize: t.fontSize.sm,
      opacity: disabled ? 0.6 : 1,
    }
  }, label);

  const shareSection = React.createElement(React.Fragment, { key: 'share' },
    sectionTitle('Share model'),
    sectionBox(React.createElement(React.Fragment, null,
      showManagement && React.createElement(React.Fragment, null,
        React.createElement('div', { style: { marginBottom: t.space.md } },
          React.createElement('div', { style: { fontSize: t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.text, marginBottom: t.space.sm } }, 'Visibility'),
          React.createElement('div', { style: { display: 'flex', gap: t.space.sm, flexWrap: 'wrap' } },
            toggleBtn('Private', !model.is_public, () => handleVisibilityChange(false), savingVisibility),
            toggleBtn('Public', !!model.is_public, () => handleVisibilityChange(true), savingVisibility),
          ),
          React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.textMuted, marginTop: t.space.sm, marginBottom: 0 } },
            model.is_public
              ? 'Anyone with the link can view this model.'
              : 'Only you and invited collaborators can access this model.'
          ),
        ),
        React.createElement('div', { style: { height: '1px', background: d.border, margin: `${t.space.md} 0` } }),
      ),
      React.createElement('p', { style: { margin: '0 0 16px', fontSize: t.fontSize.sm, color: d.textMuted } },
        'Viewers can see the model and its results. Editors can also run, save, and create scenarios/versions.'),

      // flexWrap so the email field drops to its own line rather than being
      // crushed alongside the role select and button on a narrow modal.
      React.createElement('form', { onSubmit: handleInvite, style: { display: 'flex', flexWrap: 'wrap', gap: t.space.sm, marginBottom: t.space.md } },
        React.createElement('input', {
          type: 'email', value: email, onChange: e => setEmail(e.target.value),
          placeholder: 'colleague@example.com', required: true, autoFocus: !inline, style: inputStyle,
        }),
        React.createElement('select', {
          value: role, onChange: e => setRole(e.target.value),
          style: { padding: '9px 10px', minHeight: '38px', background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.md, fontSize: t.fontSize.sm, color: d.text },
        },
          React.createElement('option', { value: 'viewer' }, 'Viewer'),
          React.createElement('option', { value: 'editor' }, 'Editor'),
        ),
        React.createElement('button', {
          type: 'submit', disabled: inviting || !email.trim(),
          style: { padding: '8px 16px', minHeight: '38px', background: d.accent, color: d.accentText, border: 'none', borderRadius: t.radius.md, cursor: 'pointer', fontWeight: t.fontWeight.bold, fontSize: t.fontSize.sm, whiteSpace: 'nowrap' },
        }, inviting ? 'Inviting…' : 'Invite'),
      ),

      error && React.createElement('p', { role: 'alert', style: { color: d.danger, fontSize: t.fontSize.xs, marginBottom: t.space.md } }, error),

      loading
        ? React.createElement('p', { style: { color: d.textMuted, fontSize: t.fontSize.sm } }, 'Loading…')
        : collaborators.length === 0
          ? React.createElement('p', { style: { color: d.textMuted, fontSize: t.fontSize.sm, margin: 0 } }, 'Not shared with anyone yet.')
          : React.createElement('div', null,
            ...collaborators.map(c => React.createElement('div', {
              key: c.id, style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm, padding: '8px 0', borderBottom: `1px solid ${d.border}` },
            },
              React.createElement('span', { style: { flex: 1, minWidth: '120px', fontSize: t.fontSize.sm, color: d.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.invited_email),
              React.createElement('select', {
                value: c.role, onChange: e => handleRoleChange(c.id, e.target.value),
                style: { padding: '6px 8px', minHeight: '32px', background: d.inputBg, border: `1px solid ${d.inputBorder}`, borderRadius: t.radius.sm, fontSize: t.fontSize.xs, color: d.text },
              },
                React.createElement('option', { value: 'viewer' }, 'Viewer'),
                React.createElement('option', { value: 'editor' }, 'Editor'),
              ),
              React.createElement('button', {
                onClick: () => handleRemove(c.id), 'aria-label': `Remove ${c.invited_email}`,
                style: { background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '15px', minWidth: '32px', minHeight: '32px' },
              }, '×'),
            )),
          ),
    )),
  );

  const exportSection = showManagement && (onExportXmile || onExportJson) && React.createElement(React.Fragment, { key: 'export' },
    sectionTitle('Export & publish'),
    sectionBox(React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: t.space.md } },
      onExportJson && React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: t.space.md, flexWrap: 'wrap' } },
        React.createElement('button', {
          onClick: onExportJson,
          style: { padding: '8px 16px', minHeight: '38px', background: 'none', color: d.textMuted, border: `1px solid ${d.border}`, borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium },
        }, 'Export JSON'),
        React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.textMuted, margin: 0 } }, 'Download this model as a JSON file that can be re-imported from the library.'),
      ),
      onExportXmile && React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: t.space.md, flexWrap: 'wrap' } },
        React.createElement('button', {
          onClick: onExportXmile,
          style: { padding: '8px 16px', minHeight: '38px', background: 'none', color: d.textMuted, border: `1px solid ${d.border}`, borderRadius: t.radius.md, cursor: 'pointer', fontSize: t.fontSize.sm, fontWeight: t.fontWeight.medium },
        }, 'Export XMILE'),
        React.createElement('p', { style: { fontSize: t.fontSize.xs, color: d.textMuted, margin: 0 } }, 'Download this model as a standard XMILE file.'),
      ),
    )),
  );

  // The published simulator — its own section, because it is a different
  // act from the other two: the other two hand you a FILE, this one
  // publishes the model to a URL anyone can open.
  const simulatorSection = showManagement && React.createElement(React.Fragment, { key: 'simulator' },
    sectionTitle('Published simulator'),
    sectionBox(React.createElement(PublishedSimulatorSection, { modelId, model, isOwner })),
  );

  const content = React.createElement(React.Fragment, null,
    !inline && React.createElement('h2', { id: 'share-title', style: { margin: '0 0 16px', color: d.text } }, 'Share model'),
    shareSection,
    simulatorSection,
    exportSection,

    !inline && React.createElement('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: t.space.lg } },
      React.createElement('button', {
        onClick: onClose,
        style: { padding: '8px 16px', border: `1px solid ${d.border}`, borderRadius: t.radius.md, background: 'none', cursor: 'pointer', color: d.textMuted, fontSize: t.fontSize.sm },
      }, 'Close'),
    ),
  );

  if (inline) return React.createElement('div', { style: { padding: t.space.lg } }, content);

  return React.createElement('div', {
    role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'share-title',
    style: { position: 'fixed', inset: 0, background: d.overlay, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: t.space.md, boxSizing: 'border-box' },
    onClick: e => { if (e.target === e.currentTarget) onClose(); },
  },
    React.createElement('div', {
      style: { background: d.surface, borderRadius: t.radius.lg, padding: 'clamp(16px, 5vw, 32px)', width: '500px', maxWidth: '100%', boxSizing: 'border-box', boxShadow: t.shadow.xl, border: `1px solid ${d.border}` },
    }, content),
  );
}
