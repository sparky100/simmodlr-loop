import { describe, test, expect } from 'vitest';
import { editDraftElement, removeDraftElement, editDraftLink, removeDraftLink } from '../../src/llm/interview/draftEdits.js';

const base = () => ({
  variables: [
    { id: 'a', name: 'Waiting homes', description: 'Homes awaiting installers.', role: 'accumulates', basis: 'inferred' },
    { id: 'b', name: 'Installer pressure', description: 'Pressure from the queue.', role: 'factor', basis: 'inferred' },
  ],
  causalLinks: [
    { id: 'l1', fromId: 'a', toId: 'b', polarity: '+', delay: 'none', basis: 'inferred' },
    { id: 'l2', fromId: 'b', toId: 'a', polarity: '-', delay: 'short', basis: 'stated' },
  ],
  referenceModes: [
    { id: 'rm1', variableId: 'a', description: 'Waiting homes rising then falling' },
    { id: 'rm2', variableId: 'b', description: 'Pressure' },
  ],
  goals: [
    { id: 'g1', variableId: 'a', label: 'Keep waiting homes low', target: 100 },
    { id: 'g2', variableId: 'b', label: 'Pressure goal', target: 1 },
  ],
  backingLinks: [
    { id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'variable', targetId: 'a' },
    { id: 'bl2', recordType: 'evidence', recordId: 'ev1', targetType: 'causal_link', targetId: 'l1' },
    { id: 'bl3', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'l2' },
  ],
  transcript: [{ role: 'user', content: 'waiting homes drive pressure' }],
});

describe('direct Interview draft edits', () => {
  test('editing an element changes only the supplied fields, marks it stated and does not mutate the old state', () => {
    const state = base();
    const next = editDraftElement(state, 'a', { name: '  Uninstalled homes  ', description: ' Homes waiting for work. ', role: 'outside' });
    expect(next.variables[0]).toMatchObject({
      id: 'a', name: 'Uninstalled homes', description: 'Homes waiting for work.', role: 'outside', basis: 'stated',
    });
    expect(next.variables[1]).toEqual(state.variables[1]);
    expect(state.variables[0].name).toBe('Waiting homes');
    expect(editDraftElement(state, 'a', { name: '   ' })).toEqual(state);
  });

  test('editing a legacy stock is supported', () => {
    const state = { stocks: [{ id: 's', name: 'Stock', units: 'people' }], flows: [], causalLinks: [] };
    const next = editDraftElement(state, 's', { name: 'Population', description: 'People.' });
    expect(next.stocks[0]).toMatchObject({ id: 's', name: 'Population', description: 'People.', basis: 'stated', units: 'people' });
  });

  test('removing an element cascades links and backing, clears references but keeps the records', () => {
    const state = base();
    const next = removeDraftElement(state, 'a');
    expect(next.variables.map(v => v.id)).toEqual(['b']);
    expect(next.causalLinks).toEqual([]);
    expect(next.referenceModes).toEqual([
      { id: 'rm1', variableId: null, description: 'Waiting homes rising then falling' },
      { id: 'rm2', variableId: 'b', description: 'Pressure' },
    ]);
    expect(next.goals).toEqual([
      { id: 'g1', variableId: null, label: 'Keep waiting homes low', target: 100 },
      { id: 'g2', variableId: 'b', label: 'Pressure goal', target: 1 },
    ]);
    expect(next.backingLinks).toEqual([]);
    expect(next.transcript).toEqual(state.transcript);
    expect(state.variables.map(v => v.id)).toEqual(['a', 'b']);

    const partial = {
      variables: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }],
      causalLinks: [{ id: 'l1', fromId: 'a', toId: 'b' }, { id: 'l3', fromId: 'b', toId: 'c' }],
      backingLinks: [{ id: 'bl1', targetId: 'l1' }, { id: 'bl3', targetId: 'l3' }],
    };
    const after = removeDraftElement(partial, 'a');
    expect(after.causalLinks.map(l => l.id)).toEqual(['l3']);
    expect(after.backingLinks.map(b => b.id)).toEqual(['bl3']);
  });

  test('editing a link changes polarity and delay and marks it stated', () => {
    const state = base();
    const next = editDraftLink(state, 'l1', { polarity: '-', delay: 'long' });
    expect(next.causalLinks[0]).toMatchObject({ id: 'l1', polarity: '-', delay: 'long', basis: 'stated' });
    expect(next.causalLinks[1]).toEqual(state.causalLinks[1]);
    expect(editDraftLink(state, 'missing', { polarity: '+' })).toBe(state);
  });

  test('removing a link removes its backing links and keeps the elements', () => {
    const state = base();
    const next = removeDraftLink(state, 'l1');
    expect(next.causalLinks.map(l => l.id)).toEqual(['l2']);
    expect(next.backingLinks.map(b => b.id)).toEqual(['bl1', 'bl3']);
    expect(next.variables).toEqual(state.variables);
    expect(removeDraftLink(state, 'missing')).toBe(state);
  });
});
