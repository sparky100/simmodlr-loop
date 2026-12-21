import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import ReproduceRunDialog from '../../src/ui/execute/ReproduceRunDialog.jsx';
import { ENGINE_VERSION } from '../../src/engine/engineVersion.js';

vi.mock('../../src/db/models.js', () => ({
  getRun: vi.fn(),
}));
import { getRun } from '../../src/db/models.js';
// A stand-in for the engine's Web Worker. jsdom has no Worker, and the
// point of these tests is the *dialog's* behaviour — that it rebuilds the
// run's own config, hands the snapshot to the engine, and reports the
// comparison honestly — so the worker is a seam we control rather than
// something to emulate.
class FakeWorker {
  constructor() {
    FakeWorker.instances.push(this);
    this.onmessage = null;
    this.onerror = null;
    this.terminated = false;
  }
  postMessage(message) {
    FakeWorker.messages.push(message);
    const result = FakeWorker.nextResult;
    // The engine worker echoes each run's id, and the hook ignores replies without the latest id.
    const id = message.id;
    setTimeout(() => {
      if (this.onmessage) this.onmessage({ data: { type: 'RESULT', id, result } });
    }, 0);
  }
  terminate() { this.terminated = true; }
}
FakeWorker.instances = [];
FakeWorker.messages = [];
FakeWorker.nextResult = null;

global.Worker = FakeWorker;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  FakeWorker.instances = [];
  FakeWorker.messages = [];
  FakeWorker.nextResult = null;
});

const snapshot = {
  stocks: [{ id: 's1', name: 'Customers', units: '', initialEquation: '10' }],
  flows: [], auxiliaries: [], constants: [], tableFunctions: [],
  graph: { nodes: {}, edges: [] },
};

const storedResult = {
  timeAxis: [0, 1, 2],
  timeSeries: { s1: [10, 20, 30] },
  finalState: { s1: 30 },
  meta: {},
  warnings: [],
};

function makeRecord(overrides = {}) {
  return {
    id: 'run1',
    run_label: 'Baseline case',
    run_at: new Date().toISOString(),
    engine_version: ENGINE_VERSION,
    base_seed: 4242,
    model_snapshot: snapshot,
    experiment_config: {
      stopTime: 2, dt: 0.25, integrationMethod: 'rk4', warmupPeriod: 0,
      stochasticTerms: false, outputVariables: ['s1'], timeUnit: 'weeks', startDate: null,
    },
    results: storedResult,
    ...overrides,
  };
}

describe('ReproduceRunDialog', () => {
  test('re-runs the stored snapshot with the run\'s own settings and seed', async () => {
    getRun.mockResolvedValue({ data: makeRecord() });
    FakeWorker.nextResult = storedResult;

    render(<ReproduceRunDialog runId="run1" runLabel="Baseline case" onClose={vi.fn()} />);

    await waitFor(() => expect(FakeWorker.messages).toHaveLength(1));
    const sent = FakeWorker.messages[0];
    expect(sent.type).toBe('RUN');
    expect(sent.modelSnapshot).toBe(snapshot);
    // The seed comes from the run record's own base_seed, and the settings
    // from its experiment_config — not from the live model.
    expect(sent.config.seed).toBe(4242);
    expect(sent.config.stopTime).toBe(2);
    expect(sent.config.dt).toBe(0.25);
    expect(sent.config.integrationMethod).toBe('rk4');
  });

  test('reports an exact reproduction', async () => {
    getRun.mockResolvedValue({ data: makeRecord() });
    FakeWorker.nextResult = storedResult;

    render(<ReproduceRunDialog runId="run1" runLabel="Baseline case" onClose={vi.fn()} />);

    expect(await screen.findByText('Reproduced exactly')).toBeTruthy();
    expect(screen.getByText(/all 1 recorded series match/i)).toBeTruthy();
  });

  test('reports a reproduction that differs, and shows the largest differences by name', async () => {
    getRun.mockResolvedValue({ data: makeRecord() });
    FakeWorker.nextResult = {
      timeAxis: [0, 1, 2],
      timeSeries: { s1: [10, 20, 33] },
      finalState: { s1: 33 },
      meta: {},
      warnings: [],
    };

    render(<ReproduceRunDialog runId="run1" runLabel="Baseline case" onClose={vi.fn()} />);

    expect(await screen.findByText('Reproduced with differences')).toBeTruthy();
    // The variable is shown by name, not by its internal id.
    expect(screen.getByText('Customers')).toBeTruthy();
    expect(screen.getByText('30')).toBeTruthy();
    expect(screen.getByText('33')).toBeTruthy();
  });

  test('warns when the engine has changed since the run was recorded', async () => {
    getRun.mockResolvedValue({ data: makeRecord({ engine_version: '0.0.1-ancient' }) });
    FakeWorker.nextResult = storedResult;

    render(<ReproduceRunDialog runId="run1" runLabel="Baseline case" onClose={vi.fn()} />);

    expect(await screen.findByText('Reproduced exactly')).toBeTruthy();
    expect(screen.getByText(/engine has changed since this run was recorded/i)).toBeTruthy();
  });

  test('shows an error when the run cannot be loaded', async () => {
    getRun.mockResolvedValue({ data: null, error: { message: 'Row not found' } });

    render(<ReproduceRunDialog runId="run1" runLabel="Baseline case" onClose={vi.fn()} />);

    expect(await screen.findByText('The re-run did not complete')).toBeTruthy();
    expect(screen.getByText('Row not found')).toBeTruthy();
  });

  test('shows an error when the run has no stored model snapshot', async () => {
    getRun.mockResolvedValue({ data: makeRecord({ model_snapshot: null }) });

    render(<ReproduceRunDialog runId="run1" runLabel="Baseline case" onClose={vi.fn()} />);

    expect(await screen.findByText('The re-run did not complete')).toBeTruthy();
    expect(screen.getByText(/no stored model snapshot/i)).toBeTruthy();
  });

  test('names the run in the dialog title', async () => {
    getRun.mockResolvedValue({ data: makeRecord() });
    FakeWorker.nextResult = storedResult;

    render(<ReproduceRunDialog runId="run1" runLabel="Baseline case" onClose={vi.fn()} />);

    expect(await screen.findByText('Reproduce: Baseline case')).toBeTruthy();
  });
});
