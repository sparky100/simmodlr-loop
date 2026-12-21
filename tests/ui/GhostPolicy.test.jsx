import { test, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
// Observe the real edge callbacks: jsdom cannot measure edge endpoints.
const canvas = vi.hoisted(() => ({ props: null }));
vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal();
  const { createElement } = await import('react');
  return { ...actual, ReactFlow: props => {
    canvas.props = props;
    return createElement(actual.ReactFlow, props);
  } };
});
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import ModelHealthPanel from '../../src/ui/visual-designer/panels/ModelHealthPanel.jsx';
beforeEach(() => {
  localStorage.setItem('sd.viewPrefs.ghost-policy', JSON.stringify({
    visibleTypes: ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'], showCausalLinks: true,
  }));
});
afterEach(() => { cleanup(); localStorage.clear(); canvas.props = null; });

function model() {
  return {
    id: 'ghost-policy',
    stocks: [{ id: 's', name: 'Stock', initialEquation: '0' }],
    flows: [{ id: 'f', name: 'Flow', equation: '1', destStockId: 's' }],
    auxiliaries: [{ id: 'a', name: 'Auxiliary', equation: '1' }],
    constants: [{ id: 'c', name: 'Constant', value: 1 }],
    tableFunctions: [{ id: 't', name: 'Lookup', points: [[0, 0], [1, 1]] }],
    causalLinks: [],
    graph: { nodes: Object.fromEntries(['s', 'f', 'a', 'c', 't'].map((id, i) => [id, { x: i * 300, y: 0 }])) },
    experimentDefaults: {},
  };
}

test.each(['a', 'c', 't'])('explicit Add ghost here creates an eligible placement: %s', id => {
  const onChange = vi.fn();
  const input = model();
  const { container } = render(<VisualDesigner model={input} onChange={onChange} />);
  fireEvent.contextMenu(container.querySelector(`.react-flow__node[data-id="${id}"]`));
  fireEvent.click(screen.getByText('Add ghost here'));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange.mock.calls[0][0].graph.ghosts).toEqual([
    { id: expect.any(String), variableId: id, x: input.graph.nodes[id].x + 30, y: 30 },
  ]);
});

test.each(['a', 's', 'f'])('Replace with ghost respects source eligibility: %s', source => {
  const input = model();
  input.causalLinks = [{ id: 'link', fromId: source, toId: 't', polarity: '+' }];
  const onChange = vi.fn();
  render(<VisualDesigner model={input} onChange={onChange} />);
  const edge = canvas.props.edges.find(e => e.id === 'link');
  act(() => edge.data.onOpenEditor('link', 20, 30));
  if (source === 'a') {
    fireEvent.click(screen.getByText('Replace with ghost'));
    expect(onChange.mock.calls[0][0].graph.ghosts).toEqual([
      { id: expect.any(String), variableId: 'a', x: 1230, y: 30 },
    ]);
    expect(onChange.mock.calls[0][0].causalLinks).toBe(input.causalLinks);
  } else {
    expect(screen.queryByText('Replace with ghost')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  }
});

test.each(['s', 'f', 'ghost:legacy'])('ineligible primary/legacy nodes offer no ghost creation: %s', id => {
  const input = model();
  input.graph.ghosts = [{ id: 'legacy', variableId: 's', x: 10, y: 300 }];
  const { container } = render(<VisualDesigner model={input} onChange={vi.fn()} />);
  fireEvent.contextMenu(container.querySelector(`.react-flow__node[data-id="${id}"]`));
  expect(screen.queryByText(/^Add (ghost|value alias)/)).toBeNull();
});

test('an eligible ghost can still be duplicated explicitly', () => {
  const input = model();
  input.graph.ghosts = [{ id: 'old', variableId: 'a', x: 500, y: 300, note: 'keep' }];
  const onChange = vi.fn();
  const { container } = render(<VisualDesigner model={input} onChange={onChange} />);
  fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="ghost:old"]'));
  fireEvent.click(screen.getByText('Add ghost'));
  const ghosts = onChange.mock.calls[0][0].graph.ghosts;
  expect(ghosts[0]).toBe(input.graph.ghosts[0]);
  expect(ghosts[1]).toEqual({ id: expect.any(String), variableId: 'a', x: 530, y: 330 });
});

test('Health reports legacy names without exposing ids or changing saved entries', () => {
  const input = model();
  input.graph.ghosts = [
    { id: 'private-stock-ghost', variableId: 's', x: 10, y: 300 },
    { id: 'private-flow-ghost', variableId: 'f', x: 20, y: 400 },
  ];
  const before = structuredClone(input);
  render(<ModelHealthPanel model={input} validation={{ errors: [], warnings: [] }} />);
  expect(screen.getByText('2 legacy stock/flow ghosts preserved')).toBeTruthy();
  expect(screen.getByText('Stock (stock)')).toBeTruthy();
  expect(screen.getByText('Flow (flow)')).toBeTruthy();
  expect(screen.queryByText(/private-/)).toBeNull();
  expect(screen.queryByText(/No issues found/)).toBeNull();
  expect(input).toEqual(before);
});

test.each([false, true])('ghost Pin/Unpin is independent of the source (pinned=%s)', pinned => {
  const input = model();
  input.graph.ghosts = [{ id: 'g', variableId: 'a', x: 500, y: 500 }];
  input.graph.pinnedIds = pinned ? ['a', 'ghost:g'] : ['a'];
  const onChange = vi.fn();
  const { container } = render(<VisualDesigner model={input} onChange={onChange} />);
  fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="ghost:g"]'));
  fireEvent.click(screen.getByRole('menuitem', { name: pinned ? 'Unpin' : 'Pin', exact: true }));
  expect(onChange.mock.calls[0][0].graph.pinnedIds).toEqual(pinned ? ['a'] : ['a', 'ghost:g']);
  expect(onChange.mock.calls[0][0].graph.ghosts).toBe(input.graph.ghosts);
});

test.each(['Tidy unpinned', 'Reset all (includes pinned…)'])('%s preserves pinned ghost positions and identity', action => {
  const input = model();
  input.graph.ghosts = [{ id: 'g', variableId: 'a', x: 500, y: 500, note: 'manual' }];
  input.graph.pinnedIds = ['s', 'ghost:g'];
  const onChange = vi.fn();
  render(<VisualDesigner model={input} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
  fireEvent.click(screen.getByText(action));
  if (action.startsWith('Reset')) fireEvent.click(screen.getByRole('button', { name: 'Reset all', exact: true }));
  const graph = onChange.mock.calls[0][0].graph;
  expect(graph.pinnedIds).toEqual(action.startsWith('Reset') ? ['ghost:g'] : ['s', 'ghost:g']);
  expect(graph.ghosts).toBe(input.graph.ghosts);
});

test('overlapping fixed nodes are reported by name without moving either', () => {
  const input = model();
  input.graph.nodes.a = { x: 500, y: 500 };
  input.graph.nodes.c = { x: 500, y: 500 };
  input.graph.pinnedIds = ['a', 'c'];
  const onChange = vi.fn();
  render(<VisualDesigner model={input} onChange={onChange} validation={{ errors: [], warnings: [] }} />);
  expect(screen.getByText('1 pinned overlap unresolved')).toBeTruthy();
  // The names are separate buttons inside one row, so match the row's text rather than one text node.
  expect(document.body.textContent).toContain('Auxiliary ↔ Constant');
  expect(onChange).not.toHaveBeenCalled();
});

test('restoring a direct edge removes only the deleted ghost instance pin', () => {
  const input = model();
  input.graph.ghosts = [{ id: 'g', variableId: 'a', x: 1200, y: 0 }];
  input.graph.pinnedIds = ['a', 'ghost:g'];
  input.causalLinks = [{ id: 'link', fromId: 'a', toId: 't', polarity: '+' }];
  const onChange = vi.fn();
  render(<VisualDesigner model={input} onChange={onChange} />);
  const edge = canvas.props.edges.find(e => e.id === 'link');
  act(() => edge.data.onOpenEditor('link', 20, 30));
  fireEvent.click(screen.getByText('Restore direct edge'));
  const graph = onChange.mock.calls[0][0].graph;
  expect(graph.pinnedIds).toEqual(['a']);
  expect(graph.ghosts).toEqual([]);
});
