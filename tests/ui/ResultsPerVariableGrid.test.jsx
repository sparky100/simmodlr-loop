import { describe, test, expect, beforeAll, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ResultsPerVariableGrid from '../../src/ui/execute/ResultsPerVariableGrid.jsx';

beforeAll(() => {
  // Recharts' ResponsiveContainer uses ResizeObserver; jsdom doesn't have it.
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const model = {
  name: 'Test',
  experimentDefaults: {},
  stocks: [{ id: 'pop', name: 'Population' }],
  flows: [], auxiliaries: [], constants: [], tableFunctions: [],
};

const seriesList = [{ key: 'pop', id: 'pop', label: 'Population', unit: 'people' }];
const chartData = [{ time: 0, pop: 1000 }, { time: 1, pop: 2000 }, { time: 2, pop: 3000 }];

describe('ResultsPerVariableGrid', () => {
  test('shows a message and no toggle when no variables are selected', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set(['pop'])} />);
    expect(screen.getByText(/No variables selected/)).toBeTruthy();
    expect(screen.queryByText('Start at zero')).toBeNull();
  });

  test('the "Start at zero" toggle is present and swaps its own label, applying to every tile', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    const button = screen.getByText('Start at zero');
    fireEvent.click(button);
    expect(screen.getByText('Zoom to range')).toBeTruthy();
    fireEvent.click(screen.getByText('Zoom to range'));
    expect(screen.getByText('Start at zero')).toBeTruthy();
  });

  test('renders one tile per visible series, labeled "Name (unit)"', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    // s.label and the " (unit)" suffix render as two adjacent text nodes
    // inside the same title <div> (two sibling JSX expressions, not
    // concatenated into one string) -- match the element's full text.
    expect(screen.getByText((_, el) => el.tagName === 'DIV' && el.children.length === 0 && el.textContent === 'Population (people)')).toBeTruthy();
  });

  test('a series with no unit is labeled by name alone, no trailing " ()"', () => {
    const noUnitSeries = [{ key: 'pop', id: 'pop', label: 'Population', unit: null }];
    render(<ResultsPerVariableGrid model={model} seriesList={noUnitSeries} chartData={chartData} hiddenKeys={new Set()} />);
    expect(screen.getByText('Population')).toBeTruthy();
  });
});

// Peak / Avg / Last moved out of the old Metrics cards and onto the tile they
// describe. The grid only shows them when asked: the published page and the
// diagram replay pass no `showStats`, so their tiles are unchanged.
describe('ResultsPerVariableGrid — tile statistics', () => {
  test('no statistics by default', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    expect(screen.queryByText('Peak')).toBeNull();
    expect(screen.queryByText('Avg')).toBeNull();
    expect(screen.queryByText('Last')).toBeNull();
  });

  test('shows Peak / Avg / Last compactly, with the exact value and units on hover', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} showStats />);
    expect(screen.getByText('Peak')).toBeTruthy();
    expect(screen.getByText('Avg')).toBeTruthy();
    expect(screen.getByText('Last')).toBeTruthy();
    expect(screen.getAllByText('3k').length).toBeGreaterThanOrEqual(2); // peak and last
    expect(screen.getByText('2k')).toBeTruthy(); // avg
    // Compact values are not the only number available: the hover title keeps
    // the exact figure and its units.
    const peak = screen.getAllByText('3k')[0];
    expect(peak.parentElement.title).toBe('3,000 people');
  });

  test("reads the run's exact series when a result is supplied", () => {
    const result = { timeAxis: [0, 1, 2], timeSeries: { pop: [1234, 1500, 1750] } };
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} showStats result={result} />);
    // Peak and Last are both 1750, so both read 1.8k.
    expect(screen.getAllByText('1.8k').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('1.5k')).toBeTruthy(); // avg
    expect(screen.getAllByText('1.8k')[0].parentElement.title).toBe('1,750 people');
  });

  test("the statistics are this run's, not a comparison line's", () => {
    const cmpChartData = chartData.map(row => ({ ...row, cmp_r1_pop: row.pop * 100 }));
    render(
      <ResultsPerVariableGrid
        model={model} seriesList={seriesList} chartData={cmpChartData} hiddenKeys={new Set()}
        comparisonRuns={[{ id: 'r1', label: 'Baseline' }]} showStats
      />,
    );
    expect(screen.getAllByText('3k').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('300k')).toBeNull();
  });

  test('tile statistics keep precision for a narrow small-range series', () => {
    const rateSeries = [{ key: 'rate', id: 'rate', label: 'Waiting time', unit: 'year' }];
    const rateData = [
      { time: 0, rate: 0.27 },
      { time: 1, rate: 0.34 },
      { time: 2, rate: 0.31 },
    ];
    render(
      <ResultsPerVariableGrid
        model={model} seriesList={rateSeries} chartData={rateData} hiddenKeys={new Set()}
        showStats result={{ timeAxis: [0, 1, 2], timeSeries: { rate: [0.27, 0.34, 0.31] } }}
      />,
    );
    expect(screen.getByText('0.34')).toBeTruthy(); // peak
    expect(screen.getAllByText('0.31').length).toBeGreaterThanOrEqual(1); // avg and last
  });
});

// 4A (FN-25, widened): comparison-run overlay lines on the per-variable grid.
describe('ResultsPerVariableGrid — comparison runs', () => {
  const cmpChartData = chartData.map(row => ({ ...row, cmp_r1_pop: row.pop - 500 }));

  test('renders without a comparisonRuns prop at all (default empty, no crash)', () => {
    expect(() => render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />)).not.toThrow();
  });

  test('a comparison run does not add extra tiles — one tile per variable regardless of comparison count', () => {
    const { container } = render(
      <ResultsPerVariableGrid
        model={model} seriesList={seriesList} chartData={cmpChartData} hiddenKeys={new Set()}
        comparisonRuns={[{ id: 'r1', label: 'Baseline' }]}
      />,
    );
    // One tile == one title div; the comparison contributes an extra LINE
    // inside the same tile, not a second tile.
    expect(screen.getAllByText((_, el) => el.tagName === 'DIV' && el.children.length === 0 && el.textContent === 'Population (people)')).toHaveLength(1);
    expect(container.querySelectorAll('.recharts-responsive-container')).toHaveLength(1);
  });

  // Each tile's own legend is off (showLegend={false} — repeating it on a
  // dozen small-multiple tiles is noise), so without a shared key the
  // comparison line's dashing/fade means nothing to anyone reading the
  // chart rather than the code. Regression for that gap.
  test('a shared legend key names "This run" plus every comparison run label, once, not per tile', () => {
    render(
      <ResultsPerVariableGrid
        model={model} seriesList={seriesList} chartData={cmpChartData} hiddenKeys={new Set()}
        comparisonRuns={[{ id: 'r1', label: 'Previous run' }]}
      />,
    );
    expect(screen.getByText('This run')).toBeTruthy();
    expect(screen.getAllByText('Previous run')).toHaveLength(1);
  });

  // Regression: a run's line-end tag ("R1") must match the badge shown next
  // to its label in the shared key, so reading a tag off a tile's own curve
  // and cross-referencing the key above unambiguously resolves to the right
  // run — no dash-pattern/opacity guessing required.
  test('the shared key tags each comparison run with the same "R1"/"R2" badge printed on its line', () => {
    render(
      <ResultsPerVariableGrid
        model={model} seriesList={seriesList} chartData={cmpChartData} hiddenKeys={new Set()}
        comparisonRuns={[{ id: 'r1', label: 'Previous run' }, { id: 'r2', label: 'Another run' }]}
      />,
    );
    expect(screen.getByText('R1')).toBeTruthy();
    expect(screen.getByText('R2')).toBeTruthy();
  });

  test('no legend key renders when there are no comparison runs', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    expect(screen.queryByText('This run')).toBeNull();
  });
});

// ResultsFlowReplay.jsx's Diagram-view side panel: tiles fill the
// available panel height instead of using a fixed per-breakpoint pixel
// height, and the "growing chart" scrub replay needs a fixed x-axis
// (xDomain) plus a current-position marker (cursorX) threaded to every
// tile — both undefined by default so the other, non-scrubbing callers
// (ExecutePanel.jsx/ResultsSummaryPanel.jsx's own Per variable view) are
// unaffected.
describe('ResultsPerVariableGrid — fillHeight/xDomain/cursorX', () => {
  test('no special flex/height styling by default (fillHeight=false, the default)', () => {
    const { container } = render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    const root = container.firstChild;
    expect(root.style.display).toBe('');
    expect(root.style.height).toBe('');
  });

  test('fillHeight makes the root a height:100% flex column and the grid a flex:1 auto-scrolling area', () => {
    const { container } = render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} fillHeight />);
    const root = container.firstChild;
    expect(root.style.display).toBe('flex');
    expect(root.style.flexDirection).toBe('column');
    expect(root.style.height).toBe('100%');
    const grid = root.children[1]; // header row (Start at zero, etc.) is children[0]
    expect(grid.style.flex).toBe('1 1 0%');
    expect(grid.style.overflowY).toBe('auto');
    // Rows are sized by their own (aspect-ratio-bound) tile content, not
    // stretched to fill leftover column height — see the single-tile test
    // below for why that matters. max-content is what actually enforces it
    // in the bounded-height side panel; plain `auto` tracks shared the finite
    // height between rows and the full-height tiles overlapped the next one.
    expect(grid.style.alignContent).toBe('start');
    expect(grid.style.gridAutoRows).toBe('max-content');
  });

  test('fillHeight rows are max-content so tiles cannot share the finite panel height and overlap', () => {
    const { container } = render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} fillHeight />);
    const grid = container.firstChild.children[1];
    expect(grid.style.gridAutoRows).toBe('max-content');
    expect(grid.style.overflowY).toBe('auto');
  });

  // Regression: with fillHeight's rows previously sharing available height
  // via CSS Grid's `1fr`, a SINGLE tile (e.g. after the Diagram view's
  // canvas-click-to-filter narrows the grid to one variable) alone claimed
  // 100% of the column's height, however tall that happened to be —
  // reported as "this looks too vertically stretched." Tiles now keep a
  // fixed aspect ratio instead, independent of how many there are.
  test('fillHeight gives every tile a fixed 16:9 aspect ratio, even when there is only one', () => {
    const { container } = render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} fillHeight />);
    const grid = container.firstChild.children[1];
    const tile = grid.firstChild;
    expect(tile.style.aspectRatio).toBe('16 / 9');
  });

  test('no aspect ratio is set when fillHeight is off (fixed per-breakpoint pixel height instead)', () => {
    const { container } = render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    const grid = container.firstChild.children[1]; // header row (Start at zero, etc.) is children[0]
    const tile = grid.firstChild;
    expect(tile.style.aspectRatio).toBe('');
  });

  test('renders without crashing when xDomain/cursorX are passed (fillHeight on or off)', () => {
    expect(() => render(
      <ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} xDomain={[0, 2]} cursorX={1} />
    )).not.toThrow();
    expect(() => render(
      <ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} xDomain={[0, 2]} cursorX={1} fillHeight />
    )).not.toThrow();
  });

  test('every existing (non-scrubbing) caller — no fillHeight/xDomain/cursorX passed — renders unaffected', () => {
    expect(() => render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />)).not.toThrow();
  });
});

// 4C (FN-14): the Trace affordance is opt-in via onTraceVariable.
describe('ResultsPerVariableGrid — Trace affordance (4C)', () => {
  test('no Trace button renders when onTraceVariable is omitted', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    expect(screen.queryByTitle(/Trace what drives/)).toBeNull();
  });

  test('clicking Trace calls onTraceVariable with the underlying variable id', () => {
    const onTraceVariable = vi.fn();
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} onTraceVariable={onTraceVariable} />);
    fireEvent.click(screen.getByLabelText('Trace Population'));
    expect(onTraceVariable).toHaveBeenCalledWith('pop');
  });
});

// User report: "we have a PNG download for the overlay diagram - can we
// have that everywhere a diagram is shown" — each tile is its own
// ResultsChart with its own exportFilename now.
describe('ResultsPerVariableGrid — per-tile PNG export', () => {
  test('each tile gets its own PNG export button, named after the model and that variable', () => {
    render(<ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} />);
    expect(screen.getByRole('button', { name: 'PNG' })).toBeTruthy();
  });

  test('two visible series each get their own PNG button', () => {
    const twoSeries = [
      { key: 'pop', id: 'pop', label: 'Population', unit: 'people' },
      { key: 'rate', id: 'rate', label: 'Growth Rate', unit: '' },
    ];
    const data = [{ time: 0, pop: 1000, rate: 0.1 }, { time: 1, pop: 2000, rate: 0.2 }];
    render(<ResultsPerVariableGrid model={model} seriesList={twoSeries} chartData={data} hiddenKeys={new Set()} />);
    expect(screen.getAllByRole('button', { name: 'PNG' })).toHaveLength(2);
  });
});

// Layout regression: the chart's root is height:100%. As a direct child of the
// tile (a stretched grid item) that resolved to the whole tile, so the title
// and the Peak/Avg/Last row were added on top and the stats spilled out of the
// tile's bottom, over the next group's header and run legend. jsdom has no
// layout, so assert the structure that prevents it: the chart sits inside an
// auto-height wrapper, never directly under the tile.
describe('ResultsPerVariableGrid — tile layout', () => {
  test('the chart is wrapped so its 100% height cannot resolve against the tile', () => {
    const { container } = render(
      <ResultsPerVariableGrid model={model} seriesList={seriesList} chartData={chartData} hiddenKeys={new Set()} showStats />,
    );
    const tile = container.querySelector('[data-testid="results-chart-grid"]').children[0];
    const chartRoot = container.querySelector('.recharts-responsive-container')?.closest('div[style*="height: 100%"]');
    expect(chartRoot).toBeTruthy();
    expect(chartRoot.parentElement).not.toBe(tile);
    expect(chartRoot.parentElement.parentElement).toBe(tile);
  });
});
