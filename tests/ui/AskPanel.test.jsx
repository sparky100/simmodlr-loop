import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import AskPanel from '../../src/ui/ask-designer/AskPanel.jsx';

const callLLM = vi.fn(() => Promise.resolve('It is worked out from Capacity.'));
vi.mock('../../src/llm/apiClient.js', () => ({
  streamNarrative: async (request, callbacks) => {
    try { callbacks.onToken(await callLLM(request.messages[0].content)); callbacks.onComplete(); }
    catch (error) { callbacks.onError(error); }
  },
  isAiConfigured: () => true,
}));

beforeAll(() => {
  localStorage.clear();
});
afterEach(() => { cleanup(); callLLM.mockClear(); localStorage.clear(); });

const model = {
  name: 'Energy pathways',
  description: 'A decarbonisation pathway model.',
  stocks: [
    { id: 's_cap', name: 'Capacity', units: 'GW', initialEquation: '10', subModelId: 'sm_supply' },
    { id: 's_dem', name: 'Demand', units: 'GW', initialEquation: '8' },
  ],
  flows: [
    { id: 'f_build', name: 'Build rate', units: 'GW/yr', equation: '"Base rate"', sourceStockId: 's_cap', destStockId: 's_dem' },
  ],
  auxiliaries: [
    { id: 'a_util', name: 'Utilisation', units: '1', equation: 'Capacity / 10' },
  ],
  constants: [
    { id: 'c_base', name: 'Base rate', units: 'GW/yr', value: 2 },
  ],
  subModels: [{ id: 'sm_supply', name: 'Supply' }],
  causalLinks: [],
  goals: [],
  evidence: [],
  assumptions: [],
  backingLinks: [],
  experimentDefaults: { stopTime: 100, dt: 0.25, integrationMethod: 'rk4' },
};

describe('AskPanel', () => {
  test('offers questions built from the model itself', () => {
    render(<AskPanel model={model} modelId="m1" />);
    // The suggestions name real elements, so a first-time user has
    // something to click.
    expect(screen.getByText('How does the Supply sub-model work?')).toBeTruthy();
    expect(screen.getByText('How is Utilisation calculated?')).toBeTruthy();
    expect(screen.getByText('What feeds Capacity?')).toBeTruthy();
  });

  test('asking a question shows the answer', async () => {
    render(<AskPanel model={model} modelId="m1" />);
    fireEvent.change(screen.getByLabelText('Ask a question about this model'), { target: { value: 'How is Utilisation calculated?' } });
    fireEvent.click(screen.getByText('Ask'));
    await waitFor(() => expect(callLLM).toHaveBeenCalled());
    expect(await screen.findByText('It is worked out from Capacity.')).toBeTruthy();
  });

  // The point of the whole surface: the AI is handed FACTS, not the model
  // to interpret. The prompt must carry the engine's own findings.
  test('the prompt carries the engine\'s findings, not the raw model', async () => {
    render(<AskPanel model={model} modelId="m1" />);
    fireEvent.change(screen.getByLabelText('Ask a question about this model'), { target: { value: 'How is Utilisation calculated?' } });
    fireEvent.click(screen.getByText('Ask'));
    await waitFor(() => expect(callLLM).toHaveBeenCalled());
    const prompt = callLLM.mock.calls[0][0];
    expect(prompt).toContain('The question is about: Utilisation');
    expect(prompt).toContain('How it is calculated:');
    expect(prompt).toContain('Capacity');
    expect(prompt).toContain('Question: How is Utilisation calculated?');
  });

  test('says which element the answer is about', async () => {
    render(<AskPanel model={model} modelId="m1" />);
    fireEvent.change(screen.getByLabelText('Ask a question about this model'), { target: { value: 'How is Utilisation calculated?' } });
    fireEvent.click(screen.getByText('Ask'));
    expect(await screen.findByText('Asking about Utilisation')).toBeTruthy();
  });

  test('hands the last run to the model context and says it used it', async () => {
    const run = { result: { timeAxis: [0, 1, 2], timeSeries: { s_cap: [10, 11, 12], s_dem: [8, 9, 10] } }, model, current: true };
    render(<AskPanel model={model} modelId="m1" run={run} />);
    fireEvent.change(screen.getByLabelText('Ask a question about this model'), { target: { value: 'How does the Supply sub-model work?' } });
    fireEvent.click(screen.getByText('Ask'));
    await waitFor(() => expect(callLLM).toHaveBeenCalled());
    const prompt = callLLM.mock.calls[0][0];
    expect(prompt).toContain('What the last run did to its members');
    expect(prompt).toContain('Capacity (GW): starts 10');
    expect(await screen.findByText(/Asking about Supply · using the last run/)).toBeTruthy();
  });

  test('a question naming nothing is answered about the model as a whole', async () => {
    render(<AskPanel model={model} modelId="m1" />);
    fireEvent.change(screen.getByLabelText('Ask a question about this model'), { target: { value: 'What is this model trying to do?' } });
    fireEvent.click(screen.getByText('Ask'));
    await waitFor(() => expect(callLLM).toHaveBeenCalled());
    const prompt = callLLM.mock.calls[0][0];
    expect(prompt).not.toContain('The question is about:');
    expect(prompt).toContain('Model: Energy pathways');
  });

  test('a suggested question can be clicked straight into the answer', async () => {
    render(<AskPanel model={model} modelId="m1" />);
    fireEvent.click(screen.getByText('How is Utilisation calculated?'));
    await waitFor(() => expect(callLLM).toHaveBeenCalled());
    expect(callLLM.mock.calls[0][0]).toContain('The question is about: Utilisation');
  });

  test('a failed call is reported, and the app does not pretend it worked', async () => {
    callLLM.mockRejectedValueOnce(new Error('proxy unavailable'));
    render(<AskPanel model={model} modelId="m1" />);
    fireEvent.change(screen.getByLabelText('Ask a question about this model'), { target: { value: 'How is Utilisation calculated?' } });
    fireEvent.click(screen.getByText('Ask'));
    expect(await screen.findByText('proxy unavailable')).toBeTruthy();
    expect(screen.getByText('Retry')).toBeTruthy();
    expect(screen.getByLabelText('Ask a question about this model').value).toBe('How is Utilisation calculated?');
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  test('the conversation persists for this model', async () => {
    const { unmount } = render(<AskPanel model={model} modelId="m1" />);
    fireEvent.change(screen.getByLabelText('Ask a question about this model'), { target: { value: 'How is Utilisation calculated?' } });
    fireEvent.click(screen.getByText('Ask'));
    await screen.findByText('It is worked out from Capacity.');
    unmount();

    render(<AskPanel model={model} modelId="m1" />);
    expect(await screen.findByText('It is worked out from Capacity.')).toBeTruthy();
  });

  test('a question handed over from the Explain panel is prefilled and consumed', async () => {
    const onConsumePending = vi.fn();
    render(
      <AskPanel
        model={model}
        modelId="m1"
        pendingQuestion={{ question: 'How is Capacity calculated?', elementName: 'Capacity' }}
        onConsumePending={onConsumePending}
      />,
    );
    expect(screen.getByLabelText('Ask a question about this model').value).toBe('How is Capacity calculated?');
    expect(screen.getByText('Asking about Capacity')).toBeTruthy();
    expect(onConsumePending).toHaveBeenCalled();
  });

  test('the conversation can be cleared', async () => {
    render(<AskPanel model={model} modelId="m1" />);
    fireEvent.change(screen.getByLabelText('Ask a question about this model'), { target: { value: 'How is Utilisation calculated?' } });
    fireEvent.click(screen.getByText('Ask'));
    await screen.findByText('It is worked out from Capacity.');
    fireEvent.click(screen.getByText('Clear this conversation'));
    expect(screen.queryByText('It is worked out from Capacity.')).toBeNull();
  });
});

test('acknowledges immediately and cancellation restores the question', async () => {
  callLLM.mockImplementationOnce(() => new Promise(() => {}));
  render(<AskPanel model={model} modelId="m1" />);
  fireEvent.click(screen.getByText('How is Utilisation calculated?'));
  expect(screen.getByRole('status').textContent).toContain('Preparing');
  await waitFor(() => expect(callLLM).toHaveBeenCalled());
  fireEvent.click(screen.getByText('Cancel'));
  expect(screen.queryByText('Cancel')).toBeNull();
  expect(screen.getByLabelText('Ask a question about this model').value).toBe('How is Utilisation calculated?');
  expect(localStorage.getItem('sd.askChat.m1')).toBe('[]');
});
