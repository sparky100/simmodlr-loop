import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

vi.mock('../../src/llm/apiClient.js', () => ({ callLLMMessages: vi.fn() }));
vi.mock('../../src/db/models.js', () => ({
  getInterviewSessions: vi.fn().mockResolvedValue({ data: [] }),
  getInterviewSession: vi.fn(),
  createInterviewSession: vi.fn().mockResolvedValue({ data: { id: 'sess1' } }),
  updateInterviewSession: vi.fn().mockResolvedValue({}),
}));

import InterviewDesigner from '../../src/ui/interview-designer/InterviewDesigner.jsx';
import { callLLMMessages as callLLM } from '../../src/llm/apiClient.js';
import { updateInterviewSession } from '../../src/db/models.js';

const model = { id: 'm1', stocks: [{ id: 'S_POP', name: 'population' }], flows: [], auxiliaries: [], constants: [], causalLinks: [] };
const turn = (extra = {}) => JSON.stringify({ extractedDelta: {}, restatement: '', question: 'What worries you?', rationale: 'start with the problem', ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  callLLM.mockReset();
});
afterEach(cleanup);

async function ready(props = {}) {
  render(<InterviewDesigner model={model} userId="u1" modelId="m1" {...props} />);
  await waitFor(() => expect(screen.queryByText('Loading interview session.')).toBeNull());
}

describe('InterviewDesigner', () => {
  test('picking a style asks the first question straight away, shown prominently with its reason', async () => {
    callLLM.mockResolvedValueOnce(turn());
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    const bubble = await screen.findByTestId('interview-turn');
    expect(bubble.textContent).toContain('What worries you?');
    expect(bubble.textContent).toContain('Why: start with the problem');
    // The opening prompt tells the AI what the model already contains.
    expect(callLLM.mock.calls[0][0].messages[0].content).toContain('Stocks: population');
    expect(updateInterviewSession).toHaveBeenCalledWith('sess1', expect.objectContaining({ formalised_at: null }));
  });

  test('retries once when the AI reply is not JSON, without blaming the answer', async () => {
    callLLM.mockResolvedValueOnce('not json').mockResolvedValueOnce(turn());
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Reference mode first"/ }));
    await screen.findByTestId('interview-turn');
    expect(callLLM).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/rephrase/i)).toBeNull();
  });

  test('after two unreadable replies, Try again sends the same answer without retyping or repeating it', async () => {
    callLLM.mockResolvedValueOnce(turn())
      .mockResolvedValueOnce('prose').mockResolvedValueOnce('more prose')
      .mockResolvedValueOnce(turn({ question: 'And then?' }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'food feeds people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    const retry = await screen.findByTestId('interview-retry');
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByText('And then?')).toBeTruthy());
    expect(screen.queryByTestId('interview-retry')).toBeNull();
    expect(screen.queryByText(/trouble turning/)).toBeNull();
    expect(screen.getAllByText('food feeds people')).toHaveLength(1);
  });

  test('a link to a variable that was never captured is left out of the draft', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      extractedDelta: {
        variables: [{ id: 'a', name: 'Queue length', role: 'factor', basis: 'stated' }],
        causalLinks: [{ id: 'l1', fromId: 'a', toId: 'ghost', polarity: '+', basis: 'inferred' }],
      },
    }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'queues' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    await screen.findByText("What we've captured (1)");
    expect(screen.queryByText(/ghost/)).toBeNull();
  });

  test('the draft describes what was added, reviews the map, and formalises in Describe without changing the model yet', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      question: 'Anything else?',
      extractedDelta: {
        boundary: { inside: 'population and food supply', outside: 'food supply' },
        dynamicHypothesis: 'Food supply limits population growth.',
        variables: [
          { id: 'd_pop', name: 'Population', role: 'accumulates', description: 'The people living in the region.', basis: 'stated' },
          { id: 'd_food', name: 'food supply', role: 'outside', description: 'Food available from outside.', basis: 'inferred' },
        ],
        causalLinks: [{ id: 'l1', fromId: 'd_food', toId: 'd_pop', polarity: '+', basis: 'inferred' }],
      },
    }));
    const onChange = vi.fn();
    const onHandoffToDescribe = vi.fn();
    await ready({ onChange, onHandoffToDescribe });
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'food feeds people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });

    expect((await screen.findAllByText(/food supply → Population/)).length).toBeGreaterThan(0);
    expect(screen.getByText("What we've captured (2)")).toBeTruthy();
    expect(screen.getByText('Food supply limits population growth.')).toBeTruthy();
    expect(screen.getByText('The people living in the region.')).toBeTruthy();
    expect(screen.getAllByText(/Accumulates/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Stocks \(/)).toBeNull();
    expect(screen.queryByText(/Units:/)).toBeNull();
    expect(screen.queryByText('Descriptions:')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Check the picture/ }));
    expect(screen.getByRole('dialog', { name: 'Check the picture' })).toBeTruthy();
    expect(screen.getByTestId('draft-map-preview')).toBeTruthy();
    expect(screen.getByText(/Inferred, for you to verify: 1 element and 1 link\./)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Build the model from this/ }));
    expect(onHandoffToDescribe).toHaveBeenCalledTimes(1);
    const handoff = onHandoffToDescribe.mock.calls[0][0];
    expect(handoff.prompt).toContain('Person: food feeds people');
    expect(handoff.prompt).toContain('INTERVIEW PICTURE TO FORMALISE');
    expect(handoff.prompt).toContain('"role": "accumulates"');
    expect(handoff.prompt).toContain('First check the element kinds against what the person said');
    expect(handoff.prompt).toContain('If the draft has no stock at all, or a stock with no flows');
    expect(handoff.handoffDraft.causalLinks[0]).toMatchObject({ id: 'l1', basis: 'inferred' });
    expect(handoff.handoffDraft.variables[0]).toMatchObject({ id: 'd_pop', role: 'accumulates' });
    expect(handoff.interviewSessionId).toBe('sess1');
    expect(handoff.protectGiven).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('loops are shown as closed chains in the draft and in the review map', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      question: 'Anything else?',
      extractedDelta: {
        variables: [
          { id: 'a', name: 'Waiting homes', role: 'accumulates', description: 'Homes waiting.' },
          { id: 'b', name: 'Installer pressure', role: 'factor', description: 'Pressure to install.' },
          { id: 'c', name: 'Installation rate', role: 'rate', description: 'Homes installed each month.' },
        ],
        causalLinks: [
          { id: 'l1', fromId: 'a', toId: 'b', polarity: '+', basis: 'stated' },
          { id: 'l2', fromId: 'b', toId: 'c', polarity: '+', basis: 'inferred' },
          { id: 'l3', fromId: 'c', toId: 'a', polarity: '-', basis: 'stated' },
        ],
      },
    }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'waiting homes drive pressure' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });

    expect(await screen.findByText('Loops (1)')).toBeTruthy();
    expect(screen.getByText(/Waiting homes → Installer pressure → Installation rate → Waiting homes/)).toBeTruthy();
    expect(screen.getByText(/balancing · 1 inferred link/)).toBeTruthy();
    expect(screen.getByTestId('loop-sentence-B1').textContent).toContain('More Waiting homes leads to more Installer pressure');
    expect(screen.getByTestId('loop-sentence-B1').textContent).toContain('So this loop balances');
    expect(screen.getByTestId('needs-check').textContent).toContain('Needs your check (1)');
    expect(screen.getByTestId('draft-gaps').textContent).toContain('No purpose yet');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm link Installer pressure to Installation rate' }));
    expect(screen.queryByTestId('needs-check')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Check the picture/ }));
    expect(screen.getByTestId('draft-map-preview')).toBeTruthy();
    expect(screen.getByTestId('draft-map-key').textContent).toContain('Amber dashed: guessed');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('dialog', { name: 'Check the picture' })).toBeNull();
  });

  test('the draft keeps one concept as the person refines it and shows its description without coverage warnings', async () => {
    callLLM
      .mockResolvedValueOnce(turn())
      .mockResolvedValueOnce(turn({
        question: 'Who is born?',
        extractedDelta: {
          variables: [{ id: 'd_pop', name: 'Population', role: 'accumulates', description: 'The people living in the region.' }],
        },
      }))
      .mockResolvedValueOnce(turn({
        question: 'And deaths?',
        extractedDelta: {
          variables: [{ id: 'd_pop', name: 'Population', role: 'accumulates', description: 'The people living in the region.', basis: 'stated' }],
        },
      }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');

    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    expect(await screen.findByText('The people living in the region.')).toBeTruthy();
    expect(screen.getByText("What we've captured (1)")).toBeTruthy();
    expect(screen.getAllByText(/Accumulates/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Units:/)).toBeNull();
    expect(screen.queryByTestId('units-coverage')).toBeNull();

    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'still the same people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    await waitFor(() => expect(screen.getByText("What we've captured (1)")).toBeTruthy());
    expect(screen.getByText('The people living in the region.')).toBeTruthy();
  });

  test('a legacy saved-draft shape still renders without Stocks/Flows headings', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      question: 'Anything else?',
      extractedDelta: {
        stocks: [{ id: 'd_pop', name: 'Population', description: 'The people living in the region.' }],
        causalLinks: [],
      },
    }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    expect(await screen.findByText("What we've captured (1)")).toBeTruthy();
    expect(screen.getAllByText(/Accumulates/).length).toBeGreaterThan(0);
    expect(screen.getByText('The people living in the region.')).toBeTruthy();
    expect(screen.queryByText(/Stocks \(/)).toBeNull();
  });

  test('says it looks complete after three answers add nothing new, and offers review', async () => {
    callLLM
      .mockResolvedValueOnce(turn())
      .mockResolvedValueOnce(turn({ extractedDelta: { variables: [{ id: 'd_food', name: 'food', role: 'factor' }] } }))
      .mockResolvedValue(turn({ question: 'Anything else?' }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    for (const answer of ['food', 'nothing', 'no', 'still no']) {
      fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: answer } });
      fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
      await waitFor(() => expect(screen.getByLabelText('Your answer').disabled).toBe(false));
    }
    expect((await screen.findByTestId('looks-complete')).textContent).toMatch(/Looks complete/);
    fireEvent.click(screen.getByRole('button', { name: 'Check the picture' }));
    expect(screen.getByRole('dialog', { name: 'Check the picture' })).toBeTruthy();
  });

  test('offers review as soon as purpose, a loop and a behaviour are covered and an answer adds nothing', async () => {
    callLLM
      .mockResolvedValueOnce(turn())
      .mockResolvedValueOnce(turn({ extractedDelta: {
        purpose: 'Decide how many staff to hire',
        variables: [
          { id: 'a', name: 'Backlog', role: 'accumulates', description: 'Work waiting.' },
          { id: 'b', name: 'Staff', role: 'factor', description: 'People working.' },
        ],
        causalLinks: [
          { id: 'l1', fromId: 'a', toId: 'b', polarity: '+', basis: 'stated' },
          { id: 'l2', fromId: 'b', toId: 'a', polarity: '-', basis: 'stated' },
        ],
        referenceModes: [{ id: 'r1', variableId: 'a', description: 'Backlog keeps growing', trendSketch: 'up' }],
      } }))
      .mockResolvedValue(turn({ question: 'Anything else?' }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    expect(screen.queryByTestId('looks-complete')).toBeNull();
    for (const answer of ['backlog and staff', 'nothing more']) {
      fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: answer } });
      fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
      await waitFor(() => expect(screen.getByLabelText('Your answer').disabled).toBe(false));
    }
    const card = await screen.findByTestId('looks-complete');
    expect(card.textContent).toMatch(/covers a purpose, a closed loop and the behaviour/);
    expect(screen.getByTestId('looks-complete-open').textContent).toContain('a boundary');
  });

  test('offers Describe to someone who already knows what they want', async () => {
    const onSwitchMode = vi.fn();
    await ready({ onSwitchMode });
    fireEvent.click(screen.getByRole('button', { name: 'Describe' }));
    expect(onSwitchMode).toHaveBeenCalledWith('ai');
  });

  test('the review map draws the model boundary and places outside inputs outside it', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      question: 'Anything else?',
      extractedDelta: {
        boundary: {
          inside: 'The training plan and performance.',
          outside: 'Race date and natural fitness are given from outside.',
          leftOut: 'Diet, sleep and weather are left out.',
        },
        variables: [
          { id: 'ins', name: 'Training plan', role: 'factor', description: 'Planned workload.', basis: 'stated' },
          { id: 'out', name: 'Race date', role: 'outside', description: 'The calendar date of the race.', basis: 'stated' },
        ],
        causalLinks: [{ id: 'l1', fromId: 'out', toId: 'ins', polarity: '+', basis: 'stated' }],
      },
    }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'race date sets the training plan' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: /Check the picture/ }));

    expect(screen.getByTestId('draft-boundary')).toBeTruthy();
    expect(screen.getByText('Inside the model')).toBeTruthy();
    expect(screen.getByText('Outside inputs')).toBeTruthy();
    expect(screen.getByTestId('draft-node-out').getAttribute('data-role')).toBe('outside');
    expect(screen.getByTestId('draft-node-ins').getAttribute('data-role')).toBe('factor');
    expect(screen.getByText('Left out (not modelled): Diet, sleep and weather are left out.')).toBeTruthy();
  });

  test('a large draft caps the pane and opens review in a focus view with searchable elements', async () => {
    const elements = Array.from({ length: 17 }, (_, i) => ({
      id: `v${i}`, name: `Element ${i}`, role: 'factor', description: `Description ${i}`,
    }));
    callLLM
      .mockResolvedValueOnce(turn())
      .mockResolvedValueOnce(turn({ question: 'And more?', extractedDelta: { variables: elements, boundary: { outside: 'External pressure' } } }))
      .mockResolvedValueOnce(turn({
        question: 'Anything else?',
        extractedDelta: {
          variables: [{ id: 'v_new', name: 'New element', role: 'factor', description: 'Just added.' }],
          causalLinks: [{ id: 'l_new', fromId: 'v_new', toId: 'v0', polarity: '+', basis: 'inferred' }],
        },
      }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    for (const answer of ['first batch', 'new element']) {
      fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: answer } });
      fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
      await waitFor(() => expect(screen.getByLabelText('Your answer').disabled).toBe(false));
    }

    expect(await screen.findByText("What we've captured (18)")).toBeTruthy();
    expect(screen.getByText('Description 0')).toBeTruthy();
    expect(screen.queryByText('Description 8')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show 8 more' }));
    expect(screen.getByText('Description 8')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Check the picture/ }));
    expect(screen.getByText('Viewing: Last added')).toBeTruthy();
    expect(screen.getByTestId('draft-node-v_new')).toBeTruthy();
    expect(screen.queryByTestId('draft-node-v1')).toBeNull();
    expect(screen.getByRole('button', { name: 'Whole draft' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Find an element'), { target: { value: 'Element 12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Element 12' }));
    expect(screen.getByText('Viewing: Focused on Element 12')).toBeTruthy();
    expect(screen.getByTestId('draft-node-v12')).toBeTruthy();
    expect(screen.queryByTestId('draft-node-v0')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Whole draft' }));
    expect(screen.getByText('Viewing: Whole draft')).toBeTruthy();
    expect(screen.getByTestId('draft-node-v1')).toBeTruthy();
  });

  async function captureDraft(delta) {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({ question: 'Anything else?', extractedDelta: delta }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'a description' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    await waitFor(() => expect(screen.getByLabelText('Your answer').disabled).toBe(false));
  }

  test('a draft element can be corrected inline and saved to the session', async () => {
    await captureDraft({
      variables: [{ id: 'a', name: 'Waiting homes', role: 'accumulates', description: 'Homes awaiting installers.', basis: 'inferred' }],
    });
    updateInterviewSession.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Waiting homes' }));
    fireEvent.change(screen.getByLabelText('Element name'), { target: { value: 'Uninstalled homes' } });
    fireEvent.change(screen.getByLabelText('Element description'), { target: { value: 'Homes waiting for work.' } });
    fireEvent.change(screen.getByLabelText('Element role'), { target: { value: 'outside' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Uninstalled homes')).toBeTruthy();
    expect(screen.getByText('Homes waiting for work.')).toBeTruthy();
    expect(screen.getByText(/Outside input/)).toBeTruthy();
    expect(updateInterviewSession).toHaveBeenCalledWith('sess1', expect.objectContaining({
      formalised_at: null,
      extracted_state: expect.objectContaining({
        variables: [expect.objectContaining({ id: 'a', name: 'Uninstalled homes', description: 'Homes waiting for work.', role: 'outside', basis: 'stated' })],
      }),
    }));
  });

  test('a correction made while the AI is thinking is kept when its reply arrives', async () => {
    await captureDraft({
      variables: [{ id: 'a', name: 'Waiting homes', role: 'accumulates', description: 'Homes awaiting installers.', basis: 'inferred' }],
    });
    // The next turn stays pending until the test releases it.
    let release;
    callLLM.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'and installers are scarce' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    await waitFor(() => expect(release).toBeTypeOf('function'));

    // While it thinks, the person renames the variable in the draft.
    fireEvent.click(screen.getByRole('button', { name: 'Edit Waiting homes' }));
    fireEvent.change(screen.getByLabelText('Element name'), { target: { value: 'Uninstalled homes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Uninstalled homes')).toBeTruthy();

    updateInterviewSession.mockClear();
    release(turn({
      question: 'How many installers?',
      extractedDelta: { variables: [{ id: 'b', name: 'Installers', role: 'factor', description: 'People who fit heat pumps.', basis: 'stated' }] },
    }));
    expect((await screen.findAllByText('Installers')).length).toBeGreaterThan(0);

    // The rename is still there on screen and in what was saved; the reply's addition is merged in.
    expect(screen.getAllByText('Uninstalled homes').length).toBeGreaterThan(0);
    expect(screen.queryByText('Waiting homes')).toBeNull();
    const saved = updateInterviewSession.mock.calls.map(c => c[1]).filter(u => u.extracted_state).pop();
    expect(saved.extracted_state.variables.map(v => v.name).sort()).toEqual(['Installers', 'Uninstalled homes']);
  });

  test('a failed save of the draft is shown, not swallowed', async () => {
    await captureDraft({
      variables: [{ id: 'a', name: 'Waiting homes', role: 'accumulates', description: 'Homes awaiting installers.', basis: 'inferred' }],
    });
    updateInterviewSession.mockResolvedValueOnce({ error: { message: 'row-level security' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Waiting homes' }));
    fireEvent.change(screen.getByLabelText('Element name'), { target: { value: 'Uninstalled homes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/could not be saved.*row-level security/);
  });

  test('renaming an element to another element\'s name is refused', async () => {
    await captureDraft({
      variables: [
        { id: 'a', name: 'Waiting homes', role: 'accumulates', description: 'Homes awaiting installers.' },
        { id: 'b', name: 'Installers', role: 'factor', description: 'People who fit heat pumps.' },
      ],
    });
    updateInterviewSession.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Waiting homes' }));
    fireEvent.change(screen.getByLabelText('Element name'), { target: { value: 'installers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/already in the picture/);
    expect(updateInterviewSession).not.toHaveBeenCalled();
  });

  test('a reply with prose and braces around the JSON is still read', async () => {
    callLLM.mockResolvedValueOnce(`Sure {as asked}. Here is my turn:\n${turn()}\n\n(Names in {braces} are placeholders.)`);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    expect((await screen.findByTestId('interview-turn')).textContent).toContain('What worries you?');
    expect(callLLM).toHaveBeenCalledTimes(1);
  });

  test('removing an element confirms and removes its causal links and references', async () => {
    await captureDraft({
      variables: [
        { id: 'a', name: 'Waiting homes', role: 'accumulates', description: 'Homes awaiting installers.' },
        { id: 'b', name: 'Installer pressure', role: 'factor', description: 'Pressure from the queue.' },
      ],
      causalLinks: [{ id: 'l1', fromId: 'a', toId: 'b', polarity: '+', basis: 'inferred' }],
      referenceModes: [{ id: 'rm1', variableId: 'a', description: 'Waiting homes curve' }],
    });
    updateInterviewSession.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Waiting homes' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove element?' });
    expect(dialog.textContent).toContain('Remove “Waiting homes” from the interview draft?');
    expect(dialog.textContent).toContain('1 causal link touching it will also be removed.');
    expect(dialog.textContent).toContain('1 reference mode or goal will stay in the draft but no longer point to it.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove element' }));

    expect(screen.queryByText('Waiting homes')).toBeNull();
    expect(screen.queryByText(/Waiting homes → Installer pressure/)).toBeNull();
    expect(screen.getByText('Installer pressure')).toBeTruthy();
    expect(screen.getByText(/Waiting homes curve/)).toBeTruthy();
    expect(updateInterviewSession).toHaveBeenCalledWith('sess1', expect.objectContaining({
      formalised_at: null,
      extracted_state: expect.objectContaining({
        variables: [expect.objectContaining({ id: 'b' })],
        causalLinks: [],
        referenceModes: [expect.objectContaining({ id: 'rm1', variableId: null })],
      }),
    }));
  });

  test('a causal link can be corrected and removed directly', async () => {
    await captureDraft({
      variables: [
        { id: 'a', name: 'Queue', role: 'accumulates', description: 'Waiting work.' },
        { id: 'b', name: 'Pressure', role: 'factor', description: 'Pressure to act.' },
      ],
      causalLinks: [{ id: 'l1', fromId: 'a', toId: 'b', polarity: '+', delay: 'none', basis: 'inferred' }],
    });
    updateInterviewSession.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Edit link Queue to Pressure' }));
    fireEvent.change(screen.getByLabelText('Link polarity'), { target: { value: '-' } });
    fireEvent.change(screen.getByLabelText('Link delay'), { target: { value: 'long' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/long delay/)).toBeTruthy();
    expect(updateInterviewSession).toHaveBeenCalledWith('sess1', expect.objectContaining({
      extracted_state: expect.objectContaining({
        causalLinks: [expect.objectContaining({ id: 'l1', polarity: '-', delay: 'long', basis: 'stated' })],
      }),
    }));

    fireEvent.click(screen.getByRole('button', { name: 'Remove link Queue to Pressure' }));
    expect(screen.getByRole('dialog', { name: 'Remove causal link?' }).textContent).toContain('Remove the causal link “Queue → Pressure” from the interview draft?');
    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));
    expect(screen.queryByText(/Queue → Pressure/)).toBeNull();
    expect(updateInterviewSession.mock.calls.at(-1)[1].extracted_state.causalLinks).toEqual([]);
  });

  test('the review sidebar also allows correcting an element in place', async () => {
    await captureDraft({
      variables: [{ id: 'a', name: 'Queue', role: 'accumulates', description: 'Waiting work.' }],
      boundary: { outside: 'Demand' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Check the picture/ }));
    expect(screen.getByTestId('review-structure')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit Queue' })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Queue' }));
    fireEvent.change(screen.getByLabelText('Element name'), { target: { value: 'Backlog' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateInterviewSession.mock.calls.at(-1)[1].extracted_state.variables[0].name).toBe('Backlog'));
    expect(screen.getByTestId('draft-node-a')).toBeTruthy();
    expect(screen.queryByLabelText('Element name')).toBeNull();
  });});

describe('InterviewDesigner - mobile layout', () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = query => ({
      matches: query.includes('max-width'), media: query,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    });
  });
  afterEach(() => {
    if (originalMatchMedia === undefined) delete window.matchMedia;
    else window.matchMedia = originalMatchMedia;
  });

  test('empty state shows tappable style cards, hides the composer and draft, and has no permanent split', async () => {
    await ready();
    expect(screen.getByTestId('interview-start')).toBeTruthy();
    expect(screen.queryByLabelText('Your answer')).toBeNull();
    expect(screen.queryByRole('button', { name: /Draft/ })).toBeNull();
    expect(screen.queryByText('The picture you describe will build up here as the interview goes.')).toBeNull();
    const chat = screen.getByTestId('interview-start').parentElement.parentElement;
    const root = chat.parentElement;
    expect(root.style.flexDirection).toBe('column');
    expect(chat.style.flex).toBe('1 1 0%');
    expect(screen.getByRole('button', { name: /Causal mapping/ }).textContent).toContain('Start with an open conversation');
  });

  test('after a style is picked the header collapses to one row with a style selector, Draft and New, and the composer is pinned', async () => {
    callLLM.mockResolvedValueOnce(turn());
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Causal mapping/ }));
    await screen.findByTestId('interview-turn');

    expect(screen.getByTestId('mobile-interview-header')).toBeTruthy();
    expect(screen.getByLabelText('Interview style').value).toBe('causal_mapping');
    expect(screen.getByRole('button', { name: /^Draft$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New interview' })).toBeTruthy();
    expect(screen.queryByText(/Start with an open conversation/)).toBeNull();
    const composer = screen.getByLabelText('Your answer');
    expect(composer.getAttribute('placeholder')).toBe('Your answer…');
    expect(composer.getAttribute('rows')).toBe('1');
  });

  test('Draft opens as a bottom-sheet dialog with review/formalise, closes with Close and Escape, and leaves the conversation mounted', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      question: 'Anything else?',
      extractedDelta: {
        variables: [{ id: 'd_pop', name: 'Population', role: 'accumulates', description: 'The people living in the region.' }],
      },
    }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Causal mapping/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    await screen.findByRole('button', { name: /^Draft \(1\)$/ });

    expect(screen.queryByTestId('mobile-draft-overlay')).toBeNull();
    expect(screen.queryByText("What we've captured (1)")).toBeNull();
    const draftBtn = screen.getByRole('button', { name: /^Draft \(1\)$/ });
    fireEvent.click(draftBtn);
    expect(screen.getByTestId('mobile-draft-overlay')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Interview draft' })).toBeTruthy();
    expect(screen.getByText("What we've captured (1)")).toBeTruthy();
    expect(screen.getByText('The people living in the region.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Check the picture/ })).toBeTruthy();
    expect(screen.getByLabelText('Your answer')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close draft' }));
    expect(screen.queryByTestId('mobile-draft-overlay')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Draft \(1\)$/ }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('mobile-draft-overlay')).toBeNull();
  });

  test('changing style from the mobile header uses the shared switch-strategy path', async () => {
    callLLM.mockResolvedValueOnce(turn());
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Reference mode first/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Interview style'), { target: { value: 'structural_iceberg' } });
    expect(await screen.findByText('Switched to Structural / iceberg.')).toBeTruthy();
  });

});


describe('voice', () => {
  afterEach(() => { delete window.webkitSpeechRecognition; delete window.speechSynthesis; delete window.SpeechSynthesisUtterance; localStorage.clear(); });

  test('shows no voice buttons where the browser has no speech features', async () => {
    await ready();
    expect(screen.queryByRole('button', { name: /Say your answer/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Read questions aloud/ })).toBeNull();
  });

  test('a spoken answer lands in the answer box for checking, and is not sent until Send', async () => {
    let rec;
    window.webkitSpeechRecognition = function R() { rec = this; this.start = vi.fn(); this.stop = vi.fn(); };
    callLLM.mockResolvedValueOnce(turn());
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.click(screen.getByRole('button', { name: 'Say your answer' }));
    expect(rec.start).toHaveBeenCalled();
    act(() => rec.onresult({ results: [[{ transcript: 'runners get injured' }]] }));
    expect(screen.getByLabelText('Your answer').value).toBe('runners get injured');
    act(() => rec.onend());
    expect(callLLM).toHaveBeenCalledTimes(1);
  });

  test('reads the next question aloud once the person turns that on', async () => {
    const spoken = [];
    window.speechSynthesis = { cancel: vi.fn(), speak: u => spoken.push(u.text) };
    window.SpeechSynthesisUtterance = function U(text) { this.text = text; };
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({ restatement: 'Training adds load.', question: 'What limits recovery?' }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with "Causal mapping"/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.click(screen.getByRole('button', { name: 'Read questions aloud' }));
    expect(spoken).toEqual(['What worries you?']);
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'Too much running' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(spoken).toHaveLength(2));
    expect(spoken[1]).toBe('Training adds load. What limits recovery?');
  });
  test('drawing by hand: add variables and signed links with no chat, a loop appears, and it is saved as stated', async () => {
    await ready();
    const add = async name => {
      fireEvent.change(screen.getByLabelText('New variable name'), { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    };
    await add('Waiting list');
    await add('Complaints');
    const pick = (label, text) => {
      const select = screen.getByLabelText(label);
      const option = [...select.options].find(o => o.textContent === text);
      fireEvent.change(select, { target: { value: option.value } });
    };
    pick('Link from', 'Waiting list');
    pick('Link to', 'Complaints');
    fireEvent.change(screen.getByLabelText('Link sign'), { target: { value: '+' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    pick('Link from', 'Complaints');
    pick('Link to', 'Waiting list');
    fireEvent.change(screen.getByLabelText('Link sign'), { target: { value: '-' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));

    expect(await screen.findByTestId('live-map-preview')).toBeTruthy();
    expect(screen.getByText(/more Waiting list leads to more Complaints/i)).toBeTruthy();
    expect(screen.getByText(/this loop balances/i)).toBeTruthy();
    // A session was created for the drawing, and the last save carries both links as stated.
    await waitFor(() => expect(updateInterviewSession).toHaveBeenCalled());
    const last = updateInterviewSession.mock.calls.at(-1);
    expect(last[0]).toBe('sess1');
    expect(last[1].extracted_state.causalLinks).toHaveLength(2);
    expect(last[1].extracted_state.causalLinks.every(l => l.basis === 'stated')).toBe(true);
    expect(callLLM).not.toHaveBeenCalled();
  });

  test('a duplicate variable name is refused with a message', async () => {
    await ready();
    const input = screen.getByLabelText('New variable name');
    fireEvent.change(input, { target: { value: 'Funding' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    fireEvent.change(input, { target: { value: 'funding' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    expect(await screen.findByText(/already in the picture/)).toBeTruthy();
  });
  test('tapping the map: prompt and cancel, link by tapping two variables, set the sign or remove from the link, undo', async () => {
    await ready();
    for (const name of ['Waiting list', 'Complaints']) {
      fireEvent.change(screen.getByLabelText('New variable name'), { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    }
    await screen.findByTestId('live-map-preview');
    const nodes = () => screen.getAllByTestId(/^draft-node-hand_v/);
    const hint = () => screen.getByTestId('draft-map-hint').textContent;
    fireEvent.click(nodes()[0]);
    expect(hint()).toMatch(/Now tap what Waiting list affects/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(hint()).toMatch(/Tap a variable, then the one it affects/);
    fireEvent.click(nodes()[0]);
    fireEvent.click(nodes()[1]);
    const sign = () => screen.getByTestId(/^draft-sign-hand_l/);
    expect(sign().getAttribute('aria-label')).toMatch(/not settled/);
    // Tap the sign: choose +, then -.
    fireEvent.click(sign());
    expect(hint()).toMatch(/Waiting list → Complaints: choose its sign/);
    fireEvent.click(screen.getByRole('button', { name: 'Set sign plus' }));
    expect(sign().getAttribute('aria-label')).toMatch(/now \+/);
    fireEvent.click(screen.getByRole('button', { name: 'Set sign minus' }));
    expect(sign().getAttribute('aria-label')).toMatch(/now -/);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    // The same pair again does not duplicate.
    fireEvent.click(nodes()[0]);
    fireEvent.click(nodes()[1]);
    expect(hint()).toMatch(/already drawn/);
    expect(screen.getAllByTestId(/^draft-sign-hand_l/)).toHaveLength(1);
    // Remove the link, then undo brings it back.
    fireEvent.click(sign());
    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));
    expect(screen.queryAllByTestId(/^draft-sign-hand_l/)).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getAllByTestId(/^draft-sign-hand_l/)).toHaveLength(1);
    expect(sign().getAttribute('aria-label')).toMatch(/now -/);
  });
  test('moving variables: Move mode drags a variable and saves its spot; Arrange for me puts it back; Undo works', async () => {
    // jsdom has no SVG geometry: map client pixels straight to map units.
    const proto = window.SVGSVGElement.prototype;
    proto.getScreenCTM = () => ({ inverse: () => ({}) });
    proto.createSVGPoint = () => ({ x: 0, y: 0, matrixTransform() { return { x: this.x, y: this.y }; } });
    await ready();
    for (const name of ['Waiting list', 'Complaints']) {
      fireEvent.change(screen.getByLabelText('New variable name'), { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: 'Add variable' }));
    }
    await screen.findByTestId('live-map-preview');
    fireEvent.click(screen.getByRole('button', { name: 'Move variables' }));
    expect(screen.getByTestId('draft-map-hint').textContent).toMatch(/Drag a variable to move it/);
    const node = () => screen.getAllByTestId(/^draft-node-hand_v/)[0];
    fireEvent.pointerDown(node(), { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(node(), { clientX: 300, clientY: 250, pointerId: 1 });
    fireEvent.pointerUp(node(), { clientX: 300, clientY: 250, pointerId: 1 });
    await waitFor(() => expect(updateInterviewSession).toHaveBeenCalled());
    const saved = () => updateInterviewSession.mock.calls.at(-1)[1].extracted_state.layout;
    expect(Object.keys(saved())).toHaveLength(1);
    const spot = Object.values(saved())[0];
    expect(spot.x).toBeGreaterThan(0);
    expect(spot.x).toBeLessThan(1);
    // Back to Loop's arrangement, then undo returns the moved spot.
    fireEvent.click(screen.getByRole('button', { name: 'Arrange for me' }));
    expect(screen.queryByRole('button', { name: 'Arrange for me' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('button', { name: 'Arrange for me' })).toBeTruthy();
  });
});
