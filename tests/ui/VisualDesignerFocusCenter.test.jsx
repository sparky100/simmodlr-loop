import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, screen, waitFor, act } from '@testing-library/react';
import { selectDiagram, closeViewMenu, currentDiagram } from './viewMenuHelpers.js';

// The explorer's "Locate on canvas" 🔍 (and a readOnly row click) must PAN/
// ZOOM the canvas to the element — rfInstance.fitView — not merely select it.
// rfInstance is the instance React Flow hands to onInit, so the ReactFlow
// component is wrapped (real component rendered underneath, everything else
// untouched) purely to capture its props; the test then feeds a fake
// instance through that same onInit and asserts on its fitView. jsdom has
// no layout, so spying is the only way to observe viewport movement here.
const cap = vi.hoisted(() => ({ props: null }));
vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal();
  const { createElement } = await import('react');
  return {
    ...actual,
    ReactFlow: (props) => {
      cap.props = props;
      return createElement(actual.ReactFlow, props);
    },
  };
});

const { default: VisualDesigner } = await import('../../src/ui/visual-designer/VisualDesigner.jsx');

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {}; // jsdom — selecting a row scrolls it into view
});
afterEach(() => { cleanup(); localStorage.clear(); cap.props = null; });

const model = {
  id: 'm-focus-center',
  stocks: [
    { id: 's1', name: 'reservoir', units: '', initialEquation: '100' },
    { id: 's2', name: 'basin', units: '', initialEquation: '0' },
  ],
  flows: [{ id: 'f1', name: 'transfer', units: '', equation: 'reservoir * 0.1', sourceStockId: 's1', destStockId: 's2', biflow: false }],
  auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

const node = (container, id) => container.querySelector(`.react-flow__node[data-id="${id}"]`);

function explorerRow(name) {
  if (!screen.queryByLabelText(`Open ${name} details`)) fireEvent.click(screen.getByTitle('Expand Variable Explorer'));
  return screen.getByLabelText(`Open ${name} details`);
}

// React Flow already called onInit with its real instance at mount (the
// mount-time fitView happened on that one); replacing it through the same
// prop gives the test a spy for everything AFTER mount.
async function installFakeInstance() {
  const fake = { fitView: vi.fn(), getZoom: () => 1, getViewport: () => ({ x: 0, y: 0, zoom: 1 }) };
  await waitFor(() => expect(cap.props?.onInit).toBeTruthy());
  await act(async () => { cap.props.onInit(fake); });
  return fake;
}

const centeredOn = id => ({ padding: 0.25, nodes: [{ id }], duration: 300 });

describe('explorer Locate on canvas actually pans/zooms, not just selects', () => {
  test('relationship navigation frames the actual ghost-routed endpoints', async () => {
    const linked = { ...model,
      auxiliaries: [{ id: 'a1', name: 'input', equation: '1' }, { id: 'a2', name: 'output', equation: 'input' }],
      causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'a2', polarity: '+' }],
      graph: { nodes: { a1: { x: 1500, y: 100 }, a2: { x: 300, y: 100 } }, edges: [], ghosts: [{ id: 'g1', variableId: 'a1', x: 100, y: 100 }] },
    };
    const { rerender } = render(<VisualDesigner model={linked} onChange={() => {}} />);
    const fake = await installFakeInstance();
    rerender(<VisualDesigner model={linked} onChange={() => {}} focusVariableId="cl1" />);
    await waitFor(() => {
      const edge = cap.props.edges.find(edge => edge.id === 'cl1');
      expect(edge).toBeTruthy();
      expect(edge.source).not.toBe('a1');
      expect(fake.fitView).toHaveBeenCalledWith({ padding: 0.25, nodes: [{ id: edge.source }, { id: edge.target }], duration: 300 });
    });
  });

  test('Show in Design selects a causal link, reveals its endpoints and frames both without editing equations', async () => {
    const onChange = vi.fn();
    const linked = { ...model,
      auxiliaries: [{ id: 'a1', name: 'rate', equation: 'reservoir * 2' }],
      causalLinks: [{ id: 'cl1', fromId: 's1', toId: 'a1', polarity: '+' }],
    };
    const { container, rerender } = render(<VisualDesigner model={linked} onChange={onChange} />);
    await waitFor(() => expect(node(container, 's1')).toBeTruthy());
    selectDiagram('Stocks & flows');
    closeViewMenu();
    const fake = await installFakeInstance();
    onChange.mockClear();
    rerender(<VisualDesigner model={linked} onChange={onChange} focusVariableId="cl1" />);
    await waitFor(() => expect(fake.fitView).toHaveBeenCalledWith({ padding: 0.25, nodes: [{ id: 's1' }, { id: 'a1' }], duration: 300 }));
    expect(currentDiagram()).toBe('Full');
    expect(screen.getByText('Link Inspector')).toBeTruthy();
    expect(cap.props.edges.find(edge => edge.id === 'cl1')?.selected).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('an outside jump to an auxiliary (evidence link) leaves Stocks & flows and centres on it', async () => {
    const onChange = vi.fn();
    const withAux = { ...model, auxiliaries: [{ id: 'a1', name: 'rate', equation: '0.1' }] };
    const { container, rerender } = render(<VisualDesigner model={withAux} onChange={onChange} />);
    await waitFor(() => expect(node(container, 's1')).toBeTruthy());
    selectDiagram('Stocks & flows');
    closeViewMenu();
    expect(node(container, 'a1')).toBeNull();
    const fake = await installFakeInstance();
    rerender(<VisualDesigner model={withAux} onChange={onChange} focusVariableId="a1" />);
    await waitFor(() => expect(fake.fitView).toHaveBeenCalledWith(centeredOn('a1')));
    expect(currentDiagram()).toBe('Full');
    expect(node(container, 'a1')).toBeTruthy();
  });

  test('Design: auxiliary focus respects Stocks & flows, and works again in Full', async () => {
    const onChange = vi.fn();
    const withAux = { ...model, auxiliaries: [{ id: 'a1', name: 'rate', equation: '0.1' }] };
    const { container } = render(<VisualDesigner model={withAux} onChange={onChange} />);
    await waitFor(() => expect(node(container, 's1')).toBeTruthy());
    selectDiagram('Stocks & flows');
    closeViewMenu();
    explorerRow('reservoir');
    fireEvent.click(screen.getByText('Auxiliaries'));
    fireEvent.mouseEnter(screen.getByLabelText('Open rate details'));
    onChange.mockClear(); // Switching diagrams may initialise its saved layout.
    const focus = screen.getByRole('button', { name: 'Locate rate on canvas' });
    expect(focus.disabled).toBe(true);
    fireEvent.click(focus);
    expect(currentDiagram()).toBe('Stocks & flows');
    expect(node(container, 'a1')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    selectDiagram('Full');
    closeViewMenu();
    const fake = await installFakeInstance();
    expect(focus.disabled).toBe(false);
    fireEvent.click(focus);
    await waitFor(() => expect(fake.fitView).toHaveBeenCalledWith(centeredOn('a1')));
  });

  test('Design: the 🔍 icon centers the element on an already-mounted canvas', async () => {
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    await waitFor(() => expect(node(container, 's2')).toBeTruthy());
    const fake = await installFakeInstance();

    fireEvent.mouseEnter(explorerRow('basin'));
    fireEvent.click(screen.getByTitle('Locate basin on canvas'));

    // Regression: this used to never fire — the centering is deferred to a
    // pending-ref effect keyed on [nodes, rfInstance], and a selection
    // changes neither, so only the Inspector updated.
    await waitFor(() => expect(fake.fitView).toHaveBeenCalledWith(centeredOn('s2')));
  });

  test('readOnly: a plain row click centers it too (there is no Inspector to show instead)', async () => {
    const { container } = render(<VisualDesigner model={model} readOnly />);
    await waitFor(() => expect(node(container, 's2')).toBeTruthy());
    const fake = await installFakeInstance();

    fireEvent.click(explorerRow('basin'));

    await waitFor(() => expect(fake.fitView).toHaveBeenCalledWith(centeredOn('s2')));
  });

  test('an individually hidden element still selects, but focus must NOT yank the viewport to it', async () => {
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    await waitFor(() => expect(node(container, 's2')).toBeTruthy());
    const fake = await installFakeInstance();

    // Hide via the eye, then focus the (still hidden) element.
    fireEvent.mouseEnter(explorerRow('basin'));
    fireEvent.click(screen.getByLabelText('Hide basin'));
    await waitFor(() => expect(node(container, 's2')).toBeNull());
    fireEvent.click(screen.getByTitle('Locate basin on canvas'));

    // Selection happens (the row highlights) …
    await waitFor(() => expect(explorerRow('basin').style.background).not.toBe('transparent'));
    // … but the element isn't rendered: fitView with an id React Flow can't
    // find fits an empty box and would jump the viewport to the origin.
    expect(fake.fitView).not.toHaveBeenCalled();
    // And it stays hidden — focus must not unhide it (the eye is untouched).
    expect(screen.getByLabelText('Show basin').getAttribute('aria-pressed')).toBe('true');
  });
});
