import { describe, test, expect } from 'vitest';
import { emptyExtractedState } from '../../src/llm/interview/strategyInterface.js';
import { addDraftElement, addDraftLink, draftNameTaken, draftLinkExists, editDraftLink, removeDraftElement } from '../../src/llm/interview/draftEdits.js';
import { draftElementList } from '../../src/llm/interview/formalisation.js';
import { draftLoops } from '../../src/llm/interview/formalisation.js';
import { loopSentence } from '../../src/llm/interview/draftReading.js';

function drawn() {
  let s = emptyExtractedState();
  s = addDraftElement(s, { name: '  Waiting  list ' });
  s = addDraftElement(s, { name: 'Complaints' });
  s = addDraftElement(s, { name: 'Funding', outside: true });
  return s;
}

describe('drawing a causal diagram by hand', () => {
  test('a drawn variable is stated, a plain factor, and listed with the others', () => {
    const els = draftElementList(drawn());
    expect(els.map(e => e.name)).toEqual(['Waiting list', 'Complaints', 'Funding']);
    expect(els.every(e => e.basis === 'stated')).toBe(true);
    expect(els.map(e => e.role)).toEqual(['factor', 'factor', 'outside']);
    expect(new Set(els.map(e => e.id)).size).toBe(3);
  });

  test('blank and duplicate names are refused, ignoring case, spaces and underscores', () => {
    const s = drawn();
    expect(addDraftElement(s, { name: '   ' })).toBe(s);
    expect(addDraftElement(s, { name: 'waiting_list' })).toBe(s);
    expect(draftNameTaken(s, 'COMPLAINTS')).toBe(true);
  });

  test('a link starts with an unknown sign unless one is given, and is stated', () => {
    const s = drawn();
    const [a, b] = draftElementList(s);
    const next = addDraftLink(s, { fromId: a.id, toId: b.id });
    expect(next.causalLinks).toHaveLength(1);
    expect(next.causalLinks[0]).toMatchObject({ polarity: 'unknown', delay: 'none', basis: 'stated' });
    expect(draftLinkExists(next, a.id, b.id)).toBe(true);
  });

  test('self links, repeats and links to unknown ids are refused', () => {
    const s = drawn();
    const [a, b] = draftElementList(s);
    const one = addDraftLink(s, { fromId: a.id, toId: b.id, polarity: '+' });
    expect(addDraftLink(one, { fromId: a.id, toId: a.id })).toBe(one);
    expect(addDraftLink(one, { fromId: a.id, toId: b.id })).toBe(one);
    expect(addDraftLink(one, { fromId: a.id, toId: 'nope' })).toBe(one);
  });

  test('ids stay unique after removals, and a drawn loop is found with its sign', () => {
    let s = drawn();
    const [a, b] = draftElementList(s);
    s = addDraftLink(s, { fromId: a.id, toId: b.id, polarity: '+' });
    s = addDraftLink(s, { fromId: b.id, toId: a.id, polarity: 'unknown' });
    const l2 = s.causalLinks[1];
    s = editDraftLink(s, l2.id, { polarity: '-' });
    const loops = draftLoops(s);
    expect(loops).toHaveLength(1);
    expect(loops[0].kind).toBe('balancing');
    expect(loopSentence(loops[0])).toContain('balances');
    s = removeDraftElement(s, a.id);
    s = addDraftElement(s, { name: 'Another' });
    const ids = [...draftElementList(s).map(e => e.id), ...s.causalLinks.map(l => l.id)];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('moving variables by hand', () => {
  test('a moved spot is saved as fractions on the draft, clamped, and removed with the variable', async () => {
    const { moveDraftElement, clearDraftLayout } = await import('../../src/llm/interview/draftEdits.js');
    let s = drawn();
    const [a, b] = draftElementList(s);
    s = moveDraftElement(s, a.id, { x: 0.25, y: 1.7 });
    expect(s.layout[a.id]).toEqual({ x: 0.25, y: 1 });
    expect(moveDraftElement(s, 'nope', { x: 0.5, y: 0.5 })).toBe(s);
    expect(moveDraftElement(s, a.id, { x: 0.25, y: 1 })).toBe(s);
    s = moveDraftElement(s, b.id, { x: 0.5, y: 0.5 });
    expect(Object.keys(s.layout)).toHaveLength(2);
    expect(removeDraftElement(s, a.id).layout[a.id]).toBeUndefined();
    const cleared = clearDraftLayout(s);
    expect(cleared.layout).toBeUndefined();
    expect(clearDraftLayout(cleared)).toBe(cleared);
  });

  test('layoutDraftMap keeps a saved spot, leaves the others on the automatic layout, and takes the ring marker away', async () => {
    const { layoutDraftMap } = await import('../../src/ui/interview-designer/draftMapLayout.js');
    const els = draftElementList(drawn());
    const auto = layoutDraftMap(els, {});
    const moved = layoutDraftMap(els, { saved: { [els[0].id]: { x: 0.1, y: 0.9 } } });
    const p = moved.positions.get(els[0].id);
    expect(p.x).toBeGreaterThanOrEqual(moved.boundary.x);
    expect(p.y).toBeLessThanOrEqual(moved.boundary.y + moved.boundary.height);
    expect(moved.moved).toBe(true);
    expect(moved.positions.get(els[1].id)).toEqual(auto.positions.get(els[1].id));
    expect(layoutDraftMap(els, { saved: {} }).moved).toBe(false);
  });
});

describe('section names on draft variables', () => {
  test('editDraftElement sets, trims and clears a section; draftElementList exposes it', async () => {
    const { editDraftElement } = await import('../../src/llm/interview/draftEdits.js');
    const { draftElementList } = await import('../../src/llm/interview/formalisation.js');
    let state = { variables: [{ id: 'v1', name: 'Funding', role: 'factor' }] };
    state = editDraftElement(state, 'v1', { group: '  Policy   and funding ' });
    expect(draftElementList(state)[0].group).toBe('Policy and funding');
    state = editDraftElement(state, 'v1', { group: '' });
    expect(draftElementList(state)[0].group).toBe('');
    expect('group' in state.variables[0]).toBe(false);
  });
});
