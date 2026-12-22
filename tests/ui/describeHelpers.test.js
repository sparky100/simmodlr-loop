import { describe, test, expect, beforeEach } from 'vitest';
import { normalizeModelVars, diffModels, prepareEffectiveProposal, guessesToAssumptions, quickTestRun, loadChat, saveChat, chatStorageKey } from '../../src/ui/ai-designer/describeHelpers.js';

import { STRATEGY_LIST } from '../../src/llm/interview/controller.js';
import { emptyExtractedState, remapDraftIds } from '../../src/llm/interview/strategyInterface.js';
import { buildFillEquationsPrompt } from '../../src/ui/interview-designer/interviewHelpers.js';

const base = () => ({
  name: 'm', stocks: [{ id: 's1', name: 'pop', units: 'people', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'births', units: 'people/year', equation: 'pop * rate', sourceStockId: null, destStockId: 's1' }],
  auxiliaries: [{ id: 'a1', name: 'pressure', equation: 'pop / 100' }],
  constants: [{ id: 'c1', name: 'rate', value: 0.1 }],
  tableFunctions: [], subscriptRanges: [], subModels: [], causalLinks: [],
  experimentDefaults: { startTime: 0, stopTime: 5, dt: 1, integrationMethod: 'euler' },
});

describe('normalizeModelVars', () => {
  test('fixes prefixed references in equations and per-element overrides', () => {
    const m = base();
    m.flows[0].equation = 'stock_pop * const_rate';
    m.auxiliaries[0].exceptEquations = { East: 'const_rate * 2' };
    normalizeModelVars(m);
    expect(m.flows[0].equation).toBe('pop * rate');
    expect(m.auxiliaries[0].exceptEquations.East).toBe('rate * 2');
  });
});

describe('diffModels: unnamed items read as words, not ids', () => {
  test('causal links show from → to with polarity, for added, changed and removed', () => {
    const cur = base();
    cur.causalLinks = [
      { id: 'cl_old', fromId: 's1', toId: 'a1', polarity: '+' },
      { id: 'cl_gone', fromId: 'c1', toId: 'f1', polarity: '-' },
      { id: 'cl_same', fromId: 'a1', toId: 'f1', polarity: '+' },
    ];
    const next = base();
    next.causalLinks = [
      { id: 'cl_new_1', fromId: 's1', toId: 'a1', polarity: '-' }, // same ends, new id, sign flipped
      { id: 'cl_new_2', fromId: 's1', toId: 'f1', polarity: 'unknown' },
      { id: 'cl_same', fromId: 'a1', toId: 'f1', polarity: '+' },
    ];
    const k = diffModels(cur, next).kinds.find(x => x.key === 'causalLinks');
    expect(k.added).toEqual(['pop → births (sign unknown)']);
    expect(k.changed).toEqual([{ name: 'pop → pressure (−)', what: ['polarity'] }]);
    expect(k.removed).toEqual(['rate → births (−)']);
    expect(k.unchanged).toBe(1);
    expect(JSON.stringify(k)).not.toMatch(/cl_/);
  });

  test('reference modes, goals and backing links are described by their variable or text', () => {
    const cur = base();
    const next = base();
    next.referenceModes = [{ id: 'rm_1797_3', variableId: 's1', description: 'grows then levels off' }];
    next.goals = [{ id: 'g_1797_4', label: 'Pop stays above 50', variableId: 's1' }];
    next.backingLinks = [{ id: 'bl_1797_5', targetId: 's1' }];
    const d = diffModels(cur, next);
    const added = key => d.kinds.find(x => x.key === key).added;
    expect(added('referenceModes')).toEqual(['pop: grows then levels off']);
    expect(added('goals')).toEqual(['Pop stays above 50']);
    expect(added('backingLinks')).toEqual(['Backing for pop']);
  });
});

describe('diffModels', () => {
  test('reports added, changed and removed across every kind, matching by id then name', () => {
    const cur = base();
    const next = base();
    next.flows[0].equation = 'pop * rate * 2';
    next.auxiliaries = [{ id: 'aX', name: 'pressure', equation: 'pop / 100' }]; // same name, new id → show id change
    next.constants = [];
    next.tableFunctions = [{ id: 't1', name: 'curve', xyData: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }];
    next.subscriptRanges = [{ id: 'r', name: 'Region', elements: ['A', 'B'] }];
    const { kinds, totals } = diffModels(cur, next);
    const k = key => kinds.find(x => x.key === key);
    expect(k('flows').changed).toEqual([{ name: 'births', what: ['equation'] }]);
    expect(k('auxiliaries').changed).toEqual([{ name: 'pressure', what: ['id'] }]);
    expect(k('constants').removed).toEqual(['rate']);
    expect(k('tableFunctions').added).toEqual(['curve']);
    expect(k('subscriptRanges').added).toEqual(['Region']);
    expect(totals).toEqual({ added: 2, changed: 2, removed: 1 });
  });

  test('reports material fields not in the old whitelist and model settings', () => {
    const cur = base(); const next = base();
    next.flows[0] = { ...next.flows[0], description: 'Review rate', subModelId: 'sm1', port: 'out' };
    next.constants[0] = { ...next.constants[0], min: 0, max: 1 };
    next.subModels = [{ id: 'sm1', name: 'Operations', description: 'Core processes' }];
    next.experimentDefaults = { ...next.experimentDefaults, dt: 0.5 };
    const diff = diffModels(cur, next);
    expect(diff.kinds.find(k => k.key === 'flows').changed[0].what).toEqual(['description', 'sub-model', 'port']);
    expect(diff.kinds.find(k => k.key === 'constants').changed[0].what).toEqual(['min', 'max']);
    expect(diff.kinds.find(k => k.key === 'subModels').added).toEqual(['Operations']);
    expect(diff.modelChanges).toContain('experimentDefaults');
  });

  test('reports model-level changes and causal links', () => {
    const a = base(), b = base();
    b.causalLinks = [{ id: 'l1', fromId: 's1', toId: 'f1', polarity: '+' }];
    b.description = 'A different system';
    const diff = diffModels(a, b);
    expect(diff.kinds.find(k => k.key === 'causalLinks').added).toEqual(['pop → births (+)']);
    expect(diff.modelChanges).toContain('description');
  });

  test('against an empty current model everything is added', () => {
    expect(diffModels({}, base()).totals).toEqual({ added: 4, changed: 0, removed: 0 });
  });
});

describe('prepareEffectiveProposal', () => {
  test('protects curated metadata and returns an effective model without guesses', () => {
    const source = base();
    source.evidence = [{ id: 'ev1', description: 'Actual source' }];
    source.outputGroups = [{ id: 'g1', name: 'Key results', variableIds: ['s1'] }];
    const candidate = { ...base(), evidence: [], outputGroups: [], parameterGuesses: ['rate estimated'] };
    const effective = prepareEffectiveProposal(candidate, source);
    expect(effective.evidence).toEqual(source.evidence);
    expect(effective.outputGroups).toEqual(source.outputGroups);
    expect(effective.parameterGuesses).toBeUndefined();
    expect(diffModels(source, effective).kinds.find(k => k.key === 'evidence').unchanged).toBe(1);
  });

  test('causal-link backfill is already included in the reviewed proposal', () => {
    const source = base();
    const candidate = base();
    const effective = prepareEffectiveProposal(candidate, source);
    expect(effective.causalLinks.some(link => link.fromId === 's1' && link.toId === 'f1')).toBe(true);
    expect(diffModels(source, effective).kinds.find(k => k.key === 'causalLinks').added.length).toBeGreaterThan(0);
  });
});

describe('Phase 4.4: all Interview strategies to Describe, validate and run', () => {
  for (const strategy of STRATEGY_LIST) {
    test(`${strategy.label}: preserves the promoted causal sketch, questions and evidence-free reference mode`, () => {
      // A real interview promotes a provisional, non-running skeleton.
      const extractedState = {
        ...emptyExtractedState(),
        stocks: [{ id: 'draft-stock', name: 'Population', units: 'people', initialEquation: '0' }],
        flows: [{ id: 'draft-flow', name: 'births', sourceId: null, destId: 'draft-stock' }],
        variables: [{ id: 'draft-rate', name: 'growth_rate', type: 'exogenous', value: 0 }],
        causalLinks: [
          { id: 'draft-link', fromId: 'draft-stock', toId: 'draft-rate', polarity: '+' },
        ],
        referenceModes: [{ id: 'draft-mode', variableId: 'draft-stock', description: 'population grows' }],
        assumptions: [{ id: 'draft-assumption', text: 'constant birth fraction', confidence: 0.5 }],
        backingLinks: [{ id: 'draft-backing', recordType: 'assumption', recordId: 'draft-assumption', targetType: 'reference_mode', targetId: 'draft-mode' }],
        openQuestions: [{ id: 'draft-question', text: 'Does migration matter?' }],
      };
      const transcript = [
        { role: 'user', content: 'A hypothetical population grows through births.' },
        { role: 'assistant', question: 'What drives growth?', content: 'What drives growth?' },
        { role: 'user', content: 'Assume birth rate stays fixed for now.' },
      ];
      const draft = strategy.extractModel({ transcript, extractedState });
      const promoted = remapDraftIds(draft);
      const stockId = promoted.stocks[0].id;
      const source = {
        ...base(), name: 'Interview prototype',
        stocks: promoted.stocks, flows: promoted.flows,
        auxiliaries: promoted.auxiliaries, constants: promoted.constants,
        causalLinks: promoted.causalLinks, referenceModes: promoted.referenceModes,
        assumptions: promoted.assumptions, backingLinks: promoted.backingLinks,
        evidence: promoted.evidence, openQuestions: promoted.openQuestions,
      };
      expect(source.causalLinks).toHaveLength(1);
      const handoff = buildFillEquationsPrompt(transcript);
      expect(handoff).toContain('Assume birth rate stays fixed');
      expect(handoff).toContain('parameterGuesses');
      // Simulate Describe responding with valid equations but forgetting
      // the non-equation, conceptual link and other Interview metadata.
      const candidate = {
        ...source,
        stocks: [{ ...source.stocks[0], initialEquation: '100' }],
        flows: [{ ...source.flows[0], units: 'people/year', equation: 'Population * growth_rate' }],
        constants: [{ ...source.constants[0], value: 0.05, units: '1/year' }],
        causalLinks: [], referenceModes: [], assumptions: [],
        backingLinks: [], openQuestions: [], evidence: [],
        experimentDefaults: { startTime: 0, stopTime: 5, dt: 0.25, timeUnit: 'year', integrationMethod: 'euler', outputVariables: [stockId] },
        parameterGuesses: ['birth fraction of five percent per year'],
      };
      const effective = prepareEffectiveProposal(candidate, source, { preserveInterviewLinks: true });
      expect(effective.stocks[0].id).toBe(stockId);
      expect(effective.flows[0].destStockId).toBe(stockId);
      expect(effective.causalLinks).toEqual(expect.arrayContaining(source.causalLinks));
      expect(effective.referenceModes).toEqual(source.referenceModes);
      expect(effective.assumptions).toEqual(source.assumptions);
      expect(effective.backingLinks).toEqual(source.backingLinks);
      expect(effective.openQuestions).toEqual(source.openQuestions);
      expect(effective.evidence).toEqual([]);
      expect(effective.parameterGuesses).toBeUndefined();
      expect(quickTestRun(effective).status).toBe('ok');
    });
  }

  test('Interview polarity and backing-linked ID win over a conflicting Describe edge', () => {
    const source = base();
    source.causalLinks = [{ id: 'interview-link', fromId: 's1', toId: 'a1', polarity: '-', delay: 'long' }];
    source.assumptions = [{ id: 'as1', text: 'Higher population reduces pressure', confidence: 0.5 }];
    source.backingLinks = [{ id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'interview-link' }];
    const candidate = {
      ...base(),
      causalLinks: [
        { id: 'hallucinated-link', fromId: 's1', toId: 'a1', polarity: '+' },
        { id: 'new-edge', fromId: 'c1', toId: 'f1', polarity: '+' },
      ],
      assumptions: [], backingLinks: [],
    };
    const effective = prepareEffectiveProposal(candidate, source, { preserveInterviewLinks: true });
    const pair = effective.causalLinks.filter(link => link.fromId === 's1' && link.toId === 'a1');
    expect(pair).toEqual(source.causalLinks);
    expect(effective.causalLinks).toEqual(expect.arrayContaining([{ id: 'new-edge', fromId: 'c1', toId: 'f1', polarity: '+' }]));
    expect(effective.backingLinks[0].targetId).toBe('interview-link');
    // In a normal Describe edit the explicit proposal is not overridden.
    const ordinary = prepareEffectiveProposal(candidate, source);
    expect(ordinary.causalLinks.find(link => link.id === 'hallucinated-link')?.polarity).toBe('+');
  });

  test('does not reintroduce orphaned Interview causal links when endpoints were removed', () => {
    const source = base();
    source.causalLinks = [{ id: 'hyp1', fromId: 's1', toId: 'a1', polarity: '-' }];
    const candidate = { ...base(), auxiliaries: [], causalLinks: [] };
    const effective = prepareEffectiveProposal(candidate, source, { preserveInterviewLinks: true });
    expect(effective.causalLinks.some(link => link.id === 'hyp1')).toBe(false);
  });
});

describe('guessesToAssumptions', () => {
  test('turns each non-empty guess into an uncontested assumption with its own id and meaningful name', () => {
    const out = guessesToAssumptions([
      'birth rate 10%',
      ' ',
      'units are people',
      'Population of 100,000 assumed',
      'Contact rate: 0.5 per day assumed',
    ]);
    expect(out.map(a => a.text)).toEqual([
      'birth rate 10%', 'units are people', 'Population of 100,000 assumed', 'Contact rate: 0.5 per day assumed',
    ]);
    expect(new Set(out.map(a => a.id)).size).toBe(4);
    expect(out[0]).toMatchObject({ name: 'Birth rate 10%', contested: false, confidence: 0.5 });
    expect(out[1].name).toBe('Units are people');
    expect(out[2].name).toBe('Population of 100,000');
    expect(out[3].name).toBe('Contact rate');
    expect(out.every(a => a.name && !a.name.startsWith('as_'))).toBe(true);
  });

  test('keeps duplicate guess names distinguishable', () => {
    const out = guessesToAssumptions(['Contact rate 0.5', 'Contact rate 0.5']);
    expect(out.map(a => a.name)).toEqual(['Contact rate 0.5', 'Contact rate 0.5 (2)']);
  });
});

describe('quickTestRun', () => {
  test('ok when the model runs cleanly', () => {
    expect(quickTestRun(base()).status).toBe('ok');
  });

  test('flags a stock that goes negative', () => {
    const m = base();
    m.flows[0] = { ...m.flows[0], equation: 'pop * 2', sourceStockId: 's1', destStockId: null };
    const run = quickTestRun(m);
    expect(run.status).toBe('issues');
    expect(run.issues[0]).toMatch(/pop goes negative at t=/);
  });

  test('reports a model that stops with an engine error, with the engine’s own explanation', () => {
    const m = base();
    m.auxiliaries[0].equation = 'pop / 0';
    const run = quickTestRun(m);
    expect(run.status).toBe('failed');
    expect(run.message).toMatch(/didn't run: Division by zero/);
  });

  test('flags a negative starting stock at the initial time point', () => {
    const m = base();
    m.stocks[0].initialEquation = '-5';
    const run = quickTestRun(m);
    expect(run.status).toBe('issues');
    expect(run.issues.some(message => /pop goes negative at t=0/.test(message))).toBe(true);
  });

  test.each([
    ['zero dt', { dt: 0 }],
    ['negative dt', { dt: -1 }],
    ['non-numeric dt', { dt: 'not-a-number' }],
    ['infinite dt', { dt: Infinity }],
    ['reversed horizon', { startTime: 10, stopTime: 5 }],
    ['equal start and stop', { startTime: 5, stopTime: 5 }],
    ['non-numeric start', { startTime: 'not-a-number' }],
    ['non-numeric stop', { stopTime: 'not-a-number' }],
  ])('rejects invalid quick-test settings: %s', (_name, settings) => {
    const m = base();
    m.experimentDefaults = { ...m.experimentDefaults, ...settings };
    const run = quickTestRun(m);
    expect(run.status).toBe('failed');
    expect(run.message).toMatch(/start and stop times must be finite/);
  });

  test('skips models with too many steps', () => {
    const m = base();
    m.experimentDefaults = { startTime: 0, stopTime: 1e6, dt: 0.01 };
    expect(quickTestRun(m).status).toBe('skipped');
  });
});

describe('chat persistence', () => {
  beforeEach(() => localStorage.clear());
  test('saves per model and loads it back; an empty chat removes the entry', () => {
    saveChat('m1', [{ role: 'user', content: 'hi' }]);
    expect(loadChat('m1')).toEqual([{ role: 'user', content: 'hi' }]);
    expect(loadChat('m2')).toEqual([]);
    saveChat('m1', []);
    expect(localStorage.getItem(chatStorageKey('m1'))).toBeNull();
  });
});


describe('explicit loop naming proposals', () => {
  test('names are reviewed, unrelated names preserved, transient proposals removed', () => {
    const source={...base(),loopNames:{stale:'Author mechanism'}};
    const next=prepareEffectiveProposal({...base(),loopNames:{fake:'Unreviewed'},loopNameChanges:[{path:['pop','births'],name:'Population growth'}]},source);
    expect(Object.values(next.loopNames)).toEqual(expect.arrayContaining(['Author mechanism','Population growth']));
    expect(next.loopNames).not.toHaveProperty('fake');
    expect(next).not.toHaveProperty('loopNameChanges');
    expect(diffModels(source,next).modelChanges).toContain('loopNames');
    expect(()=>prepareEffectiveProposal({...base(),loopNameChanges:[{path:['rate','births'],name:'Invalid'}]},source)).toThrow();
  });
});
