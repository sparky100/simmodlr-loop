import React from 'react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { buildModel } from '../../src/engine/index.js';
import AssessPanel from '../../src/ui/execute/AssessPanel.jsx';

// useSimulation drives a Web Worker, unavailable in jsdom: run the real engine
// in a microtask instead, so status goes running → complete.
vi.mock('../../src/ui/execute/useSimulation.js', () => ({
  useSimulation: () => {
    const [status, setStatus] = React.useState('idle');
    const [result, setResult] = React.useState(null);
    return {
      status, result, error: null, cancel: () => {},
      run: (snapshot, config) => {
        setStatus('running');
        Promise.resolve().then(() => { setResult(buildModel(snapshot, config).run()); setStatus('complete'); });
      },
    };
  },
}));

vi.mock('../../src/llm/apiClient.js', () => ({
  isAiConfigured: () => true,
  callLLM: vi.fn(async () => '[readable:shape:deep] The formula nests four levels deep.\n\nThis model is well built overall.'),
}));
import { callLLM } from '../../src/llm/apiClient.js';

afterEach(cleanup);

// Verdict findings and the design review start folded; open them all.
function expandAll() {
  screen.queryAllByRole('button', { expanded: false }).forEach(b => fireEvent.click(b));
}

function model(overrides = {}) {
  return {
    stocks: [{ id: 's', name: 'stock', units: 'units', initialEquation: '10', description: 'A stock.' }],
    flows: [{
      id: 'f', name: 'outflow', units: 'units/year', equation: 'stock * loss',
      sourceStockId: 's', destStockId: null, description: 'Drains the stock.',
    }],
    auxiliaries: [],
    constants: [{ id: 'c', name: 'loss', units: '1/year', value: 0.1, description: 'The loss fraction.' }],
    goals: [], causalLinks: [], backingLinks: [],
    experimentDefaults: { startTime: 0, stopTime: 10, dt: 0.5, timeUnit: 'years', outputVariables: ['s'] },
    ...overrides,
  };
}

const result = () => ({
  timeAxis: [0, 1, 2, 3],
  timeSeries: { s: [10, 9.05, 8.19, 7.41], f: [-1, -0.9, -0.82, -0.74] },
  warnings: [],
});

describe('AssessPanel', () => {
  test('shows the four questions, and calls an unchecked one "not checked"', () => {
    render(<AssessPanel model={model()} result={null} />);
    for (const key of ['sound', 'robust', 'substantiated', 'readable']) {
      expect(screen.getByTestId(`assess-verdict-${key}`)).toBeTruthy();
    }
    expect(screen.getByTestId('assess-state-robust').textContent).toBe('not checked');
    expect(screen.getByText(/No score, and nothing here blocks a run or a save/)).toBeTruthy();
  });

  test('with a run, Robust is assessed and the step-size check is offered', () => {
    render(<AssessPanel model={model()} result={result()} />);
    expect(screen.getByTestId('assess-state-robust').textContent).not.toBe('not checked');
    expect(screen.getByTestId('assess-check-step')).toBeTruthy();
  });

  test('the step-size check runs the model and keeps the result', async () => {
    render(<AssessPanel model={model()} result={result()} />);
    fireEvent.click(screen.getByTestId('assess-check-step'));
    await waitFor(() => {
      expect(screen.getByTestId('assess-check-step').textContent).toMatch(/Check again at half the step/);
    });
  });

  test('a model that cannot run says so, with the error as a finding', () => {
    const broken = model();
    broken.flows[0].equation = 'nope';
    render(<AssessPanel model={broken} result={null} />);
    expect(screen.getByTestId('assess-state-sound').textContent).toBe('problem');
    expandAll();
    expect(screen.getByText(/nope/)).toBeTruthy();
  });

  test('Readable reflects a formula that nests too deep', () => {
    const deep = model({
      constants: [
        ...model().constants,
        ...['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ id: `x${n}`, name: n, units: 'units', value: 1, description: 'A constant.' })),
      ],
      auxiliaries: [{
        id: 'deep', name: 'deep', units: 'units', equation: '(a + b) * (c + d * (e + f))', description: 'A value.',
      }],
    });
    render(<AssessPanel model={deep} result={null} />);
    expect(screen.getByTestId('assess-state-readable').textContent).toBe('worth a look');
    expandAll();
    expect(screen.getByText(/nests 4 levels deep/)).toBeTruthy();
  });

  test('a finding is never printed twice', () => {
    // The panel renders the headline and then the findings; a headline that
    // repeats finding #1 made a reader count six lines for five findings.
    render(<AssessPanel model={model()} result={null} />);
    expandAll();
    expect(screen.getAllByText(/Nothing in the model is backed/)).toHaveLength(1);
  });

  test('explaining the findings keeps only the paragraphs that cite one', async () => {
    const deep = model({
      constants: [
        ...model().constants,
        ...['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ id: `x${n}`, name: n, units: 'units', value: 1, description: 'A constant.' })),
      ],
      auxiliaries: [{
        id: 'deep', name: 'deep', units: 'units', equation: '(a + b) * (c + d * (e + f))', description: 'A value.',
      }],
    });
    render(<AssessPanel model={deep} result={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Explain these findings' }));
    await waitFor(() => expect(screen.getByText(/The formula nests four levels deep/)).toBeTruthy());
    // The uncited sentence is not shown, and nothing announces it.
    expect(screen.queryByText(/well built overall/)).toBeNull();
    expect(screen.queryByText(/dropped/)).toBeNull();
    expect(screen.getByText(/readable:shape:deep/)).toBeTruthy();
  });
});

describe('AssessPanel verdict rows', () => {
  const unused = () => model({ auxiliaries: [{ id: 'a2', name: 'spare', units: 'units/year', equation: '1', description: 'Unused.' }] });

  test('a row with nothing to open has no chevron; a worth-a-look row opens to its detail', () => {
    render(<AssessPanel model={unused()} result={null} />);
    // Substantiated: not backed, so it has findings. Robust: not run, nothing to open.
    expect(screen.getByTestId('assess-verdict-robust').querySelector('button').getAttribute('aria-expanded')).toBeNull();
    const sound = screen.getByTestId('assess-verdict-sound').querySelector('button');
    expect(sound.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/not referenced by any other variable/)).toBeNull();
    fireEvent.click(sound);
    expect(screen.getByTestId('assess-verdict-sound').textContent).toMatch(/Structure & orphans/);
    expect(screen.getByTestId('assess-verdict-sound').textContent).toMatch(/not referenced by any other variable/);
    expect(screen.getByTestId('assess-verdict-sound').textContent).toMatch(/The full list is in Design → Model → Health\./);
  });

  test('the footer no longer repeats a count, and points to Readability only when there are notes', () => {
    const { rerender } = render(<AssessPanel model={model()} result={null} />);
    expect(screen.queryByText(/findings? in total/)).toBeNull();
    expect(screen.queryByText(/Readability notes are editable/)).toBeNull();
    const deep = model({
      constants: [...model().constants, ...['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ id: `x${n}`, name: n, units: 'units', value: 1, description: 'A constant.' }))],
      auxiliaries: [{ id: 'deep', name: 'deep', units: 'units', equation: '(a + b) * (c + d * (e + f))', description: 'A value.' }],
    });
    rerender(<AssessPanel model={deep} result={null} />);
    expect(screen.getByText(/Readability notes are editable in Design → Model → Readability\./)).toBeTruthy();
    expect(screen.getByTestId('assess-verdict-readable').textContent).toMatch(/1 formula nests more than 3 blocks deep \('deep'\)/);
  });
});

describe('AssessPanel design review', () => {
  test('lists design findings and claims nothing it did not check', () => {
    render(<AssessPanel model={model()} result={null} />);
    expandAll();
    expect(screen.getByTestId('design-review')).toBeTruthy();
    expect(screen.getByTestId('design-review').textContent).toMatch(/No reference mode is recorded/);
    expect(screen.getByTestId('design-review').textContent).not.toMatch(/Not checked|Nothing found|Can't judge/);
  });
});

describe('AssessPanel folds', () => {
  test('findings and the design review start folded; headlines stay visible; a click opens one', () => {
    render(<AssessPanel model={model()} result={null} />);
    expect(screen.getByTestId('assess-verdict-substantiated').textContent).not.toMatch(/expand to read|\d+ findings?\b/);
    expect(screen.queryByText(/No reference mode is recorded/)).toBeNull();
    const head = screen.getByTestId('assess-verdict-substantiated').querySelector('button');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('assess-verdict-substantiated').textContent).not.toMatch(/expand to read/);
  });
});

describe('AssessPanel order and intro', () => {
  test('the four verdicts lead, then the design review, then a folded "Is Loop the right tool?"', () => {
    render(<AssessPanel model={model()} result={null} />);
    expect(screen.getByText(/^Four checks on this model\. No score, and nothing here blocks a run or a save\./)).toBeTruthy();
    expect(screen.queryByText(/Four separate questions/)).toBeNull();
    const ids = ['assess-verdict-sound', 'assess-verdict-robust', 'assess-verdict-substantiated', 'assess-verdict-readable', 'design-review', 'approach-fold'];
    const nodes = ids.map(id => screen.getByTestId(id));
    nodes.slice(1).forEach((n, i) => {
      expect(nodes[i].compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    // Folded by default: the card's own text is not rendered until opened.
    expect(screen.queryByTestId('approach-card')).toBeNull();
    fireEvent.click(nodes[5].querySelector('button'));
    expect(screen.getByTestId('approach-card')).toBeTruthy();
  });
});

describe('AssessPanel design review (one section, by the method\'s questions)', () => {
  test('is the only design section, folded, and lists findings by the method\'s sections once', () => {
    render(<AssessPanel model={model()} result={null} />);
    expect(screen.queryByText(/^Critique against the method/)).toBeNull();
    const critique = screen.getByTestId('design-review');
    expect(screen.queryByTestId('critique-reference')).toBeNull();
    fireEvent.click(critique.querySelector('button'));
    expect(screen.getByTestId('critique-reference').textContent).toMatch(/No reference mode is recorded/);
    // Sections with nothing to say are not shown, and no limits list is printed.
    expect(screen.queryByTestId('critique-behaviour')).toBeNull();
    expect(critique.textContent).not.toMatch(/Not checked|Nothing found/);
  });

  test('says what was checked and clear, as facts', () => {
    render(<AssessPanel model={model({ notes: 'How many homes wait for a heat pump.', description: 'Heat pump installs', goals: [{ id: 'g', name: 'g' }] })} result={null} />);
    fireEvent.click(screen.getByTestId('design-review').querySelector('button'));
    const checked = screen.getByTestId('critique-checked').textContent;
    expect(checked).toMatch(/Checked and clear/);
    expect(checked).toMatch(/The model has a description, 36 characters of notes and 1 goal\./);
  });

  test('a write-up that cites no finding of this model is dropped silently, asked for once more, and the findings stand alone', async () => {
    render(<AssessPanel model={model()} result={null} />);
    fireEvent.click(screen.getByTestId('design-review').querySelector('button'));
    const before = callLLM.mock.calls.length;
    // The mocked reply cites an id this model has no finding for, and adds an uncited sentence.
    fireEvent.click(screen.getByTestId('critique-button'));
    await waitFor(() => expect(screen.getByTestId('critique-button').textContent).toBe('Write again'));
    expect(callLLM.mock.calls.length - before).toBe(2);
    expect(screen.queryByText(/well built overall/)).toBeNull();
    expect(screen.queryByTestId('critique-paragraph')).toBeNull();
    expect(screen.getByTestId('design-review').textContent).not.toMatch(/left out|No write-up available|not backed/);
    expect(screen.getByTestId('design-review').textContent).toMatch(/No reference mode is recorded/);
  });
});
