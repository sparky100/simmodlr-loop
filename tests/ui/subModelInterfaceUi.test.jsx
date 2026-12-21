import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import SubModelInterfacePanel from '../../src/ui/visual-designer/panels/SubModelInterfacePanel.jsx';
import InspectorPanel from '../../src/ui/visual-designer/InspectorPanel.jsx';
import SubModelNode from '../../src/ui/visual-designer/nodes/SubModelNode.jsx';
import { collapsedPinsFor, buildCollapsedPinMap, pinAnchor } from '../../src/ui/visual-designer/subModelPins.js';
import { declareSubModelInterface, removeSubModelInterface } from '../../src/engine/subModelInterface.js';
import { buildModel } from '../../src/engine/index.js';

// ADR-042 step 1b: the Inspector's Interface section, port pins on a
// collapsed sub-model, and the pin geometry the edges share with it.

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useStore: () => 1, useReactFlow: () => ({ getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: () => {} }) };
});
afterEach(cleanup);

function model() {
  return {
    stocks: [
      { id: 's_orders', name: 'Orders', units: 'widgets', initialEquation: '10', subModelId: 'sm_demand' },
      { id: 's_cash', name: 'Cash', units: 'GBP', initialEquation: '1000' },
    ],
    flows: [
      { id: 'f_order', name: 'ordering', units: 'widgets/year', equation: '50 / "Unit price"', sourceStockId: null, destStockId: 's_orders', subModelId: 'sm_demand' },
      { id: 'f_spend', name: 'spending', units: 'GBP/year', equation: '0.01 * Cash', sourceStockId: 's_cash', destStockId: null, subModelId: 'sm_demand' },
    ],
    auxiliaries: [{ id: 'a_backlog', name: 'Backlog ratio', units: 'dmnl', equation: 'Orders / 100' }],
    constants: [{ id: 'c_price', name: 'Unit price', units: 'GBP/widgets', value: 5 }],
    tableFunctions: [],
    causalLinks: [{ id: 'cl1', fromId: 'c_price', toId: 'f_order', polarity: '-' }],
    goals: [],
    subModels: [{ id: 'sm_demand', name: 'Demand', color: '#336699' }],
    graph: { nodes: {}, subModelLayout: { sm_demand: { collapsed: true } } },
    experimentDefaults: { stopTime: 5, dt: 0.5, integrationMethod: 'euler', seed: 1 },
  };
}

describe('SubModelInterfacePanel', () => {
  test('an open sub-model offers to declare, saying how many input ports it adds', () => {
    const onChange = vi.fn();
    render(<SubModelInterfacePanel model={model()} subModelId="sm_demand" onChange={onChange} />);
    expect(screen.getByTestId('submodel-interface-status').textContent).toBe('Open');
    fireEvent.click(screen.getByRole('button', { name: 'Declare interface (adds 2 input ports)' }));
    const declared = onChange.mock.calls[0][0];
    expect(declared.subModels[0].interface).toBe('declared');
    expect(declared.auxiliaries.filter(a => a.port === 'in').map(a => a.name).sort()).toEqual(['Demand Cash', 'Demand Unit price']);
  });

  test('a declared sub-model lists its ports by kind, and they select their member', () => {
    const onSelect = vi.fn();
    const { model: declared } = declareSubModelInterface(model(), 'sm_demand');
    render(<SubModelInterfacePanel model={declared} subModelId="sm_demand" onChange={() => {}} onSelect={onSelect} />);
    expect(screen.getByTestId('submodel-interface-status').textContent).toBe('Declared');
    const inputs = screen.getByTestId('submodel-ports-in');
    expect(within(inputs).getByRole('button', { name: 'Demand Unit price' })).toBeTruthy();
    const outputs = screen.getByTestId('submodel-ports-out');
    expect(within(outputs).getByRole('button', { name: 'Orders' })).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('submodel-ports-flow')).getByRole('button', { name: 'spending' }));
    expect(onSelect).toHaveBeenCalledWith('f_spend', 'flow');
    expect(screen.queryByTestId('submodel-interface-issues')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Update ports' })).toBeNull();
  });

  test('a crossing that skips a port shows as a warning, and Update ports fixes it', () => {
    const onChange = vi.fn();
    const { model: declared } = declareSubModelInterface(model(), 'sm_demand');
    declared.flows = declared.flows.map(f => (f.id === 'f_order' ? { ...f, equation: '50 / "Unit price"' } : f));
    render(<SubModelInterfacePanel model={declared} subModelId="sm_demand" onChange={onChange} />);
    expect(screen.getByTestId('submodel-interface-issues').textContent).toContain("'ordering' reads 'Unit price' from outside without an input port.");
    fireEvent.click(screen.getByRole('button', { name: 'Update ports' }));
    const fixed = onChange.mock.calls[0][0];
    expect(fixed.flows.find(f => f.id === 'f_order').equation).toBe('50 / "Demand Unit price"');
  });

  test('without onChange it shows the facts and no buttons', () => {
    render(<SubModelInterfacePanel model={model()} subModelId="sm_demand" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('removeSubModelInterface', () => {
  test('clears the interface and port flags, keeps the port auxiliaries, and leaves the run unchanged', () => {
    const { model: declared } = declareSubModelInterface(model(), 'sm_demand');
    const removed = removeSubModelInterface(declared, 'sm_demand');
    expect(removed.subModels[0].interface).toBeUndefined();
    expect([...removed.stocks, ...removed.flows, ...removed.auxiliaries].some(v => 'port' in v)).toBe(false);
    expect(removed.auxiliaries.map(a => a.name)).toContain('Demand Unit price');
    const run = m => buildModel(m, m.experimentDefaults).run().timeSeries;
    expect(run(removed)).toEqual(run(declared));
  });
});

describe('InspectorPanel on a selected sub-model', () => {
  test('shows the sub-model, its interface, and how it works', () => {
    render(<InspectorPanel selectedId="subModel:sm_demand" selectedType="subModel" model={model()} onChange={() => {}} onSelectNode={() => {}} />);
    expect(screen.getByText('Demand')).toBeTruthy();
    expect(screen.getByTestId('submodel-interface')).toBeTruthy();
    expect(screen.getByText('Demand — how it works')).toBeTruthy();
  });
});

describe('collapsed port pins', () => {
  test('inputs go left, outputs right, flow ports along the bottom, spaced evenly', () => {
    const { model: declared } = declareSubModelInterface(model(), 'sm_demand');
    const pins = collapsedPinsFor(declared, 'sm_demand');
    expect(pins.filter(p => p.side === 'left').map(p => [p.name, p.frac])).toEqual([['Demand Unit price', 1 / 3], ['Demand Cash', 2 / 3]]);
    expect(pins.filter(p => p.side === 'right').map(p => p.name)).toEqual(['Orders']);
    expect(pins.filter(p => p.side === 'bottom').map(p => p.name)).toEqual(['spending']);
  });

  test('an open sub-model has no pins, and an expanded one is not in the pin map', () => {
    expect(collapsedPinsFor(model(), 'sm_demand')).toEqual([]);
    const { model: declared } = declareSubModelInterface(model(), 'sm_demand');
    expect(buildCollapsedPinMap(declared).size).toBe(4);
    declared.graph = { ...declared.graph, subModelLayout: { sm_demand: { collapsed: false } } };
    expect(buildCollapsedPinMap(declared).size).toBe(0);
  });

  test('pinAnchor puts a pin on the matching edge of the box', () => {
    const box = { cx: 100, cy: 50, width: 160, height: 60 };
    expect(pinAnchor(box, { side: 'left', frac: 0.5 })).toEqual({ x: 20, y: 50 });
    expect(pinAnchor(box, { side: 'right', frac: 0.25 })).toEqual({ x: 180, y: 35 });
    expect(pinAnchor(box, { side: 'bottom', frac: 0.5 })).toEqual({ x: 100, y: 80 });
  });

  test('the collapsed SubModelNode draws one labelled pin per port', () => {
    const { model: declared } = declareSubModelInterface(model(), 'sm_demand');
    const pins = collapsedPinsFor(declared, 'sm_demand');
    const { container } = render(<ReactFlowProvider><SubModelNode data={{ name: 'Demand', color: '#336699', collapsed: true, memberCount: 5, pins }} selected={false} /></ReactFlowProvider>);
    expect(container.querySelectorAll('[data-port-pin]')).toHaveLength(4);
    expect(screen.getByLabelText('Input port: Demand Unit price')).toBeTruthy();
    expect(screen.getByLabelText('Flow port: spending')).toBeTruthy();
  });
});
