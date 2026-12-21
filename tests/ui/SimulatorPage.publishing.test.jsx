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

describe('SimulatorPage — notes and downloads', () => {
  let opened;
  const originalOpen = window.open;
  function stubPrintWindow() {
    opened = [];
    window.open = () => {
      const doc = { html: '', open() {}, write(h) { this.html += h; }, close() {}, title: '' };
      const win = { document: doc, focus() {}, print() {} };
      opened.push(win);
      return win;
    };
  }
  afterEach(() => { window.open = originalOpen; });

  test('shared notes are under “About this model”, collapsed', async () => {
    getPublishedSimulator.mockResolvedValue({
      // The publisher's visitor text. The Overview notes are never sent, so
      // a stray `notes` in the model is not shown.
      data: payload({ publicNotes: 'Built for the **2027** review.', model: { ...payload().model, model_json: { ...modelJson, notes: 'Modeller working notes.' } } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    const toggle = await screen.findByText(/About this model/);
    expect(screen.queryByText('2027')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText('2027').tagName).toBe('STRONG');
    expect(screen.queryByText('Modeller working notes.')).toBeNull();
  });

  test('with evidence shared, one line counts what stands behind the model', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ includesEvidence: true, model: { ...payload().model, model_json: { ...modelJson, evidence: [{ id: 'e1' }, { id: 'e2' }], assumptions: [{ id: 'a1' }] } } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText(/2 evidence records and 1 assumption stand behind this model/)).toBeTruthy();
  });

  test('without evidence shared, no evidence line', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ includesEvidence: false, model: { ...payload().model, model_json: { ...modelJson, evidence: [{ id: 'e1' }] } } }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('Pathways simulator');
    expect(screen.queryByText(/stand behind this model/)).toBeNull();
  });

  test('no notes, no “About this model”', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('Pathways simulator');
    expect(screen.queryByText(/About this model/)).toBeNull();
  });

  test('the documentation is built from what was published, without empty evidence sections', async () => {
    stubPrintWindow();
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Model documentation'));
    fireEvent.click(screen.getByText('Open as web page'));
    await waitFor(() => expect(opened).toHaveLength(1));
    const html = opened[0].document.html;
    expect(html).toContain('Pathways simulator');
    expect(html).toContain('Capacity');
    expect(html).not.toContain('Backing');
    expect(html).not.toContain('elements backed');
  });

  test('with the evidence shared, the documentation shows what backs each variable', async () => {
    stubPrintWindow();
    const mj = {
      ...modelJson,
      evidence: [{
        id: 'e1', type: 'data', description: 'Grid statistics 2025',
        source: 'National Grid; https://example.com/grid-2025', dataPointCount: 12,
      }],
      backingLinks: [{ id: 'b1', recordType: 'evidence', recordId: 'e1', targetType: 'stock', targetId: 's1' }],
    };
    getPublishedSimulator.mockResolvedValue({ data: payload({ includesEvidence: true, model: { ...payload().model, model_json: mj } }), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Model documentation'));
    fireEvent.click(screen.getByText('Open as web page'));
    await waitFor(() => expect(opened).toHaveLength(1));
    const html = opened[0].document.html;
    expect(html).toContain('Grid statistics 2025');
    // The visitor can follow the record's source from the published documentation.
    expect(html).toContain('<a href="https://example.com/grid-2025" target="_blank" rel="noopener noreferrer nofollow">https://example.com/grid-2025</a>');
  });

  test('the owner can switch the downloads off', async () => {
    getPublishedSimulator.mockResolvedValue({
      data: payload({ offerDownloads: false, exposedScenarios: [{ id: 'sc1', name: 'High demand', overrides: { c1: 4 } }] }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('How the cases compare');
    expect(screen.queryByText('Model documentation')).toBeNull();
    expect(screen.queryByText('Download the comparison (PDF)')).toBeNull();
  });

  test('the comparison downloads with its cases, goals and charts', async () => {
    stubPrintWindow();
    getPublishedSimulator.mockResolvedValue({
      data: payload({ exposedScenarios: [{ id: 'sc1', name: 'High demand', description: 'Demand grows 20%.', overrides: { c1: 4 } }] }),
      error: null,
    });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Download the comparison (PDF)'));
    const html = opened[0].document.html;
    expect(html).toContain('High demand');
    expect(html).toContain('Build rate = 4');
    expect(html).toContain('Capacity above 40');
    expect(html).toContain('<polyline');
  });

  test('a blocked print window downloads the document instead, and says so', async () => {
    window.open = () => null;
    const created = [];
    const origCreate = URL.createObjectURL;
    URL.createObjectURL = (b) => { created.push(b); return 'blob:x'; };
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    fireEvent.click(await screen.findByText('Model documentation'));
    fireEvent.click(screen.getByText('Open as web page'));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(await screen.findByText(/blocked the new window/)).toBeTruthy();
    URL.createObjectURL = origCreate;
    click.mockRestore();
  });
});

describe('SimulatorPage — outputs grouped by sub-model', () => {
  const grouped = {
    ...modelJson,
    subModels: [{ id: 'sm1', name: 'Supply', color: '#2563eb' }, { id: 'sm2', name: 'Demand' }],
    stocks: [
      { id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10', subModelId: 'sm1' },
      { id: 's2', name: 'Load', units: 'GW', initialEquation: '5', subModelId: 'sm2' },
    ],
    goals: [],
  };
  const groupedPayload = () => payload({
    exposedOutputs: ['s1', 's2'],
    model: { id: 'm1', name: 'Energy pathways', is_public: true, model_json: grouped },
  });

  test('each sub-model is a collapsible section of the results', async () => {
    getPublishedSimulator.mockResolvedValue({ data: groupedPayload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    const supply = await screen.findByRole('button', { name: /Supply/ });
    expect(screen.getByRole('button', { name: /Demand/ })).toBeTruthy();
    expect(supply.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(supply);
    expect(supply.getAttribute('aria-expanded')).toBe('false');
  });

  test('a model without sub-models is not grouped', async () => {
    getPublishedSimulator.mockResolvedValue({ data: payload(), error: null });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('Pathways simulator');
    expect(screen.queryByRole('button', { name: /Ungrouped/ })).toBeNull();
    expect(gridProps.current.seriesList.map(s => s.id)).toEqual(['s1']);
  });
});

describe('SimulatorPage — Data table', () => {
  const sectionedModel = () => ({
    ...modelJson,
    stocks: [
      { id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' },
      { id: 's2', name: 'Internal', units: 'GW', initialEquation: '0' },
    ],
    outputGroups: [{ id: 'g1', name: 'Plant', variableIds: ['s1', 's2'] }],
  });
  const withSections = (extra = {}) => payload({
    exposedOutputs: ['s1'],
    model: { id: 'm1', name: 'Energy pathways', description: 'A model', is_public: true, model_json: sectionedModel() },
    ...extra,
  });

  test('shows the section, the exposed line and a period picker', async () => {
    getPublishedSimulator.mockResolvedValue({ data: withSections(), error: null });
    render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByText('See the data')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Line' })).toBeTruthy();
    expect(screen.getAllByText(/Capacity/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Equal slices' })).toBeTruthy();
  });

  test('a line the owner did not expose is not shown', async () => {
    getPublishedSimulator.mockResolvedValue({ data: withSections(), error: null });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('See the data');
    expect(screen.queryByText(/Internal/)).toBeNull();
    // The section still shows, because Capacity in it is exposed.
    expect(screen.getByText('Plant')).toBeTruthy();
  });

  test('the CSV is offered with downloads, and withheld when the owner turns them off', async () => {
    getPublishedSimulator.mockResolvedValue({ data: withSections({ offerDownloads: true }), error: null });
    const first = render(<SimulatorPage modelId="m1" />);
    expect(await screen.findByRole('button', { name: /Download CSV/ })).toBeTruthy();
    first.unmount();

    getPublishedSimulator.mockResolvedValue({ data: withSections({ offerDownloads: false }), error: null });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('See the data');
    expect(screen.queryByRole('button', { name: /Download CSV/ })).toBeNull();
  });

  test('the table offers the published cases, and their difference from the baseline', async () => {
    const caseFixture = [{ id: 'sc1', name: 'High demand', description: 'Demand grows.', overrides: { c1: 4 } }];
    getPublishedSimulator.mockResolvedValue({ data: withSections({ exposedScenarios: caseFixture }), error: null });
    render(<SimulatorPage modelId="m1" />);
    await screen.findByText('See the data');
    const picker = await screen.findByLabelText('Run to show');
    // The comparison view reported its batch before the tab was opened.
    await waitFor(() => expect(picker.querySelectorAll('option').length).toBeGreaterThan(1));
    expect([...picker.querySelectorAll('option')].map(o => o.textContent)).toEqual(['This run', 'High demand']);
    fireEvent.change(picker, { target: { value: 'sc1' } });
    fireEvent.click(screen.getByLabelText('Difference vs this run'));
    expect(screen.getByText('Plant')).toBeTruthy();
  });
});
