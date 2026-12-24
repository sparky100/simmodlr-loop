import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { makeStock, makeConstant } from '../helpers/builders.js';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import SimulatorPage, { caseOverridesByRow } from '../../src/ui/published/SimulatorPage.jsx';

const getPublishedSimulator = vi.fn();
vi.mock('../../src/db/publishedSimulators.js', () => ({
  getPublishedSimulator: (...args) => getPublishedSimulator(...args),
  simulatorUrl: id => `https://loop.test/s/${id}`,
}));

// The per-variable chart grid is replaced with a stub that records the
// props it was given, so the tests can look at the chart data the page
// built without depending on how Recharts renders in jsdom.
const { gridProps } = vi.hoisted(() => ({ gridProps: { current: null } }));
vi.mock('../../src/ui/execute/ResultsPerVariableGrid.jsx', () => ({
  default: (props) => { gridProps.current = props; return null; },
  ResultsGridToolbar: () => null,
}));

// The engine runs in a Web Worker in the app; jsdom has no Worker, so
// the simulation hook is stood in for. The point of these tests is the
// PAGE — what it shows, what it exposes, and what it refuses to show.
const run = vi.fn();
const batchRun = vi.fn();
vi.mock('../../src/ui/execute/useSimulation.js', () => ({
  useSimulation: () => ({
    run,
    cancel: vi.fn(),
    status: 'complete',
    result: {
      // s2 is charted only by the sub-model tests (other models have no s2).
      timeSeries: { s1: [10, 20, 30], s2: [5, 6, 7] },
      timeAxis: [0, 1, 2],
      finalState: { s1: 30 },
      meta: {},
      warnings: [],
    },
    error: null,
  }),
}));

// The batch simulation (the case comparison) is stood in for the same
// reason — it spawns a Worker too. Its results are the baseline and one
// entry per case.
vi.mock('../../src/ui/execute/useBatchSimulation.js', () => ({
  useBatchSimulation: () => ({
    run: batchRun,
    cancel: vi.fn(),
    status: 'complete',
    results: [
      { label: 'Baseline', result: { timeSeries: { s1: [10, 20, 30] }, timeAxis: [0, 1, 2], finalState: { s1: 30 }, meta: {}, warnings: [] } },
      { label: 'High demand', result: { timeSeries: { s1: [12, 24, 45] }, timeAxis: [0, 1, 2], finalState: { s1: 45 }, meta: {}, warnings: [] } },
    ],
    progress: { done: 2, total: 2, label: null },
    error: null,
  }),
}));
// useMediaQuery reads window.matchMedia; jsdom has none by default, so the
// component sees desktop. This lets a test force the phone layout.
const originalMatchMedia = window.matchMedia;
function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: isMobile && query.includes('640px'),
    media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}
afterEach(() => {
  cleanup();
  // The page writes its view into the address bar; each test starts clean.
  window.history.replaceState(null, '', '/');
  getPublishedSimulator.mockReset();
  run.mockReset();
  batchRun.mockReset();
  window.matchMedia = originalMatchMedia;
});

const modelJson = {
  name: 'Energy pathways',
  stocks: [makeStock({ id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' })],
  flows: [],
  auxiliaries: [],
  constants: [makeConstant({ id: 'c1', name: 'Build rate', units: 'GW/yr', value: 2 })],
  goals: [
    { id: 'g1', label: 'Capacity above 40', variableId: 's1', metric: 'stock final value', operator: '>', target: 40 },
    { id: 'g2', label: 'Capacity above 20', variableId: 's1', metric: 'stock final value', operator: '>', target: 20 },
  ],
  experimentDefaults: { stopTime: 10, dt: 0.25, integrationMethod: 'rk4' },
};

function payload(overrides = {}) {
  return {
    modelId: 'm1',
    title: 'Pathways simulator',
    description: 'Try the build rate.',
    exposedParams: ['c1'],
    exposedOutputs: ['s1'],
    model: { id: 'm1', name: 'Energy pathways', description: 'A model', is_public: true, model_json: modelJson },
    ...overrides,
  };
}

describe('SimulatorPage', () => {
  test('shows the published title and description, not the raw model name', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('Pathways simulator')).toBeTruthy();
    expect(screen.getByText('Try the build rate.')).toBeTruthy();
  });

  test('falls back to the model name and description when the owner set none', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ title: null, description: null }), error: null });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('Energy pathways')).toBeTruthy();
    expect(screen.getByText('A model')).toBeTruthy();
  });

  test('shows the goals and whether they were met', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('Goals')).toBeTruthy();
    expect(screen.getByText('Capacity above 40')).toBeTruthy();
  });

  // evaluateGoals returns `pass`, and `evaluated` — `evaluated: false`
  // means the goal could not be checked at all, which is not the same as
  // having failed. Getting this wrong showed every goal as missed.
  test('a met goal and a missed goal are shown as such', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    const met = await screen.findByText('Capacity above 20');
    expect(met.closest('div').textContent).toContain('✓');
    const missed = screen.getByText('Capacity above 40');
    expect(missed.closest('div').textContent).toContain('✗');
  });

  test('runs the model it was given', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    await waitFor(() => expect(run).toHaveBeenCalled());
    const [model, config] = run.mock.calls[0];
    expect(model.stocks[0].name).toBe('Capacity');
    expect(config.integrationMethod).toBe('rk4');
  });

  test('offers a way into the app, where a visitor can take a copy', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    const link = await screen.findByText('Open in Loop');
    expect(link.getAttribute('href')).toBe('/project/m1');
  });

  // A simulator that has been switched off, or never existed, must be
  // indistinguishable from the outside — otherwise the page becomes a
  // way to test whether a model id exists.
  test('says the simulator is not available when there is none', async () => {
    getPublishedSimulator.mockResolvedValue({ data: null, error: null });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('This simulator is not available')).toBeTruthy();
    expect(screen.getByText(/switched the simulator off/)).toBeTruthy();
  });

  test('reports a load failure without pretending the model is fine', async () => {
    getPublishedSimulator.mockResolvedValue({ data: null, error: { message: 'boom' } });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('This simulator is not available')).toBeTruthy();
  });
});

describe('SimulatorPage — the date axis', () => {
  const datedModel = {
    ...modelJson,
    experimentDefaults: {
      stopTime: 10, dt: 0.25, integrationMethod: 'rk4',
      startDate: '2026-01-01', timeUnit: 'days',
    },
  };

  test('the chart data keeps its date column', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ model: { id: 'm1', name: 'Energy pathways', description: 'A model', model_json: datedModel } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    await waitFor(() => expect(gridProps.current).toBeTruthy());
    expect(gridProps.current.chartData[0].date).toBeTruthy();
    expect(typeof gridProps.current.chartData[0].date).toBe('number');
  });

  test('a model with no start date has no date column', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    await waitFor(() => expect(gridProps.current).toBeTruthy());
    expect(gridProps.current.chartData[0].date).toBeUndefined();
  });
});

describe('SimulatorPage — the sliders', () => {
  test('does not promise a “Save this preview” button that does not exist', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText(/^Parameters \(/)).toBeTruthy();
    expect(screen.queryByText(/Save this preview/)).toBeNull();
    expect(screen.getByText(/Move a slider/)).toBeTruthy();
  });
});

describe('SimulatorPage — a model that cannot run', () => {
  const brokenModel = {
    ...modelJson,
    flows: [{ id: 'f1', name: 'Build', units: 'GW/yr', equation: 'Nonexistent' }],
  };

  test('says plainly that the model cannot run, not the engine error', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ model: { id: 'm1', name: 'Energy pathways', description: 'A model', model_json: brokenModel } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('This model cannot run yet')).toBeTruthy();
    expect(screen.queryByText(/validation errors/i)).toBeNull();
    expect(screen.queryByText(/could not be run/i)).toBeNull();
  });

  test('does not try to run a model that cannot run', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ model: { id: 'm1', name: 'Energy pathways', description: 'A model', model_json: brokenModel } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('This model cannot run yet');
    expect(run).not.toHaveBeenCalled();
  });

  test('offers no sliders for a model that cannot run', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ model: { id: 'm1', name: 'Energy pathways', description: 'A model', model_json: brokenModel } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('This model cannot run yet');
    expect(screen.queryByText('Try it')).toBeNull();
  });

  test('still offers the way into the app', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ model: { id: 'm1', name: 'Energy pathways', description: 'A model', model_json: brokenModel } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    const link = await screen.findByText('Open in Loop');
    expect(link.getAttribute('href')).toBe('/project/m1');
  });
});

describe('SimulatorPage — review fixes', () => {
  const cases = [
    { id: 'sc1', name: 'High demand', description: 'Demand grows 20%.', overrides: { c1: 4 } },
  ];
  const slider = () => document.querySelector('aside input[type=range]');

  // A null reset key meant "no reset", so the Baseline left the case's
  // values in the sliders — and the next slider move ran them, under the
  // label "The model as published".
  test('picking the Baseline after a case puts the sliders back', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Try it'));
    fireEvent.click(screen.getAllByText('High demand')[0]);
    // The slider's range is ±50% of 2, so the case's 4 shows at its top.
    await waitFor(() => expect(Number(slider().value)).toBe(3));
    fireEvent.click(screen.getByText('Baseline'));
    await waitFor(() => expect(Number(slider().value)).toBe(2));
  });

  // The comparison is the default view when there are cases, and it ran
  // a broken model anyway — showing the engine's own error.
  test('the comparison does not run a model that cannot run', async () => {
    const brokenModel = { ...modelJson, flows: [{ id: 'f1', name: 'Build', units: 'GW/yr', equation: 'Nonexistent' }] };
    getPublishedSimulator.mockResolvedValue({
      data: payload({ exposedScenarios: cases, model: { id: 'm1', name: 'Energy pathways', model_json: brokenModel } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('This model cannot run yet')).toBeTruthy();
    expect(screen.getByText('Compare the cases').getAttribute('aria-pressed')).toBe('true');
    expect(batchRun).not.toHaveBeenCalled();
  });

  // Publishing does not make the model public; a private one would open
  // in the app to "Failed to load model".
  test('offers no way into the app for a private model', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ model: { id: 'm1', name: 'Energy pathways', is_public: false, model_json: modelJson } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('Goals');
    expect(screen.queryByText('Open in Loop')).toBeNull();
  });

  test('on a phone the goals are cards, not the table as well', async () => {
    setMobile(true);
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    const { container } = render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('Capacity above 40')).toBeTruthy();
    expect([...container.querySelectorAll('table')].some(t => t.textContent.includes('Capacity above 40'))).toBe(false);
    expect(screen.getAllByText('How each case meets its goals')).toHaveLength(1);
  });

  // Seeding the sliders (on mount, or by a case) is not a visitor's
  // change, and used to start a second run of the same model.
  test('opening the model runs it once, not twice', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    await waitFor(() => expect(run).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('selecting a case runs it once, not twice', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Try it'));
    run.mockClear();
    fireEvent.click(screen.getAllByText('High demand')[0]);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('"Try it" draws every chart against the baseline', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Try it'));
    fireEvent.click(screen.getAllByText('High demand')[0]);
    await waitFor(() => expect(gridProps.current?.comparisonRuns?.[0]?.id).toBe('baseline'));
    expect(gridProps.current.comparisonRuns[0].label).toMatch(/^Baseline/);
    // The baseline's values ride in the chart data beside this run's.
    expect(gridProps.current.chartData.some(row => 'cmp_baseline_s1' in row)).toBe(true);
  });

  test('"Try it" opens on the comparison\u2019s baseline without running the model again', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Try it'));
    expect(await screen.findByText('The model as published.')).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(run).not.toHaveBeenCalled();
  });

  test('a link to a case opens on that case, with its values applied', async () => {
    window.history.replaceState(null, '', '/?case=sc1&set=c1%3A7');
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: [{ id: 'sc1', name: 'High demand', overrides: { c1: 4 } }] }), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Try it'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/The model under “High demand”/)).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(run).toHaveBeenCalledTimes(1);
    // The moved slider (7) wins over the case's own value (4).
    expect(run.mock.calls[0][0].constants.find(c => c.id === 'c1').value).toBe(7);
    expect(window.location.search).toBe('?case=sc1&set=c1%3A7');
  });

  test('a link cannot change a parameter the author did not expose', async () => {
    window.history.replaceState(null, '', '/?set=c1%3A7&set=hidden%3A99');
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    const ran = run.mock.calls[0][0];
    expect(ran.constants.find(c => c.id === 'c1').value).toBe(7);
    // The unexposed id is not applied and not written back to the address.
    expect(window.location.search).toBe('?set=c1%3A7');
  });

  test('a case that sets a stock\u2019s starting value names it', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ exposedScenarios: [{ id: 'sc2', name: 'Big start', overrides: { s1: 50 } }] }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Try it'));
    fireEvent.click(screen.getAllByText('Big start')[0]);
    expect(await screen.findByText(/This case sets: Capacity \(starting value\) = 50/)).toBeTruthy();
  });
});

describe('caseOverridesByRow', () => {
  const rows = [
    { id: 'c1', baseId: 'c1' },
    { id: 'rate\u2063north', baseId: 'rate' },
    { id: 'rate\u2063south', baseId: 'rate' },
  ];
  test('a uniform override on a subscripted constant becomes one per element row', () => {
    expect(caseOverridesByRow({ rate: 3 }, rows)).toEqual({ 'rate\u2063north': 3, 'rate\u2063south': 3 });
  });
  test('a key that is already a row stays as it is', () => {
    expect(caseOverridesByRow({ c1: 4, 'rate\u2063north': 1 }, rows)).toEqual({ c1: 4, 'rate\u2063north': 1 });
  });
  test('a key with no row is kept, so it still applies to the run', () => {
    expect(caseOverridesByRow({ hidden: 9 }, rows)).toEqual({ hidden: 9 });
  });
});
