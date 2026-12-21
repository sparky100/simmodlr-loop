import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

// Regression: Design and the read-only Run diagram render the same node
// components, but Run adds value badges, trend arrows and optional
// sparklines. Without a permanently reserved footer slot those additions
// changed node height only in Run; because positions are top-left anchored,
// stock and flow centres then diverged and the pipes/rows tilted out of the
// alignment the author arranged in Design. The slot is now present (empty)
// in Design too, with the same fixed height, so measured bounds match.
beforeAll(() => {
  window.matchMedia = query => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
});
afterEach(cleanup);

const model = {
  id: 'node-slot-parity',
  stocks: [{ id: 's1', name: 'reservoir', units: 'litres', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'outflow', units: 'litres/week', equation: 'reservoir * 0.1', sourceStockId: 's1', destStockId: null }],
  auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
  graph: {
    nodes: { s1: { x: 10, y: 20 }, f1: { x: 300, y: 20 } },
    structureNodes: { s1: { x: 50, y: 60 }, f1: { x: 300, y: 60 } },
  },
  experimentDefaults: {},
};

const simulationResult = {
  timeAxis: [0, 1, 2, 3, 4],
  timeSeries: {
    s1: [100, 90, 80, 70, 60],
    f1: [10, 9, 8, 7, 6],
  },
};

function nodeRoot(container, id) {
  return container.querySelector(`.react-flow__node[data-id="${id}"] > div`);
}

describe('value-badge footer slots keep Design and Run node geometry identical', () => {
  test('Design renders an empty fixed-height slot for stocks and flows; Run fills the same slot', () => {
    const design = render(<VisualDesigner model={model} onChange={() => {}} openOnStocksAndFlows />);
    const designStock = nodeRoot(design.container, 's1');
    const designFlow = nodeRoot(design.container, 'f1');
    const designStockSlot = designStock.querySelector('[data-testid="node-value-slot"]');
    const designFlowSlot = designFlow.querySelector('[data-testid="node-value-slot"]');
    expect(designStockSlot).toBeTruthy();
    expect(designFlowSlot).toBeTruthy();
    expect(designStockSlot.textContent).toBe('');
    expect(designFlowSlot.textContent).toBe('');
    expect(designStockSlot.style.height).toBe('18px');
    expect(designFlowSlot.style.height).toBe('12px');
    design.unmount();

    const run = render(
      <VisualDesigner model={model} readOnly simulationResult={simulationResult} scrubIndex={4} showSparklines />,
    );
    const runStock = nodeRoot(run.container, 's1');
    const runFlow = nodeRoot(run.container, 'f1');
    const runStockSlot = runStock.querySelector('[data-testid="node-value-slot"]');
    const runFlowSlot = runFlow.querySelector('[data-testid="node-value-slot"]');
    expect(runStockSlot.style.height).toBe(designStockSlot.style.height);
    expect(runStockSlot.style.marginTop).toBe(designStockSlot.style.marginTop);
    expect(runFlowSlot.style.height).toBe(designFlowSlot.style.height);
    // Value and sparkline both live INSIDE the fixed-height slot, so neither
    // can change the node's measured height.
    expect(runStockSlot.querySelector('[data-testid="node-value"]')).toBeTruthy();
    expect(runStockSlot.querySelector('polyline')).toBeTruthy();
    expect(runFlowSlot.querySelector('[data-testid="node-value"]')).toBeTruthy();
    expect(runFlowSlot.querySelector('polyline')).toBeTruthy();
    // The root's own declared dimensions are unchanged by run data too.
    expect(runStock.style.minHeight).toBe(designStock.style.minHeight);
    expect(runStock.style.width).toBe(designStock.style.width);
    expect(runFlow.style.minHeight).toBe(designFlow.style.minHeight);
    expect(runFlow.style.width).toBe(designFlow.style.width);
  });
});
