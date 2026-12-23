import { describe, test, expect } from 'vitest';
import { loopSentence, draftNeedsCheck, draftGaps } from '../../src/llm/interview/draftReading.js';
import { draftLoops } from '../../src/llm/interview/formalisation.js';
import { confirmDraftElement, confirmDraftLink } from '../../src/llm/interview/draftEdits.js';

const state = () => ({
  variables: [
    { id: 'a', name: 'Backlog', role: 'accumulates', basis: 'stated' },
    { id: 'b', name: 'Staff', role: 'factor', basis: 'inferred' },
  ],
  causalLinks: [
    { id: 'l1', fromId: 'a', toId: 'b', polarity: '+', basis: 'stated' },
    { id: 'l2', fromId: 'b', toId: 'a', polarity: '-', basis: 'inferred' },
  ],
});

describe('draft reading', () => {
  test('a balancing loop reads as a plain sentence', () => {
    const [loop] = draftLoops(state());
    const text = loopSentence(loop);
    expect(text).toContain('More Backlog leads to more Staff');
    expect(text).toContain('more Staff leads to less Backlog');
    expect(text).toContain('So this loop balances');
  });

  test('an unsettled sign is said plainly and not guessed', () => {
    const s = state();
    s.causalLinks[1].polarity = 'unknown';
    const [loop] = draftLoops(s);
    const text = loopSentence(loop);
    expect(text).toContain('not settled');
    expect(text).toContain('cannot say whether this loop reinforces or balances');
  });

  test('needs-check lists guessed elements and links and unsettled signs', () => {
    const s = state();
    s.causalLinks.push({ id: 'l3', fromId: 'a', toId: 'b', polarity: 'unknown', basis: 'stated' });
    const check = draftNeedsCheck(s);
    expect(check.elements.map(e => e.id)).toEqual(['b']);
    expect(check.links.map(l => l.id)).toEqual(['l2', 'l3']);
    expect(check.links[1].unknownSign).toBe(true);
    expect(check.count).toBe(3);
  });

  test('confirming marks an item stated and nothing else', () => {
    const s = state();
    const next = confirmDraftLink(confirmDraftElement(s, 'b'), 'l2');
    expect(next.variables[1]).toMatchObject({ id: 'b', basis: 'stated', name: 'Staff' });
    expect(next.causalLinks[1]).toMatchObject({ id: 'l2', basis: 'stated', polarity: '-' });
    expect(draftNeedsCheck(next).count).toBe(0);
    expect(confirmDraftElement(next, 'b')).toBe(next);
    expect(s.variables[1].basis).toBe('inferred');
  });

  test('gaps name what is missing, and say nothing about an empty draft', () => {
    expect(draftGaps({})).toEqual([]);
    const gaps = draftGaps(state());
    expect(gaps.join(' ')).toContain('No purpose yet');
    expect(gaps.join(' ')).toContain('No boundary yet');
    expect(gaps.join(' ')).toContain('No behaviour over time yet');
    expect(gaps.join(' ')).not.toContain('No loops yet');
    const full = { ...state(), purpose: 'p', boundary: { inside: 'x' }, referenceModes: [{ id: 'r' }], dynamicHypothesis: 'h' };
    expect(draftGaps(full)).toEqual([]);
  });
});
