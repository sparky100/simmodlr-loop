import { describe, test, expect } from 'vitest';
import { normaliseConceptualDraft, presentInterviewDraft } from '../../mcp/src/interview.js';
import { ToolError } from '../../mcp/src/tools.js';

const draft = () => ({
  variables: [
    { id: 'v1', name: 'River pollution', description: 'Pollution carried by the river.', role: 'accumulates', basis: 'stated' },
    { id: 'v2', name: 'Clean-up effort', description: 'Work done to remove pollution.', role: 'stock', basis: 'inferred' },
    { id: 'v3', name: 'Rainfall', role: 'outside' },
  ],
  causalLinks: [
    { id: 'l1', fromId: 'v1', toId: 'v2', polarity: '+', delay: 'short', basis: 'stated' },
    { id: 'l2', fromId: 'v2', toId: 'v1', polarity: '-', basis: 'inferred' },
  ],
  boundary: { inside: 'pollution and clean-up', outside: 'rainfall', leftOut: 'fish populations' },
  dynamicHypothesis: 'More pollution prompts clean-up effort, which reduces pollution with a delay.',
  referenceModes: [{ id: 'rm1', variableId: 'v1', description: 'Pollution rises then falls' }],
  goals: [{ id: 'g1', variableId: 'v1', label: 'Keep pollution low', metric: 'stock peak', operator: '<', target: 10 }],
  assumptions: [{ id: 'a1', name: 'Clean-up response time', text: 'Clean-up responds within a week.' }],
  openQuestions: [{ id: 'q1', text: 'How quickly does clean-up react?' }],
});

describe('loop_interview_draft', () => {
  test('presents a readable conceptual model before formalisation', () => {
    const text = presentInterviewDraft({ draft: draft(), strategy: 'causal_mapping' });
    expect(text).toContain('Interview conceptual draft — Causal mapping');
    expect(text).toContain('This is a conceptual picture, not a runnable model.');
    expect(text).toContain('Boundary');
    expect(text).toContain('Inside: pollution and clean-up');
    expect(text).toContain('Outside: rainfall');
    expect(text).toContain('Left out: fish populations');
    expect(text).toContain('Dynamic hypothesis');
    expect(text).toContain('More pollution prompts clean-up effort');
    expect(text).toContain('Elements (3: 1 stated, 1 inferred, 1 unknown)');
    expect(text).toContain('River pollution [v1] — Accumulates · stated');
    expect(text).toContain('Pollution carried by the river.');
    expect(text).toContain('Clean-up effort [v2] — Accumulates · inferred');
    expect(text).toContain('Rainfall [v3] — Outside input · unknown');
    expect(text).toContain('Causal links (2: 1 stated, 1 inferred)');
    expect(text).toContain('River pollution → Clean-up effort [l1] — polarity + · stated · short delay');
    expect(text).toContain('Clean-up effort → River pollution [l2] — polarity - · inferred');
    expect(text).toContain('Loops (1)');
    expect(text).toContain('B1 (balancing): River pollution -(+)-> Clean-up effort -(-)-> River pollution');
    expect(text).toContain('Reference modes (1)');
    expect(text).toContain('Pollution rises then falls (River pollution)');
    expect(text).toContain('Goals (1)');
    expect(text).toContain('Assumptions (1)');
    expect(text).toContain('Clean-up response time: Clean-up responds within a week.');
    expect(text).toContain('Open questions (1)');
    expect(text).toContain('Issues to check');
    expect(text).toContain('1 element has no description.');
    expect(text).toContain('1 item has no stated/inferred basis.');
    expect(text).toContain('Do not formalise into a model until they confirm this picture.');
  });

  test('JSON carries a normalised draft, loops, summary and issues', () => {
    const parsed = JSON.parse(presentInterviewDraft({ draft: draft(), strategy: 'reference_mode_first', format: 'json' }));
    expect(parsed.ok).toBe(true);
    expect(parsed.strategy).toBe('Reference mode first');
    expect(parsed.boundary).toEqual({ inside: 'pollution and clean-up', outside: 'rainfall', leftOut: 'fish populations' });
    expect(parsed.dynamicHypothesis).toContain('More pollution prompts');
    expect(parsed.draft.variables[1]).toMatchObject({ id: 'v2', role: 'accumulates', basis: 'inferred' });
    expect(parsed.draft.variables[2]).toMatchObject({ id: 'v3', role: 'outside', basis: 'unknown' });
    expect(parsed.draft.causalLinks[1]).toMatchObject({ id: 'l2', delay: 'none', polarity: '-', basis: 'inferred' });
    expect(parsed.loops).toHaveLength(1);
    expect(parsed.loops[0]).toMatchObject({ id: 'B1', kind: 'balancing' });
    expect(parsed.summary).toMatchObject({
      elements: 3, causalLinks: 2, loops: 1, statedElements: 1, inferredElements: 1, unknownBasisElements: 1,
      statedLinks: 1, inferredLinks: 1, referenceModes: 1, goals: 1, assumptions: 1, openQuestions: 1,
    });
    expect(parsed.issues).toEqual(expect.arrayContaining([
      '1 element has no description.',
      '1 item has no stated/inferred basis.',
    ]));
  });

  test('normalises aliases and reports dropped items instead of throwing', () => {
    const { draft: normalised, issues } = normaliseConceptualDraft({
      variables: [
        { id: 'a', name: 'A', role: 'stock' },
        { id: 'a', name: 'Duplicate A' },
        { name: 'No id' },
        { id: 'b', name: 'B', role: 'parameter' },
      ],
      causalLinks: [
        { id: 'l1', fromId: 'a', toId: 'missing', polarity: '+' },
        { id: 'l2', fromId: 'a', toId: 'a', polarity: '+' },
        { fromId: 'a', toId: 'b', polarity: '-', delay: 'long', basis: 'inferred' },
      ],
      referenceModes: [{ id: 'rm', variableId: 'missing', description: 'Trend' }],
      goals: [{ id: 'g', variableId: 'missing', label: 'Goal' }],
    });
    expect(normalised.variables.map(v => v.id)).toEqual(['a', 'b']);
    expect(normalised.variables[0].role).toBe('accumulates');
    expect(normalised.variables[1].role).toBe('outside');
    expect(normalised.causalLinks).toHaveLength(1);
    expect(normalised.causalLinks[0]).toMatchObject({ id: 'link_3', delay: 'long', basis: 'inferred' });
    expect(issues).toEqual(expect.arrayContaining([
      'Duplicate variable id "a"; only the first was kept.',
      'variables[2] has no id and was ignored.',
      'Causal link "l1" references unknown element "missing" and was ignored.',
      'Causal link "l2" connects "a" to itself and was ignored.',
      'Reference mode "rm" refers to unknown variable "missing".',
      'Goal "g" refers to unknown variable "missing".',
    ]));
  });

  test('handles an empty draft and rejects malformed input', () => {
    const text = presentInterviewDraft({ draft: {} });
    expect(text).toContain('Inside: not set');
    expect(text).toContain('Dynamic hypothesis\n  not yet stated');
    expect(text).toContain('Elements (0: 0 stated, 0 inferred)');
    expect(text).toContain('Loops (0)');
    expect(text).toContain('(none yet)');
    expect(() => normaliseConceptualDraft(null)).toThrow(ToolError);
    expect(() => normaliseConceptualDraft('{oops')).toThrow(/isn't valid JSON/);
    expect(() => normaliseConceptualDraft([1, 2])).toThrow(/conceptual Interview draft object/);
  });

  test('accepts the draft as a JSON string and clips long assumption/evidence lists', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, name: `Assumption ${i}`, text: 'Text' }));
    const text = presentInterviewDraft({ draft: JSON.stringify({ assumptions: many }) });
    expect(text).toContain('Assumption 0: Text');
    expect(text).toContain('… 2 more');
  });

  test('shows signed loops with a plain sentence, what needs checking, and gaps', () => {
    const text = presentInterviewDraft({ draft: draft() });
    expect(text).toMatch(/-\(\+\)->/);
    expect(text).toContain('So this loop balances');
    expect(text).toContain('Needs your check');
    expect(text).toContain('Gaps');
    expect(text).toContain('No purpose yet');
    expect(text).toContain('Ready to confirm: not yet');
    const json = JSON.parse(presentInterviewDraft({ draft: draft(), format: 'json' }));
    expect(json.reading.loopSentences).toHaveLength(1);
    expect(json.reading.readiness.coreMet).toBe(false);
  });

  test('says the core items are there once purpose, loop and behaviour exist', () => {
    const text = presentInterviewDraft({ draft: { ...draft(), purpose: 'Decide how much clean-up to fund.' } });
    expect(text).toContain('Ready to confirm: yes');
  });
});
