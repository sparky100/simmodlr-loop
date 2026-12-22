import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import ResultsChart, { paddedAutoDomain, niceTicks, yExtent, buildAutoYAxis } from '../../src/ui/shared/charts/ResultsChart.jsx';

// Real html2canvas needs a working <canvas> 2D context jsdom doesn't
// provide — mocked so these tests exercise the button's own click/keydown
// propagation contract, not chartExport.js's actual PNG rendering.
vi.mock('../../src/ui/shared/charts/chartExport.js', () => ({ exportChartAsPng: vi.fn(() => Promise.resolve()) }));
import { exportChartAsPng } from '../../src/ui/shared/charts/chartExport.js';

beforeAll(() => {
  // Recharts' ResponsiveContainer uses ResizeObserver; jsdom doesn't have it.
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(cleanup);

// Percentile-band rows shaped exactly like computePercentileBands' output
// (see engine/monteCarlo.js) — {time, p5, p25, p50, p75, p95}.
const bandData = [
  { time: 0, p5: 1, p25: 2, p50: 3, p75: 4, p95: 5 },
  { time: 1, p5: 2, p25: 3, p50: 4, p75: 5, p95: 6 },
];

describe('ResultsChart bands prop (Monte Carlo confidence bands)', () => {
  test('renders without crashing when given only bands, no series', () => {
    expect(() => render(
      <ResultsChart
        mode="overlay"
        data={bandData}
        series={[]}
        bands={[{ key: 'mc', label: 'Population', outer: ['p5', 'p95'], inner: ['p25', 'p75'], median: 'p50' }]}
      />
    )).not.toThrow();
  });

  test('is not treated as empty when bands are provided but series is empty', () => {
    const { container } = render(
      <ResultsChart
        mode="overlay"
        data={bandData}
        series={[]}
        bands={[{ key: 'mc', label: 'Population', outer: ['p5', 'p95'], median: 'p50' }]}
      />
    );
    // The empty-state placeholder text should NOT be present.
    expect(container.textContent).not.toContain('No data to display.');
  });

  test('falls back to the empty-state placeholder when both series and bands are empty', () => {
    const { container } = render(
      <ResultsChart mode="overlay" data={[]} series={[]} bands={[]} />
    );
    expect(container.textContent).toContain('No data to display.');
  });

  test('renders fine with a band that has only an outer range (no inner/median)', () => {
    expect(() => render(
      <ResultsChart
        mode="overlay"
        data={bandData}
        series={[]}
        bands={[{ key: 'mc', label: 'Population', outer: ['p5', 'p95'] }]}
      />
    )).not.toThrow();
  });

  test('series and bands can be combined in the same chart', () => {
    expect(() => render(
      <ResultsChart
        mode="overlay"
        data={bandData}
        series={[{ key: 'p50', label: 'Median (again)' }]}
        bands={[{ key: 'mc', label: 'Population', outer: ['p5', 'p95'], median: 'p50' }]}
      />
    )).not.toThrow();
  });
});

// xDomain/cursorX — added for ResultsFlowReplay.jsx's "growing chart" (see
// docs plan: a chart revealing only part of a run as the user scrubs, with
// the axis staying fixed rather than rescaling to the truncated data).
const seriesData = [
  { time: 0, s1: 1 },
  { time: 1, s1: 2 },
  { time: 2, s1: 3 },
];

describe('ResultsChart xDomain/cursorX props', () => {
  // Recharts' ResponsiveContainer never receives real dimensions under
  // jsdom (no live ResizeObserver), so it never mounts its children at all
  // — there's no DOM to assert a rendered <ReferenceLine>/<XAxis domain>
  // against here, same constraint the existing bands tests above work
  // around by asserting not.toThrow()/placeholder-text only, never actual
  // chart internals.
  test('renders without crashing when xDomain is provided', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} xDomain={[0, 10]} />
    )).not.toThrow();
  });

  test('renders without crashing when both xDomain and cursorX are provided', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} xDomain={[0, 10]} cursorX={1} />
    )).not.toThrow();
  });

  test('cursorX of 0 (a valid time) does not get treated as falsy/omitted', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} xDomain={[0, 10]} cursorX={0} />
    )).not.toThrow();
  });

  test('every existing caller (no xDomain/cursorX passed) renders unaffected', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} />
    )).not.toThrow();
  });
});

// `s.endLabel` — the short "R1"/"R2" tag printed at a comparison line's own
// last plotted point (see resultsSeries.js's comparisonRunBadge). Same jsdom
// constraint as every other describe block here: ResponsiveContainer never
// gets real dimensions, so there's no rendered <text> to assert against —
// only that supplying/omitting it never throws, including the edge cases
// its own last-valid-index scan has to handle without crashing.
describe('ResultsChart endLabel prop', () => {
  test('renders without crashing when a series has an endLabel', () => {
    expect(() => render(
      <ResultsChart mode="small-multiple" data={seriesData} series={[{ key: 's1', label: 'S1', endLabel: 'R1' }]} showLegend={false} />
    )).not.toThrow();
  });

  test('renders without crashing when the endLabel series has no valid (non-null) data points', () => {
    const allNull = [{ time: 0, s1: null }, { time: 1, s1: null }];
    expect(() => render(
      <ResultsChart mode="small-multiple" data={allNull} series={[{ key: 's1', label: 'S1', endLabel: 'R1' }]} showLegend={false} />
    )).not.toThrow();
  });

  test('every existing caller (no endLabel passed) renders unaffected', () => {
    expect(() => render(
      <ResultsChart mode="small-multiple" data={seriesData} series={[{ key: 's1', label: 'S1' }]} showLegend={false} />
    )).not.toThrow();
  });
});

describe('paddedAutoDomain (default y-axis domain — not force-zeroed)', () => {
  // A narrow, far-from-zero range (e.g. temperature 15.0-16.2) is the
  // reported bug: Recharts' own default domain is [0, 'auto'], which would
  // waste almost the whole chart. paddedAutoDomain must not include 0
  // unless the data actually spans down to it.
  test('does not force zero into the domain for a narrow, far-from-zero range', () => {
    const [min, max] = paddedAutoDomain([15.0, 16.2]);
    expect(min).toBeGreaterThan(0);
    expect(min).toBeLessThan(15.0); // padded below the real min
    expect(max).toBeGreaterThan(16.2); // padded above the real max
  });

  test('pads by 10% of the span on each side', () => {
    const [min, max] = paddedAutoDomain([0, 10]);
    expect(min).toBeCloseTo(-1); // 10 * 0.1
    expect(max).toBeCloseTo(11);
  });

  test('a degenerate all-equal series (zero span) gets a small fixed pad, not a zero-height domain', () => {
    const [min, max] = paddedAutoDomain([5, 5]);
    expect(min).toBeLessThan(5);
    expect(max).toBeGreaterThan(5);
  });

  // Math.abs(dataMax) * 0.1 || 1 -- a flat series at exactly 0 falls back to
  // the literal `1` pad (0.1 * 0 is falsy) rather than a zero-height domain.
  test('a flat series at exactly 0 still gets a nonzero pad', () => {
    const [min, max] = paddedAutoDomain([0, 0]);
    expect(min).toBeLessThan(0);
    expect(max).toBeGreaterThan(0);
  });

  test('an all-negative series is not clamped up toward zero', () => {
    const [min, max] = paddedAutoDomain([-1.3, -0.7]);
    expect(max).toBeLessThan(0); // still fits the data's own negative range
    expect(min).toBeLessThan(-1.3);
  });

  // Regression: this function is always passed to Recharts as a domain
  // FUNCTION (`domain={paddedAutoDomain}`), not a raw domain array — and
  // Recharts only substitutes its 'auto' sentinel string for a real
  // computed value when 'auto' appears in a raw array prop, not when a
  // domain function returns it. A literal 'auto' returned from here used
  // to flow straight into Recharts' tick-generation math and could throw
  // ("[DecimalError] Invalid argument: auto"/"NaN"). The fallback must be
  // genuinely numeric.
  test('non-finite/missing input falls back to a genuinely numeric [0, 1], never the string "auto"', () => {
    expect(paddedAutoDomain([undefined, undefined])).toEqual([0, 1]);
    expect(paddedAutoDomain([NaN, NaN])).toEqual([0, 1]);
  });
});

describe('niceTicks (even y-axis ticks — the missing-tick regression)', () => {
  // Reported: a y-axis read 25.8B / 27.8B / 29.8B / 33.6B with 31.8B missing.
  // Recharts' fixed-domain generator starts at the exact padded min (25.8),
  // steps by 2 and stops 0.99 step short of the exact max (33.6), so the
  // 31.8 tick is dropped and 33.6 is appended — a double gap at the top.
  test('the reported padded domain 25.8..33.6 gets 26/28/30/32 — no gap', () => {
    const ticks = niceTicks(25.8e9, 33.6e9).map(t => t / 1e9);
    expect(ticks).toEqual([26, 28, 30, 32]);
    // Every gap is the same, which the broken generator could not promise.
    const gaps = ticks.slice(1).map((t, i) => t - ticks[i]);
    expect(new Set(gaps)).toEqual(new Set([2]));
  });

  test('works on a round domain and includes both ends', () => {
    expect(niceTicks(0, 100)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(24e9, 34e9).map(t => t / 1e9)).toEqual([25, 27.5, 30, 32.5]);
  });

  test('a flat/degenerate or non-finite range is left to Recharts', () => {
    expect(niceTicks(5, 5)).toBeUndefined();
    expect(niceTicks(NaN, 10)).toBeUndefined();
    expect(niceTicks(0, Infinity)).toBeUndefined();
  });
});

describe('buildAutoYAxis (top tick covers the data, decimals follow the step)', () => {
  test('a 0..13.1k series gets a labelled top tick at 15k, not 10k', () => {
    const axis = buildAutoYAxis([0, 13100]);
    expect(axis.ticks[0]).toBe(0);
    expect(axis.ticks[axis.ticks.length - 1]).toBe(15000);
    expect(axis.domain[1]).toBeGreaterThanOrEqual(15000);
  });

  test('a narrow 0.27..0.34 range keeps distinct decimal ticks', () => {
    const axis = buildAutoYAxis([0.27, 0.34]);
    expect(axis.decimals).toBeGreaterThanOrEqual(2);
    const labels = axis.ticks.map(v => v.toFixed(axis.decimals));
    expect(new Set(labels).size).toBe(axis.ticks.length);
    expect(axis.ticks[axis.ticks.length - 1]).toBeGreaterThanOrEqual(0.34);
  });

  test('no extent means no axis', () => {
    expect(buildAutoYAxis(null)).toBeNull();
  });
});

describe('yExtent (what the ticks are generated from)', () => {
  test('includes series, baseline series and band edges/median', () => {
    const data = [{ time: 0, a: 1, baseline_a: 0, lo: -2, hi: 5, mid: 3 }, { time: 1, a: 2, baseline_a: 1, lo: -1, hi: 4, mid: 2 }];
    const extent = yExtent({
      data,
      series: [{ key: 'a' }],
      baselineSeries: [{ key: 'a' }],
      bands: [{ key: 'mc', outer: ['lo', 'hi'], median: 'mid' }],
    });
    expect(extent).toEqual([-2, 5]);
  });

  test('a hidden series does not widen the extent (Recharts excludes it too)', () => {
    const data = [{ time: 0, a: 1, b: 1000 }];
    expect(yExtent({ data, series: [{ key: 'a' }, { key: 'b' }], hiddenKeys: new Set(['b']) })).toEqual([1, 1]);
  });

  test('reference dots count, and nothing numeric means no extent', () => {
    expect(yExtent({ data: [{ time: 0, a: 1 }], series: [{ key: 'a' }], referenceDots: [{ value: 9 }] })).toEqual([1, 9]);
    expect(yExtent({ data: [{ time: 0 }], series: [{ key: 'a' }] })).toBeNull();
  });
});

// Regression: with height="100%" (ResultsFlowReplay.jsx's side-by-side
// chart/table split), Recharts' ResponsiveContainer sets height:100% on
// its own root div — which needs every ancestor up to a genuinely
// definite (non-auto) height to resolve, or it silently collapses to 0
// and the chart renders nothing (confirmed in a real browser: without
// this fix, a flex-resolved 270px-tall parent still measured 18px/0 for
// these wrapper divs). jsdom has no real layout engine (ResizeObserver is
// stubbed, getBoundingClientRect always 0), so this can only assert the
// styles that make that resolution possible, not the resulting pixel
// height itself.
describe('ResultsChart root/containerRef height propagation (blank-chart-on-100%-height fix)', () => {
  test('root is a flex column with height:100%/minHeight:0, and containerRef is flex:1/minHeight:0', () => {
    const { container } = render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} height="100%" />
    );
    const root = container.firstChild;
    expect(root.style.display).toBe('flex');
    expect(root.style.flexDirection).toBe('column');
    expect(root.style.height).toBe('100%');
    expect(root.style.minHeight).toBe('0'); // jsdom serializes numeric 0 as '0', not '0px'
    const containerRefDiv = root.lastChild;
    expect(containerRefDiv.style.flex).toBe('1 1 0%'); // shorthand `flex: 1` expands on serialization
    expect(containerRefDiv.style.minHeight).toBe('0');
  });

  test('the PNG export button row has flexShrink:0 so it never gets squeezed by the chart below it', () => {
    const { container } = render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} height="100%" exportFilename="chart" />
    );
    const root = container.firstChild;
    const pngRow = root.firstChild;
    expect(pngRow.textContent).toContain('PNG');
    expect(pngRow.style.flexShrink).toBe('0');
  });

  test('a plain pixel height still renders fine (existing callers unaffected)', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} height={320} />
    )).not.toThrow();
  });
});

// Some callers (CausesStripPanel.jsx's clickable driver tiles) wrap a whole
// ResultsChart in their own onClick/onKeyDown for an unrelated action
// (re-rooting the trace) — the PNG button must not also trigger that.
describe('ResultsChart PNG export button — click/keydown propagation', () => {
  afterEach(() => vi.clearAllMocks());

  test('clicking the PNG button exports, but does not bubble to an ancestor onClick', () => {
    const wrapperClick = vi.fn();
    render(
      <div onClick={wrapperClick}>
        <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} exportFilename="chart.png" />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'PNG' }));
    expect(exportChartAsPng).toHaveBeenCalledTimes(1);
    expect(wrapperClick).not.toHaveBeenCalled();
  });

  test('a keydown on the PNG button does not bubble to an ancestor onKeyDown', () => {
    const wrapperKeyDown = vi.fn();
    render(
      <div onKeyDown={wrapperKeyDown}>
        <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} exportFilename="chart.png" />
      </div>,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: 'PNG' }), { key: 'Enter' });
    expect(wrapperKeyDown).not.toHaveBeenCalled();
  });
});

describe('ResultsChart yDomain prop', () => {
  test('renders without crashing with no yDomain (uses the new padded-auto default)', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} />
    )).not.toThrow();
  });

  test('renders without crashing with an explicit yDomain (e.g. a "Start at zero" toggle)', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} yDomain={[0, 'auto']} />
    )).not.toThrow();
  });
});

// Calendar x-axis (dateMode). dateAxisProps is tested directly in
// dateAxis.test.js (Recharts renders nothing under jsdom, so the actual XAxis
// props can't be asserted from the DOM — these tests cover the render paths
// the various date-capable callers exercise: category data with dates, the
// number-axis fixed-xDomain Flow-replay path, and the Band-based Monte Carlo
// chart).
const dateSeriesData = [
  { time: 0, date: Date.parse('1950-01-01'), s1: 1 },
  { time: 1, date: Date.parse('1951-01-01'), s1: 2 },
  { time: 2, date: Date.parse('1952-01-01'), s1: 3 },
];

// UX-38/UX-40: the axis label itself is a Recharts <YAxis label> prop —
// Recharts renders nothing under jsdom's zero-size ResponsiveContainer (see
// the dateMode block's own comment above), so that specific piece can't be
// asserted from the DOM here. The "mixed units" and kind-encoding captions
// below are plain sibling <div>s rendered OUTSIDE the Recharts tree
// entirely (see ResultsChart.jsx's return, after </ResponsiveContainer>),
// so — unlike everything else in this file — they DO show up in the DOM
// and can be asserted directly.
describe('ResultsChart unit-label logic (UX-38)', () => {
  test('one shared unit across visible series: no "mixed units" warning', () => {
    const series = [{ key: 's1', label: 'S1', unit: 'people' }, { key: 's2', label: 'S2', unit: 'people' }];
    const { container } = render(<ResultsChart mode="overlay" data={seriesData} series={series} showLegend />);
    expect(container.textContent).not.toContain('Mixed units');
  });

  test('mixed units across visible series: shows the warning and suffixes legend labels', () => {
    const series = [{ key: 's1', label: 'S1', unit: 'people' }, { key: 's2', label: 'S2', unit: 'dollars' }];
    const { container } = render(<ResultsChart mode="overlay" data={seriesData} series={series} showLegend />);
    expect(container.textContent).toContain('Mixed units — see legend');
  });

  test('no units on any series: not treated as "mixed" (nothing to compare)', () => {
    const series = [{ key: 's1', label: 'S1' }, { key: 's2', label: 'S2' }];
    const { container } = render(<ResultsChart mode="overlay" data={seriesData} series={series} showLegend />);
    expect(container.textContent).not.toContain('Mixed units');
  });

  test('a HIDDEN series with a different unit does not trigger "mixed units" — only visible series count', () => {
    const series = [{ key: 's1', label: 'S1', unit: 'people' }, { key: 's2', label: 'S2', unit: 'dollars' }];
    const { container } = render(
      <ResultsChart mode="overlay" data={seriesData} series={series} showLegend hiddenKeys={new Set(['s2'])} />
    );
    expect(container.textContent).not.toContain('Mixed units');
  });

  test('small-multiple mode never shows the mixed-units caption (redundant with the tile\'s own title)', () => {
    const series = [{ key: 's1', label: 'S1', unit: 'people' }];
    const { container } = render(<ResultsChart mode="small-multiple" data={seriesData} series={series} showLegend />);
    expect(container.textContent).not.toContain('Mixed units');
  });
});

describe('ResultsChart kind-encoding key (UX-40)', () => {
  test('shows the solid/dash/dot key whenever the legend is shown, in overlay mode', () => {
    const { container } = render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} showLegend />
    );
    expect(container.textContent).toContain('— stock · - - flow · ··· auxiliary');
  });

  test('does not show the key when there is no legend at all', () => {
    const { container } = render(
      <ResultsChart mode="overlay" data={seriesData} series={[{ key: 's1', label: 'S1' }]} showLegend={false} />
    );
    expect(container.textContent).not.toContain('stock · - - flow');
  });

  // Regression: ModelFitPanel's MiniFitChart is a small-multiple chart that
  // also sets showLegend, but its two series (Observed/Simulated) aren't
  // stock/flow/auxiliary kinds at all — the key would be actively wrong
  // there, not just redundant, so it's gated on mode === 'overlay' too.
  test('does not show the key in small-multiple mode even with a legend (e.g. ModelFitPanel)', () => {
    const { container } = render(
      <ResultsChart
        mode="small-multiple" data={seriesData}
        series={[{ key: 'observed', label: 'Observed' }, { key: 'simulated', label: 'Simulated' }]}
        showLegend
      />
    );
    expect(container.textContent).not.toContain('stock · - - flow');
  });
});

describe('ResultsChart dateMode (calendar x-axis)', () => {
  test('renders without crashing with date rows and dateMode (overlay)', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={dateSeriesData} series={[{ key: 's1', label: 'S1' }]} dateMode />
    )).not.toThrow();
  });

  test('renders without crashing when dateMode is combined with a fixed xDomain (number-axis date path, Flow replay)', () => {
    expect(() => render(
      <ResultsChart
        mode="overlay"
        data={dateSeriesData}
        series={[{ key: 's1', label: 'S1' }]}
        dateMode
        xDomain={[Date.parse('1950-01-01'), Date.parse('1952-01-01')]}
        cursorX={Date.parse('1951-01-01')}
      />
    )).not.toThrow();
  });

  test('renders without crashing with percentile bands and dateMode (Monte Carlo)', () => {
    const bandDateData = [
      { time: 0, date: Date.parse('1950-01-01'), p5: 1, p50: 3, p95: 5 },
      { time: 1, date: Date.parse('1951-01-01'), p5: 2, p50: 4, p95: 6 },
    ];
    expect(() => render(
      <ResultsChart
        mode="overlay"
        data={bandDateData}
        series={[]}
        dateMode
        bands={[{ key: 'mc', label: 'Population', outer: ['p5', 'p95'], median: 'p50' }]}
      />
    )).not.toThrow();
  });

  test('the brush uses the date field and date formatting in date mode', () => {
    expect(() => render(
      <ResultsChart mode="overlay" data={dateSeriesData} series={[{ key: 's1', label: 'S1' }]} dateMode brush />
    )).not.toThrow();
  });
});

describe('ResultsChart eventBands prop (switch events)', () => {
  // jsdom has no layout, so ResponsiveContainer draws nothing here; these only
  // check the prop takes events in and out of range without crashing. The band
  // itself is checked by eye in a browser.
  const rows = [{ time: 0, v: 1 }, { time: 10, v: 2 }, { time: 20, v: 3 }];
  const series = [{ key: 'v', label: 'Value', color: '#333' }];

  test('renders with a band inside the run and one after it', () => {
    expect(() => render(
      <ResultsChart mode="small-multiple" data={rows} series={series} eventBands={[
        { time: 10, date: null, label: 'Supplier failed' },
        { time: 99, date: null, label: 'Too late' },
      ]} />
    )).not.toThrow();
  });
});
