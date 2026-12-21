import { test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

// Gentle tidy (B3) and the tidy preview (B4): nothing is written until
// Apply, only crammed nodes move, pins hold, and Cancel leaves the model alone.
afterEach(() => { cleanup(); localStorage.clear(); });

function model(graph = {}) {
  return {
    id: 'gentleTidyTest',
    // Stocks, because they are shown in every default view.
    stocks: ['s1', 'a1', 'a2', 'far'].map(id => ({ id, name: id.toUpperCase(), initialEquation: '1' })),
    flows: [],
    auxiliaries: [],
    constants: [], tableFunctions: [], causalLinks: [], subModels: [],
    // a1 and a2 sit on top of each other; s1 and far are well clear.
    graph: { nodes: { s1: { x: 0, y: 0 }, a1: { x: 400, y: 0 }, a2: { x: 410, y: 5 }, far: { x: 1200, y: 800 } }, ...graph },
    experimentDefaults: {},
  };
}

function openLayoutItem(label) {
  fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
  fireEvent.click(screen.getByRole('menuitem', { name: label }));
}

test('Tidy gently previews first, then moves only the crammed pair on Apply', () => {
  const onChange = vi.fn();
  render(<VisualDesigner model={model()} onChange={onChange} />);
  openLayoutItem('Tidy gently…');
  expect(onChange).not.toHaveBeenCalled();
  const bar = screen.getByTestId('tidy-preview-bar');
  expect(bar.textContent).toContain('2 nodes would move');
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(onChange).toHaveBeenCalledTimes(1);
  const nodes = onChange.mock.calls[0][0].graph.nodes;
  expect(nodes.s1).toEqual({ x: 0, y: 0 });
  expect(nodes.far).toEqual({ x: 1200, y: 800 });
  expect(nodes.a1).not.toEqual({ x: 400, y: 0 });
  expect(nodes.a2).not.toEqual({ x: 410, y: 5 });
  expect(screen.queryByTestId('tidy-preview-bar')).toBeNull();
});

test('Cancel and Escape leave the model untouched', () => {
  const onChange = vi.fn();
  render(<VisualDesigner model={model()} onChange={onChange} />);
  openLayoutItem('Tidy gently…');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByTestId('tidy-preview-bar')).toBeNull();
  openLayoutItem('Tidy gently…');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByTestId('tidy-preview-bar')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

test('a pinned node holds its place; the unpinned one moves clear of it', () => {
  const onChange = vi.fn();
  render(<VisualDesigner model={model({ pinnedIds: ['a1'] })} onChange={onChange} />);
  openLayoutItem('Tidy gently…');
  expect(screen.getByTestId('tidy-preview-bar').textContent).toContain('1 node would move');
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  const patch = onChange.mock.calls[0][0].graph;
  expect(patch.nodes.a1).toEqual({ x: 400, y: 0 });
  expect(patch.nodes.a2).not.toEqual({ x: 410, y: 5 });
  expect(patch.pinnedIds).toEqual(['a1']);
});

test('a tidy diagram says there is nothing to move and offers no Apply', () => {
  const onChange = vi.fn();
  render(<VisualDesigner model={model({ nodes: { s1: { x: 0, y: 0 }, a1: { x: 400, y: 0 }, a2: { x: 400, y: 300 }, far: { x: 1200, y: 800 } } })} onChange={onChange} />);
  openLayoutItem('Tidy gently…');
  expect(screen.getByTestId('tidy-preview-bar').textContent).toContain('Nothing to move');
  expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onChange).not.toHaveBeenCalled();
});

test('Preview tidy unpinned applies the same positions Tidy unpinned writes', () => {
  const direct = vi.fn();
  render(<VisualDesigner model={model()} onChange={direct} />);
  openLayoutItem('Tidy unpinned');
  cleanup();
  const previewed = vi.fn();
  render(<VisualDesigner model={model()} onChange={previewed} />);
  openLayoutItem('Preview tidy unpinned…');
  expect(previewed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(previewed.mock.calls[0][0].graph.nodes).toEqual(direct.mock.calls[0][0].graph.nodes);
});
