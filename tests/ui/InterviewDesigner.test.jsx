import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('../../src/llm/apiClient.js', () => ({ callLLM: vi.fn() }));
vi.mock('../../src/db/models.js', () => ({
  getInterviewSessions: vi.fn().mockResolvedValue({ data: [] }),
  getInterviewSession: vi.fn(),
  createInterviewSession: vi.fn().mockResolvedValue({ data: { id: 'sess1' } }),
  updateInterviewSession: vi.fn().mockResolvedValue({}),
}));

import InterviewDesigner from '../../src/ui/interview-designer/InterviewDesigner.jsx';
import { callLLM } from '../../src/llm/apiClient.js';

const model = { id: 'm1', stocks: [{ id: 'S_POP', name: 'population' }], flows: [], auxiliaries: [], constants: [], causalLinks: [] };
const turn = (extra = {}) => JSON.stringify({ extractedDelta: {}, restatement: '', question: 'What worries you?', rationale: 'start with the problem', ...extra });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

async function ready(props = {}) {
  render(<InterviewDesigner model={model} onChange={() => {}} userId="u1" modelId="m1" {...props} />);
  await waitFor(() => expect(screen.queryByText('Loading interview session…')).toBeNull());
}

describe('InterviewDesigner', () => {
  test('picking a style asks the first question straight away, shown prominently with its reason', async () => {
    callLLM.mockResolvedValueOnce(turn());
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with “Causal mapping”/ }));
    const bubble = await screen.findByTestId('interview-turn');
    expect(bubble.textContent).toContain('What worries you?');
    expect(bubble.textContent).toContain('Why: start with the problem');
    // The opening prompt tells the AI what the model already contains.
    expect(callLLM.mock.calls[0][0]).toContain('Stocks: population');
  });

  test('retries once when the AI reply is not JSON, without blaming the answer', async () => {
    callLLM.mockResolvedValueOnce('not json').mockResolvedValueOnce(turn());
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with “Reference mode first”/ }));
    await screen.findByTestId('interview-turn');
    expect(callLLM).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/rephrase/i)).toBeNull();
  });

  test('the draft shows causal links by name, and promoting links to existing elements instead of duplicating them', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      question: 'Anything else?',
      extractedDelta: {
        stocks: [{ id: 'd_pop', name: 'Population' }],
        variables: [{ id: 'd_food', name: 'food supply', type: 'exogenous' }],
        causalLinks: [{ id: 'l1', fromId: 'd_food', toId: 'd_pop', polarity: '+' }],
      },
    }));
    const onChange = vi.fn();
    const onHandoffToDescribe = vi.fn();
    await ready({ onChange, onHandoffToDescribe });
    fireEvent.click(screen.getByRole('button', { name: /Start with “Causal mapping”/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'food feeds people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    expect(await screen.findByText(/food supply → Population/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '↑ Promote to model' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const promoted = onChange.mock.calls[0][0];
    expect(promoted.stocks.map(s => s.name)).toEqual(['population']); // not a second "Population"
    expect(promoted.constants.map(c => c.name)).toEqual(['food supply']);
    expect(promoted.causalLinks.some(l => l.toId === 'S_POP')).toBe(true);

    fireEvent.click(await screen.findByRole('button', { name: /Fill in equations with Describe/ }));
    const handoffPrompt = onHandoffToDescribe.mock.calls[0][0].prompt;
    expect(handoffPrompt).toContain('Person: food feeds people');
    expect(handoffPrompt).toContain('First check the element kinds against what the person said');
    expect(handoffPrompt).toContain('If the draft has no stock at all, or a stock with no flows');
    expect(handoffPrompt).toContain('correct the kinds before writing equations');
    expect(handoffPrompt).toContain('Keep every existing element\'s identity, name, sub-model and causal link');
  });

  test('stated and inferred draft items are tagged, and promotion records accepted provenance', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      question: 'Anything else?',
      extractedDelta: {
        stocks: [{ id: 'd_pop', name: 'Population', basis: 'stated' }],
        variables: [{ id: 'd_food', name: 'food supply', type: 'exogenous', basis: 'inferred' }],
        causalLinks: [{ id: 'l1', fromId: 'd_food', toId: 'd_pop', polarity: '+', basis: 'inferred' }],
      },
    }));
    const onChange = vi.fn();
    await ready({ onChange });
    fireEvent.click(screen.getByRole('button', { name: /Start with .*Causal mapping/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'food feeds people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    expect(await screen.findByText(/food supply → Population/)).toBeTruthy();
    expect(screen.getByText(/Basis: 0 of 1 causal link stated, 1 inferred\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '↑ Promote to model' }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const promoted = onChange.mock.calls[0][0];
    const link = promoted.causalLinks.find(l => l.toId === 'S_POP');
    expect(link).not.toHaveProperty('basis');
    expect(promoted.provenance.causalLinks[link.id]).toEqual({ feature: 'interview', basis: 'inferred', review: 'accepted' });
    const food = promoted.constants.find(c => c.name === 'food supply');
    expect(food).not.toHaveProperty('basis');
    expect(promoted.provenance.elements[food.id]).toEqual({ feature: 'interview', basis: 'inferred', review: 'accepted' });
    // The existing population stock is not re-tagged as AI-generated.
    expect(promoted.provenance.elements.S_POP).toBeUndefined();
  });

  test('the draft shows each element\'s description, counts coverage, and keeps one element when a variable is formalised as a stock', async () => {
    callLLM
      .mockResolvedValueOnce(turn())
      .mockResolvedValueOnce(turn({
        question: 'Who is born?',
        extractedDelta: {
          variables: [{ id: 'd_pop', name: 'Population', type: 'auxiliary', description: 'The people living in the region.' }],
        },
      }))
      .mockResolvedValueOnce(turn({
        question: 'And deaths?',
        extractedDelta: {
          stocks: [{ id: 'd_stock', name: 'Population', description: 'The people living in the region.' }],
        },
      }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with “Causal mapping”/ }));
    await screen.findByTestId('interview-turn');

    // A candidate variable, described, with the coverage line saying so.
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    expect(await screen.findByText('The people living in the region.')).toBeTruthy();
    expect(screen.getByText('Descriptions: all 1 element has one.')).toBeTruthy();
    expect(screen.getByTestId('units-coverage').textContent).toBe('Units: 0 of 1 elements — 1 still to ask.');
    expect(screen.getByText('Variables (1)')).toBeTruthy();

    // The same concept formalised as a stock: one element, not two, and its
    // description is still on screen.
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'it is a stock' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    await waitFor(() => expect(screen.getByText('Stocks (1)')).toBeTruthy());
    expect(screen.queryByText('Variables (1)')).toBeNull();
    expect(screen.getByText('The people living in the region.')).toBeTruthy();
  });

  test('says it looks complete after three answers add nothing new, and offers to promote', async () => {
    callLLM
      .mockResolvedValueOnce(turn())
      .mockResolvedValueOnce(turn({ extractedDelta: { stocks: [{ id: 'd_food', name: 'food' }] } }))
      .mockResolvedValue(turn({ question: 'Anything else?' }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Start with “Causal mapping”/ }));
    await screen.findByTestId('interview-turn');
    for (const answer of ['food', 'nothing', 'no', 'still no']) {
      fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: answer } });
      fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
      await waitFor(() => expect(screen.getByLabelText('Your answer').disabled).toBe(false));
    }
    expect((await screen.findByTestId('looks-complete')).textContent).toMatch(/Looks complete/);
  });

  test('offers Describe to someone who already knows what they want', async () => {
    const onSwitchMode = vi.fn();
    await ready({ onSwitchMode });
    fireEvent.click(screen.getByRole('button', { name: 'Describe' }));
    expect(onSwitchMode).toHaveBeenCalledWith('ai');
  });
});

describe('InterviewDesigner — mobile layout', () => {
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
    expect(screen.queryByText('The structure you describe will build up here as the interview goes.')).toBeNull();
    // The full-height chat surface replaces the old fixed 50/50 stacked split.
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
    // The long premise and wrapped pill toolbar no longer appear above the transcript.
    expect(screen.queryByText(/Start with an open conversation/)).toBeNull();
    const composer = screen.getByLabelText('Your answer');
    expect(composer.getAttribute('placeholder')).toBe('Your answer…');
    expect(composer.getAttribute('rows')).toBe('1');
  });

  test('Draft opens as a bottom-sheet dialog with Promote, closes with Close and Escape, and leaves the conversation mounted', async () => {
    callLLM.mockResolvedValueOnce(turn()).mockResolvedValueOnce(turn({
      question: 'Anything else?',
      extractedDelta: {
        stocks: [{ id: 'd_pop', name: 'Population', description: 'The people living in the region.' }],
      },
    }));
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Causal mapping/ }));
    await screen.findByTestId('interview-turn');
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'people' } });
    fireEvent.keyDown(screen.getByLabelText('Your answer'), { key: 'Enter' });
    await screen.findByRole('button', { name: /^Draft \(1\)$/ });

    // While the sheet is closed the draft content is not sitting under the chat.
    expect(screen.queryByTestId('mobile-draft-overlay')).toBeNull();
    expect(screen.queryByText('Stocks (1)')).toBeNull();
    const draftBtn = screen.getByRole('button', { name: /^Draft \(1\)$/ });
    fireEvent.click(draftBtn);
    expect(screen.getByTestId('mobile-draft-overlay')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Interview draft' })).toBeTruthy();
    expect(screen.getByText('Stocks (1)')).toBeTruthy();
    expect(screen.getByText('The people living in the region.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Promote to model/ })).toBeTruthy();
    // The conversation and composer stay mounted behind the sheet.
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
