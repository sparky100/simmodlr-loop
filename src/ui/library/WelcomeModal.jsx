import { useEffect, useRef } from 'react';
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';
import { useMediaQuery } from '../shared/useMediaQuery.js';
import { IconPencil, IconFile, IconSparkles, IconHelp } from '../shared/Icon.jsx';

// Shown the first time someone lands on the Model Library on a given page
// load — the exact "point of entry" gap flagged in the modeller-experience
// assessment: the only other proactive nudge in the app (OverviewTab's
// StartChecklist) lives INSIDE a model, so a brand-new user who hasn't
// created one yet never sees it.
//
// Deliberately NOT persisted to localStorage (unlike DismissibleHint.jsx's
// usual 'sd.hint.*' convention, which this originally used) — by explicit
// product decision, this should reappear on every browser reload, not stay
// suppressed forever after the very first time. A plain module-level
// variable is the right primitive for that: it survives ordinary
// client-side navigation within the same page load (so going Library -> a
// model -> back to Library doesn't re-show it mid-session), but resets to
// false whenever the page is actually reloaded, since the module itself
// gets re-evaluated fresh at that point.
let seenThisPageLoad = false;

export function welcomeModalSeen() {
  return seenThisPageLoad;
}

export function markWelcomeModalSeen() {
  seenThisPageLoad = true;
}

// Every card action closes the modal AND marks it seen — clicking any card
// is at least as strong a signal as the explicit "Skip" button that the
// user doesn't need to see this again, and marking it separately in every
// one of 4 callers would be easy to forget once for a new card added later.
// Closing matters here for more than tidiness: onCreateModel opens the New
// Model dialog and onOpenHelp opens the Help Assistant panel — leaving this
// modal mounted underneath would stack two overlays on screen at once.
function useCardAction(onClose, onAction) {
  return () => { markWelcomeModalSeen(); onClose(); onAction(); };
}

// Compact row layout for mobile — icon + title/subtitle only, no body
// paragraph. Reported: on a phone, the rich vertical cards (icon, title,
// subtitle, and a full explanatory paragraph each) ran to roughly 4x a
// typical viewport's height, forcing a scroll to see the last couple of
// options and the Skip footer. The subtitle already carries the gist of
// each option; the body paragraph is the thing cut here, not the choice
// itself, so a mobile visitor can still tell all four apart at a glance
// without scrolling. Desktop keeps the full card unchanged.
function WelcomeCard({ icon, title, subtitle, body, onClick, isMobile, d }) {
  const cardStyle = isMobile
    ? { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: t.space.sm, textAlign: 'left', padding: t.space.sm, background: d.bg, border: `1px solid ${d.border}`, borderRadius: t.radius.md, cursor: 'pointer', color: 'inherit', font: 'inherit', width: '100%' }
    : { display: 'flex', flexDirection: 'column', gap: '6px', textAlign: 'left', padding: t.space.lg, background: d.bg, border: `1px solid ${d.border}`, borderRadius: t.radius.lg, cursor: 'pointer', color: 'inherit', font: 'inherit' };
  const iconStyle = { color: d.textMuted, marginBottom: isMobile ? 0 : '2px', flexShrink: 0 };
  const titleStyle = { fontSize: isMobile ? t.fontSize.sm : t.fontSize.base, fontWeight: t.fontWeight.bold, color: d.text };
  const subtitleStyle = { fontSize: isMobile ? t.fontSize.xs : t.fontSize.sm, fontWeight: t.fontWeight.semibold, color: d.accent, lineHeight: 1.4 };
  const bodyStyle = { fontSize: t.fontSize.xs, color: d.textMuted, lineHeight: 1.5 };

  return (
    <button onClick={onClick} style={cardStyle}>
      <div style={iconStyle}>{icon}</div>
      {isMobile
        ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
            <div style={titleStyle}>{title}</div>
            <div style={subtitleStyle}>{subtitle}</div>
          </div>
        )
        : (
          <>
            <div style={titleStyle}>{title}</div>
            <div style={subtitleStyle}>{subtitle}</div>
            <div style={bodyStyle}>{body}</div>
          </>
        )}
    </button>
  );
}

// onCreateModel/onBrowseTemplates/onDownloadPromptPack/onOpenHelp: callbacks
// wired to ModelLibrary.jsx's existing openBlankModal/setActiveTab('templates')/
// handleDownloadPromptPack/TopBarActions help-open signal — this component
// stays a plain presentational shell, no knowledge of how each action is
// actually implemented.
export default function WelcomeModal({ onClose, onCreateModel, onBrowseTemplates, onDownloadPromptPack, onOpenHelp }) {
  const { C: d } = useTheme();
  const isMobile = useMediaQuery(`(max-width: ${t.breakpoints.mobile}px)`);
  const dialogRef = useRef(null);

  function handleClose() {
    markWelcomeModalSeen();
    onClose();
  }

  const handleCreate = useCardAction(onClose, onCreateModel);
  const handleTemplates = useCardAction(onClose, onBrowseTemplates);
  const handleAiTools = useCardAction(onClose, onDownloadPromptPack);
  const handleHelp = useCardAction(onClose, onOpenHelp);

  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') handleClose(); }
    window.addEventListener('keydown', onKey);
    const raf = requestAnimationFrame(() => dialogRef.current?.querySelector('button')?.focus());
    return () => { window.removeEventListener('keydown', onKey); cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const iconSize = isMobile ? 16 : 20;

  return (
    <div
      role="presentation"
      onClick={e => { if (e.target === e.currentTarget) handleClose(); }}
      style={{ position: 'fixed', inset: 0, background: d.overlay, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: t.zIndex.modal, padding: isMobile ? t.space.sm : t.space.lg, boxSizing: 'border-box' }}
    >
      <div
        ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="welcome-modal-heading"
        style={{ background: d.surface, border: `1px solid ${d.border}`, borderRadius: t.radius.lg, width: 'min(640px, 100%)', maxHeight: '92vh', display: 'flex', flexDirection: 'column', boxShadow: t.shadow.xl }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', padding: `${isMobile ? t.space.md : t.space.lg} ${isMobile ? t.space.md : t.space.lg} 0` }}>
          <div>
            <div id="welcome-modal-heading" style={{ fontSize: isMobile ? t.fontSize.lg : t.fontSize.xl, fontWeight: t.fontWeight.bold, color: d.text, marginBottom: '4px' }}>
              Welcome to Loop
            </div>
            <div style={{ fontSize: t.fontSize.sm, color: d.textMuted }}>How would you like to get started?</div>
          </div>
          <button
            aria-label="Close" onClick={handleClose}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: d.textMuted, fontSize: '16px', lineHeight: 1, padding: '4px', borderRadius: t.radius.sm, flexShrink: 0 }}
          >✕</button>
        </div>

        {/* overflowY:'auto' stays as a safety net (a cranked-up OS font
            size, a short landscape phone, …) even though the compact mobile
            rows below are sized to fit a typical phone viewport without
            needing it. */}
        <div style={{ padding: isMobile ? t.space.md : t.space.lg, overflowY: 'auto' }}>
          <div style={isMobile
            ? { display: 'flex', flexDirection: 'column', gap: t.space.sm }
            : { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: t.space.md }}
          >
            <WelcomeCard
              isMobile={isMobile} d={d} onClick={handleCreate}
              icon={<IconPencil size={iconSize} />}
              title="Create a Model"
              subtitle="Choose how to start — interview, describe it to AI, or draw it"
              body="Open the model builder and choose your approach: work out the problem in an Interview, describe your system to the AI assistant, or draw it on the visual canvas."
            />

            <WelcomeCard
              isMobile={isMobile} d={d} onClick={handleTemplates}
              icon={<IconFile size={iconSize} />}
              title="Browse Templates"
              subtitle="Start from a ready-to-run example model"
              body="Explore ready-to-run example models — population growth, inventory, epidemics, and more. Use any one as your starting point, then make it your own."
            />

            <WelcomeCard
              isMobile={isMobile} d={d} onClick={handleAiTools}
              icon={<IconSparkles size={iconSize} />}
              title="Build with AI Tools"
              subtitle="Let an external AI design your model — then import it in one click"
              body="Download the Loop AI Prompt Pack: the full schema as a ready-to-paste prompt. Give it to Claude, ChatGPT, or any AI assistant, describe your system, and import the JSON response back here via + New Model → Import."
            />

            <WelcomeCard
              isMobile={isMobile} d={d} onClick={handleHelp}
              icon={<IconHelp size={iconSize} />}
              title="Get Help"
              subtitle="Learn how Loop works"
              body="Open the Help Assistant for guidance on Stocks, Flows, Auxiliaries, and how simulation works in Loop."
            />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', padding: `0 ${isMobile ? t.space.md : t.space.lg} ${isMobile ? t.space.md : t.space.lg}` }}>
          <button
            onClick={handleClose}
            style={{ padding: '8px 16px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.md, color: d.text, cursor: 'pointer', fontWeight: t.fontWeight.normal, fontSize: t.fontSize.sm }}
          >Skip for now — browse the library</button>
        </div>
      </div>
    </div>
  );
}
