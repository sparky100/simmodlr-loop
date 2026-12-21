import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import SimulatorPage from '../../src/ui/published/SimulatorPage.jsx';
import { ALL_SEGMENTS } from '../../src/ui/execute/resultsSeries.js';

const getPublishedSimulator = vi.fn();
vi.mock('../../src/db/publishedSimulators.js', () => ({
  getPublishedSimulator: (...args) => getPublishedSimulator(...args),
  simulatorUrl: id => `https://loop.test/s/${id}`,
}));

const { gridProps, statementProps } = vi.hoisted(() => ({
  gridProps: { current: null },
  statementProps: { current: null },
}));
vi.mock('../../src/ui/execute/ResultsPerVariableGrid.jsx', () => ({
  default: (props) => { gridProps.current = props; return null; },
  ResultsGridToolbar: () => null,
}));
vi.mock('../../src/ui/execute/StatementPanel.jsx', () => ({
  default: (props) => { statementProps.current = props; return null; },
}));

function segmentedResult(multiplier = 1) {
  return {
    timeSeries: {
      pop: [
        { East: 10 * multiplier, West: 20 * multiplier },
        { East: 12 * multiplier, West: 24 * multiplier },
        { East: 14 * multiplier, West: 28 * multiplier },
      ],
    },
    timeAxis: [0, 1, 2],
    finalState: { pop: { East: 14 * multiplier, West: 28 * multiplier } },
    meta: {},
    warnings: [],
  };
}

vi.mock('../../src/ui/execute/useSimulation.js', () => ({
  useSimulation: () => ({
    run: vi.fn(),
    cancel: vi.fn(),
    status: 'complete',
    result: segmentedResult(),
    error: null,
  }),
}));

vi.mock('../../src/ui/execute/useBatchSimulation.js', () => ({
  useBatchSimulation: () => ({
    run: vi.fn(),
    cancel: vi.fn(),
    status: 'complete',
    results: [
      { label: 'Baseline', result: segmentedResult() },
      { label: 'High demand', result: segmentedResult(2) },
    ],
    progress: { done: 2, total: 2, label: null },
    error: null,
  }),
}));

beforeAll(() => {
  window.matchMedia = query => ({
    matches: false,
    media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  getPublishedSimulator.mockReset();
  gridProps.current = null;
  statementProps.current = null;
});

const modelJson = {
  name: 'Segmented customers',
  subscriptRanges: [{ id: 'seg', name: 'Segment', elements: ['East', 'West'] }],
  stocks: [{ id: 'pop', name: 'Population', units: 'people', initialEquation: '0', subscripts: ['seg'] }],
  flows: [],
  auxiliaries: [],
  constants: [],
  experimentDefaults: { stopTime: 2, dt: 1 },
  outputGroups: [],
};

function payload() {
  return {
    modelId: 'm1',
    title: 'Segmented simulator',
    description: 'A segmented model.',
    exposedParams: [],
    exposedOutputs: ['pop'],
    exposedScenarios: [{ id: 'c1', name: 'High demand', overrides: {} }],
    model: { id: 'm1', name: 'Segmented customers', description: 'A model', is_public: true, model_json: modelJson },
  };
}

const labels = () => (gridProps.current?.seriesList || []).map(s => s.label);

describe('published simulator — segments', () => {
  test('the comparison opens on one segment, and the data table follows it', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);

    const picker = await screen.findByLabelText('Segment');
    expect(picker.value).toBe('East');
    expect(labels()).toEqual(['Population[East]']);
    await waitFor(() => expect(statementProps.current).toBeTruthy());
    expect(statementProps.current.element).toBe('East');
    expect(statementProps.current.aggregate).toBe(false);
    expect(statementProps.current.filterNote).toMatch(/Showing East/);
    expect(screen.getByText(/One segment is charted at a time/)).toBeTruthy();
  });

  test('All segments combines the chart lines and adds one combined row to the table', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);

    const picker = await screen.findByLabelText('Segment');
    fireEvent.change(picker, { target: { value: ALL_SEGMENTS } });

    await waitFor(() => expect(labels()).toEqual(['Population (all segments)']));
    expect(statementProps.current.aggregate).toBe(true);
    expect(statementProps.current.element).toBeUndefined();
    expect(statementProps.current.filterNote).toMatch(/All segments combined/);
    expect(screen.getByText(/levels and rates are summed/)).toBeTruthy();
  });

  test('Try it offers the same picker and keeps the chosen segment', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);

    const picker = await screen.findByLabelText('Segment');
    fireEvent.change(picker, { target: { value: ALL_SEGMENTS } });
    await waitFor(() => expect(labels()).toEqual(['Population (all segments)']));

    fireEvent.click(screen.getByRole('button', { name: 'Try it' }));
    const tryPicker = await screen.findByLabelText('Segment');
    expect(tryPicker.value).toBe(ALL_SEGMENTS);
    await waitFor(() => expect(labels()).toEqual(['Population (all segments)']));
    await waitFor(() => expect(statementProps.current.aggregate).toBe(true));
  });
});
