import React from 'react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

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

  test('clicking Apply calls onChange with the model updated via applyOverrides', async () => {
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
    await waitFor(() => expect(screen.getByTestId('calibration-applied')).toBeTruthy());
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

  test('after Apply, re-runs the model it just wrote, without being asked', async () => {
    mockState = {
      status: 'complete',
      outcome: { bestParams: { ca: 3 }, payoff: 0.01, comparisons: [], evaluations: 200, converged: true, subscriptedTargetsSkipped: [] },
      progress: { evaluations: 200, total: 400, bestPayoff: 0.01 },
      error: null,
    };
    const onRerun = vi.fn();
    render(<CalibrationPanel model={model()} onChange={vi.fn()} onRerun={onRerun} />);
    fireEvent.click(screen.getByText('Apply these values to the model'));
    await waitFor(() => expect(onRerun).toHaveBeenCalledTimes(1));
    expect(onRerun.mock.calls[0][0].constants.find(c => c.id === 'ca').value).toBe(3);
  });

  describe('safe Apply', () => {
    const found = () => { mockState = { status: 'complete', outcome: { improved: true, bestParams: { ca: 3 }, payoff: 0.01, comparisons: [], startComparisons: [], atBounds: [], evaluations: 200, converged: true, subscriptedTargetsSkipped: [] }, progress: { evaluations: 200, total: 400, bestPayoff: 0.01 }, error: null }; };

    test('for the owner, Apply checkpoints the model first (with what changes) and writes only through onAdopt', async () => {
      found();
      const onAdopt = vi.fn().mockResolvedValue({ error: null });
      const onChange = vi.fn();
      render(<CalibrationPanel model={model()} onChange={onChange} onAdopt={onAdopt} onRerun={vi.fn()} />);
      fireEvent.click(screen.getByText('Apply these values to the model'));
      await waitFor(() => expect(onAdopt).toHaveBeenCalledTimes(1));
      expect(onAdopt.mock.calls[0][1]).toMatch(/^Before fit to data: a 1 → 3/);
      expect(onAdopt.mock.calls[0][0].constants.find(c => c.id === 'ca').value).toBe(3);
      expect(onChange).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByTestId('calibration-applied')).toBeTruthy());
      expect(screen.getByText(/saved as a version/)).toBeTruthy();
    });

    test('if the checkpoint or save fails, nothing is shown as applied and the reason is given', async () => {
      found();
      const onAdopt = vi.fn().mockResolvedValue({ error: 'Could not save a checkpoint of the model, so nothing was changed. Try again.' });
      const onRerun = vi.fn();
      render(<CalibrationPanel model={model()} onChange={vi.fn()} onAdopt={onAdopt} onRerun={onRerun} />);
      fireEvent.click(screen.getByText('Apply these values to the model'));
      await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/nothing was changed/));
      expect(screen.queryByTestId('calibration-applied')).toBeNull();
      expect(onRerun).not.toHaveBeenCalled();
    });

    test('Undo puts the earlier values back and re-runs', async () => {
      found();
      const onAdopt = vi.fn().mockResolvedValue({ error: null });
      const onRerun = vi.fn();
      const original = model();
      render(<CalibrationPanel model={original} onChange={vi.fn()} onAdopt={onAdopt} onRerun={onRerun} />);
      fireEvent.click(screen.getByText('Apply these values to the model'));
      await waitFor(() => screen.getByText('Undo'));
      fireEvent.click(screen.getByText('Undo'));
      await waitFor(() => expect(onAdopt).toHaveBeenCalledTimes(2));
      expect(onAdopt.mock.calls[1][0]).toBe(original);
      await waitFor(() => expect(screen.getByText('Apply these values to the model')).toBeTruthy());
      expect(onRerun).toHaveBeenCalledTimes(2);
      expect(onRerun.mock.calls[1][0]).toBe(original);
    });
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

describe('CalibrationPanel — ranges (Fit to data review, December 2026)', () => {
  test('editing one bound leaves the other as it was', () => {
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Adjust a'));
    fireEvent.change(screen.getByLabelText('a minimum'), { target: { value: '0.5' } });
    expect(screen.getByLabelText('a minimum').value).toBe('0.5');
    expect(screen.getByLabelText('a maximum').value).toBe('4');
  });

  test('a minimum at or above the maximum, or an empty box, is explained and blocks Run', () => {
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Adjust a'));
    fireEvent.change(screen.getByLabelText('a minimum'), { target: { value: '5' } });
    expect(screen.getByText('The minimum must be below the maximum.')).toBeTruthy();
    expect(screen.getByText('Find better values').disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('a minimum'), { target: { value: '' } });
    expect(screen.getByText('Enter both a minimum and a maximum.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('a minimum'), { target: { value: '0.1' } });
    expect(screen.getByText('Find better values').disabled).toBe(false);
  });

  test('says when the value it has now is outside the range', () => {
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Adjust a'));
    fireEvent.change(screen.getByLabelText('a minimum'), { target: { value: '2' } });
    expect(screen.getByText(/The value it has now \(1\) is outside this range/)).toBeTruthy();
  });
});

describe('CalibrationPanel — results', () => {
  const cmp = (gap) => ({ variableId: 'y', element: null, aggregate: null, name: 'y', label: 'y', points: [{ observed: 10 }, { observed: 20 }], mape: gap, rmse: 1, r2: 1, count: 2 });

  test('when nothing beat the model as it is, says so and offers no Apply', () => {
    mockState = { ...mockState, status: 'complete', outcome: { improved: false, bestParams: { ca: 1 }, comparisons: [cmp(0.05)], startComparisons: [cmp(0.05)], atBounds: [], converged: true, subscriptedTargetsSkipped: [] } };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByTestId('calibration-no-better').textContent).toMatch(/No better values found in these ranges/);
    expect(screen.queryByText('Apply these values to the model')).toBeNull();
  });

  test('a found improvement leads with before and after, and names a value at the edge of its range', () => {
    mockState = { ...mockState, status: 'complete', outcome: { improved: true, bestParams: { ca: 4 }, comparisons: [cmp(0.04)], startComparisons: [cmp(0.5)], atBounds: ['ca'], converged: true, subscriptedTargetsSkipped: [] } };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} />);
    expect(screen.getByTestId('calibration-summary').textContent).toMatch(/50% now, 4% with these values/);
    expect(screen.getByTestId('calibration-at-bounds').textContent).toMatch(/a ended at the edge of its range/);
    expect(screen.getByText('Apply these values to the model')).toBeTruthy();
  });

  test('a view-only model gets no Apply button', () => {
    mockState = { ...mockState, status: 'complete', outcome: { improved: true, bestParams: { ca: 4 }, comparisons: [cmp(0.04)], startComparisons: [cmp(0.5)], atBounds: [], converged: true, subscriptedTargetsSkipped: [] } };
    render(<CalibrationPanel model={model()} onChange={vi.fn()} viewOnly />);
    expect(screen.queryByText('Apply these values to the model')).toBeNull();
  });
});

describe('CalibrationPanel — starting values', () => {
  test('a stock that starts at a plain number can be ticked and is searched around that number', () => {
    const m = { ...model(), stocks: [{ id: 'pop', name: 'Pop', initialEquation: '200' }, { id: 'f', name: 'F', initialEquation: 'a * 2' }] };
    render(<CalibrationPanel model={m} onChange={vi.fn()} />);
    expect(screen.queryByLabelText('Adjust F (starting value)')).toBeNull(); // a formula is not a value to fit
    fireEvent.click(screen.getByLabelText('Adjust Pop (starting value)'));
    expect(screen.getByLabelText('Pop (starting value) minimum').value).toBe('50');
    expect(screen.getByLabelText('Pop (starting value) maximum').value).toBe('800');
  });
});
