import React, { useId } from 'react';
import { useTheme } from '../shared/ThemeContext.jsx';
import { draftElementList } from '../../llm/interview/formalisation.js';

const WIDTH = 720;
const HEIGHT = 360;
const NODE_W = 150;
const NODE_H = 46;

const shortName = (name, max = 21) => {
  const s = String(name || '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

function layoutNodes(elements) {
  const n = elements.length;
  const pos = new Map();
  if (n === 0) return pos;
  if (n === 1) {
    pos.set(elements[0].id, { x: WIDTH / 2, y: HEIGHT / 2 });
    return pos;
  }
  if (n <= 14) {
    const cx = WIDTH / 2;
    const cy = HEIGHT / 2;
    const rx = Math.max(180, Math.min(280, 70 + n * 18));
    const ry = Math.max(90, Math.min(140, 45 + n * 8));
    elements.forEach((el, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      pos.set(el.id, { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
    });
    return pos;
  }
  const cols = Math.min(5, Math.ceil(Math.sqrt(n * 1.6)));
  const rows = Math.ceil(n / cols);
  const cellW = WIDTH / cols;
  const cellH = HEIGHT / Math.max(rows, 1);
  elements.forEach((el, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const inRow = row === rows - 1 ? n - row * cols : cols;
    const offset = ((cols - inRow) * cellW) / 2;
    pos.set(el.id, { x: offset + cellW * (col + 0.5), y: cellH * (row + 0.5) });
  });
  return pos;
}

function boxEdge(center, toward, hw, hh) {
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  if (dx === 0 && dy === 0) return center;
  const scale = 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh);
  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

// A lightweight read-only causal map for the interview's structure review.
// It is intentionally not the full Draw canvas: the draft is qualitative and
// this view exists to check links, loops and inferred closures before
// formalising in Describe.
export default function DraftMapPreview({ state, height = HEIGHT, testId = 'draft-map-preview' }) {
  const { C: d } = useTheme();
  const uid = useId().replace(/:/g, '');
  const elements = draftElementList(state);
  const links = (state?.causalLinks || []).filter(l => l?.fromId && l?.toId);
  if (elements.length === 0) {
    return (
      <div data-testid={testId} style={{ padding: 16, border: `1px dashed ${d.border}`, borderRadius: 8, color: d.textMuted, fontSize: 12 }}>
        No elements captured yet.
      </div>
    );
  }
  const positions = layoutNodes(elements);
  const hw = NODE_W / 2;
  const hh = NODE_H / 2;
  const byPair = new Map();
  links.forEach(link => {
    if (!positions.has(link.fromId) || !positions.has(link.toId)) return;
    const key = `${link.fromId}->${link.toId}`;
    const count = byPair.get(key) || 0;
    byPair.set(key, count + 1);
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
    const id = `arrow-${uid}-${inferred ? 'inferred' : 'stated'}`;
    drawn.push({ link, start, control, end, lx, ly, color, polarity, markerId: id, inferred });
  });

  return (
    <div data-testid={testId} style={{ border: `1px solid ${d.border}`, borderRadius: 8, background: d.surface, overflow: 'hidden' }}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width="100%" height={height} role="img" aria-label="Causal map preview" style={{ display: 'block' }}>
        <defs>
          <marker id={`arrow-${uid}-stated`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={d.textMuted} />
          </marker>
          <marker id={`arrow-${uid}-inferred`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={d.warning} />
          </marker>
        </defs>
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
          return (
            <g key={el.id}>
              <rect x={p.x - hw} y={p.y - hh} width={NODE_W} height={NODE_H} rx={8} fill={d.surfaceAlt} stroke={d.border} strokeWidth={1} />
              <text x={p.x} y={p.y - 1} textAnchor="middle" fontSize={11} fontWeight={600} fill={d.text} fontFamily="inherit">{shortName(el.name)}</text>
              <text x={p.x} y={p.y + 12} textAnchor="middle" fontSize={8.5} fill={d.textMuted}>{el.roleLabel}{el.basis ? ` · ${el.basis}` : ''}</text>
            </g>
          );
        })}
      </svg>
      {drawn.some(e => e.inferred) && (
        <div style={{ padding: '6px 10px', borderTop: `1px solid ${d.border}`, fontSize: 11, color: d.textMuted }}>
          Dashed arrows are inferred links.
        </div>
      )}
    </div>
  );
}
