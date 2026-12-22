import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import ModelLibrary from '../../src/ui/library/ModelLibrary.jsx';

vi.mock('../../src/db/models.js', () => ({
  getModels: vi.fn(() => Promise.resolve({ data: [] })),
  getPublicModels: vi.fn(() => Promise.resolve({ data: [] })),
  getSharedModels: vi.fn(() => Promise.resolve({ data: [] })),
  getCollaboratedModelIds: vi.fn(() => Promise.resolve({ data: [] })),
  createModel: vi.fn(() => Promise.resolve({ data: { id: 'new1' } })),
  deleteModel: vi.fn(() => Promise.resolve({})),
  duplicateModel: vi.fn(() => Promise.resolve({ data: {} })),
  updateModel: vi.fn(() => Promise.resolve({})),
  updateModelField: vi.fn(() => Promise.resolve({ data: { row_version: 2 }, error: null })),
  createScenario: vi.fn(() => Promise.resolve({ data: {} })),
}));

vi.mock('../../src/llm/prompts.js', () => ({
  buildPromptPackText: vi.fn(() => ''),
}));

import { createModel, createScenario } from '../../src/db/models.js';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

// Two auxiliaries that depend on each other → validator E4 (circular dependency).
const CYCLIC = {
  name: 'Cyclic',
  stocks: [{ id: 's1', name: 'S', units: 'u', initialEquation: '1', nonNegative: false }],
  flows: [], constants: [], tableFunctions: [], causalLinks: [],
  auxiliaries: [
    { id: 'a1', name: 'price', units: 'u', equation: 'demand * 2' },
    { id: 'a2', name: 'demand', units: 'u', equation: 'price + S' },
  ],
  experimentDefaults: { startTime: 0, stopTime: 10, dt: 0.25, integrationMethod: 'euler', outputVariables: ['s1'] },
};

async function openPasteView() {
  render(<ModelLibrary userId="u1" userEmail="a@b.c" isAdmin={false} onOpenModel={vi.fn()} onSignOut={vi.fn()} />);
  await screen.findByText('+ New Model');
  fireEvent.click(screen.getByText('+ New Model'));
  const name = await screen.findByPlaceholderText('e.g. SIR Epidemic Model');
  fireEvent.change(name, { target: { value: 'Cyclic' } });
  fireEvent.click(screen.getByText('Paste model'));
  const ta = await screen.findByPlaceholderText(/"stocks"/);
  fireEvent.change(ta, { target: { value: JSON.stringify(CYCLIC) } });
}

describe('Importing a model that fails validation', () => {
  test('shows the actual errors instead of a generic message and does not create the model', async () => {
    await openPasteView();
    fireEvent.click(screen.getByText('Create'));
    const panel = await screen.findByTestId('import-validation-report');
    expect(panel.textContent).toContain('validation error');
    expect(panel.textContent).toContain('Circular dependency among auxiliaries, flows, or table functions');
    expect(panel.textContent).toMatch(/price → demand → price|demand → price → demand/);
    expect(screen.queryByText('Validation errors — fix and try again.')).toBeNull();
    expect(createModel).not.toHaveBeenCalled();
  });

  test('Copy errors for AI puts the full report on the clipboard', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openPasteView();
    fireEvent.click(screen.getByText('Create'));
    await screen.findByTestId('import-validation-report');
    fireEvent.click(screen.getByText('Copy errors for AI'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0];
    expect(text).toContain('ERRORS');
    expect(text).toContain('Circular dependency');
    expect(text).toContain('return the COMPLETE corrected model');
    await screen.findByText('Copied ✓');
  });

  test('Import anyway creates the model despite the errors', async () => {
    await openPasteView();
    fireEvent.click(screen.getByText('Create'));
    await screen.findByTestId('import-validation-report');
    fireEvent.click(screen.getByText('Import anyway'));
    await waitFor(() => expect(createModel).toHaveBeenCalledTimes(1));
    expect(createModel.mock.calls[0][1]).toBe('Cyclic');
    expect(createModel.mock.calls[0][3].auxiliaries).toHaveLength(2);
  });
});

describe('Importing an AI-generated model', () => {
  const validAi = {
    name: 'AI draft',
    stocks: [{ id: 's1', name: 'S', units: 'u', initialEquation: '1', basis: 'stated' }],
    flows: [], constants: [], tableFunctions: [], causalLinks: [],
    auxiliaries: [{ id: 'a1', name: 'A', units: 'u', equation: 'S', basis: 'inferred' }],
    experimentDefaults: { startTime: 0, stopTime: 10, dt: 0.25, integrationMethod: 'euler', outputVariables: ['s1'] },
  };
  async function openPaste(model) {
    render(<ModelLibrary userId="u1" userEmail="a@b.c" isAdmin={false} onOpenModel={vi.fn()} onSignOut={vi.fn()} />);
    fireEvent.click(await screen.findByText('+ New Model'));
    fireEvent.change(await screen.findByPlaceholderText('e.g. SIR Epidemic Model'), { target: { value: model.name } });
    fireEvent.click(screen.getByText('Paste model'));
    fireEvent.change(await screen.findByPlaceholderText(/"stocks"/), { target: { value: JSON.stringify(model) } });
  }

  test('lifts inline basis fields automatically and strips them from the saved model', async () => {
    await openPaste(validAi);
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(createModel).toHaveBeenCalledTimes(1));
    const saved = createModel.mock.calls[0][3];
    expect(saved.stocks[0]).not.toHaveProperty('basis');
    expect(saved.auxiliaries[0]).not.toHaveProperty('basis');
    expect(saved.provenance.elements.s1).toEqual({ feature: 'external-ai', basis: 'stated', review: 'unreviewed' });
    expect(saved.provenance.elements.a1).toEqual({ feature: 'external-ai', basis: 'inferred', review: 'unreviewed' });
  });

  test('an untagged file is stamped only when the user marks it AI-generated', async () => {
    const untagged = {
      ...validAi,
      stocks: [{ id: 's1', name: 'S', units: 'u', initialEquation: '1' }],
      auxiliaries: [{ id: 'a1', name: 'A', units: 'u', equation: 'S' }],
    };
    await openPaste(untagged);
    fireEvent.click(screen.getByTestId('import-ai-generated'));
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(createModel).toHaveBeenCalledTimes(1));
    const saved = createModel.mock.calls[0][3];
    expect(saved.provenance.elements.s1).toEqual({ feature: 'external-ai', basis: 'unknown', review: 'unreviewed' });
    expect(saved.stocks[0]).not.toHaveProperty('basis');
  });

  test('an untagged file left unticked keeps no provenance', async () => {
    const plain = {
      ...validAi,
      stocks: [{ id: 's1', name: 'S', units: 'u', initialEquation: '1' }],
      auxiliaries: [{ id: 'a1', name: 'A', units: 'u', equation: 'S' }],
    };
    await openPaste(plain);
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(createModel).toHaveBeenCalledTimes(1));
    expect(createModel.mock.calls[0][3].provenance).toBeUndefined();
  });
});

describe('Importing a file that carries saved scenarios', () => {
  test('saves inferred signs and shows the import result before opening the model', async () => {
    const onOpenModel = vi.fn();
    const model = {
      name: 'Signs', stocks: [], flows: [], constants: [{ id: 'x', name: 'x', value: 2 }],
      auxiliaries: [{ id: 'y', name: 'y', equation: 'x * 2' }, { id: 'z', name: 'z', equation: 'x * (10 - x)' }],
      causalLinks: [{ id: 'l', fromId: 'x', toId: 'y', polarity: '?' }, { id: 'm', fromId: 'x', toId: 'z', polarity: '?' }],
    };
    render(<ModelLibrary userId="u1" userEmail="a@b.c" isAdmin={false} onOpenModel={onOpenModel} onSignOut={vi.fn()} />);
    fireEvent.click(await screen.findByText('+ New Model'));
    fireEvent.change(await screen.findByPlaceholderText('e.g. SIR Epidemic Model'), { target: { value: 'Signs' } });
    fireEvent.click(screen.getByText('Paste model'));
    fireEvent.change(await screen.findByPlaceholderText(/"stocks"/), { target: { value: JSON.stringify(model) } });
    fireEvent.click(screen.getByText('Create'));
    await screen.findByRole('dialog', { name: 'Import complete' });
    expect(screen.getByRole('status').textContent).toContain('Updated polarity for 1 link');
    expect(screen.getByRole('status').textContent).toContain('1 link needs review');
    fireEvent.click(screen.getByText('Review links'));
    expect(screen.getByText('x → z')).toBeTruthy();
    expect(createModel.mock.calls[0][3].causalLinks[0].polarity).toBe('+');
    expect(onOpenModel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Open model'));
    expect(onOpenModel).toHaveBeenCalledWith('new1', 'visual');
  });

  test('creates them as scenarios of the new model, not as part of model_json', async () => {
    const withScenarios = {
      name: 'Growth', stocks: [{ id: 's1', name: 'S', units: 'u', initialEquation: '1' }],
      notes: '# What to compare\n\nA faster growth rate is provisional.',
      flows: [], auxiliaries: [], constants: [{ id: 'c1', name: 'rate', units: '1/t', value: 0.1 }], tableFunctions: [], causalLinks: [],
      experimentDefaults: { startTime: 0, stopTime: 10, dt: 0.25 },
      scenarios: [{ name: 'Fast', description: 'Higher rate', overrides: { c1: 0.3 } }],
    };
    render(<ModelLibrary userId="u1" userEmail="a@b.c" isAdmin={false} onOpenModel={vi.fn()} onSignOut={vi.fn()} />);
    await screen.findByText('+ New Model');
    fireEvent.click(screen.getByText('+ New Model'));
    fireEvent.change(await screen.findByPlaceholderText('e.g. SIR Epidemic Model'), { target: { value: 'Growth' } });
    fireEvent.click(screen.getByText('Paste model'));
    fireEvent.change(await screen.findByPlaceholderText(/"stocks"/), { target: { value: JSON.stringify(withScenarios) } });
    fireEvent.click(screen.getByText('Create'));
    await waitFor(() => expect(createScenario).toHaveBeenCalledTimes(1));
    expect(createModel.mock.calls[0][3]).not.toHaveProperty('scenarios');
    expect(createModel.mock.calls[0][3].notes).toBe(withScenarios.notes);
    expect(createScenario).toHaveBeenCalledWith('new1', 'u1', 'Fast', { c1: 0.3 }, 'Higher rate');
  });
});
