import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ModelLibrary from '../../src/ui/library/ModelLibrary.jsx';

const model = { id: 'm1', user_id: 'u1', name: 'Test model', description: '', tags: [], is_public: false, is_locked: false, updated_at: '2026-12-23T18:00:00Z', model_json: {} };
vi.mock('../../src/db/models.js', () => ({
  getModels: vi.fn(() => Promise.resolve({ data: [model] })),
  getPublicModels: vi.fn(() => Promise.resolve({ data: [] })),
  getSharedModels: vi.fn(() => Promise.resolve({ data: [] })),
  getCollaboratedModelIds: vi.fn(() => Promise.resolve({ data: [] })),
  createModel: vi.fn(), deleteModel: vi.fn(), duplicateModel: vi.fn(), updateModel: vi.fn(),
  updateModelField: vi.fn(() => Promise.resolve({ data: { row_version: 2 }, error: null })),
}));
vi.mock('../../src/llm/prompts.js', () => ({ buildPromptPackText: vi.fn(() => '') }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('library card tap area', () => {
  test('tapping the empty tags strip opens the model; + tag does not', async () => {
    const onOpenModel = vi.fn();
    render(<ModelLibrary userId="u1" userEmail="a@b.c" isAdmin={false} onOpenModel={onOpenModel} onSignOut={vi.fn()} />);
    const plusTag = await screen.findByRole('button', { name: '+ tag' });
    fireEvent.click(plusTag.parentElement);
    expect(onOpenModel).toHaveBeenCalledWith('m1');
    onOpenModel.mockClear();
    fireEvent.click(plusTag);
    expect(onOpenModel).not.toHaveBeenCalled();
  });
});
