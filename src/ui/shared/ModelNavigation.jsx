import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { usePopover } from './usePopover.js';
import { useTheme } from './ThemeContext.jsx';
import { IconChevronDown } from './Icon.jsx';
import t from './tokens.js';

function PillTab({ label, active, onClick, badge, badgeTone = 'warning', badgeTitle, isMobile }) {
  const { C: d } = useTheme();
  return <button role="tab" aria-selected={active} onClick={onClick} style={{
    display: 'flex', alignItems: 'center', gap: '6px',
    padding: isMobile ? '6px 8px' : '7px 16px', minHeight: isMobile ? '44px' : '36px', boxSizing: 'border-box',
    border: `1px solid ${active ? d.accent : d.border}`, borderRadius: t.radius.full,
    background: active ? d.accent + '14' : 'none', cursor: 'pointer',
    fontSize: t.fontSize.sm, fontWeight: active ? t.fontWeight.semibold : t.fontWeight.normal,
    color: active ? d.accent : d.textMuted, whiteSpace: 'nowrap', flexShrink: 0,
  }}>{label}{typeof badge === 'number' && badge > 0 && <span title={badgeTitle} aria-label={badgeTitle} style={{
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    minWidth: '16px', height: '16px', padding: '0 4px', borderRadius: t.radius.full,
    background: badgeTone === 'neutral' ? d.accent : d.warning,
    color: badgeTone === 'neutral' ? d.accentText : '#1a1200',
    fontSize: '10px', fontWeight: t.fontWeight.bold,
  }}>{badge}</span>}</button>;
}

export default function ModelNavigation({ tabs, activeView, onChange, isMobile }) {
  const { C: d } = useTheme();
  const { open, setOpen, triggerRef, popoverRef, pos } = usePopover();
  const primary = tabs.filter(tab => ['overview', 'interview', 'model', 'execute'].includes(tab.key));
  const extra = tabs.filter(tab => !primary.includes(tab));
  const current = extra.find(tab => tab.key === activeView);
  useEffect(() => { if (!isMobile) setOpen(false); }, [isMobile]);
  useEffect(() => {
    if (!isMobile || !open || !pos.visible) return;
    (popoverRef.current?.querySelector('[aria-checked="true"]') || popoverRef.current?.querySelector('[role="menuitemradio"]'))?.focus();
    return () => triggerRef.current?.focus();
  }, [isMobile, open, pos.visible]);
  function menuKeys(event) {
    const items = [...popoverRef.current.querySelectorAll('[role="menuitemradio"]')];
    const index = items.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % items.length
        : event.key === 'ArrowUp' ? (index + items.length - 1) % items.length : null;
    if (next !== null) { event.preventDefault(); items[next]?.focus(); }
  }
  return <div role="navigation" aria-label="Model navigation" style={{
    display: 'flex', flexWrap: isMobile ? 'nowrap' : 'wrap', gap: isMobile ? t.space.xs : t.space.sm,
    padding: `${t.space.sm} ${isMobile ? t.space.md : t.space.lg}`, background: d.surfaceAlt,
    borderBottom: `1px solid ${d.border}`, flexShrink: 0, ...(isMobile ? { minWidth: 0 } : null),
  }}>
    {(isMobile ? primary : tabs).map(({ key, ...tab }) => <PillTab key={key} {...tab} isMobile={isMobile}
      active={activeView === key} onClick={() => onChange(key)} />)}
    {isMobile && extra.length > 0 && <button ref={triggerRef} type="button" aria-label="More model tabs"
      aria-haspopup="menu" aria-expanded={open} aria-current={current ? 'page' : undefined}
      title={current ? `More — ${current.label}` : 'More model tabs'} onClick={() => setOpen(value => !value)}
      style={{ display: 'flex', alignItems: 'center', gap: t.space.xs, whiteSpace: 'nowrap', flexShrink: 0,
        minHeight: 44, padding: '6px 8px', boxSizing: 'border-box', borderRadius: t.radius.full,
        border: `1px solid ${current ? d.accent : d.border}`, background: current ? d.accent + '14' : 'none',
        color: current ? d.accent : d.textMuted, fontSize: t.fontSize.sm, cursor: 'pointer' }}>
      More <IconChevronDown size={12} />
    </button>}
    {isMobile && open && createPortal(<div ref={popoverRef} role="menu" aria-label="More model tabs" onKeyDown={menuKeys}
      style={{ position: 'fixed', top: pos.top, left: pos.left, opacity: pos.visible ? 1 : 0,
        minWidth: 200, maxWidth: '90vw', boxSizing: 'border-box', padding: t.space.xs,
        background: d.surfaceAlt, border: `1px solid ${d.border}`, borderRadius: t.radius.md,
        boxShadow: t.shadow.md, zIndex: t.zIndex.dropdown }}>
      {extra.map(tab => <button key={tab.key} role="menuitemradio" aria-checked={activeView === tab.key}
        onClick={() => { setOpen(false); onChange(tab.key); }}
        style={{ display: 'block', width: '100%', minHeight: 44, padding: '8px 10px', textAlign: 'left',
          border: 'none', borderRadius: t.radius.sm, cursor: 'pointer', fontSize: t.fontSize.sm,
          color: activeView === tab.key ? d.accent : d.text, background: activeView === tab.key ? d.accent + '14' : 'none' }}>
        {tab.label}
      </button>)}
    </div>, document.body)}
  </div>;
}
