import React, { useState, useEffect } from 'react';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';
import { IconCircleX, IconAlertTriangle, IconCheck } from './Icon.jsx';
import { formatValidationReport, copyText } from '../../reports/validationReport.js';

// `getItemLink`/`onGoTo` (both optional) let a caller make individual
// messages clickable — getItemLink(message) resolves a message to a
// variable id (or null, if it doesn't name one this caller can navigate
// to), and onGoTo(id) is called when a resolvable message is clicked. Kept
// decoupled from any particular resolver (e.g. errorVariableLink.js's
// findValidationMessageVariable) so this stays a plain, model-agnostic
// display component — RunControls.jsx's compact usage passes neither and
// is unaffected.
//
// `dismissible` (opt-in, default false) adds a ✕ that hides the banner —
// but ONLY while status is 'warning', never 'error': an error means the
// model literally cannot run, so that gate must stay a hard, always-visible
// one (matches the Run/Results zen-mode rule that the validation banner is
// the one thing zen mode never hides). Dismissal is local, content-keyed
// state, not a prop the caller tracks — it resets automatically the moment
// the actual warning list changes (new/fixed warnings), so a stale dismiss
// can never hide a *different* problem than the one the user saw and
// intentionally cleared.
export default function ValidationPanel({ errors = [], warnings = [], compact = false, dismissible = false, getItemLink, onGoTo }) {
  const { C: d } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [copied, setCopied] = useState(false);

  const hasErrors   = errors.length   > 0;
  const hasWarnings = warnings.length > 0;
  const status = hasErrors ? 'error' : hasWarnings ? 'warning' : 'ok';

  useEffect(() => { setCopied(false); }, [JSON.stringify(errors), JSON.stringify(warnings)]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setDismissed(false); }, [JSON.stringify(warnings)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (dismissible && status === 'warning' && dismissed) return null;

  const bg     = { error: t.alpha(d.danger, 0.14), warning: t.alpha(d.warning, 0.14), ok: t.alpha(d.success, 0.14) }[status];
  const border = { error: d.danger,  warning: d.warning, ok: d.success  }[status];
  // Themeable stroke icons, not the ⛔/⚠/✓ glyphs this used to hold — ⛔ in
  // particular defaults to color-emoji presentation and rendered
  // differently per OS/browser; a consistent icon set matters most exactly
  // here, on the one banner that's a hard gate ("model cannot run").
  const Icon   = { error: IconCircleX, warning: IconAlertTriangle, ok: IconCheck }[status];
  const text   = {
    error:   `${errors.length} error${errors.length !== 1 ? 's' : ''} — model cannot run`,
    warning: `${warnings.length} warning${warnings.length !== 1 ? 's' : ''} — review before running`,
    ok: 'Model valid',
  }[status];

  // Both toggles below use role="button" + tabIndex + onKeyDown (rather
  // than a real <button>) because their content is more than plain text —
  // the compact pill is inline in a status strip, and the full header
  // mixes a rotating disclosure arrow with icon+text; a real <button>
  // would need the same styling reset "unstyled button" trick used
  // elsewhere in this codebase, whereas this is a smaller diff for what
  // was previously mouse-only. This is the ONLY way to reach the detail
  // behind a "model cannot run" error, so it needs to be keyboard-reachable.
  function toggleKeyDown(e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(x => !x); }
  }

  if (compact) {
    return React.createElement('span', {
      onClick: () => setExpanded(!expanded),
      onKeyDown: toggleKeyDown,
      role: 'button', tabIndex: 0, 'aria-expanded': expanded,
      style: {
        display: 'inline-flex', alignItems: 'center', gap: '4px',
        padding: '2px 8px', borderRadius: t.radius.full, cursor: 'pointer',
        background: bg, border: `1px solid ${border}44`,
        fontSize: t.fontSize.xs, fontWeight: t.fontWeight.medium, color: border,
      },
    }, React.createElement(Icon, { size: 12 }), status === 'ok' ? 'Model valid' : status === 'error' ? 'Errors' : 'Warnings');
  }

  const items = hasErrors ? errors : warnings;
  const itemColor = hasErrors ? d.danger : d.warning;

  return React.createElement('div', {
    style: { borderRadius: t.radius.md, border: `1px solid ${border}44`, background: bg, marginBottom: t.space.sm },
  },
    React.createElement('div', {
      onClick: () => setExpanded(!expanded),
      onKeyDown: toggleKeyDown,
      role: 'button', tabIndex: 0, 'aria-expanded': expanded,
      style: {
        padding: '8px 14px', fontWeight: t.fontWeight.medium, fontSize: t.fontSize.sm, color: border,
        display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', userSelect: 'none',
      },
    },
      React.createElement('span', { style: { display: 'inline-block', transition: 'transform 0.15s', transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)' } }, '▸'),
      React.createElement(Icon, { size: 14 }),
      React.createElement('span', { style: { flex: 1 } }, text),
      // Copy the full report (errors + warnings + a fix request) so it can be
      // pasted back to the LLM that generated the model.
      status !== 'ok' && React.createElement('button', {
        onClick: async (e) => { e.stopPropagation(); setCopied(await copyText(formatValidationReport(errors, warnings))); },
        'aria-label': 'Copy validation errors', title: 'Copy errors and warnings to paste into an AI assistant',
        style: {
          background: 'none', border: `1px solid ${border}66`, borderRadius: t.radius.sm || 4, padding: '1px 8px', margin: 0, cursor: 'pointer',
          color: border, fontSize: t.fontSize.xs, lineHeight: 1.5, flexShrink: 0,
        },
      }, copied ? 'Copied ✓' : 'Copy'),
      dismissible && status === 'warning' && React.createElement('button', {
        onClick: (e) => { e.stopPropagation(); setDismissed(true); },
        'aria-label': 'Dismiss warnings', title: 'Dismiss until the warnings change',
        style: {
          background: 'none', border: 'none', padding: '2px 4px', margin: 0, cursor: 'pointer',
          color: border, fontSize: t.fontSize.sm, lineHeight: 1, flexShrink: 0,
        },
      }, '✕'),
    ),
    expanded && React.createElement('ul', { style: { margin: '0 0 8px', paddingLeft: '24px', fontSize: t.fontSize.sm, color: itemColor } },
      ...items.map((item, i) => {
        const linkId = getItemLink ? getItemLink(item) : null;
        return React.createElement('li', { key: i },
          linkId && onGoTo
            ? React.createElement('button', {
                onClick: () => onGoTo(linkId),
                style: { background: 'none', border: 'none', padding: 0, color: itemColor, textDecoration: 'underline', cursor: 'pointer', font: 'inherit', textAlign: 'left' },
              }, item)
            : item,
        );
      }),
    ),
  );
}
