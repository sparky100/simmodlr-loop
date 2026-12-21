import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { openViewMenu, closeViewMenu, selectDiagram, toggleViewOption } from './viewMenuHelpers.js';

// Capture the real canvas props: jsdom cannot measure edge endpoints, but
// this observes the same node/edge arrays React Flow receives in the app.
const canvas = vi.hoisted(() => ({ props: null, dependency: null }));
vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal();
  const { createElement } = await import('react');
  return { ...actual, ReactFlow: props => {
    if (props.nodeTypes) canvas.props = props; else canvas.dependency = props;
    return createElement(actual.ReactFlow, props);
  } };
});
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import SubModelNode from '../../src/ui/visual-designer/nodes/SubModelNode.jsx';
import { ReactFlowProvider } from '@xyflow/react';
afterEach(() => { cleanup(); localStorage.clear(); canvas.props = null; canvas.dependency = null; });

function model() {
  const m = {
    id: 'only-submodel',
    stocks: [
      { id: 's1', name: 'Supply', initialEquation: '10', subModelId: 'a' },
      { id: 's1b', name: 'Reserve', initialEquation: '0', subModelId: 'a' },
      { id: 's2', name: 'Demand', initialEquation: '10', subModelId: 'b' },
      { id: 'free', name: 'Unassigned', initialEquation: '1' },
      { id: 'freeNull', name: 'Explicitly unassigned', initialEquation: '1', subModelId: null },
      { id: 'orphan', name: 'Unknown sub-model', initialEquation: '1', subModelId: 'missing' },
    ],
    flows: [
      { id: 'f1', name: 'Transfer', equation: 'Rate', sourceStockId: 's1', destStockId: 's1b', subModelId: 'a' },
      { id: 'cross', name: 'Export', equation: '1', sourceStockId: 's1', destStockId: 's2', subModelId: 'a' },
      { id: 'f2', name: 'Purchases', equation: '1', destStockId: 's2', subModelId: 'b' },
      { id: 'freeFlow', name: 'Unassigned flow', equation: '1' },
    ],
    auxiliaries: [
      { id: 'a1', name: 'Rate', equation: 'Supply', subModelId: 'a' },
      { id: 'a2', name: 'Other rate', equation: 'Rate', subModelId: 'b' },
      { id: 'freeAux', name: 'Unassigned calculation', equation: '1' },
    ],
    constants: [{ id: 'c1', name: 'Cap', value: 5, subModelId: 'a' }],
    tableFunctions: [{ id: 'tf1', name: 'Curve', xyData: [{ x: 0, y: 0 }, { x: 1, y: 1 }], subModelId: 'a' }],
    causalLinks: [
      { id: 'internal', fromId: 's1', toId: 'a1', polarity: '+' },
      { id: 'rateFlow', fromId: 'a1', toId: 'f1', polarity: '+' },
      { id: 'crossLink', fromId: 'a2', toId: 'a1', polarity: '+' },
      { id: 'freeLink', fromId: 'freeAux', toId: 'a1', polarity: '+' },
    ],
    subModels: [{ id: 'a', name: 'Supply model', color: '#3498DB' }, { id: 'b', name: 'Demand model', color: '#E74C3C' }],
    graph: { nodes: {}, structureNodes: {}, ghosts: [
      { id: 'selected', variableId: 'a1', x: 1200, y: 0 },
      { id: 'other', variableId: 'a2', x: 50, y: 0 },
      { id: 'unassigned', variableId: 'freeAux', x: 60, y: 0 },
      { id: 'stock', variableId: 's2', x: 70, y: 0 },
    ] },
    experimentDefaults: {},
  };
  const vars = [...m.stocks, ...m.flows, ...m.auxiliaries, ...m.constants, ...m.tableFunctions];
  for (const [i, v] of vars.entries()) m.graph.nodes[v.id] = { x: 200 * i, y: 200 };
  m.graph.structureNodes = structuredClone(m.graph.nodes);
  return m;
}
function seed() {
  localStorage.setItem('sd.viewPrefs.only-submodel', JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'], showCausalLinks: true }));
}
const visible = () => canvas.props.nodes.filter(n => !n.hidden).map(n => n.id);
function only(name) { fireEvent.click(openViewMenu().getByRole('button', { name: `Show only ${name}` })); }
function expectEdgesVisible() {
  const ids = new Set(visible());
  for (const edge of canvas.props.edges) {
    expect(ids.has(edge.source), `source of ${edge.id}`).toBe(true);
    expect(ids.has(edge.target), `target of ${edge.id}`).toBe(true);
  }
}

describe('View → Sub-models → Only', () => {
  test.each(['Full', 'Stocks & flows'])('right-click filtering and Show all preserve the %s diagram and model', async diagram => {
    seed();
    const original = model();
    const snapshot = structuredClone(original);
    const onChange = vi.fn();
    render(<VisualDesigner model={original} onChange={onChange} />);
    selectDiagram(diagram);
    toggleViewOption('Constants');
    closeViewMenu();
    act(() => canvas.props.onNodeContextMenu({ preventDefault() {}, clientX: 50, clientY: 80 }, { id: 'subModel:a' }));
    expect(screen.getByRole('menuitem', { name: 'Tidy this sub-model' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Explore connections', exact: true })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show only this sub-model' }));
    await waitFor(() => expect(visible()).not.toContain('s2'));
    expect(screen.getByRole('status', { name: 'Sub-model filter' }).textContent).toContain('Showing only: Supply model');
    expect(screen.queryByRole('region', { name: 'Dependency view' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all', exact: true }));
    expect(visible()).toContain('s2');
    expect(visible()).not.toContain('c1');
    expect(visible().includes('a1')).toBe(diagram === 'Full');
    expect(screen.queryByRole('status', { name: 'Sub-model filter' })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(original).toEqual(snapshot);
  });

  test.each([false, true])('ellipsis opens the same accessible menu, including read-only=%s', readOnly => {
    seed();
    const onChange = vi.fn();
    render(<VisualDesigner model={model()} onChange={onChange} readOnly={readOnly} />);
    render(<ReactFlowProvider><SubModelNode data={canvas.props.nodes.find(node => node.id === 'subModel:a').data} /></ReactFlowProvider>);
    const trigger = screen.getByRole('button', { name: 'Sub-model actions for Supply model' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('menuitem', { name: 'Show only this sub-model' })).toBe(document.activeElement);
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show only this sub-model' }));
    expect(visible()).not.toContain('s2');
    expect(onChange).not.toHaveBeenCalled();
  });

  test.each(['Full', 'Stocks & flows'])('filters members, aliases, unassigned variables, boundaries and edges in %s', async diagram => {
    seed();
    const m = model();
    const before = structuredClone(m);
    const onChange = vi.fn();
    render(<VisualDesigner model={m} onChange={onChange} />);
    selectDiagram(diagram);
    only('Supply model');
    await waitFor(() => expect(visible()).not.toContain('s2'));
    for (const id of ['s1', 's1b', 'f1', 'cross', 'subModel:a']) expect(visible()).toContain(id);
    for (const id of ['s2', 'f2', 'free', 'freeNull', 'freeFlow', 'orphan', 'freeAux', 'a2', 'ghost:other', 'ghost:unassigned', 'ghost:stock', 'subModel:b', 'cloud-src-f2', 'cloud-src-freeFlow']) expect(visible()).not.toContain(id);
    for (const id of ['a1', 'c1', 'tf1', 'ghost:selected']) expect(visible().includes(id)).toBe(diagram === 'Full');
    const edges = canvas.props.edges.map(e => e.id);
    expect(edges).toContain('e-s1-f1');
    expect(edges).toContain('e-f1-s1b');
    expect(edges).toContain('e-s1-cross');
    expect(edges).not.toContain('e-cross-s2');
    expect(edges.includes('internal')).toBe(diagram === 'Full');
    expect(edges.includes('rateFlow')).toBe(diagram === 'Full');
    expect(edges).not.toContain('crossLink');
    expect(edges).not.toContain('freeLink');
    expectEdgesVisible();
    expect(m).toEqual(before);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('Only keeps existing object-type filters and causal-overlay preferences', () => {
    seed();
    render(<VisualDesigner model={model()} onChange={vi.fn()} />);
    toggleViewOption('Auxiliaries');
    toggleViewOption('Table Functions');
    toggleViewOption(/^Causal links/);
    only('Supply model');
    expect(visible()).toContain('s1');
    expect(visible()).toContain('c1');
    for (const id of ['a1', 'ghost:selected', 'tf1', 'a2', 'ghost:other', 'freeAux']) expect(visible()).not.toContain(id);
    expect(canvas.props.edges.some(e => e.type === 'causalLink')).toBe(false);
    expectEdgesVisible();
  });

  test('switches between Only selections, and Show all restores unassigned variables and aliases', () => {
    seed();
    render(<VisualDesigner model={model()} onChange={vi.fn()} />);
    only('Supply model');
    expect(visible()).toContain('ghost:selected');
    only('Demand model');
    expect(visible()).toContain('s2');
    expect(visible()).toContain('a2');
    expect(visible()).toContain('ghost:other');
    expect(visible()).toContain('subModel:b');
    for (const id of ['s1', 'a1', 'ghost:selected', 'free', 'subModel:a']) expect(visible()).not.toContain(id);
    expectEdgesVisible();
    fireEvent.click(openViewMenu().getByRole('button', { name: 'Show all', exact: true }));
    for (const id of ['s1', 's2', 'free', 'freeNull', 'orphan', 'a1', 'a2', 'ghost:selected', 'ghost:other', 'ghost:unassigned', 'subModel:a', 'subModel:b']) expect(visible()).toContain(id);
    expect(canvas.props.edges.map(e => e.id)).toContain('crossLink');
    expectEdgesVisible();
  });

  test('individual sub-model toggles hide aliases but leave unassigned nodes visible', () => {
    seed();
    render(<VisualDesigner model={model()} onChange={vi.fn()} />);
    fireEvent.click(openViewMenu().getByLabelText('Demand model'));
    for (const id of ['s2', 'a2', 'ghost:other', 'ghost:stock', 'subModel:b']) expect(visible()).not.toContain(id);
    for (const id of ['s1', 'free', 'freeNull', 'freeAux', 'ghost:unassigned']) expect(visible()).toContain(id);
    expectEdgesVisible();
    fireEvent.click(openViewMenu().getByLabelText('Demand model'));
    expect(visible()).toContain('ghost:other');
  });

  test('persists Only across reopening, while keeping selection and Inspector behavior', () => {
    seed();
    const first = render(<VisualDesigner model={model()} onChange={vi.fn()} />);
    only('Supply model');
    first.unmount();
    render(<VisualDesigner model={model()} onChange={vi.fn()} />);
    expect(visible()).toContain('s1');
    expect(visible()).not.toContain('free');
    expect(visible()).not.toContain('ghost:other');
    act(() => canvas.props.onNodeClick({}, { id: 's1' }));
    expect(screen.getByRole('tab', { name: 'Variable' }).getAttribute('aria-selected')).toBe('true');
    expectEdgesVisible();
  });

  test('canvas focus cannot reintroduce hidden sub-model members or their aliases', () => {
    seed();
    const m = model();
    const { rerender } = render(<VisualDesigner model={m} onChange={vi.fn()} />);
    only('Supply model');
    closeViewMenu();
    rerender(<VisualDesigner model={m} onChange={vi.fn()} focusVariableId="s1" />);
    expect(visible()).toContain('s1');
    for (const id of ['s2', 'free', 'a2', 'ghost:other', 'ghost:unassigned']) expect(visible()).not.toContain(id);
    expectEdgesVisible();
  });
});


test('Only leaves Focus Dependencies and Influences free to explore real cross-sub-model relationships', () => {
  seed();
  const m = model();
  m.auxiliaries[0].equation = 'Supply + "Other rate"';
  render(<VisualDesigner model={m} onChange={vi.fn()} />);
  only('Supply model');
  closeViewMenu();
  act(() => canvas.props.onNodeClick({}, { id: 'a1' }));
  fireEvent.click(within(screen.getByTestId('design-canvas')).getByRole('button', { name: 'Explore connections', exact: true }));
  expect(screen.getByRole('region', { name: 'Dependency view' })).toBeTruthy();
  expect(canvas.dependency.nodes.map(n => n.id)).toContain('a2');
  fireEvent.change(screen.getByRole('combobox', { name: 'Exploration direction' }), { target: { value: 'influences' } });
  expect(canvas.dependency.nodes.map(n => n.id)).toContain('a2');
  fireEvent.click(screen.getByRole('button', { name: 'Exit dependency view' }));
  expect(visible()).toContain('a1');
  expect(visible()).not.toContain('a2');
  expect(visible()).not.toContain('ghost:other');
});
