import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import ResultsCanvas from '../../src/ui/execute/ResultsCanvas.jsx';

beforeEach(() => {
});
afterEach(cleanup);

// Eight recorded variables, so the filter bar is offered (it appears past six).
const flatModel = {
  name: 'Filter model',
  stocks: [
    { id: 's1', name: 'Alpha', units: 'u', initialEquation: '1' },
    { id: 's2', name: 'Beta', units: 'u', initialEquation: '1' },
    { id: 's3', name: 'Gamma', units: 'u', initialEquation: '1' },
    { id: 's4', name: 'Delta', units: 'u', initialEquation: '1' },
  ],
  flows: [
    { id: 'f1', name: 'Flow One', units: 'u/t', equation: '1' },
    { id: 'f2', name: 'Flow Two', units: 'u/t', equation: '1' },
  ],
  auxiliaries: [
    { id: 'a1', name: 'Calc One', units: 'u', equation: '1' },
    { id: 'a2', name: 'Calc Two', units: 'u', equation: '1' },
  ],
  constants: [],
  tableFunctions: [],
  causalLinks: [],
  experimentDefaults: {
    outputVariables: ['s1', 's2', 's3', 's4', 'f1', 'f2', 'a1', 'a2'],
  },
  // The headline strip is its own choice; Alpha is the quick read even when
  // the charts are filtered.
  headlineOutputs: ['s1'],
};

function result() {
  const timeSeries = {};
  for (const id of ['s1', 's2', 's3', 's4', 'f1', 'f2', 'a1', 'a2']) timeSeries[id] = [1, 2, 3];
  return { timeAxis: [0, 1, 2], timeSeries, meta: {} };
}

function renderCanvas(overrides = {}) {
  return render(<ResultsCanvas model={flatModel} result={result()} view="Per variable" hiddenKeys={new Set()} {...overrides} />);
}

describe('ResultsCanvas — results filter', () => {
  test('offers the filter inside the Results toolbar with the noun in the count', () => {
    renderCanvas();
    expect(screen.getByLabelText('Filter variables by name')).toBeTruthy();
    expect(screen.getByText('8 of 8 variables')).toBeTruthy();
    expect(screen.getByPlaceholderText('Filter variables by name…')).toBeTruthy();
  });

  test('a name search narrows the chart grid only; the at-a-glance quick read stays whole', () => {
    renderCanvas();
    fireEvent.change(screen.getByLabelText('Filter variables by name'), { target: { value: 'beta' } });
    expect(screen.getByText('1 of 8 variables')).toBeTruthy();
    const grid = within(screen.getByTestId('results-chart-grid'));
    expect(grid.getByText('Beta (u)')).toBeTruthy();
    expect(grid.queryByText('Alpha (u)')).toBeNull();
    // The headline figures are the curated quick read, not a filtered list.
    expect(within(screen.getByTestId('results-at-a-glance')).getByText('Alpha (u)')).toBeTruthy();
  });

  test('the kind filter keeps only that kind of variable', () => {
    renderCanvas();
    fireEvent.change(screen.getByLabelText('Filter variables by kind'), { target: { value: 'flow' } });
    const grid = within(screen.getByTestId('results-chart-grid'));
    expect(grid.getByText('Flow One (u/t)')).toBeTruthy();
    expect(grid.queryByText('Alpha (u)')).toBeNull();
    expect(grid.queryByText('Calc One (u)')).toBeNull();
  });

  test('Clear brings everything back', () => {
    renderCanvas();
    fireEvent.change(screen.getByLabelText('Filter variables by name'), { target: { value: 'beta' } });
    expect(screen.getByText('1 of 8 variables')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('8 of 8 variables')).toBeTruthy();
    expect(within(screen.getByTestId('results-chart-grid')).getByText('Alpha (u)')).toBeTruthy();
  });

  test('the Data table follows the same filter', () => {
    renderCanvas({ view: 'Table' });
    fireEvent.change(screen.getByLabelText('Filter variables by name'), { target: { value: 'beta' } });
    const headers = screen.getAllByRole('columnheader').map(th => th.textContent);
    expect(headers).toContain('Beta (u)');
    expect(headers).not.toContain('Alpha (u)');
  });

  test('no match says so and still offers Clear', () => {
    renderCanvas();
    fireEvent.change(screen.getByLabelText('Filter variables by name'), { target: { value: 'nothing' } });
    expect(screen.getByText('No variables match this filter. Clear it to show everything again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  test('the sub-model filter narrows to that sub-model', () => {
    const grouped = {
      ...flatModel,
      subModels: [{ id: 'sm1', name: 'Core' }],
      stocks: flatModel.stocks.map(s => (s.id === 's1' || s.id === 's2' ? { ...s, subModelId: 'sm1' } : s)),
    };
    render(<ResultsCanvas model={grouped} result={result()} view="Per variable" hiddenKeys={new Set()} />);
    fireEvent.change(screen.getByLabelText('Filter variables by sub-model'), { target: { value: 'sm1' } });
    expect(screen.getByText('2 of 8 variables')).toBeTruthy();
    // The other six are unassigned; only Core's two remain in the charts.
    const grids = screen.getAllByTestId('results-chart-grid');
    const titles = grids.flatMap(g => within(g).queryAllByText(/\(u\)|\(u\/t\)/).map(el => el.textContent));
    expect(titles).toEqual(expect.arrayContaining(['Alpha (u)', 'Beta (u)']));
    expect(titles.some(title => title.startsWith('Flow'))).toBe(false);
  });

  test('a new run starts unfiltered', () => {
    const { rerender } = renderCanvas();
    fireEvent.change(screen.getByLabelText('Filter variables by name'), { target: { value: 'beta' } });
    expect(screen.getByText('1 of 8 variables')).toBeTruthy();
    rerender(<ResultsCanvas model={flatModel} result={result()} view="Per variable" hiddenKeys={new Set()} />);
    expect(screen.getByText('8 of 8 variables')).toBeTruthy();
  });
});
