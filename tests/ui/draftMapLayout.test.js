import { describe, test, expect } from 'vitest';
import {
  layoutDraftMap, isLargeDraft, canShowFullDraft, defaultReviewFocus, focusedDraftState,
  SMALL_MAP_MAX_ELEMENTS, FULL_MAP_MAX_ELEMENTS,
} from '../../src/ui/interview-designer/draftMapLayout.js';

const element = (id, role = 'factor') => ({ id, name: id, role, roleLabel: role });
const link = (id, fromId, toId) => ({ id, fromId, toId, polarity: '+' });

describe('layoutDraftMap - model boundary and outside inputs', () => {
  test('places outside inputs above the boundary and inside elements inside it', () => {
    const elements = [element('waiting', 'accumulates'), element('rate', 'rate'), element('grant', 'outside'), element('date', 'outside')];
    const layout = layoutDraftMap(elements);
    const boundary = layout.boundary;
    expect(boundary.y).toBeGreaterThan(0);
    expect(layout.outsideIds.has('grant')).toBe(true);
    expect(layout.outsideIds.has('date')).toBe(true);
    for (const id of ['grant', 'date']) {
      const pos = layout.positions.get(id);
      expect(pos.y).toBeLessThan(boundary.y);
    }
    for (const id of ['waiting', 'rate']) {
      const pos = layout.positions.get(id);
      expect(pos.y).toBeGreaterThan(boundary.y);
      expect(pos.x).toBeGreaterThan(boundary.x);
      expect(pos.x).toBeLessThan(boundary.x + boundary.width);
      expect(pos.y).toBeLessThan(boundary.y + boundary.height);
    }
  });

  test('reserves an outside-text band when boundary.outside is prose without outside elements', () => {
    const withText = layoutDraftMap([element('a'), element('b')], { outsideText: true });
    const withoutText = layoutDraftMap([element('a'), element('b')], { outsideText: false });
    expect(withText.boundary.y).toBeGreaterThan(withoutText.boundary.y);
    expect(withText.positions.get('a').y).toBeGreaterThan(withText.boundary.y);
  });
});

describe('large draft review focus', () => {
  const bigState = n => ({
    variables: Array.from({ length: n }, (_, i) => ({ id: `v${i}`, name: `Variable ${i}`, role: 'factor' })),
    causalLinks: [
      { id: 'l0', fromId: 'v0', toId: 'v1', polarity: '+' },
      { id: 'l1', fromId: 'v1', toId: 'v0', polarity: '-' },
      { id: 'l2', fromId: 'v1', toId: 'v2', polarity: '+' },
    ],
  });

  test('switches to large at the element threshold and disables full map past the cap', () => {
    expect(isLargeDraft(bigState(SMALL_MAP_MAX_ELEMENTS))).toBe(false);
    expect(isLargeDraft(bigState(SMALL_MAP_MAX_ELEMENTS + 1))).toBe(true);
    expect(canShowFullDraft(bigState(FULL_MAP_MAX_ELEMENTS))).toBe(true);
    expect(canShowFullDraft(bigState(FULL_MAP_MAX_ELEMENTS + 1))).toBe(false);
  });

  test('defaults to recent, then loop, then the most connected element', () => {
    expect(defaultReviewFocus(bigState(3))).toEqual({ mode: 'all', elementId: null, loopId: null });
    expect(defaultReviewFocus(bigState(20), ['v19'])).toEqual({ mode: 'recent', elementId: null, loopId: null });
    const noRecent = defaultReviewFocus(bigState(20));
    expect(noRecent.mode).toBe('loop');
    const noLoop = { variables: bigState(20).variables, causalLinks: [] };
    expect(defaultReviewFocus(noLoop).mode).toBe('element');
  });

  test('focuses on a loop, an element neighbourhood or the last added items', () => {
    const state = bigState(20);
    const loop = focusedDraftState(state, { mode: 'loop', loopId: 'B1' });
    expect(loop.label).toBe('Loop B1');
    expect(loop.state.variables.map(v => v.id)).toEqual(['v0', 'v1']);
    expect(loop.state.causalLinks.map(l => l.id).sort()).toEqual(['l0', 'l1']);

    const one = focusedDraftState(state, { mode: 'element', elementId: 'v1' });
    expect(one.label).toBe('Focused on Variable 1');
    expect(one.state.variables.map(v => v.id)).toEqual(['v0', 'v1', 'v2']);
    expect(one.state.causalLinks.map(l => l.id).sort()).toEqual(['l0', 'l1', 'l2']);

    const recent = focusedDraftState(state, { mode: 'recent', recentIds: ['v2'] });
    expect(recent.label).toBe('Last added');
    expect(recent.state.variables.map(v => v.id)).toEqual(['v1', 'v2']);
    expect(recent.state.causalLinks.map(l => l.id)).toEqual(['l2']);
  });
});

describe('layoutDraftMap spacing', () => {
  const mk = n => Array.from({ length: n }, (_, i) => ({ id: `v${i}`, name: `Variable ${i}`, role: 'factor' }));
  test('ten variables on a phone-width map never overlap, and the map grows taller to fit', async () => {
    const { layoutDraftMap, layoutHasOverlap } = await import('../../src/ui/interview-designer/draftMapLayout.js');
    const layout = layoutDraftMap(mk(10), { width: 640, height: 440 });
    expect(layoutHasOverlap(layout)).toBe(false);
    expect(layout.height).toBeGreaterThanOrEqual(440);
  });
  test('a variable the person moved keeps its spot', async () => {
    const { layoutDraftMap } = await import('../../src/ui/interview-designer/draftMapLayout.js');
    const layout = layoutDraftMap(mk(10), { width: 640, height: 440, saved: { v3: { x: 0.5, y: 0.5 } } });
    const p = layout.positions.get('v3');
    expect(Math.round(p.x)).toBe(320);
  });
});

describe('sections (groups)', () => {
  const mk = () => [
    ...['a', 'b', 'c'].map(id => ({ id, name: id, role: 'factor', group: 'Policy' })),
    ...['d', 'e'].map(id => ({ id, name: id, role: 'factor', group: 'Health' })),
    { id: 'f', name: 'f', role: 'factor', group: '' },
    { id: 'o', name: 'o', role: 'outside', group: '' },
  ];
  test('two or more sections are laid out as separate blocks with a rectangle each, no overlap', async () => {
    const { layoutDraftMap, layoutHasOverlap } = await import('../../src/ui/interview-designer/draftMapLayout.js');
    const layout = layoutDraftMap(mk(), { width: 640, height: 440 });
    expect(layoutHasOverlap(layout)).toBe(false);
    expect(layout.groups.map(g => g.name)).toEqual(['Policy', 'Health']);
    expect(layout.ring).toBeNull();
    const [a, b] = layout.groups;
    const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
    expect(apart).toBe(true);
  });
  test('one section name alone draws no sections', async () => {
    const { layoutDraftMap } = await import('../../src/ui/interview-designer/draftMapLayout.js');
    const els = mk().map(e => ({ ...e, group: e.role === 'outside' ? '' : 'Same' }));
    expect(layoutDraftMap(els, { width: 640, height: 440 }).groups).toEqual([]);
  });
  test('groupFocusState keeps the section plus linked neighbours from other sections', async () => {
    const { groupFocusState } = await import('../../src/ui/interview-designer/draftMapLayout.js');
    const state = { variables: mk(), causalLinks: [{ id: 'l1', fromId: 'a', toId: 'd', polarity: '+' }, { id: 'l2', fromId: 'e', toId: 'f', polarity: '+' }] };
    const { state: sub, otherIds } = groupFocusState(state, 'Policy');
    expect(sub.variables.map(v => v.id).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect([...otherIds]).toEqual(['d']);
    expect(sub.causalLinks.map(l => l.id)).toEqual(['l1']);
  });
});
