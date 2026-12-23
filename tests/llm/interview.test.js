import { describe, test, expect } from 'vitest';
import {
  emptyExtractedState,
  mergeExtractedStateDelta,
  normaliseExtractedKinds,
  collapseFormalisedVariables,
  defaultIsConverged,
  defaultExtractModel,
  remapDraftIds,
  STRATEGY_IDS,
} from '../../src/llm/interview/strategyInterface.js';
import { STRATEGIES, STRATEGY_LIST, getStrategy, suggestSwitch } from '../../src/llm/interview/controller.js';
import * as referenceModeFirst from '../../src/llm/interview/strategies/referenceModeFirst.js';
import * as causalMapping from '../../src/llm/interview/strategies/causalMapping.js';
import * as structuralIceberg from '../../src/llm/interview/strategies/structuralIceberg.js';
import { describeExtractedState, responseFormatInstructions } from '../../src/llm/interview/sharedInstructions.js';

describe('mergeExtractedStateDelta', () => {
  test('appends new items and counts them', () => {
    const { state, deltaSize } = mergeExtractedStateDelta(emptyExtractedState(), {
      variables: [{ id: 'v1', name: 'sales', type: 'auxiliary' }],
      causalLinks: [{ id: 'cl1', fromId: 'v1', toId: 'v2', polarity: '+' }],
    });
    expect(deltaSize).toBe(2);
    expect(state.variables).toHaveLength(1);
    expect(state.causalLinks).toHaveLength(1);
  });

  test('an item with an existing id replaces (corrects) it in place, not appends', () => {
    const first = mergeExtractedStateDelta(emptyExtractedState(), {
      variables: [{ id: 'v1', name: 'sales', type: 'auxiliary' }],
    }).state;
    const { state, deltaSize } = mergeExtractedStateDelta(first, {
      variables: [{ id: 'v1', name: 'sales revenue', type: 'auxiliary' }],
    });
    expect(deltaSize).toBe(1);
    expect(state.variables).toHaveLength(1);
    expect(state.variables[0].name).toBe('sales revenue');
  });

  test('an empty or missing delta key leaves that list untouched', () => {
    const first = mergeExtractedStateDelta(emptyExtractedState(), {
      stocks: [{ id: 's1', name: 'inventory' }],
    }).state;
    const { state, deltaSize } = mergeExtractedStateDelta(first, { evidence: [] });
    expect(deltaSize).toBe(0);
    expect(state.stocks).toHaveLength(1);
  });

  test('partial corrections preserve captured metadata and only real changes count', () => {
    const original = mergeExtractedStateDelta(emptyExtractedState(), {
      stocks: [{ id: 's1', name: 'Population', units: 'people', initialEquation: '100' }],
      causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }],
    }).state;
    const changed = mergeExtractedStateDelta(original, {
      stocks: [{ id: 's1', name: 'Residents' }],
      causalLinks: [{ id: 'cl1', polarity: '-' }],
    });
    expect(changed.deltaSize).toBe(2);
    expect(changed.state.stocks[0]).toEqual({
      id: 's1', name: 'Residents', units: 'people', initialEquation: '100',
    });
    expect(changed.state.causalLinks[0]).toEqual({
      id: 'cl1', fromId: 's1', toId: 'f1', polarity: '-',
    });
    const redundant = mergeExtractedStateDelta(changed.state, {
      stocks: [{ id: 's1', name: 'Residents' }],
    });
    expect(redundant.deltaSize).toBe(0);
  });

  test('replaying an unchanged extracted element is not counted as progress', () => {
    const initial = mergeExtractedStateDelta(emptyExtractedState(), {
      stocks: [{ id: 's1', name: 'Population', units: 'people' }],
      causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }],
    }).state;
    const repeated = mergeExtractedStateDelta(initial, {
      stocks: [{ id: 's1', name: 'Population', units: 'people' }],
      causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }],
    });
    expect(repeated.deltaSize).toBe(0);
    expect(repeated.state).toEqual(initial);
    const reordered = mergeExtractedStateDelta(initial, {
      stocks: [{ units: 'people', name: 'Population', id: 's1' }],
      causalLinks: [{ polarity: '+', toId: 'f1', fromId: 's1', id: 'cl1' }],
    });
    expect(reordered.deltaSize).toBe(0); // key order is not a model change
  });

  test('real corrections count once and retain unrelated extracted records', () => {
    const initial = mergeExtractedStateDelta(emptyExtractedState(), {
      referenceModes: [{ id: 'rm1', variableId: 's1', trendSketch: 'steady growth' }],
      stocks: [{ id: 's1', name: 'Population', units: 'people' }],
      assumptions: [{ id: 'as1', text: 'rate stays constant' }],
    }).state;
    const changed = mergeExtractedStateDelta(initial, {
      referenceModes: [{ id: 'rm1', variableId: 's1', trendSketch: 'growth then plateau' }],
      stocks: [{ id: 's1', name: 'Population', units: 'people' }],
    });
    expect(changed.deltaSize).toBe(1);
    expect(changed.state.referenceModes[0].trendSketch).toBe('growth then plateau');
    expect(changed.state.assumptions).toEqual(initial.assumptions);
  });

  test('three verbatim repeated turns can converge without demanding more evidence', () => {
    const first = mergeExtractedStateDelta(emptyExtractedState(), {
      stocks: [{ id: 's1', name: 'Population' }],
      referenceModes: [{ id: 'rm1', variableId: 's1', trendSketch: 'grows' }],
    });
    let current = first.state;
    const recentDeltaSizes = [first.deltaSize];
    for (let n = 0; n < 3; n++) {
      const next = mergeExtractedStateDelta(current, {
        stocks: [{ id: 's1', name: 'Population' }],
        referenceModes: [{ id: 'rm1', variableId: 's1', trendSketch: 'grows' }],
      });
      current = next.state;
      recentDeltaSizes.push(next.deltaSize);
    }
    expect(recentDeltaSizes).toEqual([2, 0, 0, 0]);
    for (const strategy of STRATEGY_LIST) {
      expect(strategy.isConverged({ recentDeltaSizes, extractedState: current })).toBe(true);
      const draft = strategy.extractModel({ extractedState: current });
      expect(draft.stocks).toHaveLength(1);
      expect(draft.referenceModes).toHaveLength(1);
      expect(draft.evidence).toEqual([]);
      expect(draft.backingLinks).toEqual([]);
    }
  });

  test('backingLinks merge the same generic way as every other list', () => {
    const first = mergeExtractedStateDelta(emptyExtractedState(), {
      evidence: [{ id: 'ev1', type: 'data', description: 'sales report' }],
      backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'causal_link', targetId: 'cl1' }],
    }).state;
    expect(first.backingLinks).toHaveLength(1);
    expect(first.backingLinks[0].targetId).toBe('cl1');
  });

  test('a stock that formalises an earlier candidate variable leaves one element, not two', () => {
    const first = mergeExtractedStateDelta(emptyExtractedState(), {
      variables: [{ id: 'v_pop', name: 'Population', type: 'auxiliary' }],
      causalLinks: [{ id: 'cl1', fromId: 'v_pop', toId: 'v_births', polarity: '+' }],
    });
    const second = mergeExtractedStateDelta(first.state, {
      stocks: [{ id: 's_pop', name: 'Population' }],
    });
    expect(second.state.stocks).toHaveLength(1);
    expect(second.state.variables).toEqual([]);
    expect(second.state.causalLinks[0].fromId).toBe('s_pop');
    expect(second.deltaSize).toBe(1);
  });

  test('a turn that only re-adds a formalised variable is not progress', () => {
    const state = mergeExtractedStateDelta(emptyExtractedState(), {
      stocks: [{ id: 's_pop', name: 'Population' }],
    }).state;
    const repeat = mergeExtractedStateDelta(state, {
      variables: [{ id: 'v_pop', name: 'population', type: 'auxiliary' }],
    });
    expect(repeat.state.variables).toEqual([]);
    expect(repeat.deltaSize).toBe(0);
  });
});

describe('collapseFormalisedVariables', () => {
  const stateWith = extra => ({ ...emptyExtractedState(), ...extra });

  test('a candidate variable formalised as a stock is dropped and its causal links follow the stock', () => {
    const collapsed = collapseFormalisedVariables(stateWith({
      stocks: [{ id: 's_pop', name: 'Population' }],
      variables: [{ id: 'v_pop', name: 'population', type: 'auxiliary' }],
      causalLinks: [{ id: 'cl1', fromId: 'v_pop', toId: 'v_births', polarity: '+' }],
    }));
    expect(collapsed.variables).toEqual([]);
    expect(collapsed.stocks).toHaveLength(1);
    expect(collapsed.causalLinks[0]).toMatchObject({ id: 'cl1', fromId: 's_pop', toId: 'v_births' });
  });

  test('the stock inherits the candidate description when it has none of its own', () => {
    const collapsed = collapseFormalisedVariables(stateWith({
      stocks: [{ id: 's_pop', name: 'Population' }],
      variables: [{ id: 'v_pop', name: 'Population', type: 'auxiliary', description: '  The people living in the region.  ' }],
    }));
    expect(collapsed.stocks[0].description).toBe('The people living in the region.');
  });

  test('a description the stock already has wins over the candidate\'s', () => {
    const collapsed = collapseFormalisedVariables(stateWith({
      stocks: [{ id: 's_pop', name: 'Population', description: 'Residents counted each year.' }],
      variables: [{ id: 'v_pop', name: 'Population', type: 'auxiliary', description: 'stale' }],
    }));
    expect(collapsed.stocks[0].description).toBe('Residents counted each year.');
  });

  test('a variable re-emitted under the same id as a stock is dropped too', () => {
    const collapsed = collapseFormalisedVariables(stateWith({
      stocks: [{ id: 'x1', name: 'Population' }],
      variables: [{ id: 'x1', name: 'People', type: 'auxiliary' }],
    }));
    expect(collapsed.variables).toEqual([]);
    expect(collapsed.stocks).toHaveLength(1);
  });

  test('reference modes and backing links follow the stock; a feedback-loop target is left alone', () => {
    const collapsed = collapseFormalisedVariables(stateWith({
      stocks: [{ id: 's_pop', name: 'Population' }],
      variables: [{ id: 'v_pop', name: 'Population', type: 'auxiliary' }],
      referenceModes: [{ id: 'rm1', variableId: 'v_pop', trendSketch: 'up' }],
      backingLinks: [
        { id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'variable', targetId: 'v_pop' },
        { id: 'bl2', recordType: 'evidence', recordId: 'ev1', targetType: 'feedback_loop', targetId: 'loop-1' },
      ],
    }));
    expect(collapsed.referenceModes[0].variableId).toBe('s_pop');
    expect(collapsed.backingLinks[0].targetId).toBe('s_pop');
    expect(collapsed.backingLinks[1].targetId).toBe('loop-1');
  });

  test('unrelated variables are untouched, and nothing is renamed when there is no duplicate', () => {
    const before = stateWith({
      stocks: [{ id: 's_pop', name: 'Population' }],
      variables: [{ id: 'v_dr', name: 'death rate', type: 'auxiliary', description: 'Deaths per person per year.' }],
      causalLinks: [{ id: 'cl1', fromId: 'v_dr', toId: 's_pop', polarity: '-' }],
    });
    expect(collapseFormalisedVariables(before)).toEqual(before);
  });

  test('a flow endpoint naming a dropped variable follows the surviving stock', () => {
    const collapsed = collapseFormalisedVariables(stateWith({
      stocks: [{ id: 's_pop', name: 'Population' }],
      flows: [{ id: 'f_births', name: 'Births', destId: 'v_pop' }],
      variables: [{ id: 'v_pop', name: 'Population', type: 'auxiliary' }],
    }));
    expect(collapsed.variables).toEqual([]);
    expect(collapsed.flows[0].destId).toBe('s_pop');
  });
});

describe('normaliseExtractedKinds', () => {
  const stateWith = extra => ({ ...emptyExtractedState(), ...extra });

  test('a variable with a missing or unexpected type stays an auxiliary instead of disappearing', () => {
    const normalised = normaliseExtractedKinds(stateWith({
      variables: [
        { id: 'v1', name: 'birth rate' },
        { id: 'v2', name: 'dependency ratio', type: 'computed' },
      ],
    }));
    expect(normalised.variables).toHaveLength(2);
    expect(normalised.variables.every(v => v.type === 'auxiliary')).toBe(true);
  });

  test('a variable typed stock or flow moves into its list, and parameter aliases become constants', () => {
    const normalised = normaliseExtractedKinds(stateWith({
      variables: [
        { id: 'v_pop', name: 'Population', type: 'stock', description: 'People in the region.', units: 'people', value: 100 },
        { id: 'v_births', name: 'Births', type: 'flow', description: 'People born each year.', units: 'people/year', destId: 'v_pop' },
        { id: 'v_policy', name: 'tax rate', type: 'parameter', value: 0.2, units: 'fraction' },
      ],
    }));
    expect(normalised.variables).toEqual([{ id: 'v_policy', name: 'tax rate', type: 'exogenous', value: 0.2, units: 'fraction' }]);
    expect(normalised.stocks).toHaveLength(1);
    expect(normalised.stocks[0]).toMatchObject({ id: 'v_pop', name: 'Population', units: 'people', initialEquation: '0', description: 'People in the region.' });
    expect(normalised.flows).toHaveLength(1);
    expect(normalised.flows[0]).toMatchObject({ id: 'v_births', name: 'Births', destId: 'v_pop', equation: '0' });
  });

  test('a flow pointing at a candidate variable makes that quantity a stock rather than a dangling endpoint', () => {
    const normalised = normaliseExtractedKinds(stateWith({
      variables: [
        { id: 'v_pop', name: 'Population', type: 'auxiliary', description: 'People in the region.' },
        { id: 'v_rate', name: 'birth rate', type: 'auxiliary' },
      ],
      flows: [
        { id: 'f_births', name: 'Births', destId: 'v_pop' },
        { id: 'f_deaths', name: 'Deaths', sourceId: 'v_pop' },
      ],
    }));
    expect(normalised.variables.map(v => v.id)).toEqual(['v_rate']);
    expect(normalised.stocks).toHaveLength(1);
    expect(normalised.stocks[0]).toMatchObject({ id: 'v_pop', name: 'Population', description: 'People in the region.' });
    expect(normalised.flows).toHaveLength(2);
  });

  test('an endpoint whose variable shares a name with an existing stock waits for the collapse guard', () => {
    const normalised = normaliseExtractedKinds(stateWith({
      stocks: [{ id: 's_pop', name: 'Population' }],
      variables: [{ id: 'v_pop', name: 'Population', type: 'auxiliary' }],
      flows: [{ id: 'f_births', name: 'Births', destId: 'v_pop' }],
    }));
    const collapsed = collapseFormalisedVariables(normalised);
    expect(collapsed.stocks).toHaveLength(1);
    expect(collapsed.variables).toEqual([]);
    expect(collapsed.flows[0].destId).toBe('s_pop');
  });
});


describe('defaultIsConverged', () => {
  test('false with fewer than 3 recorded turns', () => {
    expect(defaultIsConverged({ recentDeltaSizes: [0, 0] })).toBe(false);
  });

  test('false if any of the last 3 turns had new elements', () => {
    expect(defaultIsConverged({ recentDeltaSizes: [3, 0, 1, 0] })).toBe(false);
  });

  test('true after 3 consecutive turns with zero new elements', () => {
    expect(defaultIsConverged({ recentDeltaSizes: [4, 2, 0, 0, 0] })).toBe(true);
  });
});

describe('defaultExtractModel', () => {
  test('promotes an auxiliary-typed variable into auxiliaries, exogenous into constants', () => {
    const sessionState = {
      extractedState: {
        ...emptyExtractedState(),
        variables: [
          { id: 'v1', name: 'contact_rate', type: 'auxiliary' },
          { id: 'v2', name: 'population', type: 'exogenous', value: 10000 },
        ],
      },
    };
    const model = defaultExtractModel(sessionState);
    expect(model.auxiliaries).toHaveLength(1);
    expect(model.auxiliaries[0].name).toBe('contact_rate');
    expect(model.constants).toHaveLength(1);
    expect(model.constants[0].name).toBe('population');
    expect(model.constants[0].value).toBe(10000);
  });

  test('Interview schema asks for readable assumption and evidence names', async () => {
    const { STRATEGY_LIST } = await import('../../src/llm/interview/controller.js');
    for (const s of STRATEGY_LIST) {
      const p = s.buildTurnPrompt({ extractedState: {}, transcript: [] }, 'hello');
      expect(p).toContain('"assumptions": [{"id": "...", "name": "...", "text": "...", "contested": false, "confidence": 0}]');
      expect(p).toContain('"evidence": [{"id": "...", "name": "...", "type":');
      expect(p).toContain('Give every evidence and assumption record a short, readable "name"');
    }
  });

  test('defaultExtractModel gives an unnamed assumption a readable fallback name', () => {
    const model = defaultExtractModel({
      extractedState: {
        stocks: [{ id: 's1', name: 'Population' }],
        assumptions: [{ id: 'as1', text: 'Population of 100,000 assumed', contested: false, confidence: 0.5 }],
      },
    });
    expect(model.assumptions[0].name).toBe('Population of 100,000');
  });

  test('carries stocks, flows, causalLinks, referenceModes, evidence, assumptions, backingLinks, openQuestions through', () => {
    const sessionState = {
      extractedState: {
        ...emptyExtractedState(),
        stocks: [{ id: 's1', name: 'inventory' }],
        flows: [{ id: 'f1', name: 'shipments', sourceId: null, destId: 's1' }],
        causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '+' }],
        referenceModes: [{ id: 'rm1', variableId: 's1', description: 'declining', trendSketch: 'down' }],
        evidence: [{ id: 'ev1', type: 'data', description: 'sales report' }],
        assumptions: [{ id: 'as1', text: 'demand is steady', contested: false, confidence: 0.5 }],
        backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'causal_link', targetId: 'cl1' }],
        openQuestions: [{ id: 'oq1', text: 'what drives seasonal demand?' }],
      },
    };
    const model = defaultExtractModel(sessionState);
    expect(model.stocks[0].name).toBe('inventory');
    expect(model.flows[0].name).toBe('shipments');
    expect(model.causalLinks).toEqual(sessionState.extractedState.causalLinks);
    expect(model.referenceModes).toEqual(sessionState.extractedState.referenceModes);
    expect(model.evidence).toEqual(sessionState.extractedState.evidence);
    expect(model.assumptions).toEqual(sessionState.extractedState.assumptions.map(a => ({ ...a, name: 'Demand is steady' })));
    expect(model.backingLinks).toEqual(sessionState.extractedState.backingLinks);
    expect(model.openQuestions).toEqual(sessionState.extractedState.openQuestions);
  });

  test('carries each element\'s description into the promoted model, flows included', () => {
    const model = defaultExtractModel({
      extractedState: {
        ...emptyExtractedState(),
        stocks: [{ id: 's1', name: 'Population', description: ' The people living in the region. ' }],
        flows: [{ id: 'f1', name: 'Births', units: 'people/year', description: 'People born each year.' }],
      },
    });
    expect(model.stocks[0].description).toBe('The people living in the region.');
    expect(model.flows[0].description).toBe('People born each year.');
    expect(model.flows[0].units).toBe('people/year');
  });

  test('an older saved session holding both a candidate variable and the stock it became promotes one element', () => {
    const model = defaultExtractModel({
      extractedState: {
        ...emptyExtractedState(),
        stocks: [{ id: 's_pop', name: 'Population' }],
        variables: [
          { id: 'v_pop', name: 'Population', type: 'auxiliary', description: 'The people living in the region.' },
          { id: 'v_births', name: 'Births', type: 'auxiliary', description: 'People born each year.' },
        ],
        causalLinks: [{ id: 'cl1', fromId: 'v_pop', toId: 'v_births', polarity: '+' }],
      },
    });
    expect(model.stocks).toHaveLength(1);
    expect(model.auxiliaries).toHaveLength(1);
    expect(model.auxiliaries[0].name).toBe('Births');
    expect(model.stocks[0].description).toBe('The people living in the region.');
    expect(model.causalLinks[0].fromId).toBe('s_pop');
  });

  test('unknown variable types promote as auxiliaries, and stock/flow-typed variables promote under their kind', () => {
    const model = defaultExtractModel({
      extractedState: {
        ...emptyExtractedState(),
        variables: [
          { id: 'v_rate', name: 'birth rate', description: 'Births per person per year.' },
          { id: 'v_pop', name: 'Population', type: 'stock', description: 'People living in the region.' },
          { id: 'v_births', name: 'Births', type: 'flow', description: 'People born each year.', destId: 'v_pop' },
        ],
      },
    });
    expect(model.auxiliaries.map(a => a.name)).toEqual(['birth rate']);
    expect(model.stocks.map(s => s.name)).toEqual(['Population']);
    expect(model.flows.map(f => f.name)).toEqual(['Births']);
    expect(model.flows[0].destStockId).toBe('v_pop');
  });
});

describe('remapDraftIds', () => {
  function draft() {
    return {
      stocks: [{ id: 's1', name: 'inventory' }],
      flows: [{ id: 'f1', name: 'shipments', sourceStockId: null, destStockId: 's1' }],
      auxiliaries: [{ id: 'a1', name: 'contact_rate' }],
      constants: [],
      causalLinks: [
        { id: 'cl1', fromId: 'a1', toId: 'f1', polarity: '+' },
      ],
      referenceModes: [{ id: 'rm1', variableId: 's1', description: 'declining' }],
      evidence: [{ id: 'ev1', type: 'data', description: 'sales report' }],
      assumptions: [{ id: 'as1', text: 'demand is steady', contested: false, confidence: 0.5 }],
      backingLinks: [
        { id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'causal_link', targetId: 'cl1' },
        { id: 'bl2', recordType: 'assumption', recordId: 'as1', targetType: 'reference_mode', targetId: 'rm1' },
      ],
      openQuestions: [{ id: 'oq1', text: 'what drives seasonal demand?' }],
    };
  }

  test('every element gets a fresh id, none reused from the draft', () => {
    const original = draft();
    const originalIds = new Set([
      ...original.stocks, ...original.flows, ...original.auxiliaries, ...original.constants,
      ...original.causalLinks, ...original.referenceModes, ...original.evidence,
      ...original.assumptions, ...original.backingLinks, ...original.openQuestions,
    ].map(x => x.id));
    const remapped = remapDraftIds(original);
    const remappedIds = [
      ...remapped.stocks, ...remapped.flows, ...remapped.auxiliaries, ...remapped.constants,
      ...remapped.causalLinks, ...remapped.referenceModes, ...remapped.evidence,
      ...remapped.assumptions, ...remapped.backingLinks, ...remapped.openQuestions,
    ].map(x => x.id);
    expect(new Set(remappedIds).size).toBe(remappedIds.length); // no internal collisions
    for (const id of remappedIds) expect(originalIds.has(id)).toBe(false); // none reused
  });

  test('cross-references are rewritten consistently to the new ids', () => {
    const remapped = remapDraftIds(draft());
    const newStockId = remapped.stocks[0].id;
    const newFlowId = remapped.flows[0].id;
    const newAuxId = remapped.auxiliaries[0].id;
    const newEvidenceId = remapped.evidence[0].id;
    const newAssumptionId = remapped.assumptions[0].id;
    const newLinkId = remapped.causalLinks[0].id;
    const newRefModeId = remapped.referenceModes[0].id;

    expect(remapped.flows[0].destStockId).toBe(newStockId);
    expect(remapped.causalLinks[0].fromId).toBe(newAuxId);
    expect(remapped.causalLinks[0].toId).toBe(newFlowId);
    expect(remapped.referenceModes[0].variableId).toBe(newStockId);

    const evidenceLink = remapped.backingLinks.find(a => a.recordType === 'evidence');
    expect(evidenceLink.recordId).toBe(newEvidenceId);
    expect(evidenceLink.targetId).toBe(newLinkId);

    const assumptionLink = remapped.backingLinks.find(a => a.recordType === 'assumption');
    expect(assumptionLink.recordId).toBe(newAssumptionId);
    expect(assumptionLink.targetId).toBe(newRefModeId);
  });

  test('a null/absent reference stays null, not rewritten to undefined', () => {
    const remapped = remapDraftIds(draft());
    expect(remapped.flows[0].sourceStockId).toBeNull();
  });

  test('a feedback_loop backing-link target passes through unresolved (not a draft id)', () => {
    const d = draft();
    d.backingLinks.push({ id: 'bl3', recordType: 'assumption', recordId: 'as1', targetType: 'feedback_loop', targetId: 'cl1|cl2' });
    const remapped = remapDraftIds(d);
    const loopLink = remapped.backingLinks.find(a => a.targetType === 'feedback_loop');
    expect(loopLink.targetId).toBe('cl1|cl2');
  });

  test('dropped counts are all zero when every cross-reference resolves', () => {
    const remapped = remapDraftIds(draft());
    expect(remapped.dropped).toEqual({ goals: 0, causalLinks: 0, backingLinks: 0, unattachedReferenceModes: 0 });
  });

  test('an unresolvable referenceModes.variableId is nulled, not passed through — the reference mode itself survives, unattached', () => {
    const d = draft();
    d.referenceModes[0].variableId = 'var_invented_by_the_llm';
    const remapped = remapDraftIds(d);
    expect(remapped.referenceModes).toHaveLength(1);
    expect(remapped.referenceModes[0].variableId).toBeNull();
    expect(remapped.dropped.unattachedReferenceModes).toBe(1);
  });

  test('a referenceModes entry with no variableId at all is not counted as unattached (nothing was dropped)', () => {
    const d = draft();
    d.referenceModes[0].variableId = null;
    const remapped = remapDraftIds(d);
    expect(remapped.referenceModes[0].variableId).toBeNull();
    expect(remapped.dropped.unattachedReferenceModes).toBe(0);
  });

  test('a causalLink whose fromId cannot resolve is dropped entirely, not promoted with a null end', () => {
    const d = draft();
    d.causalLinks[0].fromId = 'invented_variable_name';
    const remapped = remapDraftIds(d);
    expect(remapped.causalLinks).toHaveLength(0);
    expect(remapped.dropped.causalLinks).toBe(1);
  });

  test('a causalLink whose toId cannot resolve is dropped entirely', () => {
    const d = draft();
    d.causalLinks[0].toId = 'invented_variable_name';
    const remapped = remapDraftIds(d);
    expect(remapped.causalLinks).toHaveLength(0);
    expect(remapped.dropped.causalLinks).toBe(1);
  });

  test('a backingLink whose recordId cannot resolve is dropped entirely', () => {
    const d = draft();
    d.backingLinks[0].recordId = 'invented_evidence_id';
    const remapped = remapDraftIds(d);
    expect(remapped.backingLinks).toHaveLength(1); // only bl2 (the assumption link) survives
    expect(remapped.backingLinks.find(bl => bl.recordType === 'evidence')).toBeUndefined();
    expect(remapped.dropped.backingLinks).toBe(1);
  });

  test('a backingLink whose (non-feedback_loop) targetId cannot resolve is dropped entirely', () => {
    const d = draft();
    d.backingLinks[0].targetId = 'invented_causal_link_id';
    const remapped = remapDraftIds(d);
    expect(remapped.backingLinks).toHaveLength(1);
    expect(remapped.dropped.backingLinks).toBe(1);
  });

  test('an unresolvable feedback_loop backing-link target is NOT dropped — that field is intentionally exempt from resolution', () => {
    const d = draft();
    d.backingLinks.push({ id: 'bl3', recordType: 'assumption', recordId: 'as1', targetType: 'feedback_loop', targetId: 'cl1|cl2' });
    const remapped = remapDraftIds(d);
    expect(remapped.backingLinks).toHaveLength(3);
    expect(remapped.dropped.backingLinks).toBe(0);
  });
});

describe('describeExtractedState', () => {
  // Regression guard for the dangling-reference bug: the LLM can only reuse
  // an existing element's exact id for a cross-reference (referenceModes.
  // variableId, causalLinks.fromId/toId) if that id is actually visible in
  // the "Extracted so far" context it's shown every turn.
  test('includes each variable/stock/flow\'s id, not just its name', () => {
    const state = {
      variables: [{ id: 'v1', name: 'contact_rate', type: 'auxiliary' }],
      stocks: [{ id: 's1', name: 'inventory' }],
      flows: [{ id: 'f1', name: 'shipments' }],
    };
    const summary = describeExtractedState(state);
    expect(summary).toContain('contact_rate');
    expect(summary).toContain('[v1]');
    expect(summary).toContain('inventory');
    expect(summary).toContain('[s1]');
    expect(summary).toContain('shipments');
    expect(summary).toContain('[f1]');
  });

  test('handles an empty/absent state without throwing', () => {
    expect(() => describeExtractedState(undefined)).not.toThrow();
    expect(() => describeExtractedState({})).not.toThrow();
  });

  // A flow without its endpoints is a rate attached to nothing, so the AI has
  // to see which stock each one fills or drains in order to keep it that way.
  test('shows which stock each flow fills or drains', () => {
    const summary = describeExtractedState({
      stocks: [{ id: 's_pop', name: 'Population' }],
      flows: [
        { id: 'f_births', name: 'Births', destId: 's_pop' },
        { id: 'f_deaths', name: 'Deaths', sourceId: 's_pop' },
      ],
    });
    expect(summary).toContain('Births [f_births] (outside -> s_pop)');
    expect(summary).toContain('Deaths [f_deaths] (s_pop -> outside)');
  });
});

describe('strategy modules', () => {
  const strategies = [referenceModeFirst, causalMapping, structuralIceberg];

  test('each strategy has the expected id matching STRATEGY_IDS', () => {
    expect(referenceModeFirst.id).toBe(STRATEGY_IDS.REFERENCE_MODE_FIRST);
    expect(causalMapping.id).toBe(STRATEGY_IDS.CAUSAL_MAPPING);
    expect(structuralIceberg.id).toBe(STRATEGY_IDS.STRUCTURAL_ICEBERG);
  });

  test('every strategy conforms to the shared interface', () => {
    for (const s of strategies) {
      expect(typeof s.id).toBe('string');
      expect(typeof s.label).toBe('string');
      expect(typeof s.buildTurnPrompt).toBe('function');
      expect(typeof s.isConverged).toBe('function');
      expect(typeof s.extractModel).toBe('function');
    }
  });

  test('buildTurnPrompt produces a non-empty prompt including the user answer and backingLink-shaped response format', () => {
    for (const s of strategies) {
      const prompt = s.buildTurnPrompt({ transcript: [], extractedState: emptyExtractedState(), recentDeltaSizes: [] }, 'Sales have been declining for two years.');
      expect(prompt).toContain('Sales have been declining for two years.');
      expect(prompt).toContain('extractedDelta');
      expect(prompt).toContain('recordType');
      expect(prompt).toContain('targetType');
    }
  });

  test('buildTurnPrompt includes the leverage-point nudge for every strategy', () => {
    for (const s of strategies) {
      const prompt = s.buildTurnPrompt({ transcript: [], extractedState: emptyExtractedState(), recentDeltaSizes: [] }, 'answer');
      expect(prompt).toContain('LEVERAGE, NOT JUST NUMBERS');
    }
  });

  test('buildTurnPrompt keeps the interview qualitative: no required units, stocks or flows', () => {
    for (const s of strategies) {
      const prompt = s.buildTurnPrompt({ transcript: [], extractedState: emptyExtractedState(), recentDeltaSizes: [] }, 'answer');
      expect(prompt).toContain('QUALITATIVE ROLES');
      expect(prompt).toContain('never ask "is this a stock or a flow?"');
      expect(prompt).toContain('A unit or rough value is optional');
      expect(prompt).not.toContain('UNITS - EVERY QUANTITY, AS IT IS DISCUSSED');
      expect(prompt).not.toContain('"stocks": [');
      expect(prompt).not.toContain('"flows": [');
    }
  });

  test('promoting carries each unit into the model along with the placeholder equations', () => {
    const model = defaultExtractModel({ extractedState: {
      ...emptyExtractedState(),
      stocks: [{ id: 's1', name: 'Homes', units: 'homes' }],
      flows: [{ id: 'f1', name: 'Installs', units: 'homes/year', destId: 's1' }],
      variables: [
        { id: 'v1', name: 'Grant', type: 'exogenous', units: 'GBP' },
        { id: 'v2', name: 'Share', type: 'auxiliary', units: 'fraction' },
      ],
    } });
    expect(model.stocks[0]).toMatchObject({ units: 'homes', initialEquation: '0' });
    expect(model.flows[0]).toMatchObject({ units: 'homes/year', equation: '0' });
    expect(model.constants[0].units).toBe('GBP');
    expect(model.auxiliaries[0].units).toBe('fraction');
  });

  test('qualitative role hints formalise to stocks, flows, constants and auxiliaries', () => {
    const model = defaultExtractModel({ extractedState: {
      ...emptyExtractedState(),
      variables: [
        { id: 'v_homes', name: 'Waiting homes', role: 'accumulates', description: 'Homes waiting.', basis: 'stated' },
        { id: 'v_install', name: 'Installation rate', role: 'rate', description: 'Homes installed monthly.', basis: 'inferred' },
        { id: 'v_grant', name: 'Grant funding', role: 'outside', description: 'Outside grant.' },
        { id: 'v_pressure', name: 'Installer pressure', role: 'factor', description: 'Pressure to install.' },
      ],
    } });
    expect(model.stocks[0]).toMatchObject({ id: 'v_homes', name: 'Waiting homes', initialEquation: '0', placeholder: true, basis: 'stated' });
    expect(model.flows[0]).toMatchObject({ id: 'v_install', name: 'Installation rate', equation: '0', placeholder: true, basis: 'inferred' });
    expect(model.constants[0]).toMatchObject({ id: 'v_grant', name: 'Grant funding', value: 0, placeholder: true });
    expect(model.auxiliaries[0]).toMatchObject({ id: 'v_pressure', name: 'Installer pressure', equation: '0', placeholder: true });
  });

  test('boundary and dynamicHypothesis merge from deltas without repeating', () => {
    const first = mergeExtractedStateDelta(emptyExtractedState(), {
      boundary: { inside: 'waiting homes, installers', outside: 'grant funding' },
      dynamicHypothesis: 'Waiting rises while installer capacity limits completions.',
    });
    expect(first.state.boundary).toMatchObject({ inside: 'waiting homes, installers', outside: 'grant funding', leftOut: '' });
    expect(first.state.dynamicHypothesis).toContain('installer capacity');
    expect(first.deltaSize).toBe(2);
    const same = mergeExtractedStateDelta(first.state, {
      boundary: { inside: 'waiting homes, installers' },
      dynamicHypothesis: first.state.dynamicHypothesis,
    });
    expect(same.deltaSize).toBe(0);
    const updated = mergeExtractedStateDelta(first.state, { boundary: { leftOut: 'contractor pricing' } });
    expect(updated.state.boundary.leftOut).toBe('contractor pricing');
    expect(updated.state.boundary.inside).toBe('waiting homes, installers');
    expect(updated.deltaSize).toBe(1);
  });

  test('every strategy prompt asks for human-readable spaced element names and exact quoting', () => {
    for (const s of strategies) {
      const prompt = s.buildTurnPrompt({ transcript: [], extractedState: emptyExtractedState(), recentDeltaSizes: [] }, 'answer');
      expect(prompt).toContain('Element naming — one consistent convention');
      expect(prompt).toContain('short, human-readable names in sentence case with ordinary words separated by single spaces');
      expect(prompt).toContain('Never use snake_case, camelCase, underscores, type prefixes');
      expect(prompt).toContain('"Injury status"');
      expect(prompt).toContain('A name with spaces is written in double quotes exactly as defined');
    }
  });

  test('buildTurnPrompt requires a description on every element, one identity, and qualitative roles', () => {
    for (const s of strategies) {
      const prompt = s.buildTurnPrompt({ transcript: [], extractedState: emptyExtractedState(), recentDeltaSizes: [] }, 'answer');
      expect(prompt).toContain('DESCRIPTIONS — EVERY ELEMENT, EVERY TIME');
      expect(prompt).toContain('ONE ELEMENT, ONE IDENTITY');
      expect(prompt).toContain('QUALITATIVE ROLES');
      expect(prompt).toContain('"variables": [{"id": "...", "name": "...", "description": "...", "role": "accumulates"|"rate"|"outside"|"factor"');
      expect(prompt).toContain('"boundary": {"inside": "...", "outside": "...", "leftOut": "..."}');
      expect(prompt).toContain('"dynamicHypothesis": "..."');
      expect(prompt).not.toContain('"stocks": [');
      expect(prompt).not.toContain('"flows": [');
      expect(prompt).not.toContain('STOCKS ACCUMULATE, FLOWS DO THE ACCUMULATING');
    }
  });

  test('all strategies capture boundary and hypothesis without a formalisation pass', () => {
    for (const s of strategies) {
      const prompt = s.buildTurnPrompt({ transcript: [], extractedState: emptyExtractedState(), recentDeltaSizes: [] }, 'Births add to the population and people die.');
      expect(prompt).toContain('formalisation into a runnable model happens later in Describe');
      expect(prompt).toContain('boundary');
      expect(prompt).toContain('dynamicHypothesis');
      expect(prompt).not.toContain('Emit it in "stocks"');
      expect(prompt).not.toContain('Emit each rate in "flows"');
      expect(prompt).not.toContain('run a formalisation pass');
    }
  });

  test('buildTurnPrompt includes prior conversation history when present', () => {
    const prompt = referenceModeFirst.buildTurnPrompt(
      { transcript: [{ role: 'assistant', content: 'What behavior worries you?' }], extractedState: emptyExtractedState(), recentDeltaSizes: [] },
      'Our on-call load spikes every quarter-end.'
    );
    expect(prompt).toContain('What behavior worries you?');
  });
});

describe('controller', () => {
  test('getStrategy falls back to reference_mode_first for an unknown id', () => {
    expect(getStrategy('nonexistent').id).toBe(STRATEGY_IDS.REFERENCE_MODE_FIRST);
  });

  test('STRATEGY_LIST has exactly the 3 registered strategies', () => {
    expect(STRATEGY_LIST).toHaveLength(3);
    expect(Object.keys(STRATEGIES).sort()).toEqual(Object.values(STRATEGY_IDS).sort());
  });

  test('suggestSwitch returns null before enough turns have happened', () => {
    expect(suggestSwitch({ recentDeltaSizes: [0] }, STRATEGY_IDS.REFERENCE_MODE_FIRST)).toBeNull();
  });

  test('suggestSwitch returns null while still extracting new elements', () => {
    expect(suggestSwitch({ recentDeltaSizes: [2, 1, 3] }, STRATEGY_IDS.REFERENCE_MODE_FIRST)).toBeNull();
  });

  test('suggestSwitch offers a different strategy after 2 stuck turns (not yet converged)', () => {
    // Last 2 deltas are 0 (stuck), but the last 3 are [5,0,0] (not all 0,
    // so not yet converged) — this is exactly the gap STUCK_THRESHOLD <
    // CONVERGED_STREAK exists to create.
    const suggestion = suggestSwitch({ recentDeltaSizes: [5, 0, 0] }, STRATEGY_IDS.REFERENCE_MODE_FIRST);
    expect(suggestion).not.toBeNull();
    expect(suggestion.id).not.toBe(STRATEGY_IDS.REFERENCE_MODE_FIRST);
  });

  test('suggestSwitch returns null once the session has actually converged', () => {
    const suggestion = suggestSwitch({ recentDeltaSizes: [0, 0, 0, 0, 0] }, STRATEGY_IDS.REFERENCE_MODE_FIRST);
    expect(suggestion).toBeNull();
  });
});


test('all interview strategies explore mechanisms without claiming measured dominance or unsupported saved names',()=>{
 for(const strategy of [referenceModeFirst,causalMapping,structuralIceberg]) {
  const prompt=strategy.buildTurnPrompt({extractedState:emptyExtractedState()},'What feeds back?');
  expect(prompt).toContain('rather than cataloguing every possible cycle');
  expect(prompt).toContain('do not claim it dominates behaviour before simulation analysis');
  expect(prompt).toContain('do not invent loop IDs or add loopNames/loopNameChanges to extractedDelta');
 }
});

describe('goals and unknown polarity in the interview', () => {
  test('a goal is merged, promoted against its variable, and dropped when unresolved', () => {
    let state = mergeExtractedStateDelta(emptyExtractedState(), {
      stocks: [{ id: 's1', name: 'Population', initialEquation: '100', units: 'people', description: 'People.' }],
      goals: [
        { id: 'g1', label: 'Stay above 50', variableId: 's1', metric: 'stock final value', operator: '>', target: 50 },
        { id: 'g2', label: 'Orphan', variableId: 'missing', metric: 'stock final value', operator: '>', target: 1 },
      ],
      causalLinks: [{ id: 'cl1', fromId: 's1', toId: 's1', polarity: 'unknown' }],
    }).state;
    expect(state.goals).toHaveLength(2);
    const draft = remapDraftIds(getStrategy('reference_mode_first').extractModel({ transcript: [], extractedState: state, recentDeltaSizes: [] }), new Map(), []);
    expect(draft.goals).toHaveLength(1);
    expect(draft.goals[0]).toMatchObject({ label: 'Stay above 50', variableId: draft.stocks[0].id });
    expect(draft.dropped.goals).toBe(1);
    expect(draft.causalLinks[0].polarity).toBe('unknown');
  });

  test('the response contract offers unknown polarity and goals', () => {
    const text = responseFormatInstructions();
    expect(text).toContain('"+"|"-"|"unknown"');
    expect(text).toContain('"goals"');
    expect(text).toContain('Never pick a sign just to fill the field');
  });

  test('the response contract treats the current draft as authoritative after manual edits or removals', () => {
    const text = responseFormatInstructions();
    expect(text).toContain('MANUAL CORRECTIONS');
    expect(text).toContain('Treat "Extracted so far" as the authoritative current draft');
    expect(text).toContain('do not re-emit it unless their latest answer explicitly mentions it again');
  });
});

describe('interview prompt priority', () => {
  test('every strategy carries purpose-first, behaviour check, one priority order and one numbers rule', async () => {
    const { buildTurnPrompt: a } = await import('../../src/llm/interview/strategies/causalMapping.js');
    const { buildTurnPrompt: b } = await import('../../src/llm/interview/strategies/referenceModeFirst.js');
    const { buildTurnPrompt: c } = await import('../../src/llm/interview/strategies/structuralIceberg.js');
    for (const build of [a, b, c]) {
      const prompt = build({ transcript: [], extractedState: {} }, 'hello');
      expect(prompt).toContain('PURPOSE FIRST');
      expect(prompt).toContain('BEHAVIOUR CHECK');
      expect(prompt).toContain('WHICH QUESTION WHEN SEVERAL APPLY');
      expect(prompt).toContain('the only number you may ask for is a goal target');
      expect(prompt).not.toContain('ballpark starting value');
      expect(prompt).toContain('"purpose"');
    }
  });
});
