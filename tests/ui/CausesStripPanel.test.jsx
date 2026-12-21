import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import CausesStripPanel from '../../src/ui/execute/CausesStripPanel.jsx';

// Real html2canvas needs a working <canvas> 2D context jsdom doesn't
// provide — mocked so the PNG-export tests below exercise this panel's own
// wiring, not chartExport.js's actual rendering.
vi.mock('../../src/ui/shared/charts/chartExport.js', () => ({ exportChartAsPng: vi.fn(() => Promise.resolve()) }));
afterEach(cleanup);

function model() {
  return {
    name: 'Test',
    experimentDefaults: {},
    stocks: [{ id: 's1', name: 'inventory', initialEquation: '0' }],
    flows: [{ id: 'f1', name: 'reorder', equation: 'target - inventory', sourceStockId: null, destStockId: 's1' }],
    auxiliaries: [],
    constants: [{ id: 'c1', name: 'target', value: 100 }],
    tableFunctions: [], subscriptRanges: [],
  };
}

function result() {
  return {
    timeAxis: [0, 1, 2],
    timeSeries: { s1: [0, 5, 10], f1: [5, 5, 5], c1: [100, 100, 100] },
  };
}

describe('CausesStripPanel', () => {
  test('renders the root variable in the breadcrumb and lists its immediate causes', () => {
    render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={vi.fn()} />);
    expect(screen.getAllByText('reorder').length).toBeGreaterThan(0); // breadcrumb crumb + root tile title
    expect(screen.getByText('Immediate causes')).toBeTruthy();
    expect(screen.getByText('target')).toBeTruthy();
    expect(screen.getByText('inventory')).toBeTruthy();
  });

  test('clicking a cause tile re-roots the strip — breadcrumb grows, causes update', () => {
    render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={vi.fn()} />);
    fireEvent.click(screen.getByTitle('Trace target'));
    // Breadcrumb now shows both the original root and the new one.
    expect(screen.getAllByText('reorder').length).toBeGreaterThan(0);
    expect(screen.getAllByText('target').length).toBeGreaterThan(0);
    // target (a constant) has no drivers.
    expect(screen.getByText('Nothing in the model determines this value.')).toBeTruthy();
  });

  test('clicking an earlier breadcrumb crumb truncates the drill path back to it', () => {
    render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={vi.fn()} />);
    fireEvent.click(screen.getByTitle('Trace target'));
    expect(screen.getByText('Nothing in the model determines this value.')).toBeTruthy();
    fireEvent.click(screen.getByText('reorder'));
    // Back to f1's own causes list.
    expect(screen.getByText('Immediate causes')).toBeTruthy();
    expect(screen.queryByText('Nothing in the model determines this value.')).toBeNull();
  });

  test('toggling to Uses shows what reads the current variable instead', () => {
    render(<CausesStripPanel model={model()} result={result()} rootId="c1" onClose={vi.fn()} />);
    expect(screen.getByText('Nothing in the model determines this value.')).toBeTruthy(); // c1 is a constant — no causes
    fireEvent.click(screen.getByText('Uses'));
    expect(screen.getByText('Immediate uses')).toBeTruthy();
    expect(screen.getAllByText('reorder').length).toBeGreaterThan(0); // f1 uses target (c1)
  });

  test('TIME appears as a non-drillable driver, not a clickable tile', () => {
    const m = model();
    m.auxiliaries.push({ id: 'a1', name: 'clock', equation: 'TIME * 2' });
    const r = { timeAxis: [0, 1], timeSeries: { ...result().timeSeries, a1: [0, 2] } };
    render(<CausesStripPanel model={m} result={r} rootId="a1" onClose={vi.fn()} />);
    expect(screen.getByText('Simulation time (TIME) — not drillable')).toBeTruthy();
    expect(screen.queryByTitle('Trace TIME')).toBeNull();
  });

  test('calls onClose when the close button is clicked', () => {
    const onClose = vi.fn();
    render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={onClose} />);
    fireEvent.click(screen.getByLabelText('Close causes strip'));
    expect(onClose).toHaveBeenCalled();
  });

  test('a root id that no longer exists in the model shows a graceful message, not a crash', () => {
    render(<CausesStripPanel model={model()} result={result()} rootId="ghost" onClose={vi.fn()} />);
    expect(screen.getByText(/no longer exists in this model/)).toBeTruthy();
  });

  test('a subscripted root variable shows an element selector', () => {
    const m = model();
    m.subscriptRanges = [{ id: 'region', name: 'Region', elements: ['North', 'South'] }];
    m.constants.push({ id: 'c2', name: 'pop', subscripts: ['region'], value: { North: 1, South: 2 } });
    const r = { timeAxis: [0], timeSeries: { ...result().timeSeries, c2: [{ North: 1, South: 2 }] } };
    render(<CausesStripPanel model={m} result={r} rootId="c2" onClose={vi.fn()} />);
    expect(screen.getByText('All elements')).toBeTruthy();
    expect(screen.getByText('North')).toBeTruthy();
    expect(screen.getByText('South')).toBeTruthy();
  });

  test('comparisonRuns are accepted without crashing (comparison-aware tiles)', () => {
    const comparisonRuns = [{
      id: 'baseline', label: 'Baseline',
      series: [{ key: 'f1', label: 'reorder', unit: undefined }],
      chartData: [{ time: 0, f1: 3 }, { time: 1, f1: 3 }, { time: 2, f1: 3 }],
    }];
    expect(() => render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={vi.fn()} comparisonRuns={comparisonRuns} />)).not.toThrow();
  });

  // Regression: every tile's own legend is off (showLegend={false}), so
  // without a shared key naming "This run" + each comparison run's "R1"
  // badge, a comparison line's dashing/fade/end-of-line tag means nothing
  // to anyone reading the chart — same gap ResultsPerVariableGrid's own key
  // was built to close.
  test('a shared key names "This run" and tags each comparison run with its "R1" badge', () => {
    const comparisonRuns = [{
      id: 'baseline', label: 'Baseline',
      series: [{ key: 'f1', label: 'reorder', unit: undefined }],
      chartData: [{ time: 0, f1: 3 }, { time: 1, f1: 3 }, { time: 2, f1: 3 }],
    }];
    render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={vi.fn()} comparisonRuns={comparisonRuns} />);
    expect(screen.getByText('This run')).toBeTruthy();
    expect(screen.getByText('R1')).toBeTruthy();
    expect(screen.getByText('Baseline')).toBeTruthy();
  });

  test('no shared key renders when there are no comparison runs', () => {
    render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={vi.fn()} />);
    expect(screen.queryByText('This run')).toBeNull();
  });
});

// User report: "we have a PNG download for the overlay diagram - can we
// have that everywhere a diagram is shown" — every tile (root and each
// driver/use) is its own ResultsChart with its own exportFilename now.
// Driver tiles are ALSO clickable (re-root the trace) — the PNG button
// nested inside one must not also trigger that.
describe('CausesStripPanel — per-tile PNG export', () => {
  test('the root tile and every driver tile each get their own PNG export button', () => {
    render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={vi.fn()} />);
    // Root ("reorder") + 2 drivers ("target", "inventory") = 3 tiles.
    expect(screen.getAllByRole('button', { name: 'PNG' })).toHaveLength(3);
  });

  test('clicking a driver tile\'s PNG button exports without re-rooting the strip', () => {
    render(<CausesStripPanel model={model()} result={result()} rootId="f1" onClose={vi.fn()} />);
    const driverTile = screen.getByTitle('Trace target').closest('div');
    const pngButton = driverTile.querySelector('button');
    fireEvent.click(pngButton);
    // Still on f1's own causes list — a re-root would have shown target's
    // own ("Nothing in the model determines this value.") instead.
    expect(screen.getByText('Immediate causes')).toBeTruthy();
    expect(screen.queryByText('Nothing in the model determines this value.')).toBeNull();
  });
});
