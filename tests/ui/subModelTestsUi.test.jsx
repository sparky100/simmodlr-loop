import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import SubModelTestsPanel from '../../src/ui/visual-designer/panels/SubModelTestsPanel.jsx';
import ModelTestsPanel from '../../src/ui/execute/ModelTestsPanel.jsx';
import InspectorPanel from '../../src/ui/visual-designer/InspectorPanel.jsx';
import { declareSubModelInterface } from '../../src/engine/subModelInterface.js';
import { buildModel } from '../../src/engine/index.js';
import { captureSubModelTest, recordSubModelRun, runSubModelTests } from '../../src/engine/subModelTests.js';

// ADR-042 step 2b: the Inspector's "Test on its own" section and the
// badges in the Tests panel.
afterEach(cleanup);

function shop() {
  return {
    name: 'Shop',
    stocks: [
      { id: 's_orders', name: 'Orders', units: 'widgets', initialEquation: '2 * "Unit price"', nonNegative: false, subModelId: 'sm_demand' },
      { id: 's_cash', name: 'Cash', units: 'GBP', initialEquation: '1000', nonNegative: false },
    ],
    flows: [
      { id: 'f_order', name: 'ordering', units: 'widgets/year', equation: '50 / "Unit price"', sourceStockId: null, destStockId: 's_orders', biflow: false, subModelId: 'sm_demand' },
      { id: 'f_spend', name: 'spending', units: 'GBP/year', equation: '0.02 * Cash * Orders / (Orders + 1)', sourceStockId: 's_cash', destStockId: null, biflow: false, subModelId: 'sm_demand' },
    ],
    auxiliaries: [],
    constants: [{ id: 'c_price', name: 'Unit price', units: 'GBP/widgets', value: 5 }],
    tableFunctions: [],
    causalLinks: [],
    goals: [],
    subModels: [{ id: 'sm_demand', name: 'Demand', color: '#3498DB' }],
    graph: { nodes: {} },
    experimentDefaults: { stopTime: 10, dt: 0.25, integrationMethod: 'euler', warmupPeriod: 0, seed: 1, stochasticTerms: false },
  };
}
const declared = () => declareSubModelInterface(shop(), 'sm_demand').model;
const runModel = m => buildModel(m, m.experimentDefaults).run();

function withTest(m = declared()) {
  const { test } = captureSubModelTest(m, 'sm_demand', { id: 't1', variableId: 'f_order', runModel });
  return { ...m, tests: [test] };
}

describe('SubModelTestsPanel', () => {
  test('shows nothing for a sub-model without a declared interface', () => {
    const { container } = render(<SubModelTestsPanel model={shop()} subModelId="sm_demand" onChange={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  test('lists a driver for each input port, defaulting a constant input to its value', () => {
    render(<SubModelTestsPanel model={declared()} subModelId="sm_demand" onChange={() => {}} />);
    expect(screen.getByLabelText('Demand Unit price value').value).toBe('5');
    expect(screen.getByLabelText('Demand Cash value').value).toBe('0');
    expect(screen.getByLabelText('Driver for Demand Cash').value).toBe('constant');
  });

  test('records a test on a member with the drivers as set', () => {
    const onChange = vi.fn();
    render(<SubModelTestsPanel model={declared()} subModelId="sm_demand" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Demand Unit price value'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Variable to record'), { target: { value: 'f_order' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    const saved = onChange.mock.calls[0][0].tests[0];
    expect(saved.subModelId).toBe('sm_demand');
    expect(saved.expected).toBe(5); // 50 / 10
  });

  test('running passes, shows the badge, and stores the pass on the sub-model', () => {
    const onChange = vi.fn();
    render(<SubModelTestsPanel model={withTest()} subModelId="sm_demand" onChange={onChange} />);
    expect(screen.getByTestId('submodel-tests-badge').textContent).toBe('Not yet tested in isolation');
    fireEvent.click(screen.getByRole('button', { name: 'Run on its own' }));
    expect(screen.getByText(/All 1 pass on its own/)).toBeTruthy();
    expect(onChange.mock.calls[0][0].subModels[0].testedHash).toBeTruthy();
  });

  test('a stored pass reads "Tested in isolation", and "Changed" once the structure moves on', () => {
    const m0 = withTest();
    const m1 = recordSubModelRun(m0, 'sm_demand', runSubModelTests(m0, 'sm_demand', runModel));
    const { rerender } = render(<SubModelTestsPanel model={m1} subModelId="sm_demand" onChange={() => {}} />);
    expect(screen.getByTestId('submodel-tests-badge').textContent).toBe('Tested in isolation: 1/1 passing');
    const edited = { ...m1, flows: m1.flows.map(f => (f.id === 'f_order' ? { ...f, equation: '60 / "Demand Unit price"' } : f)) };
    rerender(<SubModelTestsPanel model={edited} subModelId="sm_demand" onChange={() => {}} />);
    expect(screen.getByTestId('submodel-tests-badge').textContent).toBe('Changed since last passing');
  });

  test('a failing test says what it got, and is not stored as a pass', () => {
    const onChange = vi.fn();
    const m = withTest();
    m.flows = m.flows.map(f => (f.id === 'f_order' ? { ...f, equation: '60 / "Demand Unit price"' } : f));
    render(<SubModelTestsPanel model={m} subModelId="sm_demand" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run on its own' }));
    expect(screen.getByText('got 12.00')).toBeTruthy();
    expect(onChange.mock.calls[0][0].subModels[0].testedHash).toBeUndefined();
  });

  test('it says passing alone does not make the whole model right, and never says "validated"', () => {
    const { container } = render(<SubModelTestsPanel model={withTest()} subModelId="sm_demand" onChange={() => {}} />);
    expect(container.textContent).toContain('does not mean the whole model is right');
    expect(container.textContent.toLowerCase()).not.toContain('validated');
  });

  test('without onChange it shows the facts and no buttons', () => {
    render(<SubModelTestsPanel model={withTest()} subModelId="sm_demand" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('InspectorPanel on a declared sub-model', () => {
  test('includes the test section', () => {
    render(<InspectorPanel selectedId="subModel:sm_demand" selectedType="subModel" model={declared()} onChange={() => {}} onSelectNode={() => {}} />);
    expect(screen.getByTestId('submodel-tests')).toBeTruthy();
  });
});

describe('ModelTestsPanel with scoped tests', () => {
  const result = { timeAxis: [0, 1], timeSeries: { c_price: [5, 5] }, finalState: {}, meta: {}, warnings: [] };

  test('lists only whole-model tests, shows the sub-model badge, and keeps scoped tests when one is deleted', () => {
    const m = withTest();
    m.tests = [...m.tests, { id: 'w1', label: 'Price holds', variableId: 'c_price', metric: 'final', expected: 5, tolerance: 1, toleranceMode: 'percent' }];
    const onChange = vi.fn();
    render(<ModelTestsPanel model={m} onChange={onChange} result={result} />);
    expect(screen.getByText('Price holds')).toBeTruthy();
    expect(screen.getByText('Model tests (1)')).toBeTruthy();
    expect(screen.getByTestId('submodel-test-badges').textContent).toContain('Not yet tested in isolation');
    fireEvent.click(screen.getByTitle('Remove this test'));
    expect(onChange.mock.calls[0][0].tests.map(t => t.id)).toEqual(['t1']);
  });
});
