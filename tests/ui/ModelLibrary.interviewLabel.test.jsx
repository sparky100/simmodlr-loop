// @vitest-environment jsdom
import React from 'react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const model = id => ({ id, name: `Model ${id}`, description: '', tags: [], updated_at: '2026-12-23T10:00:00Z', model_json: {} });
vi.mock('../../src/db/models.js', () => ({
  getModels: vi.fn(() => Promise.resolve({ data: [model('a'), model('b')] })),
  getPublicModels: vi.fn(() => Promise.resolve({ data: [] })),
  getSharedModels: vi.fn(() => Promise.resolve({ data: [] })),
  getCollaboratedModelIds: vi.fn(() => Promise.resolve({ data: [] })),
  getUnformalisedInterviewSessions: vi.fn(() => Promise.resolve({ data: [
    { id: 's1', model_id: 'a', extracted_state: { causalLinks: [{ id: 'l1' }], purpose: 'x' } },
    { id: 's2', model_id: 'b', extracted_state: {} },
  ] })),
  createModel: vi.fn(), deleteModel: vi.fn(), duplicateModel: vi.fn(), updateModelField: vi.fn(), createScenario: vi.fn(),
}));

const { default: ModelLibrary } = await import('../../src/ui/library/ModelLibrary.jsx');
afterEach(cleanup);

describe('ModelLibrary — Interview unfinished label', () => {
  test('only models with a real unformalised draft carry the label', async () => {
    render(<ModelLibrary userId="me" userEmail="me@x.com" onOpenModel={() => {}} onSignOut={() => {}} />);
    await screen.findByText('Model a');
    expect(screen.getAllByTestId('interview-unfinished')).toHaveLength(1);
  });
});
