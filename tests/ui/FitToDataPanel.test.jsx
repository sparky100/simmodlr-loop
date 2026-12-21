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
