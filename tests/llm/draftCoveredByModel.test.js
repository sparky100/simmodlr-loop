import { describe, it, expect } from 'vitest';
import { draftCoveredByModel } from '../../src/llm/interview/draftStatus.js';

const draft = () => ({
  variables: [{ id: 'a', name: 'Customer Base' }, { id: 'b', name: 'Churn rate' }, { id: 'c', name: 'Price' }],
  causalLinks: [{ id: 'l1', fromId: 'b', toId: 'a', polarity: '-' }],
});
const model = () => ({
  description: 'Why customers leave',
  stocks: [{ id: 's1', name: 'Customer Base' }],
  flows: [{ id: 'f1', name: 'Churn Rate' }],
  constants: [{ id: 'k1', name: 'Price' }],
  causalLinks: [{ id: 'x', fromId: 'f1', toId: 's1', polarity: '-' }],
});

describe('draftCoveredByModel', () => {
  it('is true when the model holds the variables and links, whatever the formatting', () => {
    expect(draftCoveredByModel(draft(), model())).toBe(true);
  });
  it('is true when the draft has purpose and the model has a description', () => {
    expect(draftCoveredByModel({ ...draft(), purpose: 'Understand churn' }, model())).toBe(true);
  });
  it('is false for an empty model, a missing variable, or a draft with no variables', () => {
    expect(draftCoveredByModel(draft(), {})).toBe(false);
    const m = model(); m.constants = [];
    expect(draftCoveredByModel(draft(), m)).toBe(false);
    expect(draftCoveredByModel({ purpose: 'x' }, model())).toBe(false);
  });
  it('is false when the draft reuses the model names but adds a causal link', () => {
    const m = model(); m.causalLinks = [];
    expect(draftCoveredByModel(draft(), m)).toBe(false);
  });
  it('is false when the draft has a purpose and the model has no description', () => {
    const m = model(); delete m.description;
    expect(draftCoveredByModel({ ...draft(), purpose: 'Understand churn' }, m)).toBe(false);
  });
  it('is false when the draft adds a reference mode the model lacks', () => {
    const d = { ...draft(), referenceModes: [{ id: 'r1', variableId: 'a', description: 'falls over time' }] };
    expect(draftCoveredByModel(d, model())).toBe(false);
    expect(draftCoveredByModel(d, { ...model(), referenceModes: [{ id: 'r1', variableId: 's1', description: 'falls over time' }] })).toBe(true);
  });
});
