import { describe, test, expect } from 'vitest';
import { interviewDraftSummary } from '../../src/llm/interview/draftStatus.js';

describe('interviewDraftSummary', () => {
  test('treats an empty state or a bare opening transcript as no draft', () => {
    expect(interviewDraftSummary(null)).toMatchObject({ hasDraft: false, elements: 0, links: 0 });
    expect(interviewDraftSummary({})).toMatchObject({ hasDraft: false });
    expect(interviewDraftSummary({ transcript: [{ role: 'assistant', content: 'What is the problem?' }] })).toMatchObject({ hasDraft: false });
  });

  test('counts variables, links and legacy draft lists', () => {
    expect(interviewDraftSummary({
      variables: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      causalLinks: [{ id: 'l1', fromId: 'a', toId: 'b' }],
    })).toMatchObject({ hasDraft: true, elements: 2, links: 1 });
    expect(interviewDraftSummary({ stocks: [{ id: 's', name: 'Stock' }] })).toMatchObject({ hasDraft: true, elements: 1 });
  });

  test('a boundary or dynamic hypothesis alone counts as a draft', () => {
    expect(interviewDraftSummary({ boundary: { outside: 'Weather' } })).toMatchObject({ hasDraft: true, items: 0 });
    expect(interviewDraftSummary({ dynamicHypothesis: 'Demand drives capacity.' })).toMatchObject({ hasDraft: true });
    expect(interviewDraftSummary({ boundary: { inside: '  ' }, dynamicHypothesis: ' ' })).toMatchObject({ hasDraft: false });
  });
});
