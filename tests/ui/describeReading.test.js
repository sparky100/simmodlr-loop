import { describe, test, expect } from 'vitest';
import { descriptionGaps, proposalReading } from '../../src/ui/ai-designer/describeReading.js';

describe('descriptionGaps', () => {
  test('a bare phrase lacks purpose, feedback, behaviour and numbers', () => {
    expect(descriptionGaps('a growing population')).toHaveLength(3); // "growing" counts as behaviour
  });
  test('a full description has no gaps', () => {
    const text = 'To understand how a town grows, model 10000 people. The more people, the more births, and crowding pushes back, so growth levels off over time.';
    expect(descriptionGaps(text)).toEqual([]);
  });
  test('empty text says nothing', () => { expect(descriptionGaps('  ')).toEqual([]); });
});

describe('proposalReading', () => {
  const growth = {
    stocks: [{ id: 's1', name: 'Population' }],
    flows: [{ id: 'f1', name: 'Births', equation: 'Population * rate', destStockId: 's1' }],
    auxiliaries: [], constants: [{ id: 'c1', name: 'rate', value: 0.1 }],
    causalLinks: [{ id: 'l1', fromId: 's1', toId: 'f1', polarity: '+' }, { id: 'l2', fromId: 'f1', toId: 's1', polarity: '+' }],
    parameterGuesses: ['rate of 10%'],
  };
  test('names the loop and what was guessed', () => {
    const r = proposalReading(growth);
    expect(r.sentences[0]).toMatch(/Population/);
    expect(r.loops.length).toBeGreaterThan(0);
    expect(r.loops[0].text).toMatch(/reinforces/);
    expect(r.check.join(' ')).toMatch(/1 number was guessed/);
  });
  test('says so when nothing feeds back', () => {
    const r = proposalReading({ stocks: [{ id: 's', name: 'Tank' }], flows: [], auxiliaries: [], constants: [], causalLinks: [] });
    expect(r.sentences.join(' ')).toMatch(/No feedback loop/);
  });
});
