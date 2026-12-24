import React, { useId, useRef, useState } from 'react';
import { useTheme } from '../shared/ThemeContext.jsx';
import { draftElementList } from '../../llm/interview/formalisation.js';
import { layoutDraftMap, moveBounds, primaryRingLoop, routeLinkControl, NODE_WIDTH, NODE_HEIGHT } from './draftMapLayout.js';


// Two lines at most, broken at a space, so long interview names stay readable.
export function wrapName(name, perLine = 20) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines = [''];
  for (const word of words) {
    const cur = lines[lines.length - 1];
    if (!cur) lines[lines.length - 1] = word;
    else if ((cur + ' ' + word).length <= perLine || lines.length >= 2) lines[lines.length - 1] = `${cur} ${word}`;
    else lines.push(word);
  }
  return lines.slice(0, 2).map(l => (l.length > perLine + 2 ? `${l.slice(0, perLine + 1)}…` : l));
}

// Shape says the role, so no jargon on the box: a level that builds up is a
// squared box with a heavier edge, a rate is a pill, an outside input is
// dashed, anything else is a plain rounded box. Amber marks a guess.
const ROLE_SHAPE = { accumulates: { rx: 3, width: 2.2 }, rate: { rx: 24, width: 1 }, outside: { rx: 8, width: 1 }, factor: { rx: 8, width: 1 } };

const clip = (text, max) => {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

function boxEdge(center, toward, hw, hh) {
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  if (dx === 0 && dy === 0) return center;
  const scale = 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh);
  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

// A read-only causal map for the interview's structure review. The model
// boundary is drawn around inside elements; Outside-input elements sit in a
// band above it and arrows cross the boundary. It fills the space its host
// gives it, like the Draw canvas.
// Optional tap editing (the same on phone and desktop): tap a variable to pick
// it, tap another to link them, tap a link's sign to change it, tap empty space
// to cancel. onNodeTap(id), onSignTap(linkId) and onBackgroundTap() are given
// only when the host wants the map editable.
export default function DraftMapPreview({ state, height = 420, testId = 'draft-map-preview', compact = false, selectedId = null, selectedLinkId = null, hint = '', hintActions = null, onNodeTap = null, onSignTap = null, onBackgroundTap = null, moveMode = false, onMoveEnd = null }) {
  const editable = !!(onNodeTap || onSignTap || (moveMode && onMoveEnd));
  const svgRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const { C: d } = useTheme();
  const uid = useId().replace(/:/g, '');
  const elements = draftElementList(state);
  const links = (state?.causalLinks || []).filter(l => l?.fromId && l?.toId);
  const outsideText = typeof state?.boundary?.outside === 'string' ? state.boundary.outside.trim() : '';
  const leftOutText = typeof state?.boundary?.leftOut === 'string' ? state.boundary.leftOut.trim() : '';
  if (elements.length === 0) {
    return (
      <div data-testid={testId} style={{ padding: 16, border: `1px dashed ${d.border}`, borderRadius: 8, color: d.textMuted, fontSize: 12 }}>
        No elements captured yet.
      </div>
    );
  }
  const ringLoop = primaryRingLoop(state);
  const layout = compact
    ? layoutDraftMap(elements, { width: 640, height: 440, outsideText: !!outsideText, ringLoop, saved: state?.layout })
    : layoutDraftMap(elements, { outsideText: !!outsideText, ringLoop, saved: state?.layout });
  // While a variable is being dragged it follows the finger; the spot is
  // saved (as fractions of the map) only when it is let go.
  const positions = new Map(layout.positions);
  if (drag) positions.set(drag.id, { x: drag.x, y: drag.y });
  const toMapPoint = ev => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM?.();
    if (!svg || !ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX; pt.y = ev.clientY;
    const mapped = pt.matrixTransform(ctm.inverse());
    return { x: mapped.x, y: mapped.y };
  };
  const clampToMap = (pt, id) => {
    const b = moveBounds(layout, id);
    return { x: Math.min(b.maxX, Math.max(b.minX, pt.x)), y: Math.min(b.maxY, Math.max(b.minY, pt.y)) };
  };
  const dragging = moveMode && !!onMoveEnd;
  const startDrag = (ev, id) => {
    if (!dragging) return;
    const pt = toMapPoint(ev);
    const at = positions.get(id);
    if (!pt || !at) return;
    ev.preventDefault();
    ev.currentTarget.setPointerCapture?.(ev.pointerId);
    setDrag({ id, x: at.x, y: at.y, dx: at.x - pt.x, dy: at.y - pt.y });
  };
  const moveDrag = ev => {
    if (!drag) return;
    const pt = toMapPoint(ev);
    if (!pt) return;
    const next = clampToMap({ x: pt.x + drag.dx, y: pt.y + drag.dy }, drag.id);
    setDrag(cur => (cur ? { ...cur, ...next } : cur));
  };
  const endDrag = () => {
    if (!drag) return;
    const done = drag;
    setDrag(null);
    onMoveEnd(done.id, { x: done.x / layout.width, y: done.y / layout.height });
  };
  const hw = NODE_WIDTH / 2;
  const hh = NODE_HEIGHT / 2;
  const byPair = new Map();
  links.forEach(link => {
    if (!positions.has(link.fromId) || !positions.has(link.toId)) return;
    const key = `${link.fromId}->${link.toId}`;
    byPair.set(key, (byPair.get(key) || 0) + 1);
  });
  const seenPair = new Map();
  const drawn = [];
  links.forEach(link => {
    const from = positions.get(link.fromId);
    const to = positions.get(link.toId);
    if (!from || !to || link.fromId === link.toId) return;
    const key = `${link.fromId}->${link.toId}`;
    const total = byPair.get(key) || 1;
    const index = seenPair.get(key) || 0;
    seenPair.set(key, index + 1);
    const mx0 = (from.x + to.x) / 2;
    const my0 = (from.y + to.y) / 2;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const bend = (total === 1 ? 16 : 12) * (index % 2 === 0 ? 1 : -1) + (index > 1 ? (index - 1) * 4 : 0);
    const others = [...positions.entries()].filter(([id]) => id !== link.fromId && id !== link.toId).map(([, p]) => p);
    const { control } = routeLinkControl(from, to, others, { hw, hh, baseBend: bend });
    const start = boxEdge(from, control, hw, hh);
    const end = boxEdge(to, control, hw, hh);
    // Sign label on the curve, slid along it if another label is already there.
    let lx = 0;
    let ly = 0;
    for (const t of [0.5, 0.35, 0.65, 0.25, 0.75]) {
      lx = (1 - t) * (1 - t) * start.x + 2 * (1 - t) * t * control.x + t * t * end.x;
      ly = (1 - t) * (1 - t) * start.y + 2 * (1 - t) * t * control.y + t * t * end.y;
      if (!drawn.some(o => Math.hypot(o.lx - lx, o.ly - ly) < 20)) break;
    }
    const inferred = link.basis === 'inferred';
    const color = inferred ? d.warning : d.textMuted;
    const polarity = link.polarity === '+' || link.polarity === '-' ? link.polarity : '?';
    const markerId = `arrow-${uid}-${inferred ? 'inferred' : 'stated'}`;
    drawn.push({ link, start, control, end, lx, ly, color, polarity, markerId, inferred });
  });
  const hasOutside = elements.some(el => el.role === 'outside');
  const fill = height === '100%';

  return (
    <div
      data-testid={testId}
      style={{
        display: 'flex', flexDirection: 'column', minHeight: 0,
        height: fill ? '100%' : undefined,
        flex: fill ? 1 : undefined,
        border: `1px solid ${d.border}`, borderRadius: 8, background: d.surface, overflow: 'hidden',
      }}
    >
      <svg
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        width="100%"
        height={fill ? '100%' : height}
        ref={svgRef}
        preserveAspectRatio="xMidYMid meet"
        role="img" aria-label="Causal map preview"
        style={{ display: 'block', width: '100%', height: fill ? '100%' : height, flex: fill ? 1 : undefined, minHeight: 0, touchAction: dragging ? 'none' : editable ? 'manipulation' : undefined, userSelect: dragging ? 'none' : undefined }}
        onClick={editable && onBackgroundTap ? () => onBackgroundTap() : undefined}
      >
        <defs>
          <marker id={`arrow-${uid}-stated`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={d.textMuted} />
          </marker>
          <marker id={`arrow-${uid}-inferred`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={d.warning} />
          </marker>
        </defs>

        {/* Model boundary */}
        <g>
          {hasOutside ? (
            <text x={22} y={18} fontSize={12} fontWeight={700} fill={d.textMuted}>Outside inputs</text>
          ) : outsideText ? (
            <text x={22} y={26} fontSize={11} fill={d.textMuted}>{clip(`Outside: ${outsideText}`, 120)}</text>
          ) : null}
          <rect
            data-testid="draft-boundary"
            x={layout.boundary.x} y={layout.boundary.y}
            width={layout.boundary.width} height={layout.boundary.height}
            rx={22} fill={d.accent} fillOpacity={0.035}
            stroke={d.accent} strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="8 6"
          />
          <text x={layout.boundary.x + 16} y={layout.boundary.y + 22} fontSize={12} fontWeight={700} fill={d.accent}>Inside the model</text>
        </g>

        {layout.ring && (
          <g data-testid="draft-ring-marker" data-kind={layout.ring.kind}>
            <circle cx={layout.ring.cx} cy={layout.ring.markerY} r={26} fill={d.surface} stroke={d.accent} strokeWidth={1.5} />
            <text x={layout.ring.cx} y={layout.ring.markerY + 5} textAnchor="middle" fontSize={15} fontWeight={700} fill={d.accent}>{layout.ring.id}</text>
            <text x={layout.ring.cx} y={layout.ring.markerY + 42} textAnchor="middle" fontSize={11} fill={d.textMuted}>
              {layout.ring.kind === 'reinforcing' ? 'reinforcing' : layout.ring.kind === 'balancing' ? 'balancing' : 'sign not settled'}
            </text>
          </g>
        )}

        {drawn.map((e, i) => (
          <g key={e.link.id || i}>
            <path
              d={`M ${e.start.x} ${e.start.y} Q ${e.control.x} ${e.control.y} ${e.end.x} ${e.end.y}`}
              fill="none" stroke={selectedLinkId === e.link.id ? d.accent : e.color} strokeWidth={selectedLinkId === e.link.id ? 3 : 1.5}
              strokeDasharray={e.inferred ? '5 4' : undefined}
              markerEnd={`url(#${e.markerId})`}
            />
            <circle cx={e.lx} cy={e.ly} r={e.polarity === '?' ? 10 : 8} fill={e.polarity === '?' ? d.warning : d.surface} stroke={e.polarity === '?' ? d.warning : d.border} />
            <text x={e.lx} y={e.ly + 3.5} textAnchor="middle" fontSize={11} fontWeight={700} fill={e.polarity === '?' ? d.surface : e.color} pointerEvents="none">{e.polarity}</text>
          </g>
        ))}

        {elements.map(el => {
          const p = positions.get(el.id);
          if (!p) return null;
          return (
            <g key={el.id} data-testid={`draft-node-${el.id}`} data-role={el.role}
              onClick={onNodeTap && !dragging ? e => { e.stopPropagation(); onNodeTap(el.id); } : undefined}
              onPointerDown={dragging ? e => startDrag(e, el.id) : undefined}
              onPointerMove={dragging ? moveDrag : undefined}
              onPointerUp={dragging ? endDrag : undefined}
              onPointerCancel={dragging ? () => setDrag(null) : undefined}
              style={dragging ? { cursor: drag?.id === el.id ? 'grabbing' : 'grab' } : onNodeTap ? { cursor: 'pointer' } : undefined}>
              {(() => {
                const shape = ROLE_SHAPE[el.role] || ROLE_SHAPE.factor;
                const lines = wrapName(el.name);
                const guessed = el.basis === 'inferred';
                return (
                  <>
                    <title>{`${el.name} · ${el.roleLabel}${el.basis ? ` · ${el.basis}` : ''}${el.description ? ` — ${el.description}` : ''}`}</title>
                    <rect x={p.x - hw} y={p.y - hh} width={NODE_WIDTH} height={NODE_HEIGHT} rx={shape.rx} fill={d.surfaceAlt}
                      stroke={guessed ? d.warning : el.role === 'outside' ? d.textMuted : d.border} strokeWidth={shape.width}
                      strokeDasharray={el.role === 'outside' ? '4 3' : guessed ? '5 3' : undefined} />
                    {selectedId === el.id && (
                      <rect data-testid="draft-node-selected" x={p.x - hw - 4} y={p.y - hh - 4} width={NODE_WIDTH + 8} height={NODE_HEIGHT + 8} rx={shape.rx + 3}
                        fill="none" stroke={d.accent} strokeWidth={3} pointerEvents="none" />
                    )}
                    {lines.map((line, i) => (
                      <text key={i} x={p.x} y={p.y + 4 + (i - (lines.length - 1) / 2) * 14} textAnchor="middle" fontSize={12} fontWeight={600} fill={d.text} fontFamily="inherit">{line}</text>
                    ))}
                  </>
                );
              })()}
            </g>
          );
        })}

        {onSignTap && !dragging && drawn.map((e, i) => (
          <g key={`sign-${e.link.id || i}`} data-testid={`draft-sign-${e.link.id}`} role="button"
            aria-label={`Change sign of link, now ${e.polarity === '?' ? 'not settled' : e.polarity}`}
            onClick={ev => { ev.stopPropagation(); onSignTap(e.link.id); }} style={{ cursor: 'pointer' }}>
            <circle cx={e.lx} cy={e.ly} r={22} fill="transparent" />
            <circle cx={e.lx} cy={e.ly} r={13} fill={e.polarity === '?' ? d.warning : d.surface} stroke={e.polarity === '?' ? d.warning : d.accent} strokeWidth={1.5} />
            <text x={e.lx} y={e.ly + 5} textAnchor="middle" fontSize={15} fontWeight={700} fill={e.polarity === '?' ? d.surface : d.text} pointerEvents="none">{e.polarity}</text>
          </g>
        ))}
      </svg>
      {hint && (
        <div data-testid="draft-map-hint" role="status" style={{ padding: '6px 10px', borderTop: `1px solid ${d.border}`, fontSize: 12, color: d.text, background: d.surfaceAlt, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 8px' }}>
          <span style={{ flex: '1 1 160px' }}>{hint}</span>
          {hintActions}
        </div>
      )}
      <div style={{ padding: '6px 10px', borderTop: `1px solid ${d.border}`, fontSize: 11, color: d.textMuted, display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
        {leftOutText && <span>{`Left out (not modelled): ${clip(leftOutText, 180)}`}</span>}
        <span data-testid="draft-map-key">Heavy square edge: builds up over time · Pill: rate · Dashed grey: outside input · Amber dashed: guessed, please check · Amber ?: sign not settled</span>
      </div>
    </div>
  );
}
