import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('../../src/llm/apiClient.js', () => ({ callLLM: vi.fn(), callModelBuilder: vi.fn() }));
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', () => ({ default: () => <div>diagram</div> }));

import AIDesigner from '../../src/ui/ai-designer/AIDesigner.jsx';
import { callLLM, callModelBuilder } from '../../src/llm/apiClient.js';

const empty = { id: 'm1', name: 'Untitled', stocks: [], flows: [], auxiliaries: [], constants: [] };
const good = {
  name: 'Growth', stocks: [{ id: 's1', name: 'pop', units: 'people', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'births', units: 'people/year', equation: 'pop * rate', sourceStockId: null, destStockId: 's1' }],
  auxiliaries: [{ id: 'a1', name: 'density', units: 'people', equation: 'pop / 10' }],
  constants: [{ id: 'c1', name: 'rate', units: 'fraction', value: 0.1 }],
  experimentDefaults: { startTime: 0, stopTime: 5, dt: 1, outputVariables: ['s1'] },
  parameterGuesses: ['birth rate of 10% a year'],
};
const broken = { ...good, flows: [{ ...good.flows[0], equation: 'pop * missing_thing' }], parameterGuesses: [] };

function send(text) {
  fireEvent.change(screen.getByLabelText('Describe the system'), { target: { value: text } });
  fireEvent.keyDown(screen.getByLabelText('Describe the system'), { key: 'Enter' });
  // A thin first description gets a "not said yet" nudge; most tests want the build.
  const anyway = screen.queryByTestId('build-anyway');
  if (anyway) fireEvent.click(anyway);
}

beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });
afterEach(cleanup);

describe('AIDesigner (Describe)', () => {
  test('shows every kind in the preview, the quick test run, and the guesses with a save option', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(good));
    const onChange = vi.fn();
    render(<AIDesigner model={empty} onChange={onChange} />);
    send('a growing population');
    // The comprehensive diff counts the four variables plus their generated causal links.
    expect((await screen.findByTestId('diff-summary')).textContent).toBe('New model: 7 elements');
    expect(screen.getByText('+ density')).toBeTruthy(); // auxiliaries were missing from the old preview
    expect(screen.getByTestId('test-run').textContent).toMatch(/no problems/);
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    const accepted = onChange.mock.calls[0][0];
    expect(accepted.assumptions.map(a => a.text)).toEqual(['birth rate of 10% a year']);
    expect(accepted.assumptions[0].name).toBe('Birth rate of 10% a year');
    expect(accepted).not.toHaveProperty('parameterGuesses');
  });

  test('self-correction edits the failed model, and a model that still fails is kept with its errors', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(broken)).mockResolvedValueOnce(JSON.stringify(broken));
    const onChange = vi.fn();
    render(<AIDesigner model={empty} onChange={onChange} />);
    send('a growing population');
    expect((await screen.findByTestId('candidate-errors')).textContent).toMatch(/missing_thing/);
    const correction = callModelBuilder.mock.calls[1][0];
    expect(correction).toContain('Current model (edit this)');
    expect(correction).toContain('pop * missing_thing'); // the AI sees what it wrote
    expect(screen.getByRole('button', { name: 'Copy errors' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Accept anyway/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test('basis fields become per-item provenance; inferred links stay flagged after acceptance', async () => {
    const withBasis = {
      ...good,
      stocks: [{ ...good.stocks[0], basis: 'stated' }],
      flows: [{ ...good.flows[0], basis: 'inferred' }],
      auxiliaries: [{ ...good.auxiliaries[0], basis: 'inferred' }],
      constants: [{ ...good.constants[0], basis: 'inferred' }],
      parameterGuesses: [],
    };
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(withBasis));
    const onChange = vi.fn();
    render(<AIDesigner model={empty} onChange={onChange} />);
    send('a growing population');
    const summary = await screen.findByTestId('provenance-summary');
    expect(summary.textContent).toMatch(/1 stated/);
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    const accepted = onChange.mock.calls[0][0];
    expect(accepted.stocks[0]).not.toHaveProperty('basis');
    expect(accepted.flows[0]).not.toHaveProperty('basis');
    expect(accepted.provenance.elements.s1).toEqual({ feature: 'describe', basis: 'stated', review: 'accepted' });
    expect(accepted.provenance.elements.f1).toEqual({ feature: 'describe', basis: 'inferred', review: 'accepted' });
    const links = Object.values(accepted.provenance.causalLinks);
    expect(links.length).toBeGreaterThan(0);
    expect(links.every(entry => entry.basis === 'inferred' && entry.review === 'accepted')).toBe(true);
    expect(await screen.findByText(/marked for review in the Model panel/)).toBeTruthy();
  });

  test('accepting an Interview handoff marks that interview session formalised', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify({ ...good, parameterGuesses: [] }));
    const onInterviewFormalised = vi.fn();
    render(<AIDesigner
      model={empty}
      onChange={() => {}}
      onInterviewFormalised={onInterviewFormalised}
      pendingPrompt={{ id: 15, display: 'Formalise the interview structure into a model.', prompt: 'Formalise it', interviewSessionId: 'sess-9' }}
    />);
    await screen.findByTestId('diff-summary');
    expect(onInterviewFormalised).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    expect(onInterviewFormalised).toHaveBeenCalledWith('sess-9');
  });

  test('rejecting an Interview handoff does not mark the session formalised', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify({ ...good, parameterGuesses: [] }));
    const onInterviewFormalised = vi.fn();
    render(<AIDesigner
      model={empty}
      onChange={() => {}}
      onInterviewFormalised={onInterviewFormalised}
      pendingPrompt={{ id: 16, display: 'Formalise the interview structure into a model.', prompt: 'Formalise it', interviewSessionId: 'sess-9' }}
    />);
    await screen.findByTestId('diff-summary');
    fireEvent.click(screen.getByRole('button', { name: /^Reject$/ }));
    expect(onInterviewFormalised).not.toHaveBeenCalled();
  });

  test('a short Interview handoff uses full formulation instead of the targeted-edit planner', async () => {
    const source = { ...good, id: 'interview', parameterGuesses: [] };
    callModelBuilder.mockResolvedValueOnce(JSON.stringify({ ...good, parameterGuesses: [] }));
    render(<AIDesigner
      model={source}
      onChange={() => {}}
      pendingPrompt={{ id: 14, display: 'Fill in equations', prompt: 'Fill in missing equations' }}
    />);
    await waitFor(() => expect(callModelBuilder).toHaveBeenCalledTimes(1));
    expect(callLLM).not.toHaveBeenCalled();
    expect(callModelBuilder.mock.calls[0][0]).toContain('Fill in missing equations');
    expect(await screen.findByTestId('diff-summary')).toBeTruthy();
  });

  test('a Shift+Enter keeps typing; the chat survives remounting', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify({ clarifyingQuestion: 'What system?' }));
    const { unmount } = render(<AIDesigner model={empty} onChange={() => {}} />);
    const box = screen.getByLabelText('Describe the system');
    fireEvent.change(box, { target: { value: 'line one' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(callModelBuilder).not.toHaveBeenCalled();
    send('hello');
    await screen.findByText('What system?');
    unmount();
    render(<AIDesigner model={empty} onChange={() => {}} />);
    expect(screen.getByText('What system?')).toBeTruthy();
  });

  test('offers the Interview to someone still exploring', () => {
    const onSwitchMode = vi.fn();
    render(<AIDesigner model={empty} onChange={() => {}} onSwitchMode={onSwitchMode} />);
    fireEvent.click(screen.getByRole('button', { name: 'Interview' }));
    expect(onSwitchMode).toHaveBeenCalledWith('interview');
  });

  test('sends a hand-off prompt once, showing the short version in the chat', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(good));
    render(<AIDesigner model={empty} onChange={() => {}} pendingPrompt={{ id: 1, display: 'Fill in the equations', prompt: 'LONG PROMPT' }} />);
    await waitFor(() => expect(callModelBuilder).toHaveBeenCalled());
    expect(callModelBuilder.mock.calls[0][0]).toContain('LONG PROMPT');
    expect(screen.getByText('Fill in the equations')).toBeTruthy();
  });

  test('an Interview formalisation handoff merges the draft records and basis into the accepted model', async () => {
    const candidate = {
      ...good,
      causalLinks: [{ id: 'cl1', fromId: 'c1', toId: 'f1', polarity: '+' }],
      parameterGuesses: [],
    };
    const handoffDraft = {
      variables: [
        { id: 'v_pop', name: 'pop', description: 'People.', role: 'accumulates', basis: 'stated' },
        { id: 'v_rate', name: 'rate', description: 'Birth rate.', role: 'outside', basis: 'inferred' },
      ],
      causalLinks: [{ id: 'l1', fromId: 'v_rate', toId: 'v_pop', polarity: '+', basis: 'inferred' }],
      referenceModes: [{ id: 'rm1', variableId: 'v_pop', description: 'Population rising', trendSketch: 'up' }],
      evidence: [{ id: 'ev1', name: 'Census counts', type: 'data', description: 'Birth records' }],
      assumptions: [{ id: 'as1', text: 'Birth rate stays around 10% assumed' }],
      backingLinks: [
        { id: 'bl1', recordType: 'assumption', recordId: 'as1', targetType: 'variable', targetId: 'v_pop' },
        { id: 'bl2', recordType: 'evidence', recordId: 'ev1', targetType: 'causal_link', targetId: 'l1' },
      ],
      openQuestions: [{ id: 'oq1', text: 'Will the rate stay constant?' }],
    };
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(candidate));
    const onChange = vi.fn();
    render(<AIDesigner
      model={empty}
      onChange={onChange}
      pendingPrompt={{ id: 22, display: 'Formalise the interview structure', prompt: 'FORMALISE', handoffDraft }}
    />);
    await screen.findByTestId('diff-summary');
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    const accepted = onChange.mock.calls[0][0];
    expect(accepted.referenceModes[0]).toMatchObject({ id: 'rm1', variableId: 's1', description: 'Population rising' });
    expect(accepted.assumptions).toEqual([expect.objectContaining({ id: 'as1', name: 'Birth rate stays around 10%' })]);
    expect(accepted.evidence).toEqual([expect.objectContaining({ id: 'ev1', name: 'Census counts' })]);
    expect(accepted.backingLinks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'bl1', recordId: 'as1', targetId: 's1' }),
      expect.objectContaining({ id: 'bl2', recordId: 'ev1', targetId: 'l1' }),
    ]));
    expect(accepted.openQuestions).toEqual([{ id: 'oq1', text: 'Will the rate stay constant?' }]);
    // The draft basis survives on the mapped elements and link.
    expect(accepted.provenance.elements.s1).toMatchObject({ basis: 'stated', feature: 'describe' });
    expect(accepted.provenance.elements.c1).toMatchObject({ basis: 'inferred', feature: 'describe' });
    expect(accepted.provenance.causalLinks.l1).toMatchObject({ basis: 'inferred', feature: 'describe' });
  });
});

describe('AIDesigner — summary of an existing model', () => {
  const existing = {
    ...good, id: 'm2', name: 'UK Electricity System',
    description: `A switchable model of the UK electricity system. ${'It has a lot to say. '.repeat(20)}v2: fixed three issues. v3: added gas capex.`,
  };

  test('opens with a compact card, not a wall of text: name, short description, counts that expand', () => {
    render(<AIDesigner model={existing} onChange={() => {}} />);
    const card = screen.getByTestId('model-summary-card');
    expect(card.textContent).toMatch(/UK Electricity System/);
    expect(card.textContent).not.toMatch(/v3: added gas capex/); // clamped
    expect(card.textContent).not.toMatch(/This model currently has/);
    fireEvent.click(screen.getByRole('button', { name: 'Show full description' }));
    const paragraphs = [...card.querySelectorAll('p')].map(p => p.textContent);
    expect(paragraphs.at(-1)).toBe('v3: added gas capex.'); // version notes on their own lines
    fireEvent.click(screen.getByRole('button', { name: '1 stock' }));
    expect(screen.getByTestId('model-summary-list').textContent).toBe('pop (people)');
    fireEvent.click(screen.getByRole('button', { name: '1 constant' }));
    expect(screen.getByTestId('model-summary-list').textContent).toBe('rate = 0.1');
  });

  test('the card is not sent to the AI as chat history (the prompt already has the model)', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify({ clarifyingQuestion: 'Which part?' }));
    render(<AIDesigner model={existing} onChange={() => {}} />);
    send('add storage');
    await screen.findByText('Which part?');
    const prompt = callModelBuilder.mock.calls[0][0];
    expect(prompt).not.toMatch(/This model currently has/);
    expect(prompt).not.toMatch(/^assistant: $/m);
  });

  test('a chat saved with the old text summary shows the card instead', () => {
    localStorage.setItem('sd.describeChat.m2', JSON.stringify([
      { role: 'assistant', content: 'This model currently has:\nModel: UK Electricity System\nStocks: pop (people)\n\nHow would you like to enhance it?' },
    ]));
    render(<AIDesigner model={existing} onChange={() => {}} />);
    expect(screen.getByTestId('model-summary-card')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/This model currently has/);
  });
});


test('Describe previews the proposed loop name and saves it on acceptance',async()=>{
 callModelBuilder.mockResolvedValueOnce(JSON.stringify({...good,loopNameChanges:[{path:['pop','births'],name:'Population growth'}]}));
 const onChange=vi.fn();
 render(<AIDesigner model={empty} onChange={onChange}/>);
 send('a growing population with its key loop named');
 expect(await screen.findByText('Add: Population growth')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:/^Accept$/}));
 expect(Object.values(onChange.mock.calls[0][0].loopNames)).toContain('Population growth');
 expect(onChange.mock.calls[0][0]).not.toHaveProperty('loopNameChanges');
});

test('an invalid optional loop-name suggestion is ignored instead of failing the Describe request', async () => {
  callModelBuilder.mockResolvedValueOnce(JSON.stringify({
    ...good,
    loopNameChanges: [{ path: ['density', 'pop'], name: 'Not a loop' }],
  }));
  const onChange = vi.fn();
  render(<AIDesigner model={empty} onChange={onChange} />);
  send('a growing population with a loop name');
  expect(await screen.findByTestId('diff-summary')).toBeTruthy();
  expect(await screen.findByText(/ignored the suggested loop name/)).toBeTruthy();
  expect(screen.queryByText(/Something went wrong talking to the AI/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(Object.values(onChange.mock.calls[0][0].loopNames || {})).not.toContain('Not a loop');
  expect(onChange.mock.calls[0][0]).not.toHaveProperty('loopNameChanges');
});

describe('AIDesigner — Add equations', () => {
  const shape = {
    id: 'm3', name: 'Adoption',
    stocks: [{ id: 's1', name: 'customers', units: 'people', initialEquation: '100' }, { id: 's2', name: 'prospects', units: 'people', initialEquation: '0', placeholder: true }],
    flows: [{ id: 'f1', name: 'joining', units: 'people/year', equation: '0', placeholder: true, sourceStockId: 's2', destStockId: 's1' }],
    auxiliaries: [], constants: [{ id: 'c1', name: 'contact_rate', units: '1/year', value: 0.2 }, { id: 'c2', name: 'conversion', units: 'dmnl', value: 0, placeholder: true }],
    causalLinks: [],
    referenceModes: [{ id: 'r1', variableId: 's1', description: 'Customers', trendSketch: 'grows steadily' }],
    assumptions: [{ id: 'as1', text: 'About 10,000 prospects at the start' }],
    experimentDefaults: { startTime: 0, stopTime: 5, dt: 1, outputVariables: ['s1'] },
  };
  const filled = {
    ...shape, stocks: [{ ...shape.stocks[0], initialEquation: '999' }, { ...shape.stocks[1], initialEquation: '10000' }],
    flows: [{ ...shape.flows[0], equation: 'prospects * conversion * contact_rate' }],
    constants: [{ ...shape.constants[0], value: 0.9 }, { ...shape.constants[1], value: 0.1 }],
    parameterGuesses: ['conversion 0.1'],
  };

  const patch = {
    equations: [
      { name: 'joining', equation: 'prospects * conversion * contact_rate', units: 'people/year' },
      { name: 'prospects', initialEquation: 'initial_prospects' },
      { name: 'conversion', value: 0.1, min: 0.05, max: 0.4 },
      { name: 'customers', initialEquation: '999' }, // given: 100
      { name: 'contact_rate', value: 0.9 }, // given: 0.2
      { name: 'joining', sourceStockId: 's1' }, // structure
      { name: 'brand_new_stock', equation: '1' }, // not an element
    ],
    newConstants: [{ name: 'initial_prospects', value: 10000, units: 'people', description: 'People who could adopt at the start.' }],
    parameterGuesses: ['conversion 0.1'],
    structureProblems: ['joining should also drain prospects'],
    stocks: [{ id: 'x', name: 'sneaky' }], // top-level structure
  };

  test('is always offered, says how many are empty, and sends a patch request with what the model records', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(patch));
    render(<AIDesigner model={shape} onChange={() => {}} />);
    const button = screen.getByTestId('add-equations');
    expect(button.textContent).toBe('Add equations (3 still empty)');
    fireEvent.click(button);
    await screen.findByTestId('diff-summary');
    const prompt = callModelBuilder.mock.calls[0][0];
    expect(prompt).toContain('TO FILL IN (3)');
    expect(prompt).toContain('About 10,000 prospects at the start');
    expect(prompt).toContain('customers: Customers — grows steadily');
    expect(prompt).toContain('never change them');
    expect(prompt).not.toContain('"stocks": [');
  });

  test('equations-only: fills the empty values, blocks every structural or given-value change, and the accepted model keeps its structure', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(patch));
    const onChange = vi.fn();
    render(<AIDesigner model={shape} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('add-equations'));
    const info = (await screen.findByTestId('patch-info')).textContent;
    expect(info).toMatch(/customers.*already given/);
    expect(info).toMatch(/contact_rate.*already given/);
    expect(info).toMatch(/joining.*sourceStockId/);
    expect(info).toMatch(/brand_new_stock.*not an element/);
    expect(info).toMatch(/stocks.*structure/);
    expect(info).toMatch(/joining should also drain prospects/);
    expect(screen.getByTestId('behaviour-check').textContent).toMatch(/Customers/);
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    const accepted = onChange.mock.calls[0][0];
    expect(accepted.stocks.map(s => s.name)).toEqual(['customers', 'prospects']); // nothing added
    expect(accepted.flows[0]).toMatchObject({ sourceStockId: 's2', destStockId: 's1', equation: 'prospects * conversion * contact_rate' });
    expect(accepted.stocks[0].initialEquation).toBe('100'); // given, kept
    expect(accepted.constants.find(c => c.name === 'contact_rate').value).toBe(0.2);
    expect(accepted.constants.find(c => c.name === 'conversion')).toMatchObject({ value: 0.1, min: 0.05, max: 0.4 });
    expect(accepted.constants.find(c => c.name === 'initial_prospects').value).toBe(10000);
    expect(accepted.assumptions.map(a => a.text)).toContain('conversion 0.1');
    expect(accepted.referenceModes).toEqual(shape.referenceModes);
  });

  test('"let the AI change the structure too" still uses the full-model path and keeps given values', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(filled));
    const onChange = vi.fn();
    render(<AIDesigner model={shape} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('add-equations-structure'));
    expect((await screen.findByTestId('fill-info')).textContent).toMatch(/customers/);
    expect(callModelBuilder.mock.calls[0][0]).toContain('Current model (edit this)');
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    const accepted = onChange.mock.calls[0][0];
    expect(accepted.stocks[0].initialEquation).toBe('100');
    expect(accepted.constants[0].value).toBe(0.2);
  });

  test('a patch that changes nothing says so and offers no proposal', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify({ equations: [{ name: 'customers', initialEquation: '5' }], stocks: [{ name: 'x' }] }));
    render(<AIDesigner model={shape} onChange={() => {}} />);
    fireEvent.click(screen.getByTestId('add-equations'));
    await screen.findByText(/Equations-only mode made no change/);
    expect(screen.queryByTestId('diff-summary')).toBeNull();
  });

  test('with nothing empty it says so without calling the AI', () => {
    const full = { ...shape, flows: [{ ...shape.flows[0], equation: 'prospects * 0.1' }], stocks: [{ ...shape.stocks[0] }, { ...shape.stocks[1], initialEquation: '5' }], constants: [{ ...shape.constants[0] }, { ...shape.constants[1], value: 0.1 }] };
    render(<AIDesigner model={full} onChange={() => {}} />);
    fireEvent.click(screen.getByTestId('add-equations'));
    expect(callModelBuilder).not.toHaveBeenCalled();
    expect(screen.getByText(/nothing to add/)).toBeTruthy();
  });
});

describe('AIDesigner — deliberate zeros', () => {
  test('stocks that start at 0 and a 0 switch are not "still empty": the button says all filled and no AI call is made', () => {
    const zeros = {
      name: 'Heat pumps', stocks: [{ id: 's1', name: 'orders_received', units: 'home', initialEquation: '0' }],
      flows: [{ id: 'f1', name: 'ordering', units: 'home/year', equation: '5', sourceStockId: null, destStockId: 's1' }],
      auxiliaries: [], constants: [{ id: 'c1', name: 'extra_training', units: 'team/year', value: 0 }],
      causalLinks: [], referenceModes: [], evidence: [], assumptions: [],
    };
    render(<AIDesigner model={zeros} onChange={() => {}} />);
    const button = screen.getByTestId('add-equations');
    expect(button.textContent).toBe('All equations filled in');
    fireEvent.click(button);
    expect(callModelBuilder).not.toHaveBeenCalled();
    expect(screen.getByText(/nothing to add/)).toBeTruthy();
  });
});

describe('AIDesigner — units', () => {
  const unitless = {
    ...good, id: 'm2',
    stocks: [{ ...good.stocks[0], units: '' }],
    flows: [{ ...good.flows[0], units: '' }],
    auxiliaries: [{ ...good.auxiliaries[0], units: 'people' }],
    constants: [{ ...good.constants[0], units: '' }],
    parameterGuesses: [],
  };

  test('a build that comes back without units gets one follow-up call for just those, listed as guesses', async () => {
    callModelBuilder
      .mockResolvedValueOnce(JSON.stringify(unitless))
      .mockResolvedValueOnce(JSON.stringify({ units: [
        { name: 'pop', units: 'people' }, { name: 'births', units: 'people/year' }, { name: 'rate', units: 'fraction' },
        { name: 'density', units: 'ignored: not in the list' },
      ] }));
    const onChange = vi.fn();
    render(<AIDesigner model={empty} onChange={onChange} />);
    send('a growing population');
    await screen.findByTestId('diff-summary');
    const ask = callModelBuilder.mock.calls[1][0];
    expect(ask).toContain('UNITS MISSING (3)');
    expect(ask.split('UNITS ALREADY SET')[0]).not.toContain('density');
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    const accepted = onChange.mock.calls[0][0];
    expect(accepted.stocks[0].units).toBe('people');
    expect(accepted.flows[0].units).toBe('people/year');
    expect(accepted.constants[0].units).toBe('fraction');
    expect(accepted.auxiliaries[0].units).toBe('people'); // given, never replaced
    expect(accepted.assumptions.map(a => a.text).join(' ')).toMatch(/Units added by the AI.*pop: people/);
  });

  test('a build that already has units makes no extra call', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(good));
    render(<AIDesigner model={empty} onChange={vi.fn()} />);
    send('a growing population');
    await screen.findByTestId('diff-summary');
    expect(callModelBuilder).toHaveBeenCalledTimes(1);
  });

  test('Add units fills only the empty units, never changes a set one, and lists the guesses', async () => {
    const model = { ...unitless, stocks: [{ ...unitless.stocks[0], units: 'persons' }] };
    callModelBuilder.mockResolvedValueOnce(JSON.stringify({ units: [
      { name: 'pop', units: 'people' }, { name: 'births', units: 'people/year' },
    ] }));
    const onChange = vi.fn();
    render(<AIDesigner model={model} onChange={onChange} />);
    const button = screen.getByTestId('add-units');
    expect(button.textContent).toBe('Add units (2 missing)');
    fireEvent.click(button);
    await screen.findByTestId('diff-summary');
    expect(callModelBuilder.mock.calls[0][0]).toContain('UNITS MISSING (2)');
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    const accepted = onChange.mock.calls[0][0];
    expect(accepted.stocks[0].units).toBe('persons');
    expect(accepted.flows[0].units).toBe('people/year');
    expect(accepted.assumptions[0].text).toMatch(/births: people\/year/);
    expect(accepted.assumptions[0].text).not.toMatch(/pop:/);
  });

  test('with nothing missing it says so and calls no AI', () => {
    render(<AIDesigner model={{ ...good, id: 'm3' }} onChange={vi.fn()} />);
    fireEvent.click(screen.getByTestId('add-units'));
    expect(callModelBuilder).not.toHaveBeenCalled();
    expect(screen.getByText(/nothing to add/)).toBeTruthy();
  });
});

describe('AIDesigner: Interview-style help', () => {
  test('a thin first description gets a "not said yet" nudge; Build anyway builds it', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(good));
    render(<AIDesigner model={empty} onChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Describe the system'), { target: { value: 'a population' } });
    fireEvent.keyDown(screen.getByLabelText('Describe the system'), { key: 'Enter' });
    expect(screen.getByTestId('describe-gaps').textContent).toMatch(/feedback loop/);
    expect(callModelBuilder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('build-anyway'));
    expect((await screen.findByTestId('diff-summary')).textContent).toMatch(/New model/);
  });

  test('the proposal opens with what was understood', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(good));
    render(<AIDesigner model={empty} onChange={vi.fn()} />);
    send('a growing population');
    expect((await screen.findByTestId('understood')).textContent).toMatch(/what I understood/);
  });

  test('a failed reply offers Try again, which resends without repeating the message', async () => {
    callModelBuilder.mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(JSON.stringify(good));
    render(<AIDesigner model={empty} onChange={vi.fn()} />);
    send('a growing population');
    fireEvent.click(await screen.findByTestId('describe-retry'));
    expect((await screen.findByTestId('diff-summary')).textContent).toMatch(/New model/);
    expect(screen.getAllByText('a growing population')).toHaveLength(1);
    expect(screen.queryByTestId('describe-retry')).toBeNull();
  });
});
