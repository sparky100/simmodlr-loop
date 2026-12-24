import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

beforeAll(() => {
  // @xyflow/react measures nodes via ResizeObserver, which jsdom doesn't
  // implement — a no-op stub is enough for a render-only smoke test.
});
afterEach(cleanup);

// Two stocks, not a stock+auxiliary — auxiliaries default to hidden
// (visibleTypes starts as just {stock, flow}, see VisualDesigner.jsx), so a
// second node type would need an extra visibility-toggle step unrelated to
// what these tests are actually checking.
function baseModel(causalLinks = []) {
  return {
    stocks: [
      { id: 's1', name: 'Population', units: '', initialEquation: '100' },
      { id: 's2', name: 'Resources', units: '', initialEquation: '500' },
    ],
    flows: [], auxiliaries: [],
    constants: [], tableFunctions: [], causalLinks,
    graph: { nodes: {}, edges: [] },
    experimentDefaults: {},
  };
}

function canvasNode(container, variableId) {
  return container.querySelector(`.react-flow__node[data-id="${variableId}"]`);
}

function armLinking(container, sourceId) {
  fireEvent.contextMenu(canvasNode(container, sourceId));
  fireEvent.click(screen.getByText('Add causal link…'));
}

// Regression: before this, the only way to add a causal link back after
// deleting one was an undiscoverable drag-from-node-edge gesture with no
// menu/button pointing at it anywhere (see the "why would I delete a
// causal link" follow-up: equation edits only ever ADD links, never remove
// one whose reference disappeared — deletion is an intentional user action,
// so a discoverable way to re-add one is the actual fix, not just a caveat).
describe('"Add causal link…" node context-menu action', () => {
  test('clicking a second node after arming creates a causal link between them', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    armLinking(container, 's1');
    fireEvent.click(canvasNode(container, 's2'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.causalLinks).toHaveLength(1);
    expect(updated.causalLinks[0]).toMatchObject({ fromId: 's1', toId: 's2', polarity: '?' });
  });

  test('the in-progress banner appears once armed and is gone after completing the link', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    armLinking(container, 's1');
    expect(screen.getByText(/Now tap what Population affects/)).toBeTruthy();
    fireEvent.click(canvasNode(container, 's2'));
    expect(screen.queryByText(/Now tap what Population affects/)).toBeNull();
  });

  test('clicking the source node again cancels instead of creating a self-loop', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    armLinking(container, 's1');
    fireEvent.click(canvasNode(container, 's1'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByText(/Now tap what Population affects/)).toBeNull();
  });

  test('Escape cancels the pick without creating a link', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    armLinking(container, 's1');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText(/Now tap what Population affects/)).toBeNull();
    fireEvent.click(canvasNode(container, 's2'));
    expect(onChange).not.toHaveBeenCalled(); // the click after Escape is an ordinary select, not a completed link
  });

  test('the banner\'s Cancel button also backs out', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    armLinking(container, 's1');
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText(/Now tap what Population affects/)).toBeNull();
  });

  test('does not create a duplicate link if one already exists between the same pair', () => {
    const onChange = vi.fn();
    const existing = [{ id: 'cl1', fromId: 's1', toId: 's2', polarity: '+' }];
    const { container } = render(<VisualDesigner model={baseModel(existing)} onChange={onChange} />);
    armLinking(container, 's1');
    fireEvent.click(canvasNode(container, 's2'));
    expect(onChange).not.toHaveBeenCalled();
  });

  test('the menu action is not offered in read-only mode', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} readOnly />);
    fireEvent.contextMenu(canvasNode(container, 's1'));
    expect(screen.queryByText('Add causal link…')).toBeNull();
  });
});

describe('Link mode (toolbar button): tap a variable, then another', () => {
  test('two taps make a link starting as "not sure" and the mode stays on', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Link variables' }));
    fireEvent.click(canvasNode(container, 's1'));
    expect(onChange).not.toHaveBeenCalled(); // first tap only picks the source
    expect(screen.getByText(/Now tap what Population affects/)).toBeTruthy();
    fireEvent.click(canvasNode(container, 's2'));
    expect(onChange.mock.calls[0][0].causalLinks[0]).toMatchObject({ fromId: 's1', toId: 's2', polarity: '?' });
    expect(screen.getByText(/Link mode/)).toBeTruthy();
  });

  test('Done turns the mode off so a tap is an ordinary select again', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={baseModel()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Link variables' }));
    fireEvent.click(screen.getByText('Done'));
    fireEvent.click(canvasNode(container, 's1'));
    expect(screen.queryByText(/Now tap what/)).toBeNull();
  });

  test('a flow then a stock sets the pipe end instead of adding a causal link', () => {
    const onChange = vi.fn();
    const model = { ...baseModel(), flows: [{ id: 'f1', name: 'Births', equation: '1', sourceStockId: null, destStockId: null }] };
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Link variables' }));
    fireEvent.click(canvasNode(container, 'f1'));
    fireEvent.click(canvasNode(container, 's1'));
    const updated = onChange.mock.calls[0][0];
    expect(updated.flows[0].destStockId).toBe('s1');
    expect(updated.causalLinks).toHaveLength(0);
  });
});
