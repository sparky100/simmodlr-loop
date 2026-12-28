import { describe, it, expect } from 'vitest';
import { draftCoveredByModel } from '../../src/llm/interview/draftStatus.js';

const draft = { variables: [{ id: 'a', name: 'Customer Base' }, { id: 'b', name: 'Churn rate' }, { id: 'c', name: 'Price' }] };

describe('draftCoveredByModel', () => {
  it('is true when the model holds the draft variables, whatever the formatting', () => {
    const model = { stocks: [{ name: 'customer_base' }], flows: [{ name: 'Churn Rate' }], constants: [{ name: 'price' }] };
    expect(draftCoveredByModel(draft, model)).toBe(true);
  });
  it('is false for an empty model or a mostly missing draft', () => {
    expect(draftCoveredByModel(draft, {})).toBe(false);
    expect(draftCoveredByModel(draft, { stocks: [{ name: 'Customer Base' }] })).toBe(false);
  });
  it('is false for a draft with no variables', () => {
    expect(draftCoveredByModel({ purpose: 'x' }, { stocks: [{ name: 'A' }] })).toBe(false);
  });
});
