// Phase 6 Batch 3: exercise the real Describe React UI acceptance boundary.
// Mock the external model-builder, NOT the proposal / validation / UI handlers.
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { prepareEffectiveProposal } from '../../src/ui/ai-designer/describeHelpers.js';

vi.mock('../../src/llm/apiClient.js', () => ({ callLLM: vi.fn(), callModelBuilder: vi.fn() }));
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', () => ({ default: ({ readOnly }) => <div data-testid="diagram-stub">{readOnly ? 'readonly' : 'editable'}</div> }));

import AIDesigner from '../../src/ui/ai-designer/AIDesigner.jsx';
import { callLLM, callModelBuilder } from '../../src/llm/apiClient.js';

const source = () => ({
  id: 'phase6-batch3', name: 'Population', description: 'Interview hypothesis',
  stocks: [{ id: 's1', name: 'pop', units: 'people', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'births', units: 'people/year', equation: 'pop * rate', sourceStockId: null, destStockId: 's1' }],
  auxiliaries: [], constants: [{ id: 'c1', name: 'rate', value: 0.1, units: '1/year' }],
  tableFunctions: [], subscriptRanges: [], subModels: [],
  causalLinks: [{ id: 'elicited', fromId: 's1', toId: 'f1', polarity: '-' }],
  evidence: [{ id: 'ev1', description: 'Observed counts' }],
  assumptions: [{ id: 'as1', text: 'Constant rate is provisional' }],
  backingLinks: [{ id: 'bk1', recordType: 'assumption', recordId: 'as1', targetType: 'causal_link', targetId: 'elicited' }],
  referenceModes: [{ id: 'rm1', variableId: 's1', description: 'Growth' }],
  openQuestions: [{ id: 'oq1', text: 'Any departures?' }],
  outputGroups: [{ id: 'og1', name: 'Outcomes', variableIds: ['s1'] }],
  tests: [], loopNames: [],
  experimentDefaults: { startTime: 0, stopTime: 5, dt: 0.25, timeUnit: 'year', integrationMethod: 'euler', outputVariables: ['s1'] },
});
const response = (original, equation = 'pop * rate * 2', guesses = []) => ({
  ...structuredClone(original),
  flows: [{ ...original.flows[0], equation }],
  causalLinks: [{ id: 'wrong-sign', fromId: 's1', toId: 'f1', polarity: '+' }],
  evidence: [], assumptions: [], backingLinks: [], referenceModes: [], openQuestions: [], outputGroups: [],
  parameterGuesses: guesses,
});
// backfillCausalLinks allocates fresh IDs from Date.now() and a module counter.
// Calling prepareEffectiveProposal independently in an assertion necessarily
// produces different IDs. Compare the substantive reviewed model while only
// canonicalising *generated* IDs; stable Interview/source IDs stay exact.
const comparableModel = value => {
  const { provenance: _provenance, ...rest } = value;
  return {
    ...rest,
    causalLinks: (value.causalLinks || []).map(link => ({
      ...link,
      id: /^cl_\d+_\d+$/.test(link.id) ? '<generated causal link>' : link.id,
    })),
  };
};

const handoff = { id: 1, display: 'Fill in equations', prompt: 'Complete this Interview model' };
const mount = (model, onChange) => render(<AIDesigner model={model} onChange={onChange} pendingPrompt={handoff} />);
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });
afterEach(cleanup);

describe('Phase 6 Batch 3: mocked-provider UI workflow', () => {
  test('Interview handoff shows a genuine diff and readonly diagram, then Accept applies the reviewed snapshot', async () => {
    const model = source();
    const proposed = response(model);
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(proposed));
    const onChange = vi.fn();
    mount(model, onChange);
    expect((await screen.findByTestId('diff-summary')).textContent).toMatch(/changed/);
    expect(screen.getByText('~ births')).toBeTruthy();
    expect(screen.getByTestId('test-run').textContent).toMatch(/no problems/i);
    fireEvent.click(screen.getByRole('tab', { name: 'Diagram' }));
    expect(screen.getByTestId('diagram-stub').textContent).toBe('readonly');
    fireEvent.click(screen.getByRole('tab', { name: 'Changes' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    const expected = prepareEffectiveProposal(proposed, model, { preserveInterviewLinks: true });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(comparableModel(onChange.mock.calls[0][0])).toEqual(comparableModel(expected));
    expect(onChange.mock.calls[0][0].provenance.elements.f1).toEqual({ feature: 'describe', basis: 'inferred', review: 'accepted' });
    expect(onChange.mock.calls[0][0].causalLinks.some(edge => edge.id === 'elicited' && edge.polarity === '-')).toBe(true);
    expect(onChange.mock.calls[0][0].backingLinks).toEqual(model.backingLinks);
    expect(screen.queryByTestId('diff-summary')).toBeNull();
  });

  test('Reject never calls onChange and clears the pending model', async () => {
    const model = source();
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(response(model)));
    const onChange = vi.fn();
    mount(model, onChange);
    await screen.findByTestId('diff-summary');
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('diff-summary')).toBeNull();
    expect(screen.getByText(/Model rejected/)).toBeTruthy();
  });

  test('a stale proposal cannot replace a model changed during generation', async () => {
    const model = source();
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(response(model)));
    const onChange = vi.fn();
    const ui = mount(model, onChange);
    await screen.findByTestId('diff-summary');
    const externallyChanged = { ...structuredClone(model), description: 'Edited in another view' };
    ui.rerender(<AIDesigner model={externallyChanged} onChange={onChange} pendingPrompt={handoff} />);
    expect(screen.getByRole('alert').textContent).toMatch(/model changed/i);
    expect(screen.getByRole('button', { name: 'Accept' }).disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('assumption guesses are only persisted when user opts in', async () => {
    const model = source();
    const proposed = response(model, 'pop * rate * 2', ['Rate doubled speculatively']);
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(proposed));
    const onChange = vi.fn();
    mount(model, onChange);
    await screen.findByTestId('diff-summary');
    fireEvent.click(screen.getByLabelText('Save these as model assumptions when I accept'));
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    const expected = prepareEffectiveProposal(proposed, model, { preserveInterviewLinks: true });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(comparableModel(onChange.mock.calls[0][0])).toEqual(comparableModel(expected));
    expect(onChange.mock.calls[0][0].assumptions).toEqual(model.assumptions);
  });

  test('invalid AI output is shown as an error and requires explicit Accept anyway', async () => {
    const model = source();
    const broken = response(model, 'pop * unavailable_parameter');
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(broken)).mockResolvedValueOnce(JSON.stringify(broken));
    const onChange = vi.fn();
    mount(model, onChange);
    expect((await screen.findByTestId('candidate-errors')).textContent).toMatch(/unavailable_parameter/);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Accept anyway' })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('candidate-errors')).toBeNull();
  });

  test('malformed response and malformed retry never produce an acceptance preview', async () => {
    const model = source();
    callModelBuilder.mockResolvedValueOnce('{not valid JSON').mockResolvedValueOnce('{still broken');
    const onChange = vi.fn();
    mount(model, onChange);
    await waitFor(() => expect(callModelBuilder).toHaveBeenCalledTimes(2));
    await screen.findByText(/couldn’t generate a complete model/i);
    expect(screen.queryByTestId('diff-summary')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(callLLM).not.toHaveBeenCalled();
  });
});
