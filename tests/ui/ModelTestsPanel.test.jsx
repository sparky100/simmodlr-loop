import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import ModelTestsPanel from '../../src/ui/execute/ModelTestsPanel.jsx';
import { simulationSignature } from '../../src/engine/modelTests.js';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const result = {
  timeAxis: [0, 1, 2, 3],
  timeSeries: { s1: [10, 20, 30, 40] },
  finalState: { s1: 40 },
  meta: {},
  warnings: [],
};

const model = {
  name: 'Test model',
  stocks: [{ id: 's1', name: 'Capacity', units: 'GW' }],
  flows: [],
  auxiliaries: [],
  constants: [],
  tests: [
    { id: 't1', label: 'Capacity at 2050', variableId: 's1', metric: 'final', expected: 40, tolerance: 1, toleranceMode: 'percent' },
  ],
};

describe('ModelTestsPanel', () => {
  test('reports a passing test', () => {
    render(<ModelTestsPanel model={model} onChange={() => {}} result={result} />);
    expect(screen.getByText('Capacity at 2050')).toBeTruthy();
    expect(screen.getByText(/expected 40/)).toBeTruthy();
    expect(screen.getByText(/got 40/)).toBeTruthy();
  });

  test('reports a failing test, with the deviation', () => {
    render(<ModelTestsPanel model={{ ...model, tests: [{ ...model.tests[0], expected: 50, tolerance: 5 }] }} onChange={() => {}} result={result} />);
    expect(screen.getByText(/got 40/)).toBeTruthy();
    expect(screen.getByText(/(-20.0%)/)).toBeTruthy();
  });

  test('summarises how many passed', () => {
    render(<ModelTestsPanel model={model} onChange={() => {}} result={result} />);
    expect(screen.getByText('1 of 1 passed')).toBeTruthy();
  });

  test('says so when there is no run to check against', () => {
    const { container } = render(<ModelTestsPanel model={model} onChange={() => {}} result={null} />);
    expect(screen.getByText(/Run the model to check its tests/)).toBeTruthy();
    expect(screen.getByText('Capacity at 2050')).toBeTruthy();
    expect(screen.getByText('expected 40.00')).toBeTruthy();
    expect(screen.getByText('final value', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('Not run')).toBeTruthy();
    expect(screen.queryByText(/passed|failed|got |could not be checked/)).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.getByText(/Record this run/).disabled).toBe(true);
  });

  test('updates unevaluated rows when a run arrives and clears verdicts when it is removed', () => {
    const { rerender } = render(<ModelTestsPanel model={model} onChange={() => {}} />);
    expect(screen.getByText('Not run')).toBeTruthy();
    rerender(<ModelTestsPanel model={model} onChange={() => {}} result={result} />);
    expect(screen.queryByText('Not run')).toBeNull();
    expect(screen.getByText('got 40.00')).toBeTruthy();
    expect(screen.getByText('1 of 1 passed')).toBeTruthy();
    rerender(<ModelTestsPanel model={model} onChange={() => {}} result={null} />);
    expect(screen.getByText('Not run')).toBeTruthy();
    expect(screen.queryByText(/got |passed|failed/)).toBeNull();
    expect(screen.getByText(/Record this run/).disabled).toBe(true);
  });

  test('edits expected values and tolerances and deletes without a run, preserving scoped tests', () => {
    const scoped = { ...model.tests[0], id: 'scoped', label: 'Isolated capacity', subModelId: 'sm1' };
    const onChange = vi.fn();
    const withScoped = { ...model, tests: [...model.tests, scoped] };
    render(<ModelTestsPanel model={withScoped} onChange={onChange} />);
    expect(screen.getByText('Model tests (1)')).toBeTruthy();
    expect(screen.queryByText('Isolated capacity')).toBeNull();
    fireEvent.change(screen.getByTitle('The expected value'), { target: { value: '45' } });
    expect(onChange.mock.lastCall[0].tests).toEqual([{ ...model.tests[0], expected: 45 }, scoped]);
    fireEvent.change(screen.getByTitle('How far the value may move and still pass'), { target: { value: '2' } });
    expect(onChange.mock.lastCall[0].tests).toEqual([{ ...model.tests[0], tolerance: 2 }, scoped]);
    fireEvent.change(screen.getByTitle('Whether the tolerance is a percentage or an absolute amount'), { target: { value: 'absolute' } });
    expect(onChange.mock.lastCall[0].tests).toEqual([{ ...model.tests[0], toleranceMode: 'absolute' }, scoped]);
    fireEvent.click(screen.getByTitle('Remove this test'));
    expect(onChange.mock.lastCall[0].tests).toEqual([scoped]);
  });

  test('shows the element name and default metric for an unlabelled test before a run', () => {
    render(<ModelTestsPanel model={{ ...model, tests: [{ id: 'element', variableId: 's1', element: 'North', expected: 30 }] }} onChange={() => {}} />);
    expect(screen.getByText('Capacity[North]')).toBeTruthy();
    expect(screen.getByText('final value', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('Not run')).toBeTruthy();
  });

  test('records the current run’s value as a new test', async () => {
    const onChange = vi.fn();
    render(<ModelTestsPanel model={{ ...model, tests: [] }} onChange={onChange} result={result} />);
    fireEvent.change(screen.getByLabelText('Variable to record a test for'), { target: { value: 's1' } });
    fireEvent.click(screen.getByText(/Record this run/));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const [updated] = onChange.mock.calls[0];
    expect(updated.tests).toHaveLength(1);
    expect(updated.tests[0].expected).toBe(40);
    expect(updated.tests[0].variableId).toBe('s1');
  });

  test('a recorded test can be edited and removed', () => {
    const onChange = vi.fn();
    render(<ModelTestsPanel model={model} onChange={onChange} result={result} />);
    const expectedInput = screen.getByTitle('The expected value');
    fireEvent.change(expectedInput, { target: { value: '45' } });
    expect(onChange.mock.calls[0][0].tests[0].expected).toBe(45);
    onChange.mockClear();
    fireEvent.click(screen.getByTitle('Remove this test'));
    expect(onChange.mock.calls[0][0].tests).toHaveLength(0);
  });

  // The goal assertions are the same kind of verdict from a different
  // source: the author's intent, rather than a recorded fact.
  test('shows the goal assertions alongside the tests', () => {
    render(<ModelTestsPanel
      model={{
        ...model,
        goals: [{ id: 'g1', label: 'Capacity never negative', variableId: 's1', metric: 'never', operator: '<', target: 0 }],
      }}
      onChange={() => {}}
      result={result}
    />);
    expect(screen.getByText('Goal assertions')).toBeTruthy();
    expect(screen.getByText('Capacity never negative')).toBeTruthy();
  });
});

// Which run the verdicts are about (October 2026 review). The panel was
// checking tests against — and recording from — whatever run was on
// screen, including a slider preview or a run of an older model.
describe('ModelTestsPanel — which run this is', () => {
  const current = simulationSignature(model);

  test('a slider preview is said to be one, and recording is off', () => {
    render(<ModelTestsPanel model={{ ...model, tests: [] }} onChange={() => {}} result={result} resultContext={{ sliderRun: true, signature: current }} />);
    expect(screen.getByText(/slider preview/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Variable to record a test for'), { target: { value: 's1' } });
    expect(screen.getByText(/Record this run/).disabled).toBe(true);
  });

  test('a run of a saved scenario is said to be one, and recording is off', () => {
    render(<ModelTestsPanel model={{ ...model, tests: [] }} onChange={() => {}} result={result} resultContext={{ sliderRun: false, scenarioName: 'Fast growth', signature: current }} />);
    expect(screen.getByText(/the scenario "Fast growth", not the model as it is/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Variable to record a test for'), { target: { value: 's1' } });
    expect(screen.getByText(/Record this run/).disabled).toBe(true);
  });

  test('a run of an older version of the model is said to be one, and recording is off', () => {
    render(<ModelTestsPanel model={{ ...model, tests: [] }} onChange={() => {}} result={result} resultContext={{ sliderRun: false, signature: 'older' }} />);
    expect(screen.getByText(/model has changed since this run/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Variable to record a test for'), { target: { value: 's1' } });
    expect(screen.getByText(/Record this run/).disabled).toBe(true);
  });

  test('a current, real run says nothing and records', () => {
    render(<ModelTestsPanel model={{ ...model, tests: [] }} onChange={() => {}} result={result} resultContext={{ sliderRun: false, signature: current }} />);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.change(screen.getByLabelText('Variable to record a test for'), { target: { value: 's1' } });
    expect(screen.getByText(/Record this run/).disabled).toBe(false);
  });

  test('a run that went NaN fails the test and says why', () => {
    const broken = { ...result, timeSeries: { s1: [10, 20, 30, NaN] } };
    render(<ModelTestsPanel model={model} onChange={() => {}} result={broken} />);
    expect(screen.getByText('1 failed')).toBeTruthy();
    expect(screen.getByText(/produced NaN or Infinity/)).toBeTruthy();
  });

  test('when nothing could be checked, the summary is not a green "0 passed"', () => {
    render(<ModelTestsPanel model={{ ...model, tests: [{ ...model.tests[0], variableId: 'gone' }] }} onChange={() => {}} result={result} />);
    expect(screen.getByText('1 not evaluated')).toBeTruthy();
    expect(screen.queryByText(/0 of 1 passed/)).toBeNull();
  });
});

describe('ModelTestsPanel — per element', () => {
  const subModel = {
    ...model,
    subscriptRanges: [{ id: 'r1', name: 'Region', elements: ['North', 'South'] }],
    stocks: [{ id: 's1', name: 'Customers', units: 'people', subscripts: ['r1'] }],
    tests: [],
  };
  const subResult = {
    timeAxis: [0, 1],
    timeSeries: { s1: [{ North: 10, South: 20 }, { North: 30, South: 40 }] },
    warnings: [],
  };

  test('lists each element and records the one chosen', async () => {
    const onChange = vi.fn();
    render(<ModelTestsPanel model={subModel} onChange={onChange} result={subResult} />);
    expect(screen.getByText('Customers[North] (people)')).toBeTruthy();
    expect(screen.getByText('Customers[South] (people)')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Variable to record a test for'), { target: { value: 's1::South' } });
    fireEvent.click(screen.getByText(/Record this run/));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const [updated] = onChange.mock.calls[0];
    expect(updated.tests).toHaveLength(1);
    expect(updated.tests[0]).toMatchObject({ variableId: 's1', element: 'South', expected: 40 });
  });

  test('a test on an element shows that element in its row', () => {
    render(<ModelTestsPanel
      model={{ ...subModel, tests: [{ id: 't', variableId: 's1', element: 'West', metric: 'final', expected: 40, tolerance: 1 }] }}
      onChange={() => {}}
      result={subResult}
    />);
    expect(screen.getByText('Customers[West]')).toBeTruthy();
    expect(screen.getByText(/could not be checked/)).toBeTruthy();
  });
});

describe('ModelTestsPanel — conservation checks', () => {
  const conservationModel = {
    ...model,
    tests: [],
    subscriptRanges: [{ id: 'r1', name: 'Region', elements: ['East', 'West'] }],
    stocks: [
      { id: 'total', name: 'Total customers', units: 'people' },
      { id: 'customers', name: 'Customers', units: 'people', subscripts: ['r1'] },
      { id: 'cash', name: 'Cash', units: '£', nonNegative: true },
    ],
  };
  const conservationResult = {
    timeAxis: [0, 1],
    timeSeries: {
      total: [150, 160],
      customers: [{ East: 100, West: 50 }, { East: 105, West: 55 }],
      cash: [10, 20],
    },
    warnings: [],
  };

  test('shows and edits conservation definitions before a run, then displays their verdicts', () => {
    const balance = { id: 'c1', kind: 'balance', label: 'Total equals segments', left: { variableId: 'total' }, right: { sumOf: 'customers' }, tolerance: 0.1, toleranceMode: 'percent' };
    const stock = { id: 's1', kind: 'stock_balance', label: 'Cash flows balance', variableId: 'cash' };
    const withChecks = { ...conservationModel, tests: [balance, stock] };
    const onChange = vi.fn();
    const { rerender } = render(<ModelTestsPanel model={withChecks} onChange={onChange} />);
    expect(screen.getByText('Total equals segments')).toBeTruthy();
    expect(screen.getByText('Cash flows balance')).toBeTruthy();
    expect(screen.getAllByText('Not run')).toHaveLength(2);
    expect(screen.queryByText(/balanced|no clamp|gap |passed|failed/)).toBeNull();
    fireEvent.change(screen.getByTitle('How far the two sides may differ and still pass'), { target: { value: '2' } });
    expect(onChange.mock.lastCall[0].tests).toEqual([{ ...balance, tolerance: 2 }, stock]);
    fireEvent.click(screen.getAllByTitle('Remove this check')[0]);
    expect(onChange.mock.lastCall[0].tests).toEqual([stock]);
    rerender(<ModelTestsPanel model={withChecks} onChange={onChange} result={conservationResult} />);
    expect(screen.queryByText('Not run')).toBeNull();
    expect(screen.getByText('balanced')).toBeTruthy();
    expect(screen.getByText('no clamp')).toBeTruthy();
    expect(screen.getByText('2 of 2 passed')).toBeTruthy();
  });

  test('builds a total-equals-segments check', () => {
    const onChange = vi.fn();
    render(<ModelTestsPanel model={conservationModel} onChange={onChange} result={conservationResult} />);
    fireEvent.change(screen.getByLabelText('Total variable'), { target: { value: 'total' } });
    fireEvent.change(screen.getByLabelText('Segments variable'), { target: { value: 'customers' } });
    fireEvent.click(screen.getByText('Add check'));
    const [updated] = onChange.mock.calls[0];
    expect(updated.tests).toHaveLength(1);
    expect(updated.tests[0]).toMatchObject({
      kind: 'balance',
      label: 'Total customers = SUM(Customers)',
      left: { variableId: 'total' },
      right: { sumOf: 'customers' },
      toleranceMode: 'percent',
    });
  });

  test('builds a stock-balance check', () => {
    const onChange = vi.fn();
    render(<ModelTestsPanel model={conservationModel} onChange={onChange} result={conservationResult} />);
    fireEvent.change(screen.getByLabelText('Stock to balance'), { target: { value: 'cash' } });
    fireEvent.click(screen.getByText('Add stock balance'));
    const [updated] = onChange.mock.calls[0];
    expect(updated.tests[0]).toMatchObject({ kind: 'stock_balance', variableId: 'cash' });
  });

  test('shows a passing balance check', () => {
    const withCheck = {
      ...conservationModel,
      tests: [{ id: 'c1', kind: 'balance', label: 'Total equals segments', left: { variableId: 'total' }, right: { sumOf: 'customers' }, tolerance: 0.1, toleranceMode: 'percent' }],
    };
    render(<ModelTestsPanel model={withCheck} onChange={() => {}} result={conservationResult} />);
    expect(screen.getByText('balanced')).toBeTruthy();
  });

  test('shows the gap when a balance check fails', () => {
    const withCheck = {
      ...conservationModel,
      tests: [{ id: 'c1', kind: 'balance', label: 'Total equals segments', left: { variableId: 'total' }, right: { sumOf: 'customers' }, tolerance: 0.5, toleranceMode: 'absolute' }],
    };
    const off = { ...conservationResult, timeSeries: { ...conservationResult.timeSeries, total: [150, 161] } };
    render(<ModelTestsPanel model={withCheck} onChange={() => {}} result={off} />);
    expect(screen.getByText(/gap 1\.00 at t=1/)).toBeTruthy();
  });

  test('shows a clamped stock as a failed balance check', () => {
    const withCheck = {
      ...conservationModel,
      tests: [{ id: 's1', kind: 'stock_balance', label: 'Cash flows balance', variableId: 'cash' }],
    };
    const clamped = { ...conservationResult, warnings: ["Stock 'Cash': outflows were limited to what the stock could supply (non-negative, conservation-safe)."] };
    render(<ModelTestsPanel model={withCheck} onChange={() => {}} result={clamped} />);
    expect(screen.getByText('a stock outflow was clamped')).toBeTruthy();
  });
});
