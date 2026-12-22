import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('../../src/llm/apiClient.js', () => ({ callLLM: vi.fn(), callModelBuilder: vi.fn() }));
vi.mock('../../src/ui/visual-designer/VisualDesigner.jsx', () => ({ default: () => <div>diagram</div> }));

import AIDesigner from '../../src/ui/ai-designer/AIDesigner.jsx';
import { callModelBuilder } from '../../src/llm/apiClient.js';
import { defaultExtractModel } from '../../src/llm/interview/strategyInterface.js';
import { fixEquationNames, equationNamesBlock, equationRef } from '../../src/ui/ai-designer/equationNames.js';
import { buildAddEquationsPrompt } from '../../src/ui/ai-designer/addEquations.js';
import { normalizeModelVars } from '../../src/ui/ai-designer/describeHelpers.js';
import { validateModel } from '../../src/engine/validator.js';

// What Interview -> Promote leaves: elements named the way people say them.
function promoted() {
  const m = defaultExtractModel({
    extractedState: {
      stocks: [
        { id: 's_fit', name: 'Fitness', units: 'fitness points' },
        { id: 's_inj', name: 'Injury burden', units: 'injury points' },
      ],
      flows: [
        { id: 'f_gain', name: 'Fitness gain', units: 'fitness points/week', destId: 's_fit' },
        { id: 'f_onset', name: 'Injury onset', units: 'injury points/week', destId: 's_inj' },
        { id: 'f_rec', name: 'Injury recovery', units: 'injury points/week', sourceId: 's_inj' },
      ],
      variables: [
        { id: 'v_load', name: 'Training load', type: 'auxiliary', units: 'km/week' },
        { id: 'v_risk', name: 'Injury risk', type: 'auxiliary', units: 'dmnl' },
        { id: 'v_k', name: 'Gain rate', type: 'exogenous', units: '1/week' },
      ],
    },
  });
  return { id: 'run2', name: 'Run2', ...m, experimentDefaults: { startTime: 0, stopTime: 20, dt: 1, outputVariables: ['s_fit'] } };
}

// The AI writes underscored, differently capitalised names.
const nearMiss = {
  equations: [
    { name: 'Fitness gain', equation: 'Training_load * gain_rate' },
    { name: 'Injury onset', equation: 'injury_risk * 5' },
    { name: 'Injury recovery', equation: 'Injury_burden / 4' },
    { name: 'Injury risk', equation: 'MIN(1, Training_load / 100)' },
    { name: 'Training load', equation: '40' },
    { name: 'Fitness', initialEquation: '10' },
    { name: 'Injury burden', initialEquation: '0', placeholder: true },
  ],
  newConstants: [],
};

beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });
afterEach(cleanup);

describe('names in equations', () => {
  test('equationRef quotes only names that need it', () => {
    expect(equationRef('Training load')).toBe('"Training load"');
    expect(equationRef('rate')).toBe('rate');
  });

  test('near-miss references are rewritten to the exact name; functions and unknowns are left', () => {
    const names = ['Training load', 'Injury risk', 'rate'];
    expect(fixEquationNames('Training_load * RATE + MAX(injury_risk, 1)', names).equation)
      .toBe('"Training load" * rate + MAX("Injury risk", 1)');
    expect(fixEquationNames('mystery * 2', names)).toEqual({ equation: 'mystery * 2', fixed: [] });
  });

  test('a key two names share is not guessed', () => {
    expect(fixEquationNames('a_b', ['a b', 'A_B']).equation).toBe('a_b');
  });

  test('the prompt block gives the exact way to write each name', () => {
    expect(equationNamesBlock(promoted())).toContain('- "Training load"');
  });

  test('the full-model path repairs near-misses too', () => {
    const m = promoted();
    m.flows[0].equation = 'Training_load * gain_rate';
    normalizeModelVars(m);
    expect(m.flows[0].equation).toBe('"Training load" * "Gain rate"');
    expect(validateModel({ ...m, auxiliaries: m.auxiliaries.map(a => ({ ...a, equation: '1' })) }).errors).toEqual([]);
  });
});

describe('Add equations prompt naming', () => {
  test('keeps existing names, names helper constants in the model style, and quotes spaced names', () => {
    const p = buildAddEquationsPrompt(promoted());
    expect(p).toContain('Element naming');
    expect(p).toContain('one consistent convention for every stock');
    expect(p).toContain('preserve every existing element\'s "name" and capitalisation verbatim');
    expect(p).toContain('"Injury status"');
    expect(p).toContain('Birth rate 0.03 per year');
  });
});

describe('Interview -> Promote -> Add equations with spaced names', () => {
  test('underscored and mis-capitalised names are fixed, so the model has no errors', async () => {
    callModelBuilder.mockResolvedValueOnce(JSON.stringify({
      ...nearMiss,
      equations: nearMiss.equations.map(e => e.name === 'Fitness gain' ? { ...e, equation: 'Training_load * gain_rate' } : e),
    }));
    const onChange = vi.fn();
    render(<AIDesigner model={promoted()} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('add-equations'));
    await screen.findByTestId('diff-summary');
    expect(callModelBuilder).toHaveBeenCalledTimes(1); // no "fix errors" retry needed
    const prompt = callModelBuilder.mock.calls[0][0];
    expect(prompt).toContain('- "Training load"');
    expect(prompt).toContain('EQUATION NAMES');
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    const accepted = onChange.mock.calls[0][0];
    expect(accepted.flows.find(f => f.name === 'Injury onset').equation).toBe('"Injury risk" * 5');
    expect(accepted.flows.find(f => f.name === 'Injury recovery').equation).toBe('"Injury burden" / 4');
    expect(validateModel(accepted).errors).toEqual([]);
  });

  test('a name that matches nothing triggers the retry with the exact names, which then succeeds', async () => {
    const wrong = { ...nearMiss, equations: nearMiss.equations.map(e => e.name === 'Injury onset' ? { ...e, equation: 'Risk_of_injury * 5' } : e) };
    const fixed = nearMiss;
    callModelBuilder.mockResolvedValueOnce(JSON.stringify(wrong)).mockResolvedValueOnce(JSON.stringify(fixed));
    const onChange = vi.fn();
    render(<AIDesigner model={promoted()} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('add-equations'));
    await screen.findByTestId('diff-summary');
    expect(callModelBuilder).toHaveBeenCalledTimes(2);
    const retry = callModelBuilder.mock.calls[1][0];
    expect(retry).toContain('Risk_of_injury');
    expect(retry).toContain('- "Injury risk"');
    fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    expect(validateModel(onChange.mock.calls[0][0]).errors).toEqual([]);
  });
});
