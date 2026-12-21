import { test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { detectLoops } from '../../src/engine/loops.js';
import { cloudNodeId } from '../../src/ui/visual-designer/cloudOverlay.js';

const canvas = vi.hoisted(() => ({ edges: [] }));
vi.mock('@xyflow/react', async () => {
  const actual = await vi.importActual('@xyflow/react');
  const { createElement } = await import('react');
  return { ...actual, ReactFlow: props => {
    canvas.edges = props.edges;
    return createElement(actual.ReactFlow, props);
  } };
});
afterEach(cleanup);

test('loop selection dims external cloud nodes and pipe stubs, including on member flows, then restores them', () => {
  const model = {
    stocks: [{ id: 's', name: 'Reservoir', initialEquation: '100' }],
    flows: [
      { id: 'drain', name: 'Drain', equation: 'Reservoir / 10', sourceStockId: 's', destStockId: null },
      { id: 'supply', name: 'Supply', equation: '1', sourceStockId: null, destStockId: 's' },
    ],
    auxiliaries: [], constants: [], causalLinks: [], tableFunctions: [],
    graph: { nodes: { s: { x: 200, y: 0 }, drain: { x: 450, y: 0 }, supply: { x: 0, y: 0 } } },
    experimentDefaults: {},
  };
  const loop = detectLoops(model).balancing[0];
  const { container, rerender } = render(<VisualDesigner model={model} onChange={() => {}} highlightLoopId={loop.stableId} />);
  const node = id => container.querySelector(`.react-flow__node[data-id="${id}"]`);
  expect(node('drain').style.opacity).not.toBe('0.15');
  expect(node('supply').style.opacity).toBe('0.15');
  const clouds = [cloudNodeId('drain', 'destStockId'), cloudNodeId('supply', 'sourceStockId')];
  for (const id of clouds) expect(node(id).style.opacity).toBe('0.15');
  const cloudPipes = () => canvas.edges.filter(e => clouds.includes(e.source) || clouds.includes(e.target));
  expect(cloudPipes()).toHaveLength(2);
  for (const edge of cloudPipes()) expect(edge.style.opacity).toBe(0.15);
  rerender(<VisualDesigner model={model} onChange={() => {}} />);
  for (const id of clouds) expect(node(id).style.opacity).not.toBe('0.15');
  for (const edge of cloudPipes()) expect(edge.style?.opacity).not.toBe(0.15);
});
