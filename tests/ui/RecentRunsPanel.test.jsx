import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import RecentRunsPanel from '../../src/ui/library/RecentRunsPanel.jsx';

vi.mock('../../src/db/models.js', () => ({
  searchRuns: vi.fn(() => Promise.resolve({ data: [] })),
}));
import { searchRuns } from '../../src/db/models.js';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function makeRun(overrides) {
  return {
    id: 'run1',
    model_id: 'm1',
    run_label: 'High-growth case',
    run_at: new Date().toISOString(),
    engine_version: '0.6.0',
    base_seed: 42,
    experiment_config: { integrationMethod: 'rk4', dt: 0.25 },
    notes: '',
    archived: false,
    ...overrides,
  };
}

describe('RecentRunsPanel', () => {
  test('lists runs with the model they belong to', async () => {
    searchRuns.mockResolvedValue({ data: [makeRun()] });
    render(<RecentRunsPanel modelNames={{ m1: 'Energy pathways' }} onOpenModel={vi.fn()} />);
    expect(await screen.findByText('High-growth case')).toBeTruthy();
    expect(screen.getByText(/Energy pathways/)).toBeTruthy();
  });

  test('a run whose model is not in the loaded lists still shows, with a fallback name', async () => {
    searchRuns.mockResolvedValue({ data: [makeRun()] });
    render(<RecentRunsPanel modelNames={{}} onOpenModel={vi.fn()} />);
    expect(await screen.findByText('High-growth case')).toBeTruthy();
    expect(screen.getByText(/Another model/)).toBeTruthy();
  });

  test('a run\'s note is shown', async () => {
    searchRuns.mockResolvedValue({ data: [makeRun({ notes: 'board pack scenario' })] });
    render(<RecentRunsPanel modelNames={{ m1: 'Energy pathways' }} onOpenModel={vi.fn()} />);
    expect(await screen.findByText('board pack scenario')).toBeTruthy();
  });

  test('clicking a run opens its model on the run history', async () => {
    searchRuns.mockResolvedValue({ data: [makeRun()] });
    const onOpenModel = vi.fn();
    render(<RecentRunsPanel modelNames={{ m1: 'Energy pathways' }} onOpenModel={onOpenModel} />);
    fireEvent.click(await screen.findByText('High-growth case'));
    expect(onOpenModel).toHaveBeenCalledWith('m1', null, 'history');
  });

  test('typing re-runs the search with the new text', async () => {
    searchRuns.mockResolvedValue({ data: [] });
    render(<RecentRunsPanel modelNames={{}} onOpenModel={vi.fn()} />);
    await screen.findByText(/No runs yet/);
    fireEvent.change(screen.getByLabelText('Search runs'), { target: { value: 'board pack' } });
    await waitFor(() => expect(searchRuns).toHaveBeenCalledWith({ query: 'board pack', limit: 50 }));
  });

  test('an empty result set says so', async () => {
    searchRuns.mockResolvedValue({ data: [] });
    render(<RecentRunsPanel modelNames={{}} onOpenModel={vi.fn()} />);
    expect(await screen.findByText(/No runs yet/)).toBeTruthy();
  });

  test('a failed search reports the error rather than showing an empty list', async () => {
    searchRuns.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    render(<RecentRunsPanel modelNames={{}} onOpenModel={vi.fn()} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('permission denied')).toBeTruthy();
  });
});
