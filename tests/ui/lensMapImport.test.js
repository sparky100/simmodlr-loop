import { describe, test, expect } from 'vitest';
import { lensMapToDraft, isLensCausalMap, LENS_MAP_FORMAT } from '../../src/llm/interview/lensMapImport.js';
import { draftElementList, draftLoops } from '../../src/llm/interview/formalisation.js';

const file = (over = {}) => ({
  format: LENS_MAP_FORMAT, version: 1, name: 'Staff workload', description: 'Why is the backlog growing?',
  variables: [{ id: 'a', name: 'Backlog' }, { id: 'b', name: 'Overtime', description: 'Extra hours' }, { id: 'c', name: 'Fatigue' }],
  causalLinks: [
    { id: '1', fromId: 'a', toId: 'b', polarity: '+' },
    { id: '2', fromId: 'b', toId: 'c', polarity: '+' },
    { id: '3', fromId: 'c', toId: 'a', polarity: '-' },
  ],
  ...over,
});

describe('lensMapToDraft', () => {
  test('turns a Lens map into an Interview draft state', () => {
    const r = lensMapToDraft(file());
    expect(r.error).toBeUndefined();
    expect(r.name).toBe('Staff workload');
    expect(r.state.purpose).toBe('Why is the backlog growing?');
    expect(r.state.variables.map(v => v.name)).toEqual(['Backlog', 'Overtime', 'Fatigue']);
    expect(r.state.variables.every(v => v.role === 'factor' && v.basis === 'stated')).toBe(true);
    expect(r.state.variables[1].description).toBe('Extra hours');
    expect(r.state.causalLinks[2]).toEqual({ id: '3', fromId: 'c', toId: 'a', polarity: '-', basis: 'stated' });
  });

  test('the draft reads as elements and a balancing loop in the Interview code', () => {
    const { state } = lensMapToDraft(file());
    expect(draftElementList(state)).toHaveLength(3);
    const loops = draftLoops(state);
    expect(loops).toHaveLength(1);
    expect(loops[0].kind).toBe('balancing');
  });

  test('accepts a Unicode minus and drops links to missing variables with a warning', () => {
    const r = lensMapToDraft(file({ causalLinks: [
      { id: '1', fromId: 'a', toId: 'b', polarity: '−' },
      { id: '2', fromId: 'a', toId: 'zzz', polarity: '+' },
      { id: '3', fromId: 'a', toId: 'a', polarity: '+' },
    ] }));
    expect(r.state.causalLinks).toHaveLength(1);
    expect(r.state.causalLinks[0].polarity).toBe('-');
    expect(r.warnings[0]).toMatch(/2 links/);
  });

  test('refuses other files, other versions and maps with no variables', () => {
    expect(isLensCausalMap({ name: 'x' })).toBe(false);
    expect(lensMapToDraft({ name: 'x' }).error).toMatch(/not a causal map file/);
    expect(lensMapToDraft(file({ version: 2 })).error).toMatch(/version 2/);
    expect(lensMapToDraft(file({ variables: [] })).error).toMatch(/no variables/);
  });

  test('falls back to a name and de-duplicates repeated ids', () => {
    const r = lensMapToDraft(file({ name: ' ', variables: [{ id: 'a', name: 'A' }, { id: 'a', name: 'Again' }, { id: 'b', name: 'B' }], causalLinks: [{ id: 'x', fromId: 'a', toId: 'b' }, { id: 'x', fromId: 'b', toId: 'a' }] }));
    expect(r.name).toBe('Causal map from Lens');
    expect(r.state.variables).toHaveLength(2);
    expect(new Set(r.state.causalLinks.map(l => l.id)).size).toBe(2);
  });
});
