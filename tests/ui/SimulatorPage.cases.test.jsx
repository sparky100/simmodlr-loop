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

describe('SimulatorPage — published cases', () => {
  const cases = [
    { id: 'sc1', name: 'High demand', description: 'Demand grows 20%.', overrides: { c1: 4 } },
  ];

  // The comparison is the default view when there are cases, so the
  // interactive view has to be selected before a case can be chosen.
  async function openTryIt() {
    fireEvent.click(await screen.findByText('Try it'));
  }

  test('the cases are listed, with their descriptions', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    // The name appears twice — once in the case card, once in the
    // comparison's key — so it is a count, not a single match.
    expect((await screen.findAllByText('High demand')).length).toBeGreaterThan(0);
    expect(screen.getByText('Demand grows 20%.')).toBeTruthy();
  });

  test('the comparison is the default view, and the interactive one is a click away', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    const compare = await screen.findByText('Compare the cases');
    expect(compare.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Try it').getAttribute('aria-pressed')).toBe('false');
  });

  test('no cases, no comparison and no cases panel', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('Goals');
    expect(screen.queryByText('Cases')).toBeNull();
    expect(screen.queryByText('Compare the cases')).toBeNull();
  });

  test('selecting a case re-runs the model with that case’s values', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    await openTryIt();
    run.mockClear();
    fireEvent.click(screen.getAllByText('High demand')[0]);
    await waitFor(() => expect(run).toHaveBeenCalled());
    const [model] = run.mock.calls[0];
    // The case's override is applied to the model that is run.
    expect(model.constants[0].value).toBe(4);
  });

  test('the case says what it changes, by name', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    await openTryIt();
    fireEvent.click(screen.getAllByText('High demand')[0]);
    expect(await screen.findByText(/This case sets: Build rate = 4/)).toBeTruthy();
  });

  test('going back to the baseline runs the model as published', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    await openTryIt();
    fireEvent.click(screen.getAllByText('High demand')[0]);
    await waitFor(() => expect(run).toHaveBeenCalled());
    run.mockClear();
    fireEvent.click(screen.getByText('Baseline'));
    await waitFor(() => expect(run).toHaveBeenCalled());
    const [model] = run.mock.calls[0];
    expect(model.constants[0].value).toBe(2);
  });
});

describe('SimulatorPage — the case comparison', () => {
  const cases = [
    { id: 'sc1', name: 'High demand', description: 'Demand grows 20%.', overrides: { c1: 4 } },
  ];

  test('runs the baseline and every case in one batch', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    await waitFor(() => expect(batchRun).toHaveBeenCalled());
    const [runs] = batchRun.mock.calls[0];
    expect(runs.map(r => r.label)).toEqual(['Baseline', 'High demand']);
    // Every variant shares one config, so the cases differ only by their
    // overrides — a comparison where the seed differs is not a
    // comparison.
    expect(runs[0].config).toBe(runs[1].config);
    expect(runs[1].modelJson.constants[0].value).toBe(4);
  });

  test('charts the baseline with one line per case', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    await waitFor(() => expect(gridProps.current).toBeTruthy());
    expect(gridProps.current.comparisonRuns.map(r => r.label)).toEqual(['High demand']);
    // The comparison's own column has to survive the filter down to the
    // exposed outputs, or the case's line is not there to draw.
    expect(Object.keys(gridProps.current.chartData[0])).toContain('cmp_sc1_s1');
  });

  test('shows a goals table: every goal, every case, met or missed', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('How each case meets its goals')).toBeTruthy();
    // The header row names each variant.
    expect(screen.getAllByText('Baseline').length).toBeGreaterThan(0);
    expect(screen.getAllByText('High demand').length).toBeGreaterThan(0);
    // The baseline's final value is 30, so "above 40" is missed and
    // "above 20" is met.
    const missed = screen.getByText('Capacity above 40').closest('tr');
    expect(missed.textContent).toContain('✗');
    const met = screen.getByText('Capacity above 20').closest('tr');
    expect(met.textContent).toContain('✓');
  });
});

describe('SimulatorPage — on a phone', () => {
  const cases = [
    { id: 'sc1', name: 'High demand', description: 'Demand grows 20%.', overrides: { c1: 4 } },
  ];

  test('the parameters panel is stacked, not squeezed beside the results', async () => {
    setMobile(true);
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    const { container } = render(<SimulatorPage modelId="m1" />);
    await screen.findByText('Compare the cases');
    const grid = container.querySelector('main')?.parentElement;
    // One column on a phone: the parameters sit above the results, full
    // width, rather than in a 240px column beside them.
    expect(grid.style.gridTemplateColumns).toBe('1fr');
  });

  test('the sliders are not offered in the comparison view', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('Compare the cases');
    // The comparison runs every case with its own overrides, so a slider
    // moved there changes nothing on screen.
    expect(screen.queryByText(/^Parameters \(/)).toBeNull();
  });

  test('the sliders are there in the interactive view', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Try it'));
    expect(await screen.findByText(/^Parameters \(/)).toBeTruthy();
  });

  // This model's parameter panel is 34 sliders tall — nearly five screens.
  // On a phone the panel starts collapsed, and it is capped at 45vh with
  // its own scroll when opened, so the charts are never more than half a
  // screen away.
  test('on a phone the parameters start collapsed, and the order is case → parameters → results', async () => {
    setMobile(true);
    getPublishedSimulator.mockResolvedValue({ data: payload({ exposedScenarios: cases }), error: null });
    const { container } = render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Try it'));
    const heading = await screen.findByText(/^Parameters \(/);
    const aside = heading.closest('aside');
    // Collapsed: no sliders, and a way to open them.
    expect(aside.querySelectorAll('input[type=range]').length).toBe(0);
    expect(aside.textContent).toContain('Show');
    // The order: the case block is first and full width, the parameters
    // next, the results last.
    const grid = aside.parentElement;
    const blocks = [...grid.children];
    expect(blocks[0].textContent).toContain('The case');
    expect(blocks[1]).toBe(aside);
    expect(blocks[2].tagName).toBe('MAIN');
    expect(blocks[0].style.gridColumn).toBe('1 / -1');
    expect(aside.style.gridRow).toBe('2');
    expect(blocks[2].style.gridRow).toBe('3');
    // And they open on request.
    fireEvent.click(screen.getAllByText('Show')[0]);
    expect(aside.querySelectorAll('input[type=range]').length).toBe(1);
  });
});
