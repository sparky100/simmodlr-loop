import { describe, test, expect } from 'vitest';
import { makeModel, makeStock, makeFlow, makeAuxiliary, makeConstant } from '../helpers/builders.js';
import { buildVariableIndex, syncCausalLinksForEquation, backfillCausalLinks } from '../../src/ui/shared/equationCausalLinks.js';

function baseModel() {
  return makeModel({
    stocks: [makeStock({ id: 's1', name: 'prey' }), makeStock({ id: 's2', name: 'predator' })],
    flows: [makeFlow({ id: 'f1', name: 'predation' })],
    auxiliaries: [makeAuxiliary({ id: 'a1', name: 'growthRate' })],
    constants: [makeConstant({ id: 'c1', name: 'alpha' })],
  });
}

describe('buildVariableIndex', () => {
  test('maps every variable name to its id and type', () => {
    const index = buildVariableIndex(baseModel());
    expect(index.get('prey')).toEqual({ id: 's1', type: 'stock' });
    expect(index.get('predation')).toEqual({ id: 'f1', type: 'flow' });
    expect(index.get('growthRate')).toEqual({ id: 'a1', type: 'auxiliary' });
    expect(index.get('alpha')).toEqual({ id: 'c1', type: 'constant' });
  });
});

describe('syncCausalLinksForEquation', () => {
  test('adds a link for each variable referenced in a valid equation', () => {
    const model = baseModel();
    const links = syncCausalLinksForEquation(model, 'f1', '0.01*prey*predator');
    expect(links).toHaveLength(2);
    expect(links).toEqual(expect.arrayContaining([
      expect.objectContaining({ fromId: 's1', toId: 'f1', polarity: 'unknown' }),
      expect.objectContaining({ fromId: 's2', toId: 'f1', polarity: 'unknown' }),
    ]));
  });

  test('does not duplicate a link that already exists', () => {
    const model = { ...baseModel(), causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '-' }] };
    const links = syncCausalLinksForEquation(model, 'f1', 'prey * 2');
    expect(links).toHaveLength(1);
    expect(links[0]).toEqual({ id: 'cl1', fromId: 's1', toId: 'f1', polarity: '-' }); // untouched, not overwritten
  });

  test('never removes an existing link, even if the new equation stops referencing it', () => {
    const model = { ...baseModel(), causalLinks: [{ id: 'cl1', fromId: 's2', toId: 'f1', polarity: '+' }] };
    const links = syncCausalLinksForEquation(model, 'f1', 'prey * 2'); // no longer references predator
    expect(links).toContainEqual({ id: 'cl1', fromId: 's2', toId: 'f1', polarity: '+' });
  });

  test('ignores TIME and self-references', () => {
    const model = baseModel();
    const links = syncCausalLinksForEquation(model, 'a1', 'TIME + growthRate');
    expect(links).toHaveLength(0);
  });

  test('does not add links for an unparseable equation', () => {
    const model = baseModel();
    const links = syncCausalLinksForEquation(model, 'f1', 'prey * ');
    expect(links).toHaveLength(0);
  });

  test("links a flow's own SOURCE stock when the rate depends on it (outflow balancing loop)", () => {
    const model = {
      stocks: [{ id: 's1', name: 'deer_population' }],
      flows: [{ id: 'f1', name: 'natural_deaths', sourceStockId: 's1', destStockId: null }],
      auxiliaries: [{ id: 'a1', name: 'average_lifespan' }],
      constants: [],
      tableFunctions: [],
      causalLinks: [],
    };
    const links = syncCausalLinksForEquation(model, 'f1', 'deer_population / average_lifespan');
    expect(links).toEqual(expect.arrayContaining([
      expect.objectContaining({ fromId: 's1', toId: 'f1', polarity: 'unknown' }), // denominator sign unknown
      expect.objectContaining({ fromId: 'a1', toId: 'f1', polarity: 'unknown' }), // numerator sign unknown
    ]));
    expect(links).toHaveLength(2);
  });

  test("does NOT skip a flow's own DEST stock — the auto-pipe edge runs the opposite direction (SIR-style reinforcing loop)", () => {
    // Classic SIR: an "infection" flow moves people susceptible -> infected,
    // and its rate is beta*susceptible*infected -- infected is simultaneously
    // this flow's destination AND a rate-determinant. detectLoops only ever
    // auto-generates a flow->dest edge (mass accumulating), never dest->flow,
    // so without an explicit causal link the S-I reinforcing loop can't be
    // detected or shown on the canvas at all.
    const model = {
      stocks: [{ id: 's1', name: 'susceptible' }, { id: 's2', name: 'infected' }],
      flows: [{ id: 'f1', name: 'infection', sourceStockId: 's1', destStockId: 's2' }],
      auxiliaries: [], constants: [{ id: 'c1', name: 'beta' }], tableFunctions: [], causalLinks: [],
    };
    const links = syncCausalLinksForEquation(model, 'f1', 'beta*susceptible*infected');
    expect(links).toHaveLength(3);
    expect(links).toEqual(expect.arrayContaining([
      expect.objectContaining({ fromId: 'c1', toId: 'f1' }), // beta
      expect.objectContaining({ fromId: 's1', toId: 'f1' }), // susceptible (own source stock)
      expect.objectContaining({ fromId: 's2', toId: 'f1' }), // infected (own dest stock)
    ]));
  });

  test('empty/blank equation is a no-op', () => {
    const model = baseModel();
    expect(syncCausalLinksForEquation(model, 'f1', '')).toBe(model.causalLinks);
    expect(syncCausalLinksForEquation(model, 'f1', '   ')).toBe(model.causalLinks);
  });

  // 4B (FN-16/ADR-034): synced links now carry the equation's inferred
  // polarity instead of a hard-coded '+'.
  describe('inferred polarity (4B)', () => {
    test('a negated reference syncs as -, not the old blanket +', () => {
      const model = baseModel();
      const links = syncCausalLinksForEquation(model, 'a1', '-prey');
      expect(links).toEqual(expect.arrayContaining([expect.objectContaining({ fromId: 's1', toId: 'a1', polarity: '-' })]));
    });

    test('a reference subtracted from another term syncs as -', () => {
      const model = baseModel();
      const links = syncCausalLinksForEquation(model, 'a1', 'predator - prey');
      expect(links).toEqual(expect.arrayContaining([
        expect.objectContaining({ fromId: 's2', toId: 'a1', polarity: '+' }), // predator (left operand)
        expect.objectContaining({ fromId: 's1', toId: 'a1', polarity: '-' }), // prey (right operand of -)
      ]));
    });

    test('multiplying by a known negative constant flips the referenced variable to -', () => {
      const model = { ...baseModel(), constants: [{ id: 'c1', name: 'alpha', value: -2 }] };
      const links = syncCausalLinksForEquation(model, 'a1', 'alpha * prey');
      expect(links).toEqual(expect.arrayContaining([expect.objectContaining({ fromId: 's1', toId: 'a1', polarity: '-' })]));
    });

    test('an indeterminate case (product of two non-constant variables) preserves unknown signs', () => {
      const model = baseModel();
      const links = syncCausalLinksForEquation(model, 'f1', 'prey * predator');
      expect(links).toEqual(expect.arrayContaining([
        expect.objectContaining({ fromId: 's1', toId: 'f1', polarity: 'unknown' }),
        expect.objectContaining({ fromId: 's2', toId: 'f1', polarity: 'unknown' }),
      ]));
    });

    test('an existing link keeps its own polarity even when the equation is later re-synced with a different sign', () => {
      // Add-only contract (unchanged by 4B): a stored '+' link is never
      // rewritten to '-' just because a later equation edit implies one —
      // that's the drift check's job (3J's W22 + 4B's sibling warning), not
      // sync's.
      const model = { ...baseModel(), causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'a1', polarity: '+' }] };
      const links = syncCausalLinksForEquation(model, 'a1', '-prey');
      expect(links).toHaveLength(1);
      expect(links[0]).toEqual({ id: 'cl1', fromId: 's1', toId: 'a1', polarity: '+' });
    });
  });
});

// SIR model shared by the backfill tests below — same shape used to verify
// syncCausalLinksForEquation live in the browser this session. Equations
// are pre-populated (as if copied from a template/import), never touched
// through an onChange handler, which is exactly the gap backfillCausalLinks
// closes.
function sirModel() {
  return {
    stocks: [
      { id: 's1', name: 'susceptible', initialEquation: '990' },
      { id: 's2', name: 'infected', initialEquation: '10' },
      { id: 's3', name: 'recovered', initialEquation: '0' },
    ],
    flows: [
      { id: 'f1', name: 'infection_rate', equation: 'beta*susceptible*infected/total_population', sourceStockId: 's1', destStockId: 's2' },
      { id: 'f2', name: 'recovery_rate', equation: 'gamma*infected', sourceStockId: 's2', destStockId: 's3' },
    ],
    auxiliaries: [{ id: 'a1', name: 'total_population', equation: 'susceptible+infected+recovered' }],
    constants: [{ id: 'c1', name: 'beta' }, { id: 'c2', name: 'gamma' }],
    tableFunctions: [],
    causalLinks: [],
  };
}

describe('backfillCausalLinks', () => {
  test('derives the full link set from pre-populated equations in one pass, with no onChange ever fired', () => {
    const links = backfillCausalLinks(sirModel());
    // infection_rate: now includes own source stock (susceptible) so the
    // source→flow causal link is visible and loop-detectable.
    expect(links).toContainEqual(expect.objectContaining({ fromId: 's1', toId: 'f1' })); // susceptible (own source)
    expect(links).toContainEqual(expect.objectContaining({ fromId: 'c1', toId: 'f1' })); // beta
    expect(links).toContainEqual(expect.objectContaining({ fromId: 's2', toId: 'f1' })); // infected (own dest)
    expect(links).toContainEqual(expect.objectContaining({ fromId: 'a1', toId: 'f1' })); // total_population

    // recovery_rate: now includes own source stock (infected).
    expect(links).toContainEqual(expect.objectContaining({ fromId: 's2', toId: 'f2' })); // infected (own source)
    expect(links).toContainEqual(expect.objectContaining({ fromId: 'c2', toId: 'f2' })); // gamma

    // total_population (an auxiliary, not a flow -- no source-stock exemption applies).
    expect(links).toContainEqual(expect.objectContaining({ fromId: 's1', toId: 'a1' }));
    expect(links).toContainEqual(expect.objectContaining({ fromId: 's2', toId: 'a1' }));
    expect(links).toContainEqual(expect.objectContaining({ fromId: 's3', toId: 'a1' }));

    expect(links).toHaveLength(9);
  });

  test('is idempotent -- backfilling an already-backfilled model adds nothing new', () => {
    const once = backfillCausalLinks(sirModel());
    const twice = backfillCausalLinks({ ...sirModel(), causalLinks: once });
    expect(twice).toHaveLength(once.length);
    expect(twice.map(l => `${l.fromId}->${l.toId}`).sort()).toEqual(once.map(l => `${l.fromId}->${l.toId}`).sort());
  });

  test('a model with no equations at all backfills to an empty array', () => {
    const model = { stocks: [{ id: 's1', name: 'x' }], flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [] };
    expect(backfillCausalLinks(model)).toEqual([]);
  });
});
