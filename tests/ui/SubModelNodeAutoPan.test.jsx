import { describe, test, expect, beforeAll } from 'vitest';
import { panVelocity } from '../../src/ui/visual-designer/nodes/SubModelNode.jsx';
// Edge auto-pan during a sub-model group drag (SubModelNode's useGroupDrag).
// panVelocity is the whole decision (where to scroll, how fast) and is pure,
// so it's tested directly — jsdom has no layout, so the drag itself can't be
// exercised end-to-end here (the same limitation the repo's other drag tests
// note); a zero-size rect (jsdom / not-yet-laid-out) must never pan anyway.
const rect = { left: 100, top: 50, right: 500, bottom: 350, width: 400, height: 300 };

describe('panVelocity', () => {
  test('a zero-size rect (jsdom, first paint) never pans', () => {
    expect(panVelocity(0, 0, { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })).toEqual({ x: 0, y: 0 });
    expect(panVelocity(10, 10, null)).toEqual({ x: 0, y: 0 });
  });

  test('the pointer in the middle of the canvas pans nothing', () => {
    expect(panVelocity(300, 200, rect)).toEqual({ x: 0, y: 0 });
  });

  test('near each edge, pans toward that edge (left/top negative, right/bottom positive)', () => {
    expect(panVelocity(110, 200, rect).x).toBeLessThan(0);  // left zone
    expect(panVelocity(490, 200, rect).x).toBeGreaterThan(0); // right zone
    expect(panVelocity(300, 60, rect).y).toBeLessThan(0);   // top zone
    expect(panVelocity(300, 340, rect).y).toBeGreaterThan(0); // bottom zone
  });

  test('speed scales with penetration into the zone, capped at PAN_MAX_SPEED', () => {
    const shallow = panVelocity(145, 200, rect).x;  // 3px into the 48px zone
    const deep = panVelocity(100, 200, rect).x;     // 48px in (at the edge itself)
    expect(Math.abs(shallow)).toBeLessThan(Math.abs(deep));
    expect(Math.abs(deep)).toBeLessThanOrEqual(14);
    // far past the edge (pointer left of the canvas while dragging) stays capped
    expect(Math.abs(panVelocity(-500, 200, rect).x)).toBe(14);
  });

  test('a corner pans on both axes at once', () => {
    const v = panVelocity(100, 50, rect);
    expect(v.x).toBeLessThan(0);
    expect(v.y).toBeLessThan(0);
  });
});
