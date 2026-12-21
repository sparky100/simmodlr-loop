import { test, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, act, cleanup, within, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
// Real supplier fixture: preserve the temporary-view contract on a large model.
const cap = vi.hoisted(() => ({ author: null, dependency: null, authorInstance: null }));
vi.mock('@xyflow/react', async original => {
  const actual = await original();
  const { createElement } = await import('react');
  return { ...actual, ReactFlow: props => {
    cap[props.nodeTypes ? 'author' : 'dependency'] = props;
    return createElement(actual.ReactFlow, { ...props, onInit: instance => {
      if (props.nodeTypes) cap.authorInstance = instance;
      props.onInit?.(instance);
    } });
  } };
});
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { buildFocusedDependencyGraph, buildFocusedInfluenceIndex, buildFocusedInfluenceGraph } from '../../src/ui/visual-designer/focusedDependencyGraph.js';
afterEach(() => { cleanup(); cap.authorInstance = null; });
test.each(['dependencies', 'influences'])('supplier model: %s entry, expansion, Inspector selection, types, collapse, and restoration are read-only', async direction => {
  const model = JSON.parse(readFileSync('tests/engine/fixtures/uk-electricity-supplier-gap3.json', 'utf8'));
  const before = JSON.stringify(model);
  const onChange = vi.fn();
  render(<VisualDesigner model={model} onChange={onChange} />);
  const viewport = { x: 100, y: -80, zoom: 0.6 };
  await waitFor(() => expect(cap.authorInstance).toBeTruthy());
  const instance = cap.authorInstance;
  vi.spyOn(instance, 'getViewport').mockReturnValue(viewport);
  vi.spyOn(instance, 'setViewport');
  const positions = cap.author.nodes.map(n => [n.id, n.position]);
  const index = direction === 'influences' ? buildFocusedInfluenceIndex(model) : null;
  const target = index ? [...index.nodes.values()].find(node =>
    index.outgoing.get(node.id)?.some(edge => index.outgoing.get(edge.target)?.length))
    : model.auxiliaries.find(v => v.name === 'free_cash');
  const buildGraph = (id, expanded = []) => index ? buildFocusedInfluenceGraph(index, id, expanded) : buildFocusedDependencyGraph(model, id, expanded);
  act(() => cap.author.onNodeClick({}, { id: target.id }));
  onChange.mockClear();
  fireEvent.click(within(screen.getByTestId('design-canvas')).getByRole('button', { name: 'Explore connections', exact: true }));
  // The supplier model is large: Both builds its influence index lazily.
  await waitFor(() => expect(cap.dependency).toBeTruthy(), { timeout: 30000 });
  fireEvent.change(screen.getByRole('combobox', { name: 'Exploration direction' }), { target: { value: direction } });
  const graph = buildGraph(target.id);
  expect(cap.dependency.nodes.map(n => n.id).sort()).toEqual(graph.nodes.map(n => n.id).sort());
  const dependency = graph.nodes.find(n => n.id !== target.id && n.expandable);
  act(() => cap.dependency.onNodeClick({}, cap.dependency.nodes.find(n => n.id === dependency.id)));
  fireEvent.click(within(screen.getByRole('region', { name: 'Dependency view' })).getByRole('button', { name: `Expand ${dependency.name}` }));
  expect(screen.getByTitle(`${index ? 'Influences' : 'Dependencies'} of ${target.name}`)).toBeTruthy();
  const expanded = buildGraph(target.id, [dependency.id]);
  expect(cap.dependency.nodes.map(n => n.id).sort()).toEqual(expanded.nodes.map(n => n.id).sort());
  const region = screen.getByRole('region', { name: 'Dependency view' });
  const labels = { stock: 'Stock', flow: 'Flow', auxiliary: 'Auxiliary', constant: 'Constant', tableFunction: 'Table Function' };
  for (const n of expanded.nodes) {
    const element = region.querySelector(`.react-flow__node[data-id="${n.id}"]`);
    expect(within(element).getByText(labels[n.kind])).toBeTruthy();
    expect(element.querySelector('svg')).toBeTruthy();
  }
  fireEvent.click(within(region).getByRole('button', { name: `Collapse ${dependency.name}` }));
  expect(cap.dependency.nodes.map(n => n.id).sort()).toEqual(graph.nodes.map(n => n.id).sort());
  fireEvent.click(screen.getByRole('button', { name: 'Exit dependency view' }));
  expect(instance.setViewport).toHaveBeenCalledWith(viewport);
  expect(cap.author.nodes.map(n => [n.id, n.position])).toEqual(positions);
  expect(onChange).not.toHaveBeenCalled();
  expect(JSON.stringify(model)).toBe(before);
}, 60000);
