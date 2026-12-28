import React from 'react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

// Mock the worker-backed hook — this file tests the panel's own logic
// (parameter selection, bounds, target detection, apply flow), not the
// worker plumbing itself (covered by calibrate4D.test.js at the engine
// level).
const mockRun = vi.fn();
const mockCancel = vi.fn();
let mockState = { status: 'idle', outcome: null, progress: { evaluations: 0, total: 0, bestPayoff: Infinity }, error: null };
vi.mock('../../src/ui/execute/useCalibration.js', () => ({
  useCalibration: () => ({ run: mockRun, cancel: mockCancel, reset: vi.fn(), ...mockState }),
}));

const { default: CalibrationPanel } = await import('../../src/ui/execute/CalibrationPanel.jsx');

afterEach(() => { cleanup(); vi.clearAllMocks(); mockState = { status: 'idle', outcome: null, progress: { evaluations: 0, total: 0, bestPayoff: Infinity }, error: null }; });

function model() {
  return {
    stocks: [], flows: [],
    auxiliaries: [{ id: 'y', name: 'y', equation: 'a * TIME + b' }],
    constants: [{ id: 'ca', name: 'a', value: 1 }, { id: 'cb', name: 'b', value: 1, min: 0, max: 20 }],
    tableFunctions: [], causalLinks: [], goals: [],
    evidence: [{ id: 'ev1', type: 'data', dataPoints: [{ time: 0, value: 10 }] }],
    backingLinks: [{ id: 'bl1', recordType: 'evidence', recordId: 'ev1', targetType: 'variable', targetId: 'y' }],
    referenceModes: [],
    experimentDefaults: {},
  };
}

describe('CalibrationPanel — target detection', () => {
  test('shows the empirical target count and names when data is attached', () => {
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByText(/It will try to match the data for: y\./)).toBeTruthy();
  });

  test('shows a guidance message and no Run button enablement when no data is attached', () => {
    const m = { ...model(), evidence: [], backingLinks: [] };
    render(<CalibrationPanel model={m} onChange={vi.fn()} />);
    expect(screen.getByText(/No data attached to any variable yet/)).toBeTruthy();
    expect(screen.getByText('Find better values').disabled).toBe(true);
  });
});

describe('CalibrationPanel — parameter selection and Run', () => {
  test('Run stays disabled until at least one parameter is checked', () => {
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByText('Find better values').disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Adjust a'));
    expect(screen.getByText('Find better values').disabled).toBe(false);
  });

  test('checking a parameter reveals its bounds, defaulting from the constant\'s own min/max when set', () => {
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Adjust b'));
    expect(screen.getByLabelText('b minimum').value).toBe('0');
    expect(screen.getByLabelText('b maximum').value).toBe('20');
  });

  test('a constant with no min/max defaults to a quarter to four times its current value', () => {
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Adjust a')); // value 1, no min/max -> [0.25, 4]
    expect(screen.getByLabelText('a minimum').value).toBe('0.25');
    expect(screen.getByLabelText('a maximum').value).toBe('4');
  });

  test('clicking Run calls the hook with the selected parameter\'s bounds', () => {
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Adjust a'));
    fireEvent.click(screen.getByText('Find better values'));
    expect(mockRun).toHaveBeenCalledTimes(1);
    const [, paramSpecs] = mockRun.mock.calls[0];
    expect(paramSpecs).toEqual([{ id: 'ca', min: 0.25, max: 4 }]);
  });
});

describe('CalibrationPanel — results and apply', () => {
  test('shows best-fit values and an Apply button once complete', () => {
    mockState = {
      status: 'complete',
      outcome: { bestParams: { ca: 3.001, cb: 9.998 }, payoff: 0.01, comparisons: [{ variableId: 'y', name: 'y', rmse: 0.5 }], evaluations: 200, converged: true, subscriptedTargetsSkipped: [] },
      progress: { evaluations: 200, total: 400, bestPayoff: 0.01 },
      error: null,
    };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByText('Apply these values to the model')).toBeTruthy();
  });

  test('clicking Apply calls onChange with the model updated via applyOverrides', () => {
    mockState = {
      status: 'complete',
      outcome: { bestParams: { ca: 3.001 }, payoff: 0.01, comparisons: [], evaluations: 200, converged: true, subscriptedTargetsSkipped: [] },
      progress: { evaluations: 200, total: 400, bestPayoff: 0.01 },
      error: null,
    };
    const onChange = vi.fn();
    render(<CalibrationPanel model={model()} onChange={onChange} />);
    fireEvent.click(screen.getByText('Apply these values to the model'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patched = onChange.mock.calls[0][0];
    expect(patched.constants.find(c => c.id === 'ca').value).toBe(3.001);
    expect(screen.getByText('Applied to model')).toBeTruthy();
  });

  test('never applies automatically — no onChange call just from a completed run', () => {
    mockState = {
      status: 'complete',
      outcome: { bestParams: { ca: 3.001 }, payoff: 0.01, comparisons: [], evaluations: 200, converged: true, subscriptedTargetsSkipped: [] },
      progress: { evaluations: 200, total: 400, bestPayoff: 0.01 },
      error: null,
    };
    const onChange = vi.fn();
    render(<CalibrationPanel model={model()} onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('a non-converged result is flagged honestly, not presented as a clean success', () => {
    mockState = {
      status: 'complete',
      outcome: { bestParams: { ca: 5 }, payoff: 2, comparisons: [], evaluations: 3, converged: false, subscriptedTargetsSkipped: [] },
      progress: { evaluations: 3, total: 400, bestPayoff: 2 },
      error: null,
    };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByText(/ran out of runs before settling/)).toBeTruthy();
  });

  test('a subscripted target skipped by calibration is surfaced, not silently absorbed', () => {
    mockState = {
      status: 'complete',
      outcome: { bestParams: { ca: 5 }, payoff: 2, comparisons: [], evaluations: 100, converged: true, subscriptedTargetsSkipped: ['pop_by_region'] },
      progress: { evaluations: 100, total: 400, bestPayoff: 2 },
      error: null,
    };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByText(/Not matched \(no element chosen\): pop_by_region/)).toBeTruthy();
  });

  test('subscripted targets are named before running, not only after', () => {
    const m = model();
    m.auxiliaries = [{ ...m.auxiliaries[0], subscripts: ['region'] }];
    render(<CalibrationPanel model={m} onChange={vi.fn()} />);
    expect(screen.getByTestId('fit-skipped').textContent).toMatch(/Not compared: y/);
    expect(screen.getByText(/No data attached to any variable yet/)).toBeTruthy();
  });

  test('results show the gap as a % before and after, and the starting value', () => {
    mockState = {
      status: 'complete',
      outcome: { bestParams: { ca: 3 }, payoff: 0.01, comparisons: [{ variableId: 'y', name: 'y', rmse: 0.5, mape: 0.05, points: [{ time: 0, observed: 10, simulated: 10.5 }] }], evaluations: 200, converged: true, subscriptedTargetsSkipped: [] },
      progress: { evaluations: 200, total: 400, bestPayoff: 0.01 },
      error: null,
    };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    const results = screen.getByTestId('calibration-results');
    expect(results.textContent).toMatch(/Was/);
    expect(results.textContent).toMatch(/5%/);
  });

  test('after Apply, offers to re-run and check the fit when the tab can run', () => {
    mockState = {
      status: 'complete',
      outcome: { bestParams: { ca: 3 }, payoff: 0.01, comparisons: [], evaluations: 200, converged: true, subscriptedTargetsSkipped: [] },
      progress: { evaluations: 200, total: 400, bestPayoff: 0.01 },
      error: null,
    };
    const onRerun = vi.fn();
    render(<CalibrationPanel model={model()} onChange={vi.fn()} onRerun={onRerun} />);
    expect(screen.queryByText('Re-run and check the fit')).toBeNull();
    fireEvent.click(screen.getByText('Apply these values to the model'));
    fireEvent.click(screen.getByText('Re-run and check the fit'));
    expect(onRerun).toHaveBeenCalledTimes(1);
  });

  test('cancelling reports the best point found before stopping, not a plain success', () => {
    mockState = {
      status: 'cancelled',
      outcome: { bestParams: { ca: 2.5 }, payoff: 1.2, comparisons: [], evaluations: 50, converged: false, subscriptedTargetsSkipped: [] },
      progress: { evaluations: 50, total: 400, bestPayoff: 1.2 },
      error: null,
    };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByText(/Stopped early — these are the best values found/)).toBeTruthy();
  });

  test('a worker error is shown, not swallowed', () => {
    mockState = { status: 'error', outcome: null, progress: { evaluations: 0, total: 0, bestPayoff: Infinity }, error: 'boom' };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toContain('boom');
  });
});
