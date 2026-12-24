// Proposing from the Scenarios tab (ScenarioPanel + the proposal writes in
// src/db/proposals.js). Database modules are mocked; the access rules are
// checked in supabase/tests/model_comments_rls/run_proposals.py.
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ scenarios: [] }));
vi.mock('../../src/db/models.js', async () => {
  const actual = await vi.importActual('../../src/db/models.js');
  return {
    ...actual,
    getScenarios: vi.fn(async () => ({ data: api.scenarios })),
    createScenario: vi.fn(async () => ({ data: {}, error: null })),
    updateScenario: vi.fn(async () => ({ data: {}, error: null })),
    deleteScenario: vi.fn(async () => ({ error: null })),
    createRun: vi.fn(async () => ({ data: {}, error: null })),
  };
});
vi.mock('../../src/db/proposals.js', () => ({
  createProposal: vi.fn(async () => ({ data: { id: 'p1' }, error: null })),
  withdrawProposal: vi.fn(async () => ({ data: {}, error: null })),
}));
vi.mock('../../src/db/comments.js', async () => {
  const actual = await vi.importActual('../../src/db/comments.js');
  return { ...actual, getComments: vi.fn(async () => ({ data: [], error: null })) };
});
vi.mock('../../src/ui/execute/useBatchSimulation.js', () => ({
  useBatchSimulation: () => ({ run: vi.fn(), status: 'idle', results: null, progress: 0, error: null }),
}));

import ScenarioPanel from '../../src/ui/execute/ScenarioPanel.jsx';
import { CommentsProvider } from '../../src/ui/shared/CommentsContext.jsx';
import { createProposal, withdrawProposal } from '../../src/db/proposals.js';
import { createScenario } from '../../src/db/models.js';

const model = {
  stocks: [], flows: [], auxiliaries: [],
  constants: [{ id: 'c1', name: 'Collateral', value: 0.15 }],
  experimentDefaults: { stopTime: 10, dt: 1 },
};

function renderPanel({ role, viewOnly = role === 'viewer', rowVersion = 4, extra = {} } = {}) {
  return render(
    <CommentsProvider modelId="m1" userId="me" role={role} rowVersion={rowVersion} model={model}>
      <ScenarioPanel model={model} modelId="m1" userId="me" viewOnly={viewOnly} {...extra} />
    </CommentsProvider>,
  );
}

const proposal = o => ({
  id: 'p1', model_id: 'm1', user_id: 'other', name: 'Higher collateral', overrides: { c1: 0.2 }, description: 'ICE asks 20%',
  proposed_by: 'other', proposed_by_email: 'dana@x.test', proposal_status: 'open', base_row_version: 4, decision_note: null,
  created_at: '2026-10-30T10:00:00Z', ...o,
});

beforeEach(() => { api.scenarios = []; vi.clearAllMocks(); });
afterEach(cleanup);

async function fillAndSubmit({ reason }) {
  fireEvent.change(screen.getByPlaceholderText('e.g. Aggressive expansion'), { target: { value: 'Higher collateral' } });
  fireEvent.click(screen.getByRole('checkbox', { name: '' }) );
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '0.2' } });
  if (reason !== undefined) fireEvent.change(screen.getByLabelText('Reason for the proposal'), { target: { value: reason } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit proposal' }));
}

describe('proposing a change', () => {
  test('a viewer is offered Propose a change, and New Scenario stays disabled', async () => {
    renderPanel({ role: 'viewer' });
    expect(await screen.findByRole('button', { name: 'Propose a change' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ New Scenario' }).disabled).toBe(true);
  });

  test('the owner is not offered it: they just change the model', async () => {
    renderPanel({ role: 'owner' });
    await screen.findByRole('button', { name: '+ New Scenario' });
    expect(screen.queryByRole('button', { name: 'Propose a change' })).toBeNull();
  });

  test('refuses a proposal with no reason, then sends one with the model version', async () => {
    renderPanel({ role: 'viewer' });
    fireEvent.click(await screen.findByRole('button', { name: 'Propose a change' }));
    await fillAndSubmit({ reason: '   ' });
    expect(await screen.findByText('Say why you are proposing this change.')).toBeTruthy();
    expect(createProposal).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Reason for the proposal'), { target: { value: 'ICE asks 20% in stress' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit proposal' }));
    await waitFor(() => expect(createProposal).toHaveBeenCalled());
    expect(createProposal).toHaveBeenCalledWith('m1', 'me', { name: 'Higher collateral', overrides: { c1: 0.2 }, reason: 'ICE asks 20% in stress', baseRowVersion: 4 });
    expect(createScenario).not.toHaveBeenCalled();
  });

  test('a failed send keeps the form and says why', async () => {
    createProposal.mockResolvedValueOnce({ data: null, error: new Error('permission denied') });
    renderPanel({ role: 'editor' });
    fireEvent.click(await screen.findByRole('button', { name: 'Propose a change' }));
    await fillAndSubmit({ reason: 'because' });
    expect(await screen.findByText('permission denied')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Submit proposal' })).toBeTruthy();
  });

  test('a failed scenario save keeps the form and says why', async () => {
    createScenario.mockResolvedValueOnce({ data: null, error: new Error('row-level security') });
    renderPanel({ role: 'owner' });
    fireEvent.click(await screen.findByRole('button', { name: '+ New Scenario' }));
    fireEvent.change(screen.getByPlaceholderText('e.g. Aggressive expansion'), { target: { value: 'Higher collateral' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '' }));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '0.2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Scenario' }));
    expect(await screen.findByText('row-level security')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save Scenario' })).toBeTruthy();
  });

  test('values handed over from the sliders open the form as a proposal', async () => {
    renderPanel({ role: 'viewer', extra: { initialScenario: { kind: 'scenario', proposal: true, name: '', overridesById: { c1: 0.2 }, description: '' } } });
    expect(await screen.findByLabelText('Reason for the proposal')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Submit proposal' })).toBeTruthy();
  });
});

describe('proposals in the list', () => {
  test('shows status, proposer and size; hides edit and delete on someone else\'s', async () => {
    api.scenarios = [proposal({})];
    renderPanel({ role: 'owner' });
    const line = await screen.findByTestId('proposal-line');
    expect(line.textContent).toContain('Open');
    expect(line.textContent).toContain('proposal by dana');
    expect(line.textContent).toContain('1 change');
    expect(screen.queryByRole('button', { name: 'Edit Higher collateral' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  test('flags a proposal written against an earlier version of the model', async () => {
    api.scenarios = [proposal({ base_row_version: 2 })];
    renderPanel({ role: 'owner', rowVersion: 5 });
    expect((await screen.findByTestId('proposal-line')).textContent).toContain('earlier version');
  });

  test('the author can withdraw their own open proposal', async () => {
    api.scenarios = [proposal({ user_id: 'me', proposed_by: 'me' })];
    renderPanel({ role: 'viewer' });
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(withdrawProposal).toHaveBeenCalledWith('p1'));
  });

  test('a decided proposal shows the owner\'s note and cannot be withdrawn or deleted by its author', async () => {
    api.scenarios = [proposal({ user_id: 'me', proposed_by: 'me', proposal_status: 'declined', decision_note: 'not now' })];
    renderPanel({ role: 'viewer' });
    expect((await screen.findByTestId('proposal-line')).textContent).toContain("Owner's note: not now");
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  test('only the owner is offered a review, and only of an open proposal', async () => {
    api.scenarios = [proposal({}), proposal({ id: 'p2', name: 'Old', proposal_status: 'declined' })];
    renderPanel({ role: 'owner', extra: { onAdoptProposal: vi.fn() } });
    await screen.findByText('Higher collateral');
    expect(screen.getAllByRole('button', { name: 'Review' })).toHaveLength(1);
    cleanup();
    renderPanel({ role: 'viewer', extra: { onAdoptProposal: vi.fn() } });
    await screen.findByText('Higher collateral');
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  });

  test('ordinary scenarios look and behave as before', async () => {
    api.scenarios = [{ id: 's1', model_id: 'm1', user_id: 'me', name: 'High', overrides: { c1: 0.3 }, description: '' }];
    renderPanel({ role: 'owner' });
    await screen.findByText('High');
    expect(screen.queryByTestId('proposal-line')).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });
});
