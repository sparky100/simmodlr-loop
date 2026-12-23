import { describe, test, expect } from 'vitest';
import { draftElementList, draftLoops, draftSnapshot, mergeDraftExtras } from '../../src/llm/interview/formalisation.js';
import { buildFillEquationsPrompt } from '../../src/ui/interview-designer/interviewHelpers.js';
import { describeExtractedState } from '../../src/llm/interview/sharedInstructions.js';
import { mergeExtractedStateDelta } from '../../src/llm/interview/strategyInterface.js';

describe('draftElementList', () => {
  test('presents qualitative roles and maps legacy stock/flow drafts without schema headings', () => {
    const elements = draftElementList({
      variables: [
        { id: 'v1', name: 'Waiting homes', role: 'accumulates', description: 'Homes waiting.', basis: 'stated' },
        { id: 'v2', name: 'Installer pressure', role: 'factor', basis: 'inferred' },
      ],
      stocks: [{ id: 's1', name: 'Installed homes' }],
      flows: [{ id: 'f1', name: 'Installation rate' }],
    });
    expect(elements.map(e => [e.name, e.role, e.roleLabel])).toEqual([
      ['Waiting homes', 'accumulates', 'Accumulates'],
      ['Installer pressure', 'factor', 'Factor'],
      ['Installed homes', 'accumulates', 'Accumulates'],
      ['Installation rate', 'rate', 'Rate'],
    ]);
    expect(elements[0]).toMatchObject({ description: 'Homes waiting.', basis: 'stated' });
  });
});

describe('draftLoops', () => {
  test('finds closed loops with polarity and inferred-link counts', () => {
    const state = {
      variables: [
        { id: 'a', name: 'Waiting homes' },
        { id: 'b', name: 'Installer pressure' },
        { id: 'c', name: 'Installation rate' },
      ],
      causalLinks: [
        { id: 'l1', fromId: 'a', toId: 'b', polarity: '+', basis: 'stated' },
        { id: 'l2', fromId: 'b', toId: 'c', polarity: '+', basis: 'inferred' },
        { id: 'l3', fromId: 'c', toId: 'a', polarity: '-', basis: 'stated' },
      ],
    };
    const loops = draftLoops(state);
    expect(loops).toHaveLength(1);
    expect(loops[0]).toMatchObject({ id: 'B1', kind: 'balancing', kindLabel: 'balancing', inferredCount: 1, unknownSign: false });
    expect(loops[0].chain).toBe('Waiting homes → Installer pressure → Installation rate → Waiting homes');
    expect(loops[0].nodeIds).toEqual(['a', 'b', 'c']);
    expect(loops[0].linkIds).toEqual(['l1', 'l2', 'l3']);
  });

  test('does not duplicate a loop from different starting nodes and marks unknown polarity', () => {
    const state = {
      variables: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      causalLinks: [
        { id: 'l1', fromId: 'a', toId: 'b', polarity: 'unknown' },
        { id: 'l2', fromId: 'b', toId: 'a', polarity: '+' },
      ],
    };
    const loops = draftLoops(state);
    expect(loops).toHaveLength(1);
    expect(loops[0]).toMatchObject({ id: '?1', kind: 'unknown', unknownSign: true });
  });

  test('returns no loop for an open chain', () => {
    expect(draftLoops({
      variables: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      causalLinks: [{ id: 'l1', fromId: 'a', toId: 'b', polarity: '+' }],
    })).toEqual([]);
  });
});

describe('draftSnapshot and formalisation prompt', () => {
  const draft = {
    boundary: { inside: 'Waiting homes, installer capacity', outside: 'Grant funding', leftOut: 'Contractor pricing' },
    dynamicHypothesis: 'Waiting homes rise while installer capacity limits completions.',
    variables: [
      { id: 'v_wait', name: 'Waiting homes', description: 'Homes awaiting installation.', role: 'accumulates', basis: 'stated' },
      { id: 'v_install', name: 'Installation rate', description: 'Homes installed each month.', role: 'rate', basis: 'inferred' },
    ],
    causalLinks: [
      { id: 'l1', fromId: 'v_wait', toId: 'v_install', polarity: '-', basis: 'inferred' },
      { id: 'l2', fromId: 'v_install', toId: 'v_wait', polarity: '+', basis: 'stated' },
    ],
    referenceModes: [{ id: 'rm1', variableId: 'v_wait', description: 'Waiting homes rising', trendSketch: 'up' }],
    assumptions: [{ id: 'as1', text: 'Installer capacity is fixed assumed' }],
  };

  test('snapshot carries boundary, hypothesis, role hints, links and loops', () => {
    const snap = draftSnapshot(draft);
    expect(snap.boundary).toEqual({ inside: 'Waiting homes, installer capacity', outside: 'Grant funding', leftOut: 'Contractor pricing' });
    expect(snap.dynamicHypothesis).toContain('installer capacity');
    expect(snap.elements.find(e => e.id === 'v_wait')).toMatchObject({ role: 'accumulates', basis: 'stated' });
    expect(snap.causalLinks[0]).toMatchObject({ from: 'Waiting homes', to: 'Installation rate', polarity: '-', basis: 'inferred' });
    expect(snap.loops).toHaveLength(1);
  });

  test('the formalisation prompt includes the transcript and draft snapshot', () => {
    const prompt = buildFillEquationsPrompt(
      [{ role: 'user', content: 'Waiting homes pile up because installers are slow.' }],
      null,
      draft,
    );
    expect(prompt).toContain('Person: Waiting homes pile up because installers are slow.');
    expect(prompt).toContain('INTERVIEW PICTURE TO FORMALISE');
    expect(prompt).toContain('"role": "accumulates"');
    expect(prompt).toContain('Contractor pricing');
    expect(prompt).toContain('Waiting homes rising');
    expect(prompt).toContain('First check the element kinds');
  });

  test('draftSnapshot clips a large draft and reports what it omitted', () => {
    const large = {
      variables: Array.from({ length: 8 }, (_, i) => ({ id: `v${i}`, name: `Element ${i}`, role: 'factor', description: 'x'.repeat(300) })),
      causalLinks: Array.from({ length: 6 }, (_, i) => ({ id: `l${i}`, fromId: `v${i}`, toId: `v${(i + 1) % 8}`, polarity: '+' })),
      referenceModes: Array.from({ length: 3 }, (_, i) => ({ id: `rm${i}`, variableId: 'v0', description: 'mode' })),
      assumptions: Array.from({ length: 3 }, (_, i) => ({ id: `as${i}`, text: 'assumption' })),
      openQuestions: Array.from({ length: 3 }, (_, i) => ({ id: `oq${i}`, text: 'question' })),
    };
    const snap = draftSnapshot(large, { maxElements: 3, maxLinks: 2, maxRecords: 1 });
    expect(snap.elements).toHaveLength(3);
    expect(snap.elements[0].description.length).toBeLessThanOrEqual(241);
    expect(snap.causalLinks).toHaveLength(2);
    expect(snap.referenceModes).toHaveLength(1);
    expect(snap.assumptions).toHaveLength(1);
    expect(snap.openQuestions).toHaveLength(1);
    expect(snap.omitted).toMatchObject({ elements: 5, causalLinks: 4, referenceModes: 2, assumptions: 2, openQuestions: 2 });
  });

  test('the per-turn extracted-state summary is bounded for a large draft', () => {
    const large = {
      variables: Array.from({ length: 100 }, (_, i) => ({ id: `v${i}`, name: `Variable ${i}`, role: 'factor' })),
      causalLinks: Array.from({ length: 100 }, (_, i) => ({ id: `l${i}`, fromId: `v${i}`, toId: `v${(i + 1) % 100}`, polarity: '+' })),
    };
    const summary = describeExtractedState(large);
    expect(summary).toContain('20 more variables omitted');
    expect(summary).toContain('20 more causal links omitted');
    expect(summary).toContain('v79');
    expect(summary).not.toContain('Variable 99');
  });
});

describe('mergeDraftExtras', () => {
  test('carries the draft records, mapped backing links and basis onto a Describe candidate', () => {
    const draft = {
      variables: [
        { id: 'v_wait', name: 'Waiting homes', description: 'Homes awaiting installation.', role: 'accumulates', basis: 'stated' },
        { id: 'v_install', name: 'Installation rate', description: 'Homes installed each month.', role: 'rate', basis: 'inferred' },
      ],
      causalLinks: [
        { id: 'l1', fromId: 'v_wait', toId: 'v_install', polarity: '-', basis: 'inferred' },
      ],
      referenceModes: [{ id: 'rm1', variableId: 'v_wait', description: 'Waiting homes rising', trendSketch: 'up' }],
      goals: [{ id: 'g1', label: 'Keep waiting low', variableId: 'v_wait', metric: 'stock final value', operator: '<=', target: 500 }],
      evidence: [{ id: 'ev1', name: 'Housing survey', type: 'data', description: 'Waiting list counts' }],
      assumptions: [{ id: 'as1', text: 'Installer capacity is fixed assumed' }],
      backingLinks: [
        { id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'variable', targetId: 'v_wait' },
        { id: 'bl2', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'l1' },
      ],
      openQuestions: [{ id: 'oq1', text: 'What limits installer capacity?' }],
    };
    // Describe renamed the ids (kept names); no causal link was returned.
    const candidate = {
      stocks: [{ id: 's_wait', name: 'Waiting homes', initialEquation: '100' }],
      flows: [{ id: 'f_install', name: 'Installation rate', equation: 'installs_per_month' }],
      auxiliaries: [], constants: [], causalLinks: [],
    };
    const merged = mergeDraftExtras(candidate, draft, {});
    expect(merged.causalLinks).toEqual([
      expect.objectContaining({ fromId: 's_wait', toId: 'f_install', polarity: '-', basis: 'inferred' }),
    ]);
    expect(merged.stocks[0].basis).toBe('stated');
    expect(merged.flows[0].basis).toBe('inferred');
    expect(merged.referenceModes[0]).toMatchObject({ id: 'rm1', variableId: 's_wait' });
    expect(merged.goals[0]).toMatchObject({ id: 'g1', variableId: 's_wait' });
    expect(merged.assumptions[0]).toMatchObject({ id: 'as1', name: 'Installer capacity is fixed' });
    expect(merged.backingLinks).toHaveLength(2);
    expect(merged.backingLinks.find(b => b.id === 'bl1').targetId).toBe('s_wait');
    expect(merged.backingLinks.find(b => b.id === 'bl2').targetId).toBe(merged.causalLinks[0].id);
    expect(merged.openQuestions).toEqual([{ id: 'oq1', text: 'What limits installer capacity?' }]);
  });

  test('does not retag a source model element that already existed', () => {
    const draft = {
      variables: [{ id: 'v_pop', name: 'Population', role: 'accumulates', basis: 'inferred' }],
    };
    const source = { stocks: [{ id: 'S_POP', name: 'Population', initialEquation: '10' }] };
    const candidate = { stocks: [{ id: 'S_POP', name: 'Population', initialEquation: '10' }] };
    const merged = mergeDraftExtras(candidate, draft, source);
    expect(merged.stocks[0].basis).toBeUndefined();
  });
});

describe('interview prompt: purpose and loops', () => {
  test('the extracted-state summary shows the purpose and the loops with signs', () => {
    const state = {
      purpose: 'Decide how many staff to hire',
      variables: [
        { id: 'a', name: 'Backlog', role: 'accumulates' },
        { id: 'b', name: 'Staff', role: 'factor' },
      ],
      causalLinks: [
        { id: 'l1', fromId: 'a', toId: 'b', polarity: '+' },
        { id: 'l2', fromId: 'b', toId: 'a', polarity: '-' },
      ],
    };
    const summary = describeExtractedState(state);
    expect(summary).toContain('Purpose: Decide how many staff to hire');
    expect(summary).toContain('B1 balancing: Backlog -(+)-> Staff -(-)-> Backlog');
    expect(describeExtractedState({})).toContain('Purpose: not stated yet');
  });

  test('purpose merges like the hypothesis and counts as progress once', () => {
    const first = mergeExtractedStateDelta(null, { purpose: ' Cut waiting ' });
    expect(first.state.purpose).toBe('Cut waiting');
    expect(first.deltaSize).toBe(1);
    expect(mergeExtractedStateDelta(first.state, { purpose: 'Cut waiting' }).deltaSize).toBe(0);
  });
});
