import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

beforeAll(() => {
  // Desktop width — NodePalette (and its "+ Add" button) only renders off-mobile.
  window.matchMedia = query => ({
    matches: false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
});
afterEach(cleanup);

const emptyModel = {
  stocks: [], flows: [], auxiliaries: [], constants: [], tableFunctions: [],
  annotations: [], causalLinks: [], graph: { nodes: {}, edges: {} }, experimentDefaults: {},
};

describe('Guided add from the palette', () => {
  test('opening the guided flow and picking a kind creates the matching variable', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={emptyModel} onChange={onChange} />);

    fireEvent.click(screen.getByTitle(/Add a variable \(guided\)/));
    fireEvent.click(screen.getByText('It builds up or drains over time'));

    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.stocks).toHaveLength(1);
    expect(updated.stocks[0]).toMatchObject({ name: 'Stock 1', initialEquation: '0' });
    expect(updated.graph.nodes[updated.stocks[0].id]).toBeTruthy(); // auto-placed
    // The modal closes itself after choosing.
    expect(screen.queryByText('What kind of variable are you adding?')).toBeNull();
  });

  test('picking a kind from "Show all four types" routes through the same add path', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={emptyModel} onChange={onChange} />);

    fireEvent.click(screen.getByTitle(/Add a variable \(guided\)/));
    fireEvent.click(screen.getByText('Show all four types'));
    fireEvent.click(screen.getByText('Constant'));

    const updated = onChange.mock.calls[0][0];
    expect(updated.constants).toHaveLength(1);
    expect(updated.constants[0]).toMatchObject({ name: 'Constant 1', value: 1 });
  });

  test('cancelling the guided flow adds nothing', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={emptyModel} onChange={onChange} />);

    fireEvent.click(screen.getByTitle(/Add a variable \(guided\)/));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByText('What kind of variable are you adding?')).toBeNull();
  });

});
