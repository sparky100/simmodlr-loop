import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import ModelLibrary from '../../src/ui/library/ModelLibrary.jsx';

vi.mock('../../src/db/models.js', () => ({
  getModels: vi.fn(() => Promise.resolve({ data: [] })),
  getPublicModels: vi.fn(() => Promise.resolve({ data: [] })),
  getSharedModels: vi.fn(() => Promise.resolve({ data: [] })),
  getCollaboratedModelIds: vi.fn(() => Promise.resolve({ data: [] })),
  getUnformalisedInterviewSessions: vi.fn(() => Promise.resolve({ data: [] })),
  createModel: vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null })),
  createInterviewSession: vi.fn(() => Promise.resolve({ data: { id: 's1' }, error: null })),
  updateInterviewSession: vi.fn(() => Promise.resolve({ data: { id: 's1' }, error: null })),
  deleteModel: vi.fn(), duplicateModel: vi.fn(), updateModel: vi.fn(),
  updateModelField: vi.fn(() => Promise.resolve({ data: { row_version: 2 }, error: null })),
  createScenario: vi.fn(() => Promise.resolve({ data: {} })),
}));
vi.mock('../../src/llm/prompts.js', () => ({ buildPromptPackText: vi.fn(() => '') }));

import { createModel, createInterviewSession, updateInterviewSession } from '../../src/db/models.js';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const MAP = {
  format: 'lens-causal-map', version: 1, name: 'Staff workload', description: 'Why is the backlog growing?',
  variables: [{ id: 'a', name: 'Backlog' }, { id: 'b', name: 'Overtime' }],
  causalLinks: [{ id: '1', fromId: 'a', toId: 'b', polarity: '+' }, { id: '2', fromId: 'b', toId: 'a', polarity: '-' }],
};

async function upload(obj, onOpenModel = vi.fn()) {
  const { container } = render(<ModelLibrary userId="u1" userEmail="a@b.c" isAdmin={false} onOpenModel={onOpenModel} onSignOut={vi.fn()} />);
  await screen.findByText('+ New Model');
  fireEvent.click(screen.getByText('+ New Model'));
  fireEvent.change(await screen.findByPlaceholderText('e.g. SIR Epidemic Model'), { target: { value: 'My map' } });
  const input = container.ownerDocument.querySelector('input[type="file"][accept=".json"]');
  fireEvent.change(input, { target: { files: [new File([JSON.stringify(obj)], 'map.json', { type: 'application/json' })] } });
  return onOpenModel;
}

describe('Importing a causal map from Lens', () => {
  test('creates a model with an Interview draft and opens the Interview', async () => {
    const onOpenModel = await upload(MAP);
    await waitFor(() => expect(onOpenModel).toHaveBeenCalledWith('m1', 'interview'));
    expect(createModel).toHaveBeenCalledWith('u1', 'My map', 'Why is the backlog growing?');
    expect(createInterviewSession).toHaveBeenCalledWith('m1', 'u1', 'causal_mapping');
    const [id, updates] = updateInterviewSession.mock.calls[0];
    expect(id).toBe('s1');
    expect(updates.extracted_state.variables.map(v => v.name)).toEqual(['Backlog', 'Overtime']);
    expect(updates.extracted_state.causalLinks[1].polarity).toBe('-');
  });

  test('says so and creates nothing when the file has no variables', async () => {
    const onOpenModel = await upload({ ...MAP, variables: [] });
    expect(await screen.findByText(/no variables/i)).toBeTruthy();
    expect(createModel).not.toHaveBeenCalled();
    expect(onOpenModel).not.toHaveBeenCalled();
  });
});
