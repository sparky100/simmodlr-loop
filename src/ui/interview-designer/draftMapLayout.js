// Pure layout and focus helpers for the Interview structure review map.
// Kept out of the React component so small/large thresholds and focus views
// can be tested without SVG layout.

import { draftElementList, draftLoops } from '../../llm/interview/formalisation.js';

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

export const DRAFT_MAP_WIDTH = 1000;
export const DRAFT_MAP_HEIGHT = 620;
export const NODE_WIDTH = 160;
export const NODE_HEIGHT = 48;
export const SMALL_MAP_MAX_ELEMENTS = 16;
export const SMALL_MAP_MAX_LINKS = 24;
export const FULL_MAP_MAX_ELEMENTS = 60;

export function isLargeDraft(state) {
  const elements = draftElementList(state);
  const links = (state?.causalLinks || []).filter(l => l?.fromId && l?.toId);
  return elements.length > SMALL_MAP_MAX_ELEMENTS || links.length > SMALL_MAP_MAX_LINKS;
}

export function canShowFullDraft(state) {
  return draftElementList(state).length <= FULL_MAP_MAX_ELEMENTS;
}

function subsetState(state, elements, links) {
  return {
    ...state,
    variables: elements,
    stocks: [], flows: [], auxiliaries: [], constants: [],
    causalLinks: links,
  };
}

// The distinct section names in use, in first-seen order (outside inputs
// are never part of a section).
export function draftGroupNames(state) {
  const names = [];
  for (const el of draftElementList(state)) if (el.group && el.role !== 'outside' && !names.includes(el.group)) names.push(el.group);
  return names;
}

// One section on its own: its members plus anything they are linked to, so a
// link that leaves the section still shows where it goes. `otherIds` are the
// neighbours from other sections, drawn faded.
export function groupFocusState(state, groupName) {
  const elements = draftElementList(state);
  const members = elements.filter(e => e.group === groupName && e.role !== 'outside');
  if (members.length === 0) return { state, otherIds: new Set() };
  const links = (state?.causalLinks || []).filter(l => l?.fromId && l?.toId);
  const memberIds = new Set(members.map(e => e.id));
  const ids = new Set(memberIds);
  for (const l of links) {
    if (memberIds.has(l.fromId)) ids.add(l.toId);
    if (memberIds.has(l.toId)) ids.add(l.fromId);
  }
  const subsetLinks = links.filter(l => memberIds.has(l.fromId) || memberIds.has(l.toId));
  const sub = subsetState(state, elements.filter(e => ids.has(e.id)), subsetLinks);
  const { layout: _layout, ...withoutLayout } = sub;
  return { state: withoutLayout, otherIds: new Set([...ids].filter(id => !memberIds.has(id))) };
}

function mostConnectedElement(elements, links) {
  const degree = new Map(elements.map(e => [e.id, 0]));
  for (const link of links) {
    if (degree.has(link.fromId)) degree.set(link.fromId, degree.get(link.fromId) + 1);
    if (degree.has(link.toId)) degree.set(link.toId, degree.get(link.toId) + 1);
  }
  return [...elements].sort((a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0))[0]?.id || null;
}

export function defaultReviewFocus(state, recentIds = []) {
  if (!isLargeDraft(state)) return { mode: 'all', elementId: null, loopId: null };
  const elements = draftElementList(state);
  const links = (state?.causalLinks || []).filter(l => l?.fromId && l?.toId);
  const ids = new Set(elements.map(e => e.id));
  if ((recentIds || []).some(id => ids.has(id))) return { mode: 'recent', elementId: null, loopId: null };
  const loops = draftLoops(state);
  if (loops.length) return { mode: 'loop', elementId: null, loopId: loops[0].id };
  return { mode: 'element', elementId: mostConnectedElement(elements, links), loopId: null };
}

export function focusedDraftState(state, { mode = 'all', elementId = null, loopId = null, recentIds = [] } = {}) {
  const elements = draftElementList(state);
  const links = (state?.causalLinks || []).filter(l => l?.fromId && l?.toId && l?.id);
  const elementIds = new Set(elements.map(e => e.id));
  if (mode === 'loop') {
    const loop = draftLoops(state).find(l => l.id === loopId);
    if (!loop) return { state, label: 'Whole draft', mode: 'all', elementId: null, loopId: null };
    const ids = new Set(loop.nodeIds);
    const linkIds = new Set(loop.linkIds);
    return {
      state: subsetState(state, elements.filter(e => ids.has(e.id)), links.filter(l => linkIds.has(l.id))),
      label: `Loop ${loop.id}`,
      mode: 'loop',
      elementId: null,
      loopId: loop.id,
    };
  }
  if (mode === 'element' && elementId && elementIds.has(elementId)) {
    const ids = new Set([elementId]);
    for (const link of links) {
      if (link.fromId === elementId) ids.add(link.toId);
      if (link.toId === elementId) ids.add(link.fromId);
    }
    const subsetLinks = links.filter(l => l.fromId === elementId || l.toId === elementId);
    const name = elements.find(e => e.id === elementId)?.name || elementId;
    return {
      state: subsetState(state, elements.filter(e => ids.has(e.id)), subsetLinks),
      label: `Focused on ${name}`,
      mode: 'element',
      elementId,
      loopId: null,
    };
  }
  if (mode === 'recent') {
    const recent = new Set((recentIds || []).filter(id => elementIds.has(id)));
    if (recent.size) {
      const ids = new Set(recent);
      for (const link of links) {
        if (recent.has(link.fromId)) ids.add(link.toId);
        if (recent.has(link.toId)) ids.add(link.fromId);
      }
      const subsetLinks = links.filter(l => ids.has(l.fromId) && ids.has(l.toId));
      return {
        state: subsetState(state, elements.filter(e => ids.has(e.id)), subsetLinks),
        label: 'Last added',
        mode: 'recent',
        elementId: null,
        loopId: null,
      };
    }
  }
  return { state, label: 'Whole draft', mode: 'all', elementId: null, loopId: null };
}

// Positions elements inside a rounded model boundary, with Outside-input
// elements in a band above it. Outside arrows cross the boundary naturally.
// The loop the map is built around: the longest loop of 2 to 8 elements, so a
// ring stays readable. Null when there is none (the grid layout is used).
export function primaryRingLoop(state) {
  const loops = draftLoops(state).filter(l => l.nodeIds.length >= 2 && l.nodeIds.length <= RING_MAX_NODES);
  if (loops.length === 0) return null;
  return loops.reduce((best, l) => (l.nodeIds.length > best.nodeIds.length ? l : best), loops[0]);
}

export const RING_MAX_NODES = 8;
// The least gap between the two boxes of a pair loop, so both arrows show.
const PAIR_MIN_GAP = 40;

// `saved` is the draft's `layout`: { [elementId]: { x, y } } with x and y as
// fractions (0 to 1) of the returned width and height. A variable the person
// has moved keeps that spot; the rest keep Loop's own arrangement.
// Where a variable's centre may sit: anything inside the model stays inside
// the dashed boundary, an outside input stays on the map.
export function moveBounds(layout, id) {
  const { width, height, boundary, outsideIds } = layout;
  const hw = NODE_WIDTH / 2;
  const hh = NODE_HEIGHT / 2;
  if (outsideIds?.has(id) || !boundary) return { minX: hw, maxX: width - hw, minY: hh, maxY: height - hh };
  const pad = 8;
  return {
    minX: boundary.x + hw + pad, maxX: boundary.x + boundary.width - hw - pad,
    minY: boundary.y + hh + pad, maxY: boundary.y + boundary.height - hh - pad,
  };
}

function applySavedPositions(positions, saved, layout, ids) {
  if (!saved || typeof saved !== 'object') return false;
  let any = false;
  for (const id of ids) {
    const spot = saved[id];
    if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.y)) continue;
    const b = moveBounds(layout, id);
    positions.set(id, {
      x: Math.min(b.maxX, Math.max(b.minX, spot.x * layout.width)),
      y: Math.min(b.maxY, Math.max(b.minY, spot.y * layout.height)),
    });
    any = true;
  }
  return any;
}

// Sections: a variable may carry an optional `group`. The map is laid out in
// sections only when two or more different group values are in use.
export function hasGroups(elements) {
  return new Set(elements.map(e => e.group || '')).size >= 2 && elements.some(e => e.group);
}

// Group names in first-seen order, variables with no group last.
function groupBlocks(elements) {
  const map = new Map();
  for (const el of elements) {
    const g = el.group || '';
    if (!map.has(g)) map.set(g, []);
    map.get(g).push(el);
  }
  return [...map.entries()].sort((a, b) => (a[0] === '' ? 1 : 0) - (b[0] === '' ? 1 : 0));
}

// A tinted rectangle round each named group, from where its boxes ended up.
function groupRects(layout, elements) {
  const names = [];
  for (const el of elements) if (el.group && el.role !== 'outside' && !names.includes(el.group)) names.push(el.group);
  if (names.length === 0 || !hasGroups(elements.filter(e => e.role !== 'outside'))) return [];
  return names.map((name, index) => {
    const ids = elements.filter(e => e.group === name && e.role !== 'outside' && layout.positions.has(e.id)).map(e => e.id);
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const id of ids) {
      const p = layout.positions.get(id);
      minX = Math.min(minX, p.x - NODE_WIDTH / 2); maxX = Math.max(maxX, p.x + NODE_WIDTH / 2);
      minY = Math.min(minY, p.y - NODE_HEIGHT / 2); maxY = Math.max(maxY, p.y + NODE_HEIGHT / 2);
    }
    return { name, index, ids, x: minX - 10, y: minY - 24, width: maxX - minX + 20, height: maxY - minY + 34 };
  }).filter(g => g.ids.length > 0);
}

function layoutOnce(elements, { width = DRAFT_MAP_WIDTH, height = DRAFT_MAP_HEIGHT, outsideText = false, ringLoop = null, saved = null } = {}) {
  const outside = elements.filter(e => e.role === 'outside');
  const inside = elements.filter(e => e.role !== 'outside');
  const positions = new Map();
  let boundaryY = 16;
  if (outside.length > 0) {
    const maxCols = Math.min(5, outside.length);
    const rows = Math.ceil(outside.length / maxCols);
    const cellW = (width - 60) / maxCols;
    outside.forEach((el, i) => {
      const row = Math.floor(i / maxCols);
      const rowCount = row === rows - 1 ? outside.length - row * maxCols : maxCols;
      const rowWidth = rowCount * cellW;
      const startX = (width - rowWidth) / 2;
      const col = i - row * maxCols;
      positions.set(el.id, { x: startX + cellW * (col + 0.5), y: 28 + row * 60 });
    });
    boundaryY = rows * 60 + 28;
  } else if (outsideText) {
    // Room above the boundary for the boundary.outside note when the
    // interview named outside things without capturing them as variables.
    boundaryY = 44;
  }
  const boundary = { x: 18, y: boundaryY, width: width - 36, height: Math.max(180, height - boundaryY - 16) };
  const area = {
    x: boundary.x + 22,
    y: boundary.y + 46,
    w: boundary.width - 44,
    h: boundary.height - 62,
  };
  const insideIds = new Set(inside.map(e => e.id));
  const grouped = hasGroups(inside);
  const ringNodes = ringLoop && !grouped ? ringLoop.nodeIds.filter(id => insideIds.has(id)) : [];
  let ring = null;
  let rest = inside;
  if (ringNodes.length >= 2 && ringNodes.length === ringLoop.nodeIds.length) {
    const ringSet = new Set(ringNodes);
    rest = inside.filter(e => !ringSet.has(e.id));
    const hasRest = rest.length > 0;
    const n = ringNodes.length;
    // A pair needs a visible gap between its boxes for the two arrows. On a
    // narrow map the 60% left for the ring leaves none, so the other elements
    // go in a row underneath instead of beside it.
    const pairNeeds = NODE_WIDTH * 2 + PAIR_MIN_GAP;
    const restBelow = n === 2 && hasRest && area.w * 0.6 < pairNeeds;
    const regionW = hasRest && !restBelow ? area.w * 0.6 : area.w;
    const cx = area.x + regionW / 2;
    const cy = restBelow ? area.y + area.h * 0.28 : area.y + area.h / 2;
    // Two elements sit side by side so the pair of arrows between them reads
    // as one loop; longer loops go round an ellipse, clockwise from the top.
    const rx = n === 2 ? Math.min(regionW / 2 - NODE_WIDTH / 2 - 8, 160) : Math.max(60, regionW / 2 - NODE_WIDTH / 2 - 8);
    const ry = n === 2 ? 0 : Math.max(40, area.h / 2 - NODE_HEIGHT / 2 - 6);
    ringNodes.forEach((id, i) => {
      if (n === 2) {
        positions.set(id, { x: cx + (i === 0 ? -rx : rx), y: cy });
      } else {
        const angle = -Math.PI / 2 + (2 * Math.PI * i) / n;
        positions.set(id, { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
      }
    });
    // For a pair the arrows run through the middle, so the marker sits below.
    ring = { cx, cy, markerY: n === 2 ? cy + NODE_HEIGHT / 2 + 44 : cy, id: ringLoop.id, kind: ringLoop.kind, nodeIds: ringNodes };
    if (restBelow) {
      const perRow = Math.max(1, Math.floor(area.w / (NODE_WIDTH + 16)));
      const rowsBelow = Math.ceil(rest.length / perRow);
      const gapX = Math.min(NODE_WIDTH + 16, area.w / Math.min(perRow, rest.length));
      const rowY = area.y + area.h - NODE_HEIGHT / 2 - 4 - (rowsBelow - 1) * (NODE_HEIGHT + 12);
      rest.forEach((el, i) => {
        const row = Math.floor(i / perRow);
        const inRow = row === rowsBelow - 1 ? rest.length - row * perRow : perRow;
        const col = i - row * perRow;
        positions.set(el.id, { x: area.x + area.w / 2 + (col - (inRow - 1) / 2) * gapX, y: rowY + row * (NODE_HEIGHT + 12) });
      });
    } else if (hasRest) {
      const cols = rest.length > 6 ? 2 : 1;
      const rows = Math.ceil(rest.length / cols);
      const gapX = NODE_WIDTH + 16;
      const gapY = Math.min(100, area.h / rows);
      const startX = area.x + area.w * 0.6 + (area.w * 0.4 - gapX * cols) / 2 + gapX / 2;
      const startY = area.y + (area.h - gapY * rows) / 2 + gapY / 2;
      rest.forEach((el, i) => {
        positions.set(el.id, { x: startX + (i % cols) * gapX, y: startY + Math.floor(i / cols) * gapY });
      });
    }
  }
  if (grouped) {
    // Each section is a block with its own grid; blocks flow left to right and
    // wrap, so a phone map stacks them and the map grows taller to fit.
    const PAD = 14;
    const HEAD = 26;
    const cellW = NODE_WIDTH + GAP_X;
    const cellH = NODE_HEIGHT + GAP_Y + 4;
    const maxCols = Math.max(1, Math.floor((area.w - 2 * PAD + GAP_X) / cellW));
    let x = area.x;
    let y = area.y;
    let rowH = 0;
    for (const [, members] of groupBlocks(inside)) {
      const cols = Math.min(members.length, maxCols, Math.max(1, Math.ceil(Math.sqrt(members.length * 1.5))));
      const rows = Math.ceil(members.length / cols);
      const blockW = cols * cellW - GAP_X + 2 * PAD;
      const blockH = HEAD + rows * cellH - GAP_Y + PAD;
      if (x > area.x && x + blockW > area.x + area.w) { x = area.x; y += rowH + 14; rowH = 0; }
      members.forEach((el, i) => {
        const row = Math.floor(i / cols);
        const col = i - row * cols;
        positions.set(el.id, { x: x + PAD + col * cellW + NODE_WIDTH / 2, y: y + HEAD + row * cellH + NODE_HEIGHT / 2 });
      });
      x += blockW + 14;
      rowH = Math.max(rowH, blockH);
    }
    boundary.height = Math.max(boundary.height, y + rowH + 16 - boundary.y + 16);
  } else if (!ring && inside.length > 0) {
    if (inside.length === 1) {
      positions.set(inside[0].id, { x: width / 2, y: boundary.y + boundary.height / 2 + 10 });
    } else {
      // Never more columns than fit side by side, so a narrow phone map goes taller.
      const fitCols = Math.max(1, Math.floor(area.w / (NODE_WIDTH + GAP_X)));
      const cols = Math.min(inside.length, fitCols, Math.max(2, Math.min(5, Math.ceil(Math.sqrt(inside.length * 1.35)))));
      const rows = Math.ceil(inside.length / cols);
      const gapX = Math.min(220, area.w / cols);
      const gapY = Math.min(145, area.h / rows);
      const startX = area.x + (area.w - gapX * cols) / 2 + gapX / 2;
      const startY = area.y + (area.h - gapY * rows) / 2 + gapY / 2;
      inside.forEach((el, i) => {
        const row = Math.floor(i / cols);
        const col = i - row * cols;
        const rowCount = row === rows - 1 ? inside.length - row * cols : cols;
        const offset = ((cols - rowCount) * gapX) / 2;
        positions.set(el.id, { x: startX + offset + col * gapX, y: startY + row * gapY });
      });
    }
  }
  const finalHeight = boundary.y + boundary.height + 16;
  const result = {
    width,
    height: finalHeight,
    boundary,
    positions,
    ring,
    moved: false,
    outsideIds: new Set(outside.map(e => e.id)),
  };
  result.moved = applySavedPositions(positions, saved, result, elements.map(e => e.id));
  if (result.moved) result.ring = null;
  return result;
}

const GAP_X = 14;
const GAP_Y = 12;

function overlapAmount(a, b) {
  const ox = NODE_WIDTH + GAP_X - Math.abs(a.x - b.x);
  const oy = NODE_HEIGHT + GAP_Y - Math.abs(a.y - b.y);
  return ox > 0 && oy > 0 ? { ox, oy } : null;
}

export function layoutHasOverlap(layout) {
  const pts = [...layout.positions.values()];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) if (overlapAmount(pts[i], pts[j])) return true;
  }
  return false;
}

// Nudge boxes apart so none sit on top of another. A box the person moved by
// hand stays where they put it; only Loop's own placements give way.
function relaxOverlaps(layout, fixedIds) {
  const ids = [...layout.positions.keys()];
  for (let pass = 0; pass < 80; pass++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = layout.positions.get(ids[i]);
        const b = layout.positions.get(ids[j]);
        const o = overlapAmount(a, b);
        if (!o) continue;
        const fa = fixedIds.has(ids[i]);
        const fb = fixedIds.has(ids[j]);
        if (fa && fb) continue;
        const shareA = fa ? 0 : fb ? 1 : 0.5;
        const shareB = fb ? 0 : fa ? 1 : 0.5;
        // Push along the shorter way out (vertical when the pair is stacked).
        if (o.oy <= o.ox) {
          const dir = a.y <= b.y ? -1 : 1;
          a.y += dir * o.oy * shareA; b.y -= dir * o.oy * shareB;
        } else {
          const dir = a.x <= b.x ? -1 : 1;
          a.x += dir * o.ox * shareA; b.x -= dir * o.ox * shareB;
        }
        for (const id of [ids[i], ids[j]]) {
          if (fixedIds.has(id)) continue;
          const p = layout.positions.get(id);
          const bd = moveBounds(layout, id);
          p.x = Math.min(bd.maxX, Math.max(bd.minX, p.x));
          p.y = Math.min(bd.maxY, Math.max(bd.minY, p.y));
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
}

// Lays the elements out so no two boxes overlap. Loop's own arrangement is
// nudged first; if that is not enough the map grows taller (it never grows
// wider) until it fits, so a phone map scrolls rather than piling boxes up.
export function layoutDraftMap(elements, opts = {}) {
  const saved = opts.saved && typeof opts.saved === 'object' ? opts.saved : null;
  const fixed = new Set(saved ? elements.filter(e => saved[e.id] && Number.isFinite(saved[e.id].x) && Number.isFinite(saved[e.id].y)).map(e => e.id) : []);
  let height = opts.height ?? DRAFT_MAP_HEIGHT;
  let layout = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    layout = layoutOnce(elements, { ...opts, height });
    relaxOverlaps(layout, fixed);
    if (!layoutHasOverlap(layout) || fixed.size > 0 && attempt >= 3) break;
    height += 70;
  }
  layout.groups = groupRects(layout, elements);
  // The ring marker sits in the middle of the ring; if the boxes were moved
  // over it, leave it off rather than draw it half hidden.
  if (layout.ring) {
    const { cx, markerY } = layout.ring;
    const covered = [...layout.positions.values()].some(p => Math.abs(p.x - cx) < NODE_WIDTH / 2 + 28 && Math.abs(p.y - markerY) < NODE_HEIGHT / 2 + 28);
    if (covered) layout.ring = null;
  }
  return layout;
}

// A link's curve must not run behind another element, where its sign would be
// hidden and it would look like a duplicate of a neighbouring link. Try the
// normal gentle bend first, then bend further to alternating sides until the
// curve (and so its sign label at the middle) clears every other box.
export function routeLinkControl(from, to, others, { hw = NODE_WIDTH / 2, hh = NODE_HEIGHT / 2, baseBend = 16, margin = 8, bounds = null } = {}) {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const controlFor = bend => ({ x: mx - (dy / len) * bend, y: my + (dx / len) * bend });
  const blocked = control => {
    for (let i = 1; i < 24; i++) {
      const t = i / 24;
      const x = (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * control.x + t * t * to.x;
      const y = (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * control.y + t * t * to.y;
      for (const o of others) {
        if (Math.abs(x - o.x) < hw + margin && Math.abs(y - o.y) < hh + margin) return true;
      }
    }
    return false;
  };
  const tries = [baseBend];
  for (let step = 1; step <= 8; step++) {
    tries.push(baseBend + step * 36, baseBend - step * 36);
  }
  for (const bend of tries) {
    const control = controlFor(bend);
    // A curve bent off the edge of the map would be cut off, so keep it on.
    if (bounds && (control.x < bounds.minX || control.x > bounds.maxX || control.y < bounds.minY || control.y > bounds.maxY)) continue;
    if (!blocked(control)) return { control, bend };
  }
  return { control: controlFor(baseBend), bend: baseBend };
}
