import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import ReportActions from '../../src/ui/execute/ReportActions.jsx';

vi.mock('../../src/reports/reportGenerator.js', () => ({
  buildRunReport: vi.fn(async () => ({ built: true })),
  runReportHtml: vi.fn(() => '<html>report</html>'),
  runReportMarkdown: vi.fn(() => '# report'),
}));
// The shared menu is tested on its own; here it is a button that hands its
// props to the test once clicked.
vi.mock('../../src/db/models.js', () => ({ getInterviewSessions: vi.fn(), getInterviewSession: vi.fn(), getRuns: vi.fn(), getRun: vi.fn() }));
vi.mock('../../src/ui/shared/DocumentMenu.jsx', () => ({
  default: (props) => <button onClick={async () => { await props.buildHtml(); globalThis.__menu = props; }}>{props.label}</button>,
}));

import { buildRunReport, runReportHtml, runReportMarkdown } from '../../src/reports/reportGenerator.js';
afterEach(() => { cleanup(); vi.clearAllMocks(); globalThis.__menu = null; });

const model = {
  name: 'Energy pathways',
  stocks: [{ id: 's1', name: 'Capacity', units: 'GW', initialEquation: '10' }],
  flows: [], auxiliaries: [], constants: [],
};

const run = {
  id: 'run-1',
  run_label: 'Baseline',
  run_at: '2026-10-01T12:00:00Z',
  engine_version: '0.6.0',
  base_seed: 42,
  prng_algorithm: 'mulberry32',
  experiment_config: { stopTime: 10, dt: 0.25, integrationMethod: 'rk4' },
  results: { timeAxis: [0, 1], timeSeries: { s1: [10, 11] }, finalState: { s1: 11 }, meta: {}, warnings: [] },
  model_snapshot: model,
};

describe('ReportActions', () => {
  test('renders nothing when there is no result to report on', () => {
    const { container } = render(<ReportActions model={model} run={{ ...run, results: null }} />);
    expect(container.innerHTML).toBe('');
  });

  test('offers the run report through the shared document menu, named for the model', async () => {
    render(<ReportActions model={model} run={run} />);
    fireEvent.click(screen.getByText('Report'));
    await waitFor(() => expect(globalThis.__menu).toBeTruthy());
    expect(globalThis.__menu.documentTitle).toContain('Energy pathways');
    expect(globalThis.__menu.fileStem).toBe('Energy-pathways-report');
  });

  test('The run report is made from the run\'s own snapshot, settings and provenance', async () => {
    globalThis.__menu = null;
    render(<ReportActions model={model} run={run} />);
    fireEvent.click(screen.getByText('Report'));
    await waitFor(() => expect(globalThis.__menu).toBeTruthy());
    expect(buildRunReport).toHaveBeenCalledTimes(1);
    const [snapshot, result, config, meta] = buildRunReport.mock.calls[0];
    expect(snapshot).toBe(run.model_snapshot);
    expect(result).toBe(run.results);
    expect(config).toBe(run.experiment_config);
    expect(meta).toMatchObject({ runId: 'run-1', runLabel: 'Baseline', engineVersion: '0.6.0', seed: 42 });
    expect(runReportHtml).toHaveBeenCalledWith({ built: true });
  });
});
