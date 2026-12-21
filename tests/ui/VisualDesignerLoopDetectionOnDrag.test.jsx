import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { loopWorkStats } from '../../src/engine/loops.js';

// A node drag replaces `model` (new graph) but keeps the variable and link
// arrays. It must cost no loop work: no search, and not even a whole-model
// key (other panels on the canvas, such as the validator, also ask for loops
// on every change; they get the earlier answer by identity).
afterEach(() => { cleanup(); localStorage.clear(); });

const base = {
  id: 'drag1',
  stocks: [{ id: 'pop', name: 'pop', initialEquation: '100' }],
  flows: [{ id: 'births', name: 'births', equation: 'pop * 0.1', sourceStockId: null, destStockId: 'pop' }],
  auxiliaries: [], constants: [], tableFunctions: [],
  causalLinks: [{ id: 'cl1', fromId: 'pop', toId: 'births', polarity: '+' }],
  graph: { nodes: { pop: { x: 0, y: 0 }, births: { x: -200, y: 0 } }, edges: [] },
  experimentDefaults: {},
};

describe('the canvas and loop detection', () => {
  test('a node drag (new graph, same arrays) does no loop work', async () => {
    const { container, rerender } = render(<VisualDesigner model={base} onChange={() => {}} />);
    await waitFor(() => expect(container.querySelector('.react-flow__node[data-id="pop"]')).toBeTruthy());
    const before = loopWorkStats();
    expect(before.searches).toBeGreaterThan(0);
    for (let i = 1; i <= 5; i++) {
      rerender(<VisualDesigner model={{ ...base, graph: { nodes: { pop: { x: i * 10, y: i }, births: { x: -200, y: 0 } }, edges: [] } }} onChange={() => {}} />);
    }
    expect(loopWorkStats()).toEqual(before);
  });

  test('a structural change (a new link) searches again', async () => {
    const { rerender, container } = render(<VisualDesigner model={base} onChange={() => {}} />);
    await waitFor(() => expect(container.querySelector('.react-flow__node[data-id="pop"]')).toBeTruthy());
    const before = loopWorkStats();
    rerender(<VisualDesigner model={{ ...base, causalLinks: [...base.causalLinks, { id: 'cl2', fromId: 'births', toId: 'pop', polarity: '+' }] }} onChange={() => {}} />);
    expect(loopWorkStats().searches).toBeGreaterThan(before.searches);
  });
});
