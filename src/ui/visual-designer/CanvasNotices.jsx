// Small notices that float over the canvas: the replay's time and loop in
// charge, and the prompt while a causal link is being picked.
import t from '../shared/tokens.js';
import { useTheme } from '../shared/ThemeContext.jsx';

export function ReplayBadges({
  replayTimeBadge, replayLoop, replayLoopColor, badgeLeft,
}) {
  const { C: d } = useTheme();
  return (
    <>
      {/* Replay time badge — only in Flow/Replay readOnly mode, positioned
          on the left but always clearing the Variable Explorer. */}
      {replayTimeBadge && (
        <div
          style={{
            position: 'absolute', top: '12px', left: badgeLeft, zIndex: 20,
            background: d.surfaceAlt, border: `1px solid ${d.accent}44`,
            borderRadius: t.radius.md, padding: '6px 4px',
            // Fixed width AND a single non-wrapping line: without both, a
            // digit count that changes as t scrubs (or a date suffix
            // that only sometimes fits) occasionally wraps onto a second
            // line, growing/shrinking the pill's height every few frames
            // -- distracting during playback. Overflow just clips with an
            // ellipsis rather than resizing the box.
            width: '110px', textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            fontSize: '15px', fontWeight: 'bold', color: d.accent,
            fontFamily: t.fontMono, fontVariantNumeric: 'tabular-nums', boxShadow: t.shadow.sm, pointerEvents: 'none',
          }}
        >{replayTimeBadge}</div>
      )}
      {/* Replay: which loop is in charge right now, under the time badge.
          Coloured by loop type (the same R/B colours as polarity), wraps
          to two lines on a phone rather than covering the canvas. */}
      {replayTimeBadge && replayLoop?.caption && (
        <div
          data-testid="replay-loop-caption"
          style={{
            position: 'absolute', top: '56px', left: badgeLeft, zIndex: 20,
            maxWidth: `min(320px, calc(100% - ${badgeLeft} - 72px))`,
            background: d.surfaceAlt, border: `1px solid ${replayLoopColor}66`, borderLeft: `4px solid ${replayLoopColor}`,
            borderRadius: t.radius.md, padding: '5px 8px', boxShadow: t.shadow.sm, pointerEvents: 'none',
            fontSize: '12px', lineHeight: 1.3, color: d.text,
          }}
        >
          <div style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            <span style={{ fontWeight: 700, color: replayLoopColor }}>{replayLoop.caption.lead}</span>{' '}{replayLoop.caption.name}
          </div>
        </div>
      )}
    </>
  );
}

// "Add causal link…" in-progress banner — top-center so it doesn't
// collide with the Variable Explorer (left) or the analysis/loops
// overlay stack (right). Matches the ringed nodes in styledNodes
// above; the Cancel button and Escape both back out the same way.
export function LinkPrompt({
  linkingFromId, setLinkingFromId, setLinkMode, linkSourceName, isMobile,
}) {
  const { C: d } = useTheme();
  return (
    <div
      role="status"
      style={{
        // On phones the toolbar (with the Link button) sits top-right,
        // so the prompt goes just under it rather than over it.
        position: 'absolute', top: isMobile ? '64px' : '12px', left: '50%', transform: 'translateX(-50%)', zIndex: 20,
        display: 'flex', alignItems: 'center', gap: t.space.sm, maxWidth: 'calc(100% - 24px)',
        background: d.surfaceAlt, border: `1px solid ${d.accent}`,
        borderRadius: t.radius.md, padding: '6px 8px 6px 14px',
        fontSize: t.fontSize.sm, color: d.text, boxShadow: t.shadow.sm,
      }}
    >
      <span>{linkingFromId
        ? `Now tap what ${linkSourceName} affects. Tap ${linkSourceName} again to cancel.`
        : 'Link mode: tap a variable to start a link.'}</span>
      <button
        onClick={() => { if (linkingFromId) setLinkingFromId(null); else setLinkMode(false); }}
        style={{ minHeight: 44, padding: '4px 10px', background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm, color: d.textMuted, cursor: 'pointer', fontSize: t.fontSize.xs, flexShrink: 0 }}
      >{linkingFromId ? 'Cancel' : 'Done'}</button>
    </div>
  );
}
