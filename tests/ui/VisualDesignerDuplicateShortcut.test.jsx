import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

beforeAll(() => {
  // @xyflow/react measures nodes via ResizeObserver, which jsdom doesn't
  // implement — a no-op stub is enough for a render-only smoke test.
  // jsdom doesn't implement scrollIntoView; VariableExplorer calls it to
  // scroll the just-selected row into view.
});
afterEach(cleanup);

const model = {
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

// The node's name renders twice (the canvas node itself, and the
// VariableExplorer panel's own row for the same variable) — target the
// canvas node specifically via React Flow's own node class rather than
// text content, so selection is unambiguous.
function clickCanvasNode(container) {
  fireEvent.click(container.querySelector('.react-flow__node'));
}

// Regression for Part A/R30: Duplicate previously had no keyboard path at
// all (only the right-click menu, InspectorPanel's button, and
// SelectionToolbar's bulk button) — Ctrl/Cmd+D now mirrors whichever
// selection is active.
describe('Ctrl/Cmd+D duplicate shortcut', () => {
  test('duplicates the single Inspector-selected node', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);
    clickCanvasNode(container); // selects the node (opens Inspector)
    fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.stocks).toHaveLength(2);
    expect(updated.stocks[1].name).toBe('reservoir copy');
  });

  test('does nothing when nothing is selected', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={model} onChange={onChange} />);
    fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  test('does nothing in readOnly mode even with a node selected', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={model} onChange={onChange} readOnly />);
    clickCanvasNode(container);
    fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  test('is a no-op without the modifier key (plain "d" must not trigger it, e.g. while typing a name)', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);
    clickCanvasNode(container);
    fireEvent.keyDown(window, { key: 'd' });
    expect(onChange).not.toHaveBeenCalled();
  });
});
