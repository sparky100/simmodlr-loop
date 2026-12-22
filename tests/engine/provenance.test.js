import { describe, test, expect } from 'vitest';
import {
  PROVENANCE_FEATURES, PROVENANCE_BASES, PROVENANCE_REVIEWS,
  normaliseProvenance, provenanceFor, hasProvenance, setProvenance,
  markProvenanceReviewed, pruneProvenance, removeProvenance,
  aiProvenanceSummary, aiProvenanceItems, extractBasisFields,
  withChangeProvenance, applyImportProvenance, changedTargetKeys,
} from '../../src/engine/provenance.js';

function model(extra = {}) {
  const base = {
    stocks: [{ id: 's1', name: 'Population', initialEquation: '100' }],
    flows: [{ id: 'f1', name: 'Births', equation: 's1 * rate', sourceStockId: null, destStockId: 's1' }],
    auxiliaries: [{ id: 'a1', name: 'Rate', equation: '0.1' }],
    constants: [],
    tableFunctions: [],
    causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'f1', polarity: '+' }],
  };
  return { ...base, ...extra, stocks: extra.stocks ?? base.stocks, causalLinks: extra.causalLinks ?? base.causalLinks };
}

const entry = (feature = 'describe', basis = 'inferred', review = 'accepted') => ({ feature, basis, review });

describe('provenance map primitives', () => {
  test('normalises valid entries and drops invalid ones', () => {
    const p = normaliseProvenance({
      elements: {
        a: entry('describe', 'stated', 'verified'),
        b: { feature: 'robot', basis: 'inferred', review: 'accepted' },
        c: { feature: 'mcp', basis: 'guessed', review: 'accepted' },
        d: { feature: 'mcp', basis: 'unknown', review: 'pending' },
      },
      causalLinks: { l: entry('external-ai', 'unknown', 'unreviewed') },
      junk: 1,
    });
    expect(p.elements).toEqual({ a: entry('describe', 'stated', 'verified') });
    expect(p.causalLinks).toEqual({ l: entry('external-ai', 'unknown', 'unreviewed') });
  });

  test('reads, sets and marks one entry; invalid input is a no-op', () => {
    const m = model({ provenance: { elements: { s1: entry('interview', 'inferred', 'accepted') } } });
    expect(provenanceFor(m, 'elements', 's1')).toEqual(entry('interview', 'inferred', 'accepted'));
    expect(provenanceFor(m, 'causalLinks', 'nope')).toBeNull();
    expect(hasProvenance(m)).toBe(true);
    expect(hasProvenance(model())).toBe(false);
    const marked = markProvenanceReviewed(m, 'elements', 's1');
    expect(provenanceFor(marked, 'elements', 's1').review).toBe('verified');
    expect(provenanceFor(marked, 'elements', 's1').basis).toBe('inferred');
    expect(provenanceFor(markProvenanceReviewed(model(), 'elements', 's1'), 'elements', 's1')).toBeNull();
    expect(provenanceFor(setProvenance(model(), 'elements', 's1', { feature: 'nope', basis: 'inferred', review: 'accepted' }), 'elements', 's1')).toBeNull();
    expect(provenanceFor(setProvenance(model(), 'causalLinks', 'cl1', entry('mcp', 'unknown', 'unreviewed')), 'causalLinks', 'cl1')).toEqual(entry('mcp', 'unknown', 'unreviewed'));
  });

  test('prune removes entries whose element or link is gone, and keeps valid ones', () => {
    const m = model({
      provenance: {
        elements: { s1: entry(), gone: entry() },
        causalLinks: { cl1: entry('mcp', 'unknown', 'unreviewed'), goneLink: entry() },
      },
    });
    const pruned = pruneProvenance(m);
    expect(Object.keys(pruned.provenance.elements)).toEqual(['s1']);
    expect(Object.keys(pruned.provenance.causalLinks)).toEqual(['cl1']);
    expect(pruneProvenance(pruned)).toBe(pruned);
    expect(removeProvenance(pruned, 'elements', 's1').provenance?.elements?.s1).toBeUndefined();
    expect(removeProvenance(pruned, 'elements', 'missing')).toBe(pruned);
  });

  test('constants expose the feature/basis/review vocabulary', () => {
    expect(PROVENANCE_FEATURES).toContain('external-ai');
    expect(PROVENANCE_BASES).toHaveLength(3);
    expect(PROVENANCE_REVIEWS).toContain('verified');
  });
});

describe('summary and review items', () => {
  test('counts basis, review and needsReview; stated + accepted is not a review item', () => {
    const m = model({
      provenance: {
        elements: {
          s1: entry('describe', 'inferred', 'accepted'),
          a1: entry('describe', 'stated', 'accepted'),
        },
        causalLinks: {
          cl1: entry('mcp', 'unknown', 'unreviewed'),
        },
      },
      stocks: [{ id: 's1', name: 'Population' }, { id: 's2', name: 'Untagged' }],
      auxiliaries: [{ id: 'a1', name: 'Rate' }, { id: 'a2', name: 'Other' }],
    });
    const summary = aiProvenanceSummary(m);
    expect(summary).toMatchObject({
      total: 3, elements: 2, causalLinks: 1,
      stated: 1, inferred: 1, unknown: 1,
      accepted: 2, unreviewed: 1, verified: 0,
      needsReview: 2, byFeature: { describe: 2, interview: 0, mcp: 1, 'external-ai': 0 },
    });
    const items = aiProvenanceItems(m);
    expect(items.filter(i => i.needsReview).map(i => i.name)).toEqual(['Population', 'Rate → Births']);
  });

  test('items are ordered review-first then by name, and link labels use endpoint names', () => {
    const m = model({
      provenance: {
        elements: { a1: entry('describe', 'stated', 'verified'), s1: entry('describe', 'inferred', 'accepted') },
        causalLinks: { cl1: entry('interview', 'inferred', 'verified') },
      },
    });
    expect(aiProvenanceItems(m).map(i => i.name)).toEqual(['Population', 'Rate', 'Rate → Births']);
  });
});

describe('extractBasisFields and changedTargetKeys', () => {
  test('strips transient basis fields and returns a per-id map', () => {
    const input = {
      stocks: [{ id: 's1', name: 'P', basis: 'stated' }],
      causalLinks: [{ id: 'l1', fromId: 's1', toId: 's1', polarity: '+', basis: 'inferred' }],
    };
    const { model: clean, basis } = extractBasisFields(input);
    expect(clean.stocks[0]).not.toHaveProperty('basis');
    expect(clean.causalLinks[0]).not.toHaveProperty('basis');
    expect(basis).toEqual({ elements: { s1: 'stated' }, causalLinks: { l1: 'inferred' } });
    expect(input.stocks[0].basis).toBe('stated');
  });

  test('changedTargetKeys reports added or changed targets, not unchanged ones', () => {
    const before = model();
    const after = model({
      stocks: [{ id: 's1', name: 'Population', initialEquation: '120' }, { id: 's2', name: 'New' }],
      causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'f1', polarity: '-' }],
    });
    expect(changedTargetKeys(before, after)).toEqual({
      elements: { s1: true, s2: true },
      causalLinks: { cl1: true },
    });
    expect(changedTargetKeys(before, before)).toEqual({ elements: {}, causalLinks: {} });
  });
});

describe('withChangeProvenance', () => {
  test('new model: every new item is stamped, basis is lifted and stripped', () => {
    const candidate = model({
      stocks: [{ id: 's1', name: 'Population', basis: 'stated' }],
      flows: [{ id: 'f1', name: 'Births', equation: 's1 * rate' }],
      causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'f1', polarity: '+', basis: 'inferred' }],
    });
    const out = withChangeProvenance({ source: {}, model: candidate, feature: 'describe', review: 'accepted', defaultBasis: 'inferred' });
    expect(out.stocks[0]).not.toHaveProperty('basis');
    expect(provenanceFor(out, 'elements', 's1')).toEqual(entry('describe', 'stated', 'accepted'));
    expect(provenanceFor(out, 'elements', 'f1')).toEqual(entry('describe', 'inferred', 'accepted'));
    expect(provenanceFor(out, 'causalLinks', 'cl1')).toEqual(entry('describe', 'inferred', 'accepted'));
    expect(aiProvenanceSummary(out).total).toBe(4);
  });

  test('editing: unchanged items keep their entry and status, new/changed get a fresh accepted entry, removed are pruned', () => {
    const source = model({
      provenance: {
        elements: { s1: entry('describe', 'stated', 'verified'), a1: entry('describe', 'inferred', 'accepted') },
        causalLinks: {},
      },
    });
    const next = model({
      stocks: [{ id: 's1', name: 'Population', initialEquation: '100' }, { id: 's2', name: 'New' }],
      auxiliaries: [{ id: 'a1', name: 'Rate', equation: '0.2' }],
      causalLinks: [],
    });
    const out = withChangeProvenance({ source, model: next, feature: 'describe', review: 'accepted', defaultBasis: 'inferred' });
    expect(provenanceFor(out, 'elements', 's1')).toEqual(entry('describe', 'stated', 'verified'));
    expect(provenanceFor(out, 'elements', 'a1')).toEqual(entry('describe', 'inferred', 'accepted'));
    expect(provenanceFor(out, 'elements', 's2')).toEqual(entry('describe', 'inferred', 'accepted'));
    expect(provenanceFor(out, 'causalLinks', 'cl1')).toBeNull();
  });

  test('existing untagged items stay untagged on an AI edit', () => {
    const source = model();
    const next = model({
      stocks: [{ id: 's1', name: 'Population', initialEquation: '100' }, { id: 's2', name: 'New' }],
    });
    const out = withChangeProvenance({ source, model: next, feature: 'interview', review: 'accepted', defaultBasis: 'inferred' });
    expect(provenanceFor(out, 'elements', 's1')).toBeNull();
    expect(provenanceFor(out, 'elements', 'f1')).toBeNull();
    expect(provenanceFor(out, 'elements', 's2')).toEqual(entry('interview', 'inferred', 'accepted'));
    expect(provenanceFor(out, 'causalLinks', 'cl1')).toBeNull();
  });

  test('bases may arrive as explicit hints (MCP ops) and default to unknown', () => {
    const out = withChangeProvenance({
      source: model(), model: model({ stocks: [{ id: 's1', name: 'Population' }, { id: 's2', name: 'New' }] }),
      feature: 'mcp', review: 'unreviewed', defaultBasis: 'unknown',
      basis: { elements: { s2: 'stated' }, causalLinks: {} },
    });
    expect(provenanceFor(out, 'elements', 's2')).toEqual(entry('mcp', 'stated', 'unreviewed'));
    const plain = withChangeProvenance({
      source: model(), model: model({ stocks: [{ id: 's1', name: 'Population' }, { id: 's3', name: 'Other' }] }),
      feature: 'mcp', review: 'unreviewed', defaultBasis: 'unknown',
    });
    expect(provenanceFor(plain, 'elements', 's3')).toEqual(entry('mcp', 'unknown', 'unreviewed'));
  });

  test('stampMissing false leaves untagged items without provenance on a new import', () => {
    const out = withChangeProvenance({ source: null, model: model(), feature: 'external-ai', review: 'unreviewed', defaultBasis: 'unknown', stampMissing: false });
    expect(hasProvenance(out)).toBe(false);
  });
});

describe('applyImportProvenance', () => {
  test('lifts inline basis fields to external-ai provenance and strips them', () => {
    const imported = {
      stocks: [{ id: 's1', name: 'S', basis: 'stated' }],
      causalLinks: [{ id: 'l1', fromId: 's1', toId: 's1', polarity: '+', basis: 'inferred' }],
    };
    const out = applyImportProvenance(imported);
    expect(out.stocks[0]).not.toHaveProperty('basis');
    expect(out.causalLinks[0]).not.toHaveProperty('basis');
    expect(provenanceFor(out, 'elements', 's1')).toEqual(entry('external-ai', 'stated', 'unreviewed'));
    expect(provenanceFor(out, 'causalLinks', 'l1')).toEqual(entry('external-ai', 'inferred', 'unreviewed'));
  });

  test('does not tag untagged imports unless declared AI-generated', () => {
    expect(hasProvenance(applyImportProvenance(model()))).toBe(false);
    const declared = applyImportProvenance(model(), { aiGenerated: true });
    expect(provenanceFor(declared, 'elements', 's1')).toEqual(entry('external-ai', 'unknown', 'unreviewed'));
    expect(provenanceFor(declared, 'causalLinks', 'cl1')).toEqual(entry('external-ai', 'unknown', 'unreviewed'));
  });

  test('preserves existing provenance (including a Loop export) and fills missing ids when declared', () => {
    const exported = model({
      provenance: {
        elements: { s1: entry('describe', 'inferred', 'verified') },
        causalLinks: {},
      },
    });
    const kept = applyImportProvenance(exported);
    expect(provenanceFor(kept, 'elements', 's1')).toEqual(entry('describe', 'inferred', 'verified'));
    const filled = applyImportProvenance(exported, { aiGenerated: true });
    expect(provenanceFor(filled, 'elements', 's1')).toEqual(entry('describe', 'inferred', 'verified'));
    expect(provenanceFor(filled, 'elements', 'a1')).toEqual(entry('external-ai', 'unknown', 'unreviewed'));
  });
});
