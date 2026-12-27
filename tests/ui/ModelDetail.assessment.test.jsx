import React from 'react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const { calls, baseline, loaded } = vi.hoisted(() => ({
  calls: vi.fn(),
  baseline: { timeAxis: [0, 1, 2], timeSeries: { s: [10, 9, 8], f: [1, 1, 1] }, warnings: [] },
  loaded: { model: null },
}));
vi.mock('../../src/ui/execute/useSimulation.js', () => ({
  useSimulation: () => {
    const [result, setResult] = React.useState(null);
    return { status: result ? 'complete' : 'idle', result, error: null, cancel() {}, run: (...args) => { calls(...args); setResult(baseline); } };
  },
}));
vi.mock('../../src/ui/editors/FormsEditor.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/editors/TableTab.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', () => ({ default: ({ focusHealth }) => <div>Health destination {focusHealth}</div> }));
vi.mock('../../src/ui/ai-designer/AIDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/interview-designer/InterviewDesigner.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/execute/ResultsShell.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/VersionHistoryPanel.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/shared/TopBarActions.jsx', () => ({ default: () => null }));
vi.mock('../../src/ui/execute/ExecutePanel.jsx', () => ({ default: ({ onResult }) => <button onClick={() => onResult(baseline)}>Finish main run</button> }));
vi.mock('../../src/db/models.js', () => ({
  getModel: vi.fn(() => Promise.resolve({ data: { id: 'm1', user_id: 'u1', name: 'Stock model', description: '', is_locked: false, row_version: 1, model_json: loaded.model } })),
  updateModel: vi.fn(() => Promise.resolve({ data: { row_version: 2 } })),
  updateModelField: vi.fn(() => Promise.resolve({})),
  createModelVersion: vi.fn(() => Promise.resolve({})),
  getCollaborators: vi.fn(() => Promise.resolve({ data: [] })),
}));
import ModelDetail from '../../src/ui/ModelDetail.jsx';

afterEach(() => { cleanup(); calls.mockClear(); });
function model() {
  return {
    stocks: [{ id: 's', name: 'stock', initialEquation: '10', units: 'units', description: 'Stored units.' }],
    flows: [{ id: 'f', name: 'outflow', equation: 'stock * loss', units: 'units/year', sourceStockId: 's', description: 'Units leaving.' }],
    auxiliaries: [], constants: [{ id: 'c', name: 'loss', value: 0.1, units: '1/year', description: 'Loss fraction.' }],
    tableFunctions: [], goals: [], causalLinks: [], evidence: [{ id: 'source', title: 'Source' }], backingLinks: [], assumptions: [],
    experimentDefaults: { startTime: 0, stopTime: 2, dt: 1, timeUnit: 'years', outputVariables: ['s'] },
  };
}
async function open(m = model()) {
  loaded.model = m;
  render(<ModelDetail modelId="m1" userId="u1" onBackToLibrary={() => {}} onSignOut={() => {}} />);
  await screen.findByText(/Four checks on this model/);
}

describe('Overview → Assess wiring', () => {
  test('opens Assess directly, with no implicit simulation or assessment', async () => {
    await open();
    expect(calls).not.toHaveBeenCalled();
    expect(screen.queryByText(/before this model can run/)).toBeNull();
    expect(screen.queryByRole('button', { name: /model cannot run/ })).toBeNull();
    expect(screen.getByText(/Four checks on this model/)).toBeTruthy();
    expect(screen.queryByText('Finish main run')).toBeNull();
    expect(calls).not.toHaveBeenCalled();
  });

  test('keeps the existing Step Check across tab changes and invalidates it after editing', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Run' }));
    fireEvent.click(await screen.findByText('Finish main run', {}, { timeout: 10000 }));
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    fireEvent.click(screen.getByTestId('assess-check-step'));
    await waitFor(() => expect(screen.getByTestId('assess-check-step').textContent).toMatch(/Check again/));
    expect(calls).toHaveBeenCalledTimes(1);
    expect(calls.mock.calls[0][1].dt).toBe(0.5);
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(screen.getByTestId('assess-check-step').textContent).toMatch(/Check again/);
    expect(screen.getByTestId('assess-state-robust').textContent).toBe('holds up');
    expect(calls).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Edited model' } });
    expect(screen.getByTestId('assess-check-step').textContent).toMatch(/Check the step size/);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  test('retains actionable blockers and links to Model Health', async () => {
    const broken = model();
    broken.flows[0].equation = 'missing_variable';
    await open(broken);
    fireEvent.click(screen.getByRole('button', { name: /model cannot run — review in Model panel/ }));
    expect(await screen.findByText('Health destination 1', {}, { timeout: 10000 })).toBeTruthy();
    expect(calls).not.toHaveBeenCalled();
  });
});
