import React, { useId } from 'react';
import { useTheme } from '../shared/ThemeContext.jsx';
import { draftElementList } from '../../llm/interview/formalisation.js';
import { layoutDraftMap, NODE_WIDTH, NODE_HEIGHT } from './draftMapLayout.js';

const shortName = (name, max = 22) => {
  const s = String(name || '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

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
export default function DraftMapPreview({ state, height = 420, testId = 'draft-map-preview' }) {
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
  const layout = layoutDraftMap(elements, { outsideText: !!outsideText });
  const { positions } = layout;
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
    const control = { x: mx0 - (dy / len) * bend, y: my0 + (dx / len) * bend };
    const start = boxEdge(from, control, hw, hh);
    const end = boxEdge(to, control, hw, hh);
    const lx = 0.25 * start.x + 0.5 * control.x + 0.25 * end.x;
    const ly = 0.25 * start.y + 0.5 * control.y + 0.25 * end.y;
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
        preserveAspectRatio="xMidYMid meet"
        role="img" aria-label="Causal map preview"
        style={{ display: 'block', width: '100%', height: fill ? '100%' : height, flex: fill ? 1 : undefined, minHeight: 0 }}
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

        {drawn.map((e, i) => (
          <g key={e.link.id || i}>
            <path
              d={`M ${e.start.x} ${e.start.y} Q ${e.control.x} ${e.control.y} ${e.end.x} ${e.end.y}`}
              fill="none" stroke={e.color} strokeWidth={1.5}
              strokeDasharray={e.inferred ? '5 4' : undefined}
              markerEnd={`url(#${e.markerId})`}
            />
            <circle cx={e.lx} cy={e.ly} r={8} fill={d.surface} stroke={d.border} />
            <text x={e.lx} y={e.ly + 3.5} textAnchor="middle" fontSize={11} fontWeight={700} fill={e.color}>{e.polarity}</text>
          </g>
        ))}

        {elements.map(el => {
          const p = positions.get(el.id);
          if (!p) return null;
          return (
            <g key={el.id} data-testid={`draft-node-${el.id}`} data-role={el.role}>
              <rect x={p.x - hw} y={p.y - hh} width={NODE_WIDTH} height={NODE_HEIGHT} rx={8} fill={d.surfaceAlt} stroke={el.role === 'outside' ? d.warning : d.border} strokeWidth={1} strokeDasharray={el.role === 'outside' ? '4 3' : undefined} />
              <text x={p.x} y={p.y - 1} textAnchor="middle" fontSize={11} fontWeight={600} fill={d.text} fontFamily="inherit">{shortName(el.name)}</text>
              <text x={p.x} y={p.y + 12} textAnchor="middle" fontSize={8.5} fill={d.textMuted}>{el.roleLabel}{el.basis ? ` · ${el.basis}` : ''}</text>
            </g>
          );
        })}
      </svg>
      {(leftOutText || drawn.some(e => e.inferred)) && (
        <div style={{ padding: '6px 10px', borderTop: `1px solid ${d.border}`, fontSize: 11, color: d.textMuted, display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
          {leftOutText && <span>{`Left out (not modelled): ${clip(leftOutText, 180)}`}</span>}
          {drawn.some(e => e.inferred) && <span>Dashed arrows are inferred links.</span>}
        </div>
      )}
    </div>
  );
}
