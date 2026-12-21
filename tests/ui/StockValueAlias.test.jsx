import { describe, test, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { selectDiagram } from './viewMenuHelpers.js';

// ADR-043: a ghost of a stock renders as a value-only alias — dashed, with
// a badge, showing the stock's value, and with handles that take no new
// connections (so no pipe can be dragged onto or from it).

beforeAll(() => {
  window.matchMedia = query => ({
    matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
});
afterEach(cleanup);

function model() {
  return {
    stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '0' }],
    flows: [{ id: 'f1', name: 'inflow', equation: '1', sourceStockId: null, destStockId: 's1' }],
    auxiliaries: [{ id: 'a1', name: 'reader', equation: 'reservoir' }],
    constants: [], tableFunctions: [],
    causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'a1', polarity: '+' }],
    graph: { nodes: { s1: { x: 0, y: 0 }, f1: { x: -200, y: 0 }, a1: { x: 600, y: 0 } }, ghosts: [{ id: 'g1', variableId: 's1', x: 450, y: 0 }] },
    experimentDefaults: {},
  };
}

const aliasNode = container => container.querySelector('.react-flow__node[data-id="ghost:g1"]');
const primaryNode = container => container.querySelector('.react-flow__node[data-id="s1"]');

describe('stock value alias (ADR-043)', () => {
  test('renders as a dashed stock with the value-alias badge', () => {
    const { container } = render(<VisualDesigner model={model()} onChange={() => {}} />);
    const alias = aliasNode(container);
    expect(alias).toBeTruthy();
    expect(alias.querySelector('[data-testid="stock-value-alias-badge"]')).toBeTruthy();
    expect(alias.querySelector(':scope > div').style.border).toContain('dashed');
    expect(primaryNode(container).querySelector('[data-testid="stock-value-alias-badge"]')).toBeNull();
  });

  test('its handles take no new connections, while the primary stock still does', () => {
    const { container } = render(<VisualDesigner model={model()} onChange={() => {}} />);
    const aliasHandles = [...aliasNode(container).querySelectorAll('.react-flow__handle')];
    const primaryHandles = [...primaryNode(container).querySelectorAll('.react-flow__handle')];
    expect(aliasHandles.length).toBe(4);
    expect(aliasHandles.every(h => !h.classList.contains('connectable'))).toBe(true);
    expect(primaryHandles.every(h => h.classList.contains('connectable'))).toBe(true);
  });

  test('shows the stock\'s scrubbed value in replay, same as the primary', () => {
    const simulationResult = { timeAxis: [0, 1], timeSeries: { s1: [10, 42], f1: [1, 1], a1: [10, 42] } };
    const { container } = render(<VisualDesigner model={model()} onChange={() => {}} readOnly simulationResult={simulationResult} scrubIndex={1} />);
    // Stock value aliases are a Full-diagram feature (Stocks & flows leaves
    // them out), and Run now opens on Design's default Stocks & flows view.
    selectDiagram('Full');
    expect(aliasNode(container).querySelector('[data-testid="node-value"]').textContent).toBe('42');
    expect(primaryNode(container).querySelector('[data-testid="node-value"]').textContent).toBe('42');
  });
});
