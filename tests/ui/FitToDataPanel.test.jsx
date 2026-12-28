import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { makeModel, makeStock, makeConstant } from '../helpers/builders.js';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

const simRun = vi.fn();
vi.mock('../../src/ui/execute/useSimulation.js', () => ({
  useSimulation: () => ({ run: simRun, cancel: vi.fn(), status: 'idle', result: null, error: null }),
}));
vi.mock('../../src/ui/execute/useCalibration.js', () => ({
  useCalibration: () => ({ run: vi.fn(), cancel: vi.fn(), status: 'idle', outcome: null, progress: { evaluations: 0, total: 0 }, error: null }),
}));

const { default: FitToDataPanel } = await import('../../src/ui/execute/FitToDataPanel.jsx');

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function model(withData = true) {
  return makeModel({
    stocks: [makeStock({ id: 'pop', name: 'Population', initialEquation: '10' })],
    constants: [makeConstant({ id: 'k', name: 'k', value: 2 })],
    evidence: withData ? [{ id: 'ev1', dataPoints: [{ time: 0, value: 10 }, { time: 10, value: 20 }] }] : [],
    backingLinks: withData ? [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'stock', targetId: 'pop' }] : [],
    experimentDefaults: { stopTime: 10, dt: 1, seed: 1 },
  });
}

describe('FitToDataPanel', () => {
  test('with no data attached, one message says how to add some (no duplicate empty states)', () => {
    render(<FitToDataPanel model={model(false)} result={null} onChange={vi.fn()} onResult={vi.fn()} />);
    expect(screen.getByTestId('fit-no-data').textContent).toMatch(/No data to fit to yet/);
    expect(screen.queryByText('Improve the fit')).toBeNull();
  });

  test('shows both halves — how close, and improve — on one tab', () => {
    render(<FitToDataPanel model={model()} result={{ timeAxis: [0, 10], timeSeries: { pop: [10, 21] } }} onChange={vi.fn()} onResult={vi.fn()} />);
    expect(screen.getByText('How close is the model to the data?')).toBeTruthy();
    expect(screen.getByText('Improve the fit')).toBeTruthy();
  });

  test('before any run, it can run the model itself with the model’s run settings', () => {
    render(<FitToDataPanel model={model()} result={null} onChange={vi.fn()} onResult={vi.fn()} />);
    fireEvent.click(screen.getByText('Run the model and check the fit'));
    expect(simRun).toHaveBeenCalledTimes(1);
    const [snapshot, config] = simRun.mock.calls[0];
    expect(snapshot.stocks[0].id).toBe('pop');
    expect(config).toMatchObject({ stopTime: 10, dt: 1, seed: 1 });
  });
});

describe('FitToDataPanel — a result that is not the model as it stands', () => {
  const result = { timeAxis: [0, 10], timeSeries: { pop: [10, 21] } };

  test('flags a scenario, a slider preview and an older version, with a re-run button', () => {
    const m = model();
    for (const [ctx, text] of [
      [{ scenarioName: 'High demand' }, /scenario “High demand”/],
      [{ sliderRun: true }, /slider preview/],
      [{ signature: 'an older signature' }, /model has changed since this run/],
    ]) {
      const { unmount } = render(<FitToDataPanel model={m} result={result} resultContext={ctx} onChange={vi.fn()} onResult={vi.fn()} />);
      expect(screen.getByTestId('fit-stale').textContent).toMatch(text);
      fireEvent.click(screen.getByText('Re-run the model'));
      unmount();
    }
    expect(simRun).toHaveBeenCalledTimes(3);
    expect(simRun.mock.calls[0][1].seed).toBe(1); // the model's own seed, same as the search
  });

  test('no banner when the result is the current model', async () => {
    const { simulationSignature } = await import('../../src/engine/modelTests.js');
    const m = model();
    render(<FitToDataPanel model={m} result={result} resultContext={{ signature: simulationSignature(m) }} onChange={vi.fn()} onResult={vi.fn()} />);
    expect(screen.queryByTestId('fit-stale')).toBeNull();
  });

  test('data outside the run is counted and named, not silently dropped', () => {
    const m = model();
    m.evidence[0].dataPoints.push({ time: 50, value: 99 });
    render(<FitToDataPanel model={m} result={result} onChange={vi.fn()} onResult={vi.fn()} />);
    expect(screen.getByTestId('fit-outside-run').textContent).toMatch(/1 data point is outside the run's time span \(the run covers 0 to 10\)/);
  });
});

describe('FitToDataPanel — empty state', () => {
  test('offers a button that opens the Evidence form, and none when the model is view-only (no handler)', () => {
    const open = vi.fn();
    const { unmount } = render(<FitToDataPanel model={model(false)} result={null} onChange={vi.fn()} onResult={vi.fn()} onOpenEvidence={open} />);
    fireEvent.click(screen.getByText('Add or import data'));
    expect(open).toHaveBeenCalledTimes(1);
    unmount();
    render(<FitToDataPanel model={model(false)} result={null} onChange={vi.fn()} onResult={vi.fn()} />);
    expect(screen.queryByText('Add or import data')).toBeNull();
  });
});
