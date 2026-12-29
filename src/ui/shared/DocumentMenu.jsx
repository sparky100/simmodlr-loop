import { useState } from 'react';
import { createPortal } from 'react-dom';
import { downloadBlob, openPrintableHtml, openAndPrintHtml } from '../../reports/reportDownload.js';
import { downloadText } from './downloadText.js';
import { usePopover } from './usePopover.js';
import t from './tokens.js';
import { useTheme } from './ThemeContext.jsx';
import { IconFile } from './Icon.jsx';

// One button for one document, with a menu of the ways to get it.
//
// The model documentation used to have a "Documentation" button that went
// straight to the browser's print dialog, and a separate ".md" button
// beside it. Most of the time the reader just wants to look at it, so the
// print dialog was in the way. Now it is one document, and the reader
// picks: read it as a web page, save it as a PDF (the browser's print
// dialog, which is still the app's PDF engine), or download it as
// Markdown or HTML.
//
// buildHtml / buildMarkdown may return a promise. buildMarkdown is
// optional: a document without a Markdown form simply does not offer it.

export default function DocumentMenu({
  label, title, documentTitle, fileStem, buildHtml, buildMarkdown, disabled = false, compact = false,
  options = null, onOpen = null,
}) {
  const { C: d } = useTheme();
  const { open, setOpen, triggerRef, popoverRef, pos } = usePopover();
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState(null);
  const [isError, setIsError] = useState(false);

  async function run(action) {
    setOpen(false);
    setMessage(null);
    setIsError(false);
    setWorking(true);
    try {
      await action();
    } catch (err) {
      setIsError(true);
      setMessage(err?.message || 'The document could not be built.');
    } finally {
      setWorking(false);
    }
  }

  // A popup blocker can stop the new window. The document is still
  // produced, so hand it over as a file the reader can open themselves.
  function fallBackToFile(html, what) {
    downloadBlob(new Blob([html], { type: 'text/html' }), `${fileStem}.html`);
    setMessage(`Your browser blocked the new window, so the document was downloaded instead — open it to ${what}.`);
  }

  const items = [
    {
      key: 'view', label: 'Open as web page',
      action: async () => {
        const html = await buildHtml();
        if (!openPrintableHtml(html, documentTitle)) fallBackToFile(html, 'read it');
      },
    },
    {
      key: 'pdf', label: 'Save as PDF…',
      action: async () => {
        const html = await buildHtml();
        if (!openAndPrintHtml(html, documentTitle)) fallBackToFile(html, 'print it to PDF');
      },
    },
    buildMarkdown && {
      key: 'md', label: 'Download Markdown (.md)',
      action: async () => {
        downloadText(await buildMarkdown(), `${fileStem}.md`, 'text/markdown');
      },
    },
    {
      key: 'html', label: 'Download web page (.html)',
      action: async () => {
        const html = await buildHtml();
        downloadBlob(new Blob([html], { type: 'text/html' }), `${fileStem}.html`);
      },
    },
  ].filter(Boolean);

  const buttonStyle = {
    display: 'flex', alignItems: 'center', gap: '6px', padding: '0 12px', minHeight: '36px', flexShrink: 0,
    background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.md,
    color: d.text, cursor: disabled || working ? 'default' : 'pointer', boxShadow: t.shadow.sm, fontSize: t.fontSize.xs,
    fontWeight: t.fontWeight.semibold, whiteSpace: 'nowrap', opacity: disabled || working ? 0.6 : 1,
    ...(compact ? { width: 44, minHeight: 44, padding: 0, justifyContent: 'center', gap: 0 } : null),
  };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', minWidth: 0 }}>
      <button
        ref={triggerRef}
        onClick={() => { if (!open && onOpen) onOpen(); setOpen(o => !o); }}
        disabled={disabled || working}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={compact ? working ? `Preparing ${label}` : label : undefined}
        title={title}
        style={buttonStyle}
      >
        <IconFile size={compact ? 18 : 13} />
        {!compact && <><span>{working ? 'Preparing…' : label}</span><span aria-hidden="true">▾</span></>}
      </button>
      {open && createPortal(
        <div
          ref={popoverRef}
          role="menu"
          style={{
            position: 'fixed', top: `${pos.top}px`, left: `${pos.left}px`, zIndex: t.zIndex.modal + 50, // above sheets and dialogs the Report button can sit inside
            minWidth: '220px', maxWidth: '90vw', boxSizing: 'border-box',
            background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md,
            boxShadow: t.shadow.md, padding: '4px', opacity: pos.visible ? 1 : 0,
          }}
        >
          {options && options.length > 0 && (
            <div role="group" aria-label="Include in this document" style={{ padding: '6px 10px 8px', borderBottom: `1px solid ${d.border}`, marginBottom: 4 }}>
              <div style={{ fontSize: t.fontSize.xs, color: d.textMuted, marginBottom: 4 }}>Include</div>
              {options.map(o => (
                <label key={o.key} title={o.note || undefined} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: compact ? 36 : 28, fontSize: t.fontSize.sm, color: o.disabled ? d.textMuted : d.text, cursor: o.disabled ? 'default' : 'pointer' }}>
                  <input type="checkbox" checked={!!o.checked && !o.disabled} disabled={o.disabled} onChange={e => o.onChange(e.target.checked)} />
                  <span>{o.label}{o.note ? <span style={{ color: d.textMuted, fontSize: t.fontSize.xs }}> — {o.note}</span> : null}</span>
                </label>
              ))}
            </div>
          )}
          {items.map(item => (
            <button
              key={item.key}
              role="menuitem"
              onClick={() => run(item.action)}
              style={{
                display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', minHeight: compact ? '44px' : '36px',
                background: 'none', border: 'none', borderRadius: t.radius.sm, color: d.text,
                cursor: 'pointer', fontSize: t.fontSize.sm,
              }}
            >{item.label}</button>
          ))}
        </div>,
        document.body,
      )}
      {message && (
        <span role="status" style={{ fontSize: t.fontSize.xs, color: isError ? d.danger : d.textMuted, maxWidth: 260 }}>{message}</span>
      )}
    </div>
  );
}
