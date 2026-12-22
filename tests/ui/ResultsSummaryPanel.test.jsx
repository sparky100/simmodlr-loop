import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ResultsSummaryPanel from '../../src/ui/execute/ResultsSummaryPanel.jsx';
import t from '../../src/ui/shared/tokens.js';

// No other test in this file mounts the causes strip (confirmed: nothing
// else here references CausesStripPanel/traceRootId), so mocking it
// file-wide to throw on a sentinel rootId is safe -- see the error-boundary
// regression test below. Every other test keeps rendering the real
// component (unaffected, since none of them ever set traceRootId to 'THROW').
vi.mock('../../src/ui/execute/CausesStripPanel.jsx', async (importOriginal) => {
  const actual = await importOriginal();
  const Real = actual.default;
  return {
    // Rendered via JSX (<Real .../>), not called as a plain function, so
    // the real component still mounts with its own fiber/hooks intact.
    default: (props) => {
      if (props.rootId === 'THROW') throw new Error('boom');
      return <Real {...props} />;
    },
  };
});
afterEach(() => { cleanup(); });

const modelSnapshot = {
  stocks: [{ id: 's1', name: 'reservoir', units: 'units', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'outflow', units: 'u/t', equation: 'reservoir * 0.1', sourceStockId: 's1', destStockId: null }],
  auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1' }],
  constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: { outputVariables: ['s1'], stopTime: 2, dt: 0.25, integrationMethod: 'rk4' },
  // Headline figures are a separate choice from Outputs.
  headlineOutputs: ['s1'],
  goals: [{ id: 'g1', label: 'Goal one', metric: 'stock final value', variableId: 's1', operator: '<', target: 100 }],
};

const run = {
  id: 'run1',
  run_label: 'Test run',
  run_at: new Date().toISOString(),
  engine_version: '0.1.0',
  base_seed: 42,
  experiment_config: { integrationMethod: 'rk4', dt: 0.25, stopTime: 2 },
  model_snapshot: modelSnapshot,
  results: {
    timeAxis: [0, 1, 2],
    timeSeries: { s1: [100, 95, 90], f1: [5, 5, 5], a1: [0.1, 0.1, 0.1] },
    meta: {},
  },
};

describe('ResultsSummaryPanel', () => {
  test('renders run metadata', () => {
    render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
    expect(screen.getByText('Test run')).toBeTruthy();
    expect(screen.getByText('RK4')).toBeTruthy();
    expect(screen.getByText('0.25')).toBeTruthy();
  });

  // D: Run details used to render Label/Method/DT/Stop time/Seed/Warmup/
  // Stochastic/Engine/Run at with identical visual weight, burying the
  // fields a user actually scans for (name, when, how long it took) under
  // technical config that matters far less (user report, screenshot).
  test('Label, Run at, and Duration render in the promoted style; the rest render demoted', () => {
    const runWithDuration = { ...run, results: { ...run.results, meta: { wallClockMs: 2500 } } };
    render(<ResultsSummaryPanel model={modelSnapshot} run={runWithDuration} />);
    expect(screen.getByText('Test run').style.fontSize).toBe(t.fontSize.lg);
    expect(screen.getByText('2.5s').style.fontSize).toBe(t.fontSize.lg);
    const runAtValue = screen.getByText(new Date(runWithDuration.run_at).toLocaleString());
    expect(runAtValue.style.fontSize).toBe(t.fontSize.lg);
    // Demoted: small, muted value text — Method as a representative field.
    expect(screen.getByText('RK4').style.fontSize).toBe(t.fontSize.xs);
  });

  describe('Run details — Duration field', () => {
    test('shows a formatted duration when result.meta.wallClockMs is present', () => {
      const runWithDuration = { ...run, results: { ...run.results, meta: { wallClockMs: 1234 } } };
      render(<ResultsSummaryPanel model={modelSnapshot} run={runWithDuration} />);
      expect(screen.getByText('1.2s')).toBeTruthy();
    });

    // Regression: older saved runs predate result.meta.wallClockMs existing
    // at all (this file's own `run.results.meta = {}` fixture is exactly
    // that case) — must never render "undefinedms".
    test('renders "—", not "undefinedms", for an older run missing wallClockMs', () => {
      render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
      expect(screen.getByText('—')).toBeTruthy();
      expect(screen.queryByText(/undefined/)).toBeNull();
    });
  });

  test('renders peak, avg and last values on the per-variable tile', () => {
    render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
    // The old Metrics section is gone; its three figures now sit under the
    // tile they describe, so no expand step is needed.
    expect(screen.getAllByText('reservoir (units)')[0]).toBeTruthy();
    expect(screen.getAllByText('100')[0]).toBeTruthy(); // peak
    expect(screen.getByText('95')).toBeTruthy(); // avg (285/3)
    // 90 is both the tile's "Last" and the at-a-glance headline.
    expect(screen.getAllByText('90').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Peak')).toBeTruthy();
    expect(screen.getByText('Avg')).toBeTruthy();
    expect(screen.getByText('Last')).toBeTruthy();
  });

  test('renders goals section', () => {
    render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
    expect(screen.getByText('Goals')).toBeTruthy();
    expect(screen.getByText('Goal one')).toBeTruthy();
  });

  test('switches between Overlay and Data (Table id, UX-11) views', () => {
    render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
    fireEvent.click(screen.getByText('Raw data'));
    expect(screen.getByRole('table')).toBeTruthy();
    fireEvent.click(screen.getByText('Overlay'));
    expect(screen.getByText('Show/hide series')).toBeTruthy();
  });

  // Regression: the Overlay view used to be a bespoke ResultsChartCard +
  // raw ResultsChart combo that never got the "Start at zero"/"Normalize
  // scales" toggles the Run tab's equivalent (ResultsOverlayChart) has —
  // now reuses that same shared component. Explicitly switches to Overlay
  // first -- Flow view happens to have its own toggle buttons with the
  // exact same labels, which would let this test pass for the wrong
  // reason if it ever became the default again.
  test('Overlay view has the same Start-at-zero/Normalize-scales toggles as the Run tab', () => {
    render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
    fireEvent.click(screen.getByText('Overlay'));
    expect(screen.getByText('Start charts at zero')).toBeTruthy();
    expect(screen.getByText('Normalize scales')).toBeTruthy();
  });

  test('root height/overflowY: auto by default (Per variable view), hidden once switched to Flow, back to auto elsewhere', () => {
    const { container } = render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
    const root = container.firstChild;
    expect(root.style.height).toBe('100%');
    expect(root.style.overflowY).toBe('auto');
    fireEvent.click(screen.getByText('Diagram'));
    expect(root.style.overflowY).toBe('hidden');
    fireEvent.click(screen.getByText('Overlay'));
    expect(root.style.overflowY).toBe('auto');
  });

  // Regression: clipping (rather than scrolling) in Flow view only pays
  // for itself in the side-by-side desktop layout, where it lets the
  // canvas fill the exact remaining height via flex. On a phone/tablet
  // (the stacked fallback), Run details/Metrics/Goals above plus the
  // stacked canvas/time-series/table below can add up to more than the
  // viewport, and clipping made whatever didn't fit permanently
  // unreachable -- reported as "doesn't let me scroll down if metrics are
  // showing".
  test('overflowY stays auto in Flow view once the tablet breakpoint is hit (mobile/tablet scrolls instead of clipping)', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = query => ({
      matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    });
    try {
      const { container } = render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
      fireEvent.click(screen.getByText('Diagram')); // Per variable is the default now — switch into Flow explicitly.
      const root = container.firstChild;
      expect(root.style.overflowY).toBe('auto');
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  test('Diagram uses the live model layout (same coordinates as Design), not the snapshot graph', () => {
    const id = 'diagram-live-layout-test';
    const snapshotWithLayout = {
      ...modelSnapshot,
      id,
      graph: {
        nodes: { s1: { x: 10, y: 20 }, f1: { x: 210, y: 20 } },
        structureNodes: { s1: { x: 10, y: 20 }, f1: { x: 210, y: 20 } },
        edges: [],
      },
    };
    const liveModel = {
      ...snapshotWithLayout,
      graph: {
        nodes: { s1: { x: 10, y: 20 }, f1: { x: 210, y: 20 } },
        structureNodes: { s1: { x: 50, y: 60 }, f1: { x: 300, y: 60 } },
        edges: [],
      },
    };
    localStorage.removeItem(`sd.viewPrefs.${id}`);
    const { container } = render(
      <ResultsSummaryPanel model={liveModel} run={{ ...run, model_snapshot: snapshotWithLayout }} />,
    );
    fireEvent.click(screen.getByText('Diagram'));
    expect(container.querySelector('.react-flow__node[data-id="s1"]').style.transform).toContain('translate(50px,60px)');
    expect(container.querySelector('.react-flow__node[data-id="f1"]').style.transform).toContain('translate(300px,60px)');
    localStorage.removeItem(`sd.viewPrefs.${id}`);
    localStorage.removeItem(`sd.runViewPrefs.${id}`);
  });

  test('Per variable (the default) has the "Results" collapsible header; Flow has neither it nor Model changes', () => {
    render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
    // Per variable is already the default view.
    expect(screen.getByText('Results')).toBeTruthy();
    fireEvent.click(screen.getByText('Overlay'));
    expect(screen.getByText('Model changes')).toBeTruthy();
    fireEvent.click(screen.getByText('Diagram'));
    expect(screen.queryByText('Results')).toBeNull();
    expect(screen.queryByText('Model changes')).toBeNull();
    // View tabs remain reachable (not nested inside the now-absent section).
    expect(screen.getByText('Overlay')).toBeTruthy();
  });

  // A run with no model_snapshot (older runs saved before snapshots
  // existed) can't offer Diagram (id: 'Flow') at all -- Per variable stays
  // the default regardless (it needs no snapshot either, unlike Flow).
  test('falls back to Per variable by default when the run has no model_snapshot (Diagram unavailable)', () => {
    const runWithoutSnapshot = { ...run, model_snapshot: null };
    const { container } = render(<ResultsSummaryPanel model={modelSnapshot} run={runWithoutSnapshot} />);
    expect(screen.queryByText('Diagram')).toBeNull(); // not even offered
    // Per variable (a non-Flow view, and the default) is showing: the
    // collapsible "Results" section wrapper is present, and the root isn't
    // clipped the way Flow view's root would be.
    expect(screen.getByText('Results')).toBeTruthy();
    expect(container.firstChild.style.overflowY).toBe('auto');
  });

  // The Diagram (Flow) view's own zen-mode toggle (⛶/Escape) only exists
  // inside ResultsFlowReplay.jsx — leaving Flow view unmounts it, taking
  // that control with it. Tying zen mode's lifecycle to `view` (not just
  // defaulting it on) is what keeps a user from getting stuck in zen mode
  // with no visible way to turn it back off.
  describe('Diagram (Flow) view drives zen mode automatically', () => {
    test('mounting on the default (Per variable) view does not turn zen mode on', () => {
      const onZenModeChange = vi.fn();
      render(<ResultsSummaryPanel model={modelSnapshot} run={run} onZenModeChange={onZenModeChange} />);
      expect(onZenModeChange).toHaveBeenCalledWith(false);
    });

    test('switching to Diagram turns zen mode on; switching away turns it back off', () => {
      const onZenModeChange = vi.fn();
      render(<ResultsSummaryPanel model={modelSnapshot} run={run} onZenModeChange={onZenModeChange} />);
      onZenModeChange.mockClear();
      fireEvent.click(screen.getByText('Diagram'));
      expect(onZenModeChange).toHaveBeenCalledWith(true);
      onZenModeChange.mockClear();
      fireEvent.click(screen.getByText('Overlay'));
      expect(onZenModeChange).toHaveBeenCalledWith(false);
    });

    test('on a phone, switching to Diagram does not turn zen mode on', () => {
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = query => ({
        matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
      });
      try {
        const onZenModeChange = vi.fn();
        render(<ResultsSummaryPanel model={modelSnapshot} run={run} onZenModeChange={onZenModeChange} />);
        fireEvent.click(screen.getByText('Diagram'));
        expect(onZenModeChange).not.toHaveBeenCalledWith(true);
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    test('a run with no model_snapshot (Diagram unavailable) never turns zen mode on', () => {
      const onZenModeChange = vi.fn();
      const runWithoutSnapshot = { ...run, model_snapshot: null };
      render(<ResultsSummaryPanel model={modelSnapshot} run={runWithoutSnapshot} onZenModeChange={onZenModeChange} />);
      expect(onZenModeChange).toHaveBeenCalledWith(false);
      expect(onZenModeChange).not.toHaveBeenCalledWith(true);
      expect(screen.queryByText('Diagram')).toBeNull();
    });
  });

  test('zen mode hides Run details, At a glance and Model changes, but keeps the view tabs', () => {
    const { rerender } = render(<ResultsSummaryPanel model={modelSnapshot} run={run} zenMode={false} onZenModeChange={() => {}} />);
    // Per variable (the default) is already a non-Flow view, so Model
    // changes (view-gated to "not Flow") already has something to assert
    // on before zen mode hides it — no click needed, unlike when Flow was
    // the default. Switches to Overlay anyway, just to also exercise tab
    // switching under zenMode={false}.
    fireEvent.click(screen.getByText('Overlay'));
    expect(screen.getByText('Run details')).toBeTruthy();
    expect(screen.getByTestId('results-at-a-glance')).toBeTruthy();
    expect(screen.getByText('Goals')).toBeTruthy();
    expect(screen.getByText('Model changes')).toBeTruthy();

    rerender(<ResultsSummaryPanel model={modelSnapshot} run={run} zenMode onZenModeChange={() => {}} />);
    expect(screen.queryByText('Run details')).toBeNull();
    expect(screen.queryByTestId('results-at-a-glance')).toBeNull();
    expect(screen.queryByText('Goals')).toBeNull();
    expect(screen.queryByText('Model changes')).toBeNull();
    // View tabs (and the Results/charts section itself) stay reachable.
    expect(screen.getByText('Overlay')).toBeTruthy();
  });
});

// Regression: this app has no error boundaries anywhere -- an uncaught
// render error in CausesStripPanel used to blank the ENTIRE screen with no
// way back except a full reload. An ErrorBoundary now wraps the strip here
// too (same as ExecutePanel's own causes-strip mount).
describe('ResultsSummaryPanel — causes-strip error boundary', () => {
  // A dedicated fixture, not the shared modelSnapshot/run above -- its one
  // stock is literally named/id'd "THROW" so a real Trace click reaches
  // the sentinel rootId the CausesStripPanel mock above throws on.
  const throwModel = {
    stocks: [{ id: 'THROW', name: 'THROW', units: '', initialEquation: '1' }],
    flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: { outputVariables: ['THROW'], stopTime: 2, dt: 0.25, integrationMethod: 'rk4' },
  };
  const throwRun = {
    id: 'run2', run_label: 'Throw run', run_at: new Date().toISOString(),
    engine_version: '0.1.0', base_seed: 42,
    experiment_config: { integrationMethod: 'rk4', dt: 0.25, stopTime: 2 },
    model_snapshot: throwModel,
    results: { timeAxis: [0, 1, 2], timeSeries: { THROW: [1, 1, 1] }, meta: {} },
  };

  test('a crash inside the causes strip shows a dismissible fallback instead of taking down the rest of the page', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ResultsSummaryPanel model={throwModel} run={throwRun} />);
    fireEvent.click(screen.getByLabelText('Trace THROW'));

    expect(screen.getByText(/Something went wrong showing this trace/)).toBeTruthy();
    // The rest of the panel survives -- view tabs are still reachable,
    // unlike a full blank-screen crash.
    expect(screen.getByText('Overlay')).toBeTruthy();

    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByText(/Something went wrong showing this trace/)).toBeNull();
    spy.mockRestore();
  });
});

// New collapsible Parameters section — user report: "for a saved run I
// should be able to see the parameter settings".
describe('ResultsSummaryPanel — Parameters section', () => {
  test('shows the run\'s own constant/stock-initial values from its model_snapshot', () => {
    const withConstant = {
      ...modelSnapshot,
      constants: [{ id: 'c1', name: 'Decay Rate', value: 0.1 }],
    };
    render(<ResultsSummaryPanel model={modelSnapshot} run={{ ...run, model_snapshot: withConstant }} />);
    // Parameters starts collapsed now — expand it to reach its rows.
    fireEvent.click(screen.getByText('Parameters'));
    expect(screen.getByText('Decay Rate')).toBeTruthy();
    expect(screen.getByText('0.10')).toBeTruthy(); // formatDisplayNumber: 2dp below magnitude 1
    // The stock's own initial value (100, "reservoir") is also a parameter.
    expect(screen.getByText('reservoir')).toBeTruthy();
  });

  test('with no parameters at all, shows a plain message instead of an empty section', () => {
    const noParams = { ...modelSnapshot, stocks: [], constants: [] };
    render(<ResultsSummaryPanel model={modelSnapshot} run={{ ...run, model_snapshot: noParams }} />);
    fireEvent.click(screen.getByText('Parameters'));
    expect(screen.getByText('No parameters.')).toBeTruthy();
  });
});

// Sub-model grouping — user report: "if sub models have been used then
// metrics, parameters, graphs should be grouped by sub-model". No
// regression for a model that doesn't use sub-models at all is the main
// safety net (grouping must be purely additive).
describe('ResultsSummaryPanel — sub-model grouping', () => {
  test('a model with no sub-models renders no group headers at all (no regression)', () => {
    render(<ResultsSummaryPanel model={modelSnapshot} run={run} />);
    expect(screen.queryByText('Ungrouped')).toBeNull();
  });

  test('a model that uses sub-models groups Parameters by sub-model, plus an Ungrouped bucket', () => {
    const grouped = {
      ...modelSnapshot,
      subModels: [{ id: 'sm1', name: 'Reservoir System' }],
      stocks: [{ ...modelSnapshot.stocks[0], subModelId: 'sm1' }],
      // f1/a1 stay ungrouped — proves the Ungrouped bucket shows up too.
      constants: [{ id: 'c1', name: 'Decay Rate', value: 0.1, subModelId: 'sm1' }],
    };
    render(<ResultsSummaryPanel model={modelSnapshot} run={{ ...run, model_snapshot: grouped }} />);
    // Parameters starts collapsed — expand it to reach its group headings.
    fireEvent.click(screen.getByText('Parameters'));
    // Parameters and the chart group both carry the heading; the point is
    // that Parameters itself is grouped, with an ungrouped bucket.
    expect(screen.getAllByText('Reservoir System').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Ungrouped').length).toBeGreaterThanOrEqual(1);
  });
});
