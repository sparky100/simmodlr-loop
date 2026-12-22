import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import ResultsCanvas from '../../src/ui/execute/ResultsCanvas.jsx';

// Shared "run/results canvas" — At a glance, Parameters, and the Per variable/
// Overlay/Data view switcher, extracted out of ExecutePanel.jsx and
// ResultsSummaryPanel.jsx (which had each grown their own near-identical
// copy) so every results-producing surface, ScenarioPanel.jsx included,
// renders the exact same canvas ("the run or results canvas we see is what
// we need" — user request).
afterEach(cleanup);

function model(overrides = {}) {
  return {
    name: 'Test model',
    stocks: [{ id: 's1', name: 'reservoir', units: 'units', initialEquation: '100' }],
    flows: [{ id: 'f1', name: 'outflow', units: 'u/t', equation: 'reservoir * 0.1', sourceStockId: 's1', destStockId: null }],
    auxiliaries: [],
    constants: [{ id: 'c1', name: 'Decay Rate', value: 0.1 }],
    tableFunctions: [], causalLinks: [],
    experimentDefaults: { outputVariables: ['s1'] },
    // Headline figures are a separate choice from Outputs.
    headlineOutputs: ['s1'],
    ...overrides,
  };
}

function result() {
  return {
    timeAxis: [0, 1, 2],
    timeSeries: { s1: [100, 95, 90], f1: [5, 5, 5], c1: [0.1, 0.1, 0.1] },
    meta: {},
  };
}

describe('ResultsCanvas', () => {
  test('renders At a glance, Parameters, and the Results section (Per variable is the default view)', () => {
    render(<ResultsCanvas model={model()} result={result()} view="Per variable" hiddenKeys={new Set()} />);
    expect(screen.getByTestId('results-at-a-glance')).toBeTruthy();
    expect(screen.queryByText('Metrics')).toBeNull();
    expect(screen.getByText('Parameters')).toBeTruthy();
    expect(screen.getByText('Results')).toBeTruthy();
    // Parameters start collapsed (only Results/charts defaults open) —
    // expand it to reach the model's own constant.
    fireEvent.click(screen.getByText('Parameters'));
    expect(screen.getByText('Decay Rate')).toBeTruthy();
  });

  test('Overlay and Data (Table) views render via the `view` prop', () => {
    const { rerender } = render(<ResultsCanvas model={model()} result={result()} view="Overlay" hiddenKeys={new Set()} />);
    expect(screen.getByText('Start charts at zero')).toBeTruthy(); // shared Results toolbar toggle

    rerender(<ResultsCanvas model={model()} result={result()} view="Table" hiddenKeys={new Set()} />);
    expect(screen.getByRole('table')).toBeTruthy();

    // The Data table: sections as rows, periods as columns.
    rerender(<ResultsCanvas model={model()} result={result()} view="Statement" hiddenKeys={new Set()} />);
    expect(screen.getByText('Periods')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Line' })).toBeTruthy();
  });

  test('zenMode hides At a glance and Parameters, but the Results section stays reachable', () => {
    const { rerender } = render(<ResultsCanvas model={model()} result={result()} view="Per variable" hiddenKeys={new Set()} zenMode={false} />);
    expect(screen.getByTestId('results-at-a-glance')).toBeTruthy();
    expect(screen.getByText('Parameters')).toBeTruthy();

    rerender(<ResultsCanvas model={model()} result={result()} view="Per variable" hiddenKeys={new Set()} zenMode />);
    expect(screen.queryByTestId('results-at-a-glance')).toBeNull();
    expect(screen.queryByText('Parameters')).toBeNull();
    expect(screen.getByText('Results')).toBeTruthy();
  });

  // Flow/Diagram is deliberately NOT part of this component — both original
  // callers render it themselves, right where this "Results" section would
  // otherwise sit, while At a glance/Parameters (view-independent) still show.
  test('view="Flow" renders At a glance/Parameters but skips the Results section entirely (caller renders Flow itself)', () => {
    render(<ResultsCanvas model={model()} result={result()} view="Flow" hiddenKeys={new Set()} />);
    expect(screen.getByTestId('results-at-a-glance')).toBeTruthy();
    expect(screen.getByText('Parameters')).toBeTruthy();
    expect(screen.queryByText('Results')).toBeNull();
  });

  test('a run with no data shows a placeholder instead of empty charts', () => {
    render(<ResultsCanvas model={model()} result={{ timeAxis: [], timeSeries: {} }} view="Per variable" hiddenKeys={new Set()} />);
    expect(screen.getByText('No output variables declared.')).toBeTruthy();
  });

  test('one Start charts at zero control drives every sub-model group', () => {
    const grouped = model({
      subModels: [{ id: 'sm1', name: 'Core' }],
      stocks: [
        { id: 's1', name: 'reservoir', units: 'units', initialEquation: '100', subModelId: 'sm1' },
        { id: 's2', name: 'other', units: 'units', initialEquation: '50' },
      ],
      experimentDefaults: { outputVariables: ['s1', 's2'] },
    });
    const res = {
      timeAxis: [0, 1, 2],
      timeSeries: { s1: [100, 95, 90], s2: [50, 40, 30] },
      meta: {},
    };
    render(<ResultsCanvas model={grouped} result={res} view="Per variable" hiddenKeys={new Set()} />);
    expect(screen.getAllByText(/Start charts at zero/)).toHaveLength(1);
    fireEvent.click(screen.getByText('Start charts at zero'));
    expect(screen.getByText('Fit charts to data')).toBeTruthy();
  });

  test('the time-axis toggle sits in the Results toolbar and changes the shared view', () => {
    const onTimeAxis = vi.fn();
    render(<ResultsCanvas model={model()} result={result()} view="Per variable" hiddenKeys={new Set()} dateMode canToggleTimeAxis onTimeAxisModeChange={onTimeAxis} />);
    const group = screen.getByRole('group', { name: 'Time axis' });
    expect(group.closest('[id^="results-section"]')).toBeTruthy();
    fireEvent.click(within(group).getByRole('button', { name: 'Simulation time' }));
    expect(onTimeAxis).toHaveBeenLastCalledWith(false);
  });

  test('a sub-model group count follows visible tiles and Show all clears hidden series', () => {
    const grouped = model({
      subModels: [{ id: 'sm1', name: 'Core' }],
      stocks: [
        { id: 's1', name: 'reservoir', units: 'units', initialEquation: '100', subModelId: 'sm1' },
        { id: 's2', name: 'other', units: 'units', initialEquation: '50', subModelId: 'sm1' },
        { id: 's3', name: 'third', units: 'units', initialEquation: '25' },
      ],
      experimentDefaults: { outputVariables: ['s1', 's2', 's3'] },
    });
    const res = {
      timeAxis: [0, 1, 2],
      timeSeries: { s1: [100, 95, 90], s2: [50, 40, 30], s3: [25, 20, 15] },
      meta: {},
    };
    const { rerender } = render(<ResultsCanvas model={grouped} result={res} view="Per variable" hiddenKeys={new Set(['s2'])} onHiddenKeysChange={() => {}} />);
    expect(screen.getByText('1 of 2 shown')).toBeTruthy();
    fireEvent.click(screen.getByText('Show all 3'));
    rerender(<ResultsCanvas model={grouped} result={res} view="Per variable" hiddenKeys={new Set()} onHiddenKeysChange={() => {}} />);
    expect(screen.queryByText(/shown/)).toBeNull();
  });
});

// User report: "if sub models have been used then metrics, parameters,
// graphs should be grouped by sub-model". No regression for a model that
// doesn't use sub-models is the main safety net (grouping must be purely
// additive) — portable from ResultsSummaryPanel.test.jsx's equivalent case.
describe('ResultsCanvas — sub-model grouping', () => {
  test('a model with no sub-models renders with no group headers at all', () => {
    render(<ResultsCanvas model={model()} result={result()} view="Per variable" hiddenKeys={new Set()} />);
    expect(screen.queryByText('Ungrouped')).toBeNull();
  });

  test('a model that uses sub-models groups Parameters by sub-model, plus an Ungrouped bucket', () => {
    const grouped = model({
      subModels: [{ id: 'sm1', name: 'Reservoir System' }],
      stocks: [{ id: 's1', name: 'reservoir', units: 'units', initialEquation: '100', subModelId: 'sm1' }],
      constants: [
        { id: 'c1', name: 'Decay Rate', value: 0.1, subModelId: 'sm1' },
        // c2 stays ungrouped — proves the Ungrouped bucket shows up too.
        { id: 'c2', name: 'Other', value: 1 },
      ],
    });
    render(<ResultsCanvas model={grouped} result={result()} view="Per variable" hiddenKeys={new Set()} />);
    // Parameters starts collapsed — expand it to reach the group headings.
    fireEvent.click(screen.getByText('Parameters'));
    // The Parameters group and the chart group both carry the heading; the
    // point is that Parameters itself is grouped, with an ungrouped bucket.
    expect(screen.getAllByText('Reservoir System').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Ungrouped').length).toBeGreaterThanOrEqual(1);
  });
});

// Output sections order the exports, the report and the published rows; they
// do NOT regroup the results views. Grouping stays by sub-model — the model's
// own structure — whether or not sections exist (product decision, October
// 2026: "the previous grouping of outputs by sub-model was fine").
describe('ResultsCanvas — output sections do not regroup results', () => {
  test('a model with sections and sub-models still groups by sub-model', () => {
    render(<ResultsCanvas model={model({
      subModels: [{ id: 'sm1', name: 'Reservoir System' }],
      stocks: [{ id: 's1', name: 'reservoir', units: 'units', initialEquation: '100', subModelId: 'sm1' }],
      experimentDefaults: { outputVariables: ['s1', 'f1'] },
      outputGroups: [
        { id: 'g1', name: 'Water', variableIds: ['s1'] },
        { id: 'g2', name: 'Flows', variableIds: ['f1'] },
      ],
    })} result={result()} view="Per variable" hiddenKeys={new Set()} />);
    expect(screen.getAllByText('Reservoir System').length).toBeGreaterThan(0);
    expect(screen.queryByText('Water')).toBeNull();
    expect(screen.queryByText('Flows')).toBeNull();
  });

  test('a model with no sub-models renders no group headings, sections or not', () => {
    render(<ResultsCanvas model={model({
      experimentDefaults: { outputVariables: ['s1', 'f1'] },
      outputGroups: [{ id: 'g1', name: 'Water', variableIds: ['s1', 'f1'] }],
    })} result={result()} view="Per variable" hiddenKeys={new Set()} />);
    expect(screen.queryByText('Ungrouped')).toBeNull();
    expect(screen.queryByText('Water')).toBeNull();
  });
});

// Comparisons (saved-run or scenario-run overlays) — shared shape every
// caller (ExecutePanel/ResultsSummaryPanel/ScenarioPanel) already builds:
// [{ id, label, series, chartData }].
describe('ResultsCanvas — comparisons', () => {
  test('an extra comparison run appears as its own line in Per variable tiles', () => {
    const seriesList = [{ key: 's1', id: 's1', element: null, label: 'reservoir', unit: 'units' }];
    const comparisons = [{
      id: 'cmp1', label: 'Scenario A', series: seriesList,
      chartData: [{ time: 0, s1: 80 }, { time: 1, s1: 82 }, { time: 2, s1: 84 }],
    }];
    render(<ResultsCanvas model={model()} result={result()} view="Per variable" comparisons={comparisons} hiddenKeys={new Set()} />);
    // ResultsPerVariableGrid tags each comparison run's line with "R1" and
    // names it in its own per-tile mini-legend.
    expect(screen.getAllByText('Scenario A').length).toBeGreaterThan(0);
  });
});

// The Run/Results segment scope: one picker above the charts, and the Data
// and Data tables read the same choice.
describe('ResultsCanvas — segment scope', () => {
  const segmentedModel = () => model({
    stocks: [{ id: 's_pop', name: 'Population', units: 'people', subscript: 'seg', initialEquation: '0' }],
    flows: [], auxiliaries: [], constants: [],
    subscriptRanges: [{ id: 'seg', name: 'Segment', elements: ['East', 'West'] }],
    experimentDefaults: { outputVariables: ['s_pop'] },
    headlineOutputs: ['s_pop'],
    outputGroups: [{ id: 'g', name: 'Population', variableIds: ['s_pop'] }],
  });
  const segmentedResult = () => ({
    timeAxis: [0, 1],
    timeSeries: { s_pop: [{ East: 10, West: 20 }, { East: 14, West: 28 }] },
    meta: {},
  });

  test('the Data view follows the picker: one segment, then the combined row', () => {
    render(<ResultsCanvas model={segmentedModel()} result={segmentedResult()} view="Table" hiddenKeys={new Set()} />);
    const picker = screen.getByLabelText('Segment');
    expect(picker.value).toBe('__separate_segments__');
    expect(screen.getAllByRole('columnheader').map(th => th.textContent)).toContain('Population[East] (people)');
    expect(screen.getAllByRole('columnheader').map(th => th.textContent)).toContain('Population[West] (people)');

    fireEvent.change(picker, { target: { value: 'East' } });
    expect(screen.getAllByRole('columnheader').map(th => th.textContent)).toContain('Population[East] (people)');
    expect(screen.queryByText('Population[West] (people)')).toBeNull();

    fireEvent.change(picker, { target: { value: '__all_segments__' } });
    expect(screen.getAllByRole('columnheader').map(th => th.textContent)).toContain('Population (all segments) (people)');
    // The at-a-glance headline also shows the combined 42, so scope the
    // table assertions to the table itself.
    const table = within(screen.getByRole('table'));
    expect(table.getByText('30')).toBeTruthy();
    expect(table.getByText('42')).toBeTruthy();
  });

  test('a model with no subscripted outputs has no picker', () => {
    render(<ResultsCanvas model={model()} result={result()} view="Table" hiddenKeys={new Set()} />);
    expect(screen.queryByLabelText('Segment')).toBeNull();
  });

  test('the Data table follows the same choice', () => {
    render(<ResultsCanvas model={segmentedModel()} result={segmentedResult()} view="Statement" hiddenKeys={new Set()} />);
    fireEvent.change(screen.getByLabelText('Segment'), { target: { value: '__all_segments__' } });
    expect(screen.getAllByText('Population (all segments)').length).toBeGreaterThan(0);
    expect(screen.queryByText('Population[East]')).toBeNull();
  });
});
