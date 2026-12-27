// ui/shared/SettingsPanel.jsx — dedicated Settings screen, opened from its
// own gear icon in the header (see TopBarActions.jsx), never from inside
// HeaderAccountMenu. Per the header-account-menu spec: "Theme switching...
// lives behind a separate gear/settings icon, opening a dedicated Settings
// screen or panel. [The account] menu is navigation-only, not app-state."
//
// Previously the theme radio picker lived two places: folded into the
// flattened mobile "⋯" overflow list alongside Feedback/About/Help/Admin,
// and in a small anchored dropdown off the desktop gear icon. This replaces
// both with one modal, shared across every viewport width, mirroring
// AboutModal.jsx's dialog pattern (same overlay/dialog/close-button
// structure) rather than introducing a new modal style.
import React, { useEffect, useRef } from 'react';
import t from './tokens.js';
import { useTheme, THEME_OPTIONS } from './ThemeContext.jsx';
import AiKeyPanel from './AiKeyPanel.jsx';

const headingId = 'settings-panel-heading';

export default function SettingsPanel({ isOpen, onClose }) {
  const { C: d, themeId, setTheme } = useTheme();
  const dialogRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    function onKey(e) { if (e.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    const raf = requestAnimationFrame(() => dialogRef.current?.querySelector('button')?.focus());
    return () => { window.removeEventListener('keydown', onKey); cancelAnimationFrame(raf); };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return React.createElement('div', {
    role: 'presentation',
    onClick: e => { if (e.target === e.currentTarget) onClose(); },
    style: { position: 'fixed', inset: 0, background: d.overlay, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: t.zIndex.modal, padding: t.space.lg, boxSizing: 'border-box' },
  },
    React.createElement('div', {
      ref: dialogRef, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': headingId,
      style: { background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.lg, width: 'min(420px, 100%)', boxShadow: t.shadow.xl, overflow: 'hidden' },
    },
      React.createElement('div', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: `${t.space.md} ${t.space.lg}`, borderBottom: `1px solid ${d.border}` },
      },
        React.createElement('div', { id: headingId, style: { fontSize: t.fontSize.lg, fontWeight: t.fontWeight.bold, color: d.text } }, 'Settings'),
        React.createElement('button', {
          'aria-label': 'Close settings', onClick: onClose,
          style: { background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '16px', lineHeight: 1, padding: '4px', borderRadius: t.radius.sm },
        }, '✕'),
      ),
      React.createElement('div', { style: { padding: t.space.lg, display: 'flex', flexDirection: 'column', gap: t.space.sm } },
        React.createElement('div', {
          style: { fontSize: t.fontSize.xs, fontWeight: t.fontWeight.semibold, color: d.textMuted, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: t.space.xs },
        }, 'Theme'),
        ...THEME_OPTIONS.map(opt =>
          React.createElement('button', {
            key: opt.id,
            onClick: () => setTheme(opt.id),
            style: {
              display: 'flex', alignItems: 'center', gap: t.space.sm, width: '100%', textAlign: 'left', boxSizing: 'border-box',
              padding: t.space.sm, border: `1px solid ${themeId === opt.id ? d.accent : d.border}`, borderRadius: t.radius.md, cursor: 'pointer',
              background: themeId === opt.id ? d.surfaceHover : 'none',
              color: themeId === opt.id ? d.accent : d.text,
              fontSize: t.fontSize.sm, fontWeight: themeId === opt.id ? t.fontWeight.semibold : t.fontWeight.normal,
            },
          },
            React.createElement('span', {
              style: {
                width: '10px', height: '10px', borderRadius: t.radius.full, flexShrink: 0,
                border: `1px solid ${d.borderLight}`, background: themeId === opt.id ? d.accent : 'none',
              },
            }),
            opt.label,
          ),
        ),
        React.createElement(AiKeyPanel),
      ),
    ),
  );
}
