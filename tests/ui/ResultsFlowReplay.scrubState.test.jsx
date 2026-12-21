import { describe, test, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ResultsFlowReplay from '../../src/ui/execute/ResultsFlowReplay.jsx';
import ResultsPerVariableGrid from '../../src/ui/execute/ResultsPerVariableGrid.jsx';

// Captured at the boundary Tier-1's animation change actually crosses:
// ResultsFlowReplay → the grid → each tile's chart. Recharts' own DOM is
// unassertable under jsdom (ResponsiveContainer never mounts children there),
// so the contract is asserted where it's set, not where it's consumed.
const chartProps = vi.hoisted(() => []);
vi.mock('../../src/ui/shared/charts/ResultsChart.jsx', () => ({
  default: (props) => {
    chartProps.push(props);
    return <div data-testid="mock-chart" data-animate={String(props.animate)} />;
  },
}));

beforeAll(() => {
  window.matchMedia = query => ({
    matches: false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
});
afterEach(cleanup);
beforeEach(() => { localStorage.clear(); chartProps.length = 0; });

const model = {
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'outflow', units: '', equation: '0.1 * reservoir', sourceStockId: 's1', destStockId: null, biflow: false }],
  auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {} },
  experimentDefaults: {},
};
const displayResult = { timeAxis: [0, 1, 2], timeSeries: { s1: [100, 90, 81] } };
const seriesList = [{ key: 's1', id: 's1', label: 'reservoir', unit: '' }];
const chartData = [{ time: 0, s1: 100 }, { time: 1, s1: 90 }, { time: 2, s1: 81 }];

// No scrub/playing/sparklines props: the uncontrolled (production) path —
// ResultsFlowReplay owns that state itself.
function props(overrides = {}) {
  return {
    model, displayResult, seriesList, chartData, hiddenKeys: new Set(),
    ...overrides,
  };
}

describe('ResultsFlowReplay — replay state is owned by the component', () => {
  test('starts on the first step and advances from the scrubber alone', () => {
    render(<ResultsFlowReplay {...props()} />);
    expect(screen.getByText('t = 0 (1/3)')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Step forward'));
    expect(screen.getByText('t = 1 (2/3)')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Rewind to start'));
    expect(screen.getByText('t = 0 (1/3)')).toBeTruthy();
  });

  test('a new result resets the replay to its first step and stops playback', () => {
    const { rerender } = render(<ResultsFlowReplay {...props()} />);
    fireEvent.click(screen.getByLabelText('Step forward'));
    expect(screen.getByText('t = 1 (2/3)')).toBeTruthy();
    // Step forward pauses playback (TimeScrubber's own rule) — press Play
    // afterwards so there's playback to stop.
    fireEvent.click(screen.getByLabelText('Play'));
    expect(screen.getByLabelText('Pause')).toBeTruthy();

    // New run → same shape, fresh identity (what ExecutePanel/ResultsSummary
    // hand over after a run completes).
    rerender(<ResultsFlowReplay {...props({ displayResult: { timeAxis: [0, 1, 2], timeSeries: { s1: [100, 90, 81] } } })} />);
    expect(screen.getByText('t = 0 (1/3)')).toBeTruthy();
    expect(screen.getByLabelText('Play')).toBeTruthy();
  });

  test('controlled props still win when a caller passes them', () => {
    render(<ResultsFlowReplay {...props({ scrubIndex: 2 })} />);
    expect(screen.getByText('t = 2 (3/3)')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Step forward'));
    // Controlled: the no-op-ish parent handler decides, not local state.
    expect(screen.getByText('t = 2 (3/3)')).toBeTruthy();
  });
});

describe('ResultsFlowReplay — no line animation on the replay tiles', () => {
  test('the grid the replay renders receives animate=false', () => {
    render(<ResultsFlowReplay {...props()} />);
    expect(chartProps.length).toBeGreaterThan(0);
    for (const p of chartProps) expect(p.animate).toBe(false);
  });

  test('the grid keeps animation on for every other caller', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    expect(chartProps.length).toBeGreaterThan(0);
    for (const p of chartProps) expect(p.animate).toBe(true);
  });
});
