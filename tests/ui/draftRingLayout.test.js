import { describe, test, expect } from 'vitest';
import { layoutDraftMap, primaryRingLoop, NODE_WIDTH } from '../../src/ui/interview-designer/draftMapLayout.js';
import { draftElementList } from '../../src/llm/interview/formalisation.js';

const ring = n => ({
  variables: Array.from({ length: n }, (_, i) => ({ id: `v${i}`, name: `V${i}`, role: 'factor' })),
  causalLinks: Array.from({ length: n }, (_, i) => ({ id: `l${i}`, fromId: `v${i}`, toId: `v${(i + 1) % n}`, polarity: '+' })),
});

describe('draft ring layout', () => {
  test('a loop is placed on a ring around its centre, in loop order', () => {
    const state = ring(6);
    const loop = primaryRingLoop(state);
    expect(loop.nodeIds).toHaveLength(6);
    const layout = layoutDraftMap(draftElementList(state), { ringLoop: loop });
    expect(layout.ring).toMatchObject({ id: 'R1', kind: 'reinforcing' });
    const ys = loop.nodeIds.map(id => layout.positions.get(id).y);
    // the first element is at the top of the ring
    expect(ys[0]).toBe(Math.min(...ys));
    const { cx, cy } = layout.ring;
    for (const id of loop.nodeIds) {
      const p = layout.positions.get(id);
      expect(Math.abs((p.x - cx) / ((layout.boundary.width) / 2)) <= 1).toBe(true);
      expect(p.y).toBeGreaterThan(layout.boundary.y);
      expect(p.y).toBeLessThan(layout.boundary.y + layout.boundary.height);
    }
  });

  test('a two-element loop sits side by side', () => {
    const state = ring(2);
    const layout = layoutDraftMap(draftElementList(state), { ringLoop: primaryRingLoop(state) });
    const [a, b] = ['v0', 'v1'].map(id => layout.positions.get(id));
    expect(a.y).toBe(b.y);
    expect(Math.abs(a.x - b.x)).toBeGreaterThan(NODE_WIDTH);
  });

  test('elements outside the loop sit to its right, not on it', () => {
    const state = ring(4);
    state.variables.push({ id: 'x', name: 'Other', role: 'factor' });
    const layout = layoutDraftMap(draftElementList(state), { ringLoop: primaryRingLoop(state) });
    const maxRingX = Math.max(...['v0', 'v1', 'v2', 'v3'].map(id => layout.positions.get(id).x));
    expect(layout.positions.get('x').x).toBeGreaterThan(maxRingX);
  });

  test('no loop, or a loop too long to read as a ring, keeps the grid', () => {
    const none = { variables: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], causalLinks: [{ id: 'l', fromId: 'a', toId: 'b', polarity: '+' }] };
    expect(primaryRingLoop(none)).toBeNull();
    expect(layoutDraftMap(draftElementList(none), { ringLoop: null }).ring).toBeNull();
    expect(primaryRingLoop(ring(10))).toBeNull();
  });
});

import { routeLinkControl } from '../../src/ui/interview-designer/draftMapLayout.js';

describe('link routing', () => {
  const sample = (from, c, to, t) => ({
    x: (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * c.x + t * t * to.x,
    y: (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * c.y + t * t * to.y,
  });
  test('a link between two boxes in a row bends round the box between them', () => {
    const from = { x: 100, y: 100 };
    const to = { x: 500, y: 100 };
    const middle = { x: 300, y: 100 };
    const { control } = routeLinkControl(from, to, [middle]);
    for (let i = 1; i < 24; i++) {
      const p = sample(from, control, to, i / 24);
      const inside = Math.abs(p.x - middle.x) < 80 && Math.abs(p.y - middle.y) < 24;
      expect(inside).toBe(false);
    }
  });
  test('a clear link keeps the gentle bend', () => {
    const { bend } = routeLinkControl({ x: 0, y: 0 }, { x: 300, y: 0 }, [{ x: 100, y: 300 }], { baseBend: 16 });
    expect(bend).toBe(16);
  });
});

describe('a pair loop on a narrow map', () => {
  test('keeps a visible gap between the two boxes and puts the others underneath', () => {
    const state = ring(2);
    state.variables.push({ id: 'x', name: 'Customers', role: 'factor' }, { id: 'y', name: 'Footfall', role: 'outside' });
    const layout = layoutDraftMap(draftElementList(state), { width: 640, height: 440, ringLoop: primaryRingLoop(state) });
    const [a, b] = ['v0', 'v1'].map(id => layout.positions.get(id));
    expect(Math.abs(a.x - b.x) - NODE_WIDTH).toBeGreaterThanOrEqual(40);
    const x = layout.positions.get('x');
    expect(x.y).toBeGreaterThan(a.y + 48);
    expect(x.y).toBeLessThan(layout.boundary.y + layout.boundary.height);
  });
});
