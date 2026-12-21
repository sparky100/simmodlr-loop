import { describe, test, expect, afterEach, beforeAll, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';

// The diagram is the real canvas in the app; here it just reports which
// loop it was asked to highlight.
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', () => ({
  default: ({ highlightLoopId }) => <div data-testid="mock-canvas">{highlightLoopId}</div>,
}));
import { detectLoops } from '../../src/engine/loops.js';
import LoopDominancePanel, { buildDominanceSegments } from '../../src/ui/execute/LoopDominancePanel.jsx';
import { buildModel } from '../../src/engine/index.js';
import { computeLoopDominance } from '../../src/engine/loopDominance.js';
import covidFixture from '../fixtures/covid-seir-distancing.json';

beforeAll(() => {
  // Recharts' ResponsiveContainer uses ResizeObserver; jsdom doesn't have it.
});

afterEach(cleanup);

test('a balancing goal-seeking loop may have positive signed dominance without an arrow warning', () => {
  const m = {
    stocks: [{ id: 'x', name: 'level', initialEquation: '10' }],
    flows: [{ id: 'adj', name: 'adjustment', equation: '(100 - level) / 2', destStockId: 'x', biflow: true }],
    auxiliaries: [], constants: [], causalLinks: [], tableFunctions: [],
    experimentDefaults: { startTime: 0, stopTime: 2, dt: 0.25, integrationMethod: 'euler' },
  };
  const result = buildModel(m).run();
  const dom = computeLoopDominance(m, result);
  expect(dom.loops[0].type).toBe('B');
  // Net inflow is slowing as the stock approaches its goal. Its LTM stock
  // score is negative, giving a positive product despite balancing structure.
  expect(dom.intervals.some(iv => iv.shares[0].signedShare > 0)).toBe(true);
  render(<LoopDominancePanel model={m} result={result} />);
  expect(screen.queryByText(/Observed sign disagrees/)).toBeNull();
  expect(screen.queryByText(/Review arrow signs and equations/)).toBeNull();
});

function model() {
  return {
    stocks: [{ id: 'pop', name: 'pop', units: '', initialEquation: '100' }],
    flows: [
      { id: 'births', name: 'births', units: '', equation: 'pop * 0.1', sourceStockId: null, destStockId: 'pop', biflow: false },
      { id: 'deaths', name: 'deaths', units: '', equation: 'pop * (0.007 + 0.01 * TIME)', sourceStockId: 'pop', destStockId: null, biflow: false },
    ],
    auxiliaries: [], constants: [],
    causalLinks: [{ id: 'cl1', fromId: 'pop', toId: 'births', polarity: '+' }],
    tableFunctions: [], goals: [], subscriptRanges: [], experimentDefaults: {},
  };
}

describe('buildDominanceSegments', () => {
  test('collapses a run of identical dominant ids into one segment', () => {
    const intervals = [{ dominantLoopId: 'R1' }, { dominantLoopId: 'R1' }, { dominantLoopId: 'B1' }, { dominantLoopId: 'B1' }, { dominantLoopId: 'B1' }];
    const segs = buildDominanceSegments(intervals);
    expect(segs).toEqual([
      { loopId: 'R1', startIdx: 0, endIdx: 2 },
      { loopId: 'B1', startIdx: 2, endIdx: 5 },
    ]);
  });

  test('a null dominant id gets its own segment, not merged into a neighbour', () => {
    const intervals = [{ dominantLoopId: 'R1' }, { dominantLoopId: null }, { dominantLoopId: 'R1' }];
    const segs = buildDominanceSegments(intervals);
    expect(segs).toEqual([
      { loopId: 'R1', startIdx: 0, endIdx: 1 },
      { loopId: null, startIdx: 1, endIdx: 2 },
      { loopId: 'R1', startIdx: 2, endIdx: 3 },
    ]);
  });

  test('an empty interval list returns no segments', () => {
    expect(buildDominanceSegments([])).toEqual([]);
  });
});

describe('LoopDominancePanel', () => {
  test('with no result yet, prompts to run the model first', () => {
    render(<LoopDominancePanel model={model()} result={null} />);
    expect(screen.getByText(/Run the model first/)).toBeTruthy();
  });

  test('a segment model shows its element scale before a run', () => {
    const m = {
      stocks: [{ id: 's1', name: 'Customers', initialEquation: '10', subscripts: ['region'] }],
      flows: [], auxiliaries: [{ id: 'a1', name: 'growth', equation: '0.1', subscripts: ['region'] }],
      constants: [], causalLinks: [], tableFunctions: [],
      subscriptRanges: [{ id: 'region', name: 'Region', elements: ['East', 'West'] }],
      experimentDefaults: {},
    };
    render(<LoopDominancePanel model={m} result={null} />);
    const scale = screen.getByTestId('segment-scale');
    expect(scale.textContent).toContain('2 subscripted variables');
    expect(scale.textContent).toContain('4 elements');
  });

  test('a model with no detected loops says so, not an empty chart', () => {
    const noLoopModel = {
      stocks: [{ id: 's1', name: 's1', initialEquation: '10' }],
      flows: [{ id: 'f1', name: 'f1', equation: '1', sourceStockId: null, destStockId: 's1' }],
      auxiliaries: [], constants: [], causalLinks: [], tableFunctions: [], subscriptRanges: [], experimentDefaults: {},
    };
    render(<LoopDominancePanel model={noLoopModel} result={{ timeSeries: { s1: [10, 11], f1: [1, 1] }, timeAxis: [0, 1] }} />);
    expect(screen.getByText(/No feedback loops detected/)).toBeTruthy();
  });

  test('a subscripted model that can’t be written per element says why, not a crash', () => {
    const m = model();
    m.stocks = m.stocks.map(s => ({ ...s, subscripts: ['region'] }));
    render(<LoopDominancePanel model={m} result={{ timeSeries: {}, timeAxis: [0, 1] }} />);
    const help = screen.getByTestId('dominance-subscripted-help');
    expect(help.textContent).toMatch(/can’t be scored element by element/);
    expect(help.textContent).toMatch(/can’t be read element by element/);
    // Says what to do instead, not just "not supported".
    expect(help.textContent).toMatch(/What you can do for now/);
    expect(help.querySelectorAll('li').length).toBe(4);
  });

  test('a subscripted model is ranked per element, and its loops highlight the variables as drawn', () => {
    const m = {
      subscriptRanges: [{ id: 'r', name: 'Region', elements: ['N', 'S'] }],
      stocks: [{ id: 'pop', name: 'pop', initialEquation: '100', subscripts: ['r'] }],
      flows: [{ id: 'births', name: 'births', equation: 'pop * 0.1', sourceStockId: null, destStockId: 'pop', subscripts: ['r'] }],
      auxiliaries: [], constants: [], causalLinks: [], tableFunctions: [], experimentDefaults: {},
    };
    const timeSeries = { pop: [{ N: 100, S: 50 }, { N: 110, S: 54 }, { N: 121, S: 59 }], births: [{ N: 10, S: 5 }, { N: 11, S: 5.4 }, { N: 12.1, S: 5.9 }] };
    render(<LoopDominancePanel model={m} result={{ timeSeries, timeAxis: [0, 1, 2] }} />);
    expect(screen.queryByTestId('dominance-subscripted-help')).toBeNull();
    // Grouped by design loop by default: one row, its copies one click away.
    const toggle = screen.getByTestId('dominance-group-copies').querySelector('input');
    expect(toggle.checked).toBe(true);
    let rows = screen.getAllByTestId('dominance-loop-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toMatch(/pop → births → pop/);
    fireEvent.click(rows[0].querySelector('[data-testid="dominance-loop-expand"]'));
    const copies = screen.getByTestId('dominance-loop-copies').textContent;
    expect(copies).toMatch(/N: pop\[N\] → births\[N\] → pop\[N\]/);
    expect(copies).toMatch(/S: pop\[S\] → births\[S\] → pop\[S\]/);
    // Unticked: each element's copy is its own loop.
    fireEvent.click(toggle);
    const text = screen.getAllByTestId('dominance-loop-row').map(r => r.textContent).join(' ');
    expect(text).toMatch(/pop\[N\] → births\[N\] → pop\[N\]/);
    expect(text).toMatch(/pop\[S\] → births\[S\] → pop\[S\]/);
    // The diagram highlights Design's loop, which both elements are instances of.
    expect(screen.getByTestId('mock-canvas').textContent).toBe(detectLoops(m).reinforcing[0].stableId);
  });

  test('a model with real loops and a result renders the dominance UI without throwing', () => {
    const timeSeries = { pop: [100, 105, 110], births: [10, 10.5, 11], deaths: [3, 3.5, 4] };
    render(<LoopDominancePanel model={model()} result={{ timeSeries, timeAxis: [0, 1, 2] }} />);
    expect(screen.getByTestId('dominance-summary').textContent).toMatch(/What drove this run/);
    const rows = screen.getAllByTestId('dominance-loop-row');
    expect(rows.length).toBe(2);
    // Loops are named by their variables, with the short id alongside.
    expect(rows.map(r => r.textContent).join(' ')).toMatch(/pop → births → pop/);
    expect(rows.map(r => r.textContent).join(' ')).toMatch(/ · R1/);
  });

  test('the leading loop is on the diagram, and clicking another loop highlights that one', () => {
    const timeSeries = { pop: [100, 105, 110], births: [10, 10.5, 11], deaths: [3, 3.5, 4] };
    render(<LoopDominancePanel model={model()} result={{ timeSeries, timeAxis: [0, 1, 2] }} />);
    const first = screen.getByTestId('mock-canvas').textContent;
    expect(first).toBeTruthy();
    const other = screen.getAllByTestId('dominance-loop-row').find(r => r.getAttribute('aria-pressed') === 'false');
    fireEvent.click(other);
    expect(screen.getByTestId('mock-canvas').textContent).not.toBe(first);
  });

  test('"Explore loop" swaps the diagram for the loop on its own, and back', () => {
    const timeSeries = { pop: [100, 105, 110], births: [10, 10.5, 11], deaths: [3, 3.5, 4] };
    render(<LoopDominancePanel model={model()} result={{ timeSeries, timeAxis: [0, 1, 2] }} />);
    expect(screen.getByTestId('mock-canvas')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Explore loop' }));
    expect(screen.queryByTestId('mock-canvas')).toBeNull();
    expect(screen.getByRole('region', { name: 'Dependency view' })).toBeTruthy();
    expect(screen.getByTestId('loop-summary').textContent).toMatch(/^(Reinforcing|Balancing)/);
    fireEvent.click(screen.getByRole('button', { name: 'Show on the diagram' }));
    expect(screen.getByTestId('mock-canvas')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Explore loop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Exit dependency view' }));
    expect(screen.getByTestId('mock-canvas')).toBeTruthy();
  });

  test('selecting a loop reopens and reveals its canvas, with a route back to the list', () => {
    const previous = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn();
    vi.useFakeTimers();
    try {
      render(<LoopDominancePanel model={model()} result={{ timeSeries: { pop: [100, 105, 110], births: [10, 10.5, 11], deaths: [3, 3.5, 4] }, timeAxis: [0, 1, 2] }} />);
      fireEvent.click(screen.getByRole('button', { name: 'Hide', exact: true }));
      expect(screen.queryByTestId('dominance-diagram')).toBeNull();
      const row = screen.getAllByTestId('dominance-loop-row')[0];
      fireEvent.keyDown(row, { key: 'Enter' });
      act(() => { vi.advanceTimersByTime(20); });
      expect(screen.getByTestId('dominance-diagram')).toBeTruthy();
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'nearest' });
      const calls = Element.prototype.scrollIntoView.mock.instances;
      expect(calls.at(-1)).toBe(screen.getByTestId('dominance-diagram-section'));
      fireEvent.click(screen.getByRole('button', { name: 'Back to loops' }));
      expect(document.activeElement.dataset.loopId).toBe(row.dataset.loopId);
    } finally {
      vi.useRealTimers();
      Element.prototype.scrollIntoView = previous;
    }
  });

  test('naming a loop saves it on the model, keyed by the loop', () => {
    const timeSeries = { pop: [100, 105, 110], births: [10, 10.5, 11], deaths: [3, 3.5, 4] };
    const onChange = vi.fn();
    render(<LoopDominancePanel model={model()} result={{ timeSeries, timeAxis: [0, 1, 2] }} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText('Name loop R1'));
    fireEvent.change(screen.getByLabelText('Name for loop R1'), { target: { value: 'Births compound' } });
    fireEvent.click(screen.getByText('Save'));
    const saved = onChange.mock.calls[0][0].loopNames;
    expect(Object.values(saved)).toEqual(['Births compound']);
  });

  test('a saved name replaces the variable chain', () => {
    const timeSeries = { pop: [100, 105, 110], births: [10, 10.5, 11], deaths: [3, 3.2, 3.4] };
    const m = model();
    const r1 = detectLoops(m).reinforcing[0];
    m.loopNames = { [r1.stableId]: 'Births compound' };
    render(<LoopDominancePanel model={m} result={{ timeSeries, timeAxis: [0, 1, 2] }} />);
    const text = screen.getAllByTestId('dominance-loop-row').map(r => r.textContent).join(' ');
    expect(text).toMatch(/Births compound · R1/);
    expect(screen.getByTestId('dominance-summary').textContent).toMatch(/Births compound|pop → deaths/);
  });

  test('loops that can never be scored are listed separately with the reason', () => {
    const m = model();
    m.flows = m.flows.map(f => f.id === 'births' ? { ...f, equation: 'SMOOTH(pop * 0.1, 2)' } : f);
    const timeSeries = { pop: [100, 105, 110], births: [10, 10.5, 11], deaths: [3, 3.5, 4] };
    render(<LoopDominancePanel model={m} result={{ timeSeries, timeAxis: [0, 1, 2] }} />);
    // Collapsed into one row until asked for.
    expect(screen.queryByTestId('dominance-unscored')).toBeNull();
    expect(screen.getByTestId('dominance-unscored-toggle').textContent).toMatch(/1 loop can’t be scored/);
    fireEvent.click(screen.getByTestId('dominance-unscored-toggle'));
    const box = screen.getByTestId('dominance-unscored');
    expect(box.textContent).toMatch(/can’t be scored/);
    expect(box.textContent).toMatch(/births uses a delay or smoothing function/);
  });
});

describe('LoopDominancePanel — many loops', () => {
  // The COVID model has 37 loops; only a handful drive it.
  const covid = covidFixture;
  let result;
  beforeAll(() => {
    const d = covid.experimentDefaults;
    result = buildModel(covid, { stopTime: d.stopTime, dt: d.dt, integrationMethod: d.integrationMethod, seed: 1, warmupPeriod: 0, stochasticTerms: false, outputVariables: [] }).run();
  });

  test('lists the top 5 loops that matter; the rest that matter, and the minor ones, are each behind one collapsed row', () => {
    render(<LoopDominancePanel model={covid} result={result} />);
    const matter = Number(screen.getByTestId('dominance-loop-count').textContent.match(/^(\d+) of 37 scored loops matter/)[1]);
    expect(matter).toBeGreaterThan(5);
    expect(matter).toBeLessThan(37);
    expect(screen.getAllByTestId('dominance-loop-row')).toHaveLength(5);
    const toggle = screen.getByTestId('dominance-minor-toggle');
    expect(toggle.textContent).toMatch(new RegExp(`${37 - matter} minor loops`));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const more = screen.getByTestId('dominance-more-toggle');
    expect(more.textContent).toMatch(new RegExp(`${matter - 5} more loops that matter`));
    fireEvent.click(more);
    expect(screen.getAllByTestId('dominance-loop-row')).toHaveLength(matter);
    fireEvent.click(toggle);
    expect(screen.getAllByTestId('dominance-loop-row').length).toBe(37);
    fireEvent.click(screen.getByTestId('dominance-more-toggle'));
    fireEvent.click(screen.getByTestId('dominance-minor-toggle'));
    expect(screen.getAllByTestId('dominance-loop-row')).toHaveLength(5);
  });

  test('a row is one tight line: short type tag, short stats, and "Name it" only on the selected loop', () => {
    render(<LoopDominancePanel model={covid} result={result} onChange={() => {}} />);
    const rows = screen.getAllByTestId('dominance-loop-row');
    expect(rows.map(r => r.textContent).join(' ')).not.toMatch(/Polarity uncertain|Sign confirmed by the run/);
    expect(rows[0].textContent).toMatch(/in charge \d+% · (\d+%|no score) at end/);
    expect(screen.getAllByRole('button', { name: /^Name loop/ })).toHaveLength(1);
    fireEvent.click(rows[1]);
    expect(screen.getAllByTestId('dominance-loop-row')[1].querySelector('button[aria-label^="Name loop"]')).toBeTruthy();
  });

  test('a shortened loop name opens out to the full loop without selecting the row', () => {
    render(<LoopDominancePanel model={covid} result={result} />);
    // Rows are re-rendered on each change, so look the row up again each time.
    const idx = screen.getAllByTestId('dominance-loop-row').findIndex(r => r.querySelector('[data-testid="dominance-loop-expand"]'));
    const row = () => screen.getAllByTestId('dominance-loop-row')[idx];
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(row().textContent).toMatch(/…/);
    const before = row().getAttribute('aria-pressed');
    fireEvent.click(row().querySelector('[data-testid="dominance-loop-expand"]'));
    const chain = row().querySelector('[data-testid="dominance-loop-chain"]').textContent;
    expect(chain).not.toMatch(/…/);
    expect(chain.split(' → ').length).toBeGreaterThan(5);
    expect(row().getAttribute('aria-pressed')).toBe(before);
    fireEvent.click(row().querySelector('[data-testid="dominance-loop-expand"]'));
    expect(row().querySelector('[data-testid="dominance-loop-chain"]')).toBeNull();
  });

  test('search, "through a variable" and type narrow the list, with a count', () => {
    render(<LoopDominancePanel model={covid} result={result} />);
    fireEvent.change(screen.getByLabelText('Loops through'), { target: { value: 'distancing_level' } });
    const rows = screen.getAllByTestId('dominance-loop-row');
    expect(rows.every(r => /distancing_level/.test(r.textContent) || /distancing_level/.test(r.querySelector('[title]')?.getAttribute('title') || ''))).toBe(true);
    expect(screen.getByTestId('dominance-loop-count').textContent).toMatch(/^Showing \d+ of 37 scored loops$/);

    fireEvent.change(screen.getByLabelText('Loops through'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Loop type'), { target: { value: 'R' } });
    expect(screen.getAllByTestId('dominance-loop-row').every(r => /Reinforcing/.test(r.textContent))).toBe(true);

    fireEvent.change(screen.getByLabelText('Loop type'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Search loops'), { target: { value: 'no such loop' } });
    expect(screen.queryAllByTestId('dominance-loop-row')).toHaveLength(0);
    expect(screen.getByText('No loops match.')).toBeTruthy();
  });
});

describe('LoopDominancePanel — a model too complex to analyse', () => {
  test('starts the full analysis by itself instead of leaving the page empty', async () => {
    const { denseLoopModel } = await import('../fixtures/denseLoops.js');
    const m = denseLoopModel();
    const r = buildModel(m, { stopTime: 4, dt: 1, integrationMethod: 'euler', seed: 1, warmupPeriod: 0, stochasticTerms: false, outputVariables: [] }).run();
    render(<LoopDominancePanel model={m} result={r} />);
    // The quick analysis can't list this model's loops, so the analysis that
    // can runs without a click and the page says which one it is showing.
    expect(screen.getByTestId('full-analysis-done').textContent).toMatch(/Full loop analysis/);
    expect(screen.queryByTestId('dominance-too-complex')).toBeNull();
    // No fabricated rows or summary from the quick analysis it replaced.
    expect(screen.queryAllByTestId('dominance-loop-row')).toHaveLength(0);
    expect(screen.queryByTestId('dominance-summary')).toBeNull();
  });
});

describe('LoopDominancePanel — full loop analysis', () => {
  // A goal-seeking stock whose correction reads a SMOOTH of itself: the
  // quick analysis can't score its only loop; the full one can.
  function smoothedModel() {
    return {
      stocks: [{ id: 's_x', name: 'x', units: '', initialEquation: '10' }],
      flows: [{ id: 'f_adj', name: 'adjust', units: '', equation: '(100 - perceived) / 2', sourceStockId: null, destStockId: 's_x', biflow: true }],
      auxiliaries: [{ id: 'a_p', name: 'perceived', units: '', equation: 'SMOOTH(x, 3)' }],
      constants: [], causalLinks: [], tableFunctions: [], goals: [], subscriptRanges: [],
      experimentDefaults: { stopTime: 20, dt: 0.25, integrationMethod: 'euler' },
    };
  }
  const runIt = m => buildModel(m, { stopTime: 20, dt: 0.25, integrationMethod: 'euler', seed: 1, warmupPeriod: 0, stochasticTerms: false, outputVariables: [] }).run();

  test('starts by itself when the quick analysis can’t take the model, and shows the loop through the delay', () => {
    const m = smoothedModel();
    render(<LoopDominancePanel model={m} result={runIt(m)} />);
    // No click: the page falls back to the analysis that can rank it.
    expect(screen.queryByTestId('dominance-too-complex')).toBeNull();
    expect(screen.getByTestId('full-analysis-done').textContent).toMatch(/Loops through 1 delay are scored/);
    const rows = screen.getAllByTestId('dominance-loop-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toMatch(/Through SMOOTH in perceived/);
    expect(screen.getByTestId('dominance-summary')).toBeTruthy();
    // Nothing to go back to: the quick analysis can't rank this model.
    expect(screen.queryByRole('button', { name: 'Show the quick analysis instead' })).toBeNull();
  });

  test('ranks loops for one chosen output, and switching back shows the whole model', () => {
    const m = smoothedModel();
    m.stocks.push({ id: 's_z', name: 'z', units: '', initialEquation: '40' });
    m.flows.push({ id: 'f_dz', name: 'decay', units: '', equation: 'z / 4', sourceStockId: 's_z', destStockId: null });
    m.auxiliaries.push({ id: 'a_y', name: 'y', units: '', equation: '2 * x' });
    m.experimentDefaults.outputVariables = ['a_y'];
    render(<LoopDominancePanel model={m} result={runIt(m)} />);
    const picker = screen.getByTestId('full-analysis-target');
    expect([...picker.querySelectorAll('optgroup')][0].label).toBe('Headline outputs');
    fireEvent.change(picker, { target: { value: 'a_y' } });
    fireEvent.click(screen.getByTestId('full-analysis-start'));
    expect(screen.getByTestId('full-analysis-done').textContent).toMatch(/Ranked for y: 1 of them reach it/);
    expect(screen.getAllByTestId('dominance-loop-row')).toHaveLength(1);
    fireEvent.change(screen.getByTestId('full-analysis-target'), { target: { value: '' } });
    expect(screen.getByTestId('full-analysis-done').textContent).not.toMatch(/Ranked for/);
    expect(screen.getAllByTestId('dominance-loop-row')).toHaveLength(2);
  });

  test('not offered where the quick analysis already scores every loop', () => {
    const m = model();
    render(<LoopDominancePanel model={m} result={runIt(m)} />);
    expect(screen.queryByTestId('full-analysis-offer')).toBeNull();
  });
});


