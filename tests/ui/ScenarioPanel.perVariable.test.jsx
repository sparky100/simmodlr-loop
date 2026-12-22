import React from 'react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';

// A: Scenarios' comparison chart used to lock onto a single dropdown-picked
// output variable ("a scenario gives 1 variable output that's too
// restrictive" — user report). It now reuses ResultsPerVariableGrid, the
// same multi-variable small-multiple grid the Run tab's own "Per variable"
// view uses, with every selected scenario riding comparisonRuns. Mirrors
// ExecutePanel.comparison.test.jsx's mocking convention: mock db/models.js
// and useBatchSimulation.js with a controllable fake, stub
// ResultsPerVariableGrid to a <div> surfacing the props under test as text.

vi.mock('../../src/db/models.js', () => ({
  getScenarios: vi.fn(),
  createScenario: vi.fn(() => Promise.resolve({})),
  updateScenario: vi.fn(() => Promise.resolve({})),
  deleteScenario: vi.fn(() => Promise.resolve({})),
  createRun: vi.fn(() => Promise.resolve({ data: {}, error: null })),
}));
import { getScenarios, createScenario, updateScenario, createRun } from '../../src/db/models.js';

// 'complete' deferred to a microtask (not set synchronously alongside
// 'running') so React observes a genuine 'running' -> 'complete' transition
// on every call to run() — see ExecutePanel.baseline.test.jsx's identical
// note for why a same-batch synchronous flip silently breaks a SECOND run.
vi.mock('../../src/ui/execute/useBatchSimulation.js', () => ({
  useBatchSimulation: () => {
    const [status, setStatus] = React.useState('idle');
    const [results, setResults] = React.useState(null);
    const [progress, setProgress] = React.useState({ done: 0, total: 0 });
    return {
      status, results, progress, error: null, cancel: () => {},
      run: (runs) => {
        setStatus('running');
        setResults(null);
        Promise.resolve().then(() => {
          setResults(runs.map(r => ({
            label: r.label,
            result: {
              timeAxis: [0, 1],
              timeSeries: Object.fromEntries((r.modelJson.stocks || []).map(s => [s.id, [1, 2]])),
            },
          })));
          setStatus('complete');
          setProgress({ done: runs.length, total: runs.length });
        });
      },
    };
  },
}));

vi.mock('../../src/ui/execute/ResultsPerVariableGrid.jsx', () => ({
  default: ({ seriesList, comparisonRuns }) => (
    <div>{`grid seriesList:${seriesList.length} comparisonRuns:${comparisonRuns.map(c => c.label).join(',')}`}</div>
  ),
  ResultsGridToolbar: () => null,
}));

const { default: ScenarioPanel } = await import('../../src/ui/execute/ScenarioPanel.jsx');

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function model() {
  return {
    id: 'm1', name: 'Test',
    stocks: [{ id: 's1', name: 'S1', initialEquation: '10' }, { id: 's2', name: 'S2', initialEquation: '20' }],
    flows: [], auxiliaries: [],
    constants: [{ id: 'c1', name: 'rate', value: 0.1 }],
    experimentDefaults: {},
  };
}

function boolModel() {
  const m = model();
  m.constants.push({ id: 'c2', name: 'subsidy_active', value: 0, isBoolean: true });
  return m;
}

function fourScenarios() {
  return [
    { id: 'sc1', name: 'Scenario A', overrides: { c1: 0.2 } },
    { id: 'sc2', name: 'Scenario B', overrides: { c1: 0.3 } },
    { id: 'sc3', name: 'Scenario C', overrides: { c1: 0.4 } },
    { id: 'sc4', name: 'Scenario D', overrides: { c1: 0.5 } },
  ];
}

// v.description now rides through listOverridableVariables (applyOverrides.js)
// — surfaced here as a hover tooltip on the New Scenario form's existing
// override checklist label, same field FormsEditor's "Description
// (optional)" textarea writes.
describe('ScenarioPanel — new scenario form parameter descriptions', () => {
  test('shows the constant\'s description as a hover tooltip on its checklist row', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    const m = model();
    m.constants[0].description = 'Growth rate applied per period.';
    render(<ScenarioPanel model={m} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));
    const label = screen.getByText('rate (Constant)');
    expect(label.getAttribute('title')).toBe('Growth rate applied per period.');
  });

  test('no title attribute when the constant has no description', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));
    const label = screen.getByText('rate (Constant)');
    expect(label.hasAttribute('title')).toBe(false);
  });
});

// A long scenario list used to push the only way to run a comparison off the
// bottom of the panel. The button now sits above the list (and sticks), the
// list is bounded, and a name/description filter makes one findable.
describe('ScenarioPanel — long list, run button and filter', () => {
  function manyScenarios() {
    return Array.from({ length: 13 }, (_, i) => ({
      id: `sc${i + 1}`,
      name: i === 12 ? 'Special budget' : `Case ${String(i + 1).padStart(2, '0')}`,
      description: i === 12 ? 'The one with the extra money' : '',
      overrides: { c1: 0.1 + i / 100 },
    }));
  }

  test('Run & Save is above the list and sticky, and the list is bounded with Show more', async () => {
    getScenarios.mockResolvedValue({ data: manyScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Case 01')).toBeTruthy());

    const run = screen.getByText('▶ Run & Save Comparison');
    const first = screen.getByText('Case 01');
    // compareDocumentPosition: 4 = first node follows the run button.
    expect(run.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(run.parentElement.style.position).toBe('sticky');

    // Ten at a time; three more behind Show more.
    expect(screen.queryByText('Case 11')).toBeNull();
    const more = screen.getByRole('button', { name: 'Show 3 more' });
    fireEvent.click(more);
    expect(screen.getByText('Case 11')).toBeTruthy();
    expect(screen.getByText('Special budget')).toBeTruthy();
  });

  test('filters by name or description, and Clear restores the list', async () => {
    getScenarios.mockResolvedValue({ data: manyScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Case 01')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Filter scenarios by name or description'), { target: { value: 'special' } });
    expect(screen.getByText('1 of 13')).toBeTruthy();
    expect(screen.getByText('Special budget')).toBeTruthy();
    expect(screen.queryByText('Case 01')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('13 of 13')).toBeTruthy();
    expect(screen.getByText('Case 01')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter scenarios by name or description'), { target: { value: 'extra money' } });
    expect(screen.getByText('1 of 13')).toBeTruthy();
    expect(screen.getByText('Special budget')).toBeTruthy();
  });
});

describe('ScenarioPanel — multi-variable comparison (A)', () => {
  test('selecting 2 scenarios and running surfaces every output variable (not 1), with both scenario labels', async () => {
    getScenarios.mockResolvedValue({ data: fourScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Scenario A'));
    fireEvent.click(screen.getByLabelText('Scenario B'));
    act(() => { screen.getByText(/Run & Save Comparison/).click(); });

    await waitFor(() => expect(screen.getByText(/grid seriesList:/)).toBeTruthy());
    expect(screen.getByText('grid seriesList:2 comparisonRuns:Scenario A,Scenario B')).toBeTruthy();
  });

  // Regression guard: the old single-output dropdown must not reappear.
  test('the old "Output to chart" dropdown is gone', async () => {
    getScenarios.mockResolvedValue({ data: fourScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());
    expect(screen.queryByText('Output to chart')).toBeNull();
  });
});

describe('ScenarioPanel — Data table', () => {
  test('offers the Data table, with each scenario selectable as the run shown', async () => {
    getScenarios.mockResolvedValue({ data: fourScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Scenario A'));
    fireEvent.click(screen.getByLabelText('Scenario B'));
    act(() => { screen.getByText(/Run & Save Comparison/).click(); });
    await waitFor(() => expect(screen.getByText(/grid seriesList:/)).toBeTruthy());

    fireEvent.click(screen.getByText('Data table'));
    expect(screen.queryByText(/grid seriesList:/)).toBeNull();
    const options = [...document.querySelectorAll('option')].map(o => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['This run', 'Scenario A', 'Scenario B']));
  });
});

describe('ScenarioPanel — comparison cap (MAX_COMPARISON_RUNS = 3)', () => {
  test('a 4th scenario\'s checkbox disables once 3 are checked; already-checked ones stay clickable; a footnote appears', async () => {
    getScenarios.mockResolvedValue({ data: fourScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Scenario A'));
    fireEvent.click(screen.getByLabelText('Scenario B'));
    fireEvent.click(screen.getByLabelText('Scenario C'));

    expect(screen.getByLabelText('Scenario D').disabled).toBe(true);
    expect(screen.getByLabelText('Scenario A').disabled).toBe(false); // already checked — stays clickable (to uncheck)
    expect(screen.getByText(/Up to 3 scenarios at a time/)).toBeTruthy();
  });

  test('baseline never counts toward the cap — it is not a checkbox at all', async () => {
    getScenarios.mockResolvedValue({ data: fourScenarios().slice(0, 3) }); // exactly 3 scenarios
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());

    fireEvent.click(screen.getByLabelText('Scenario A'));
    fireEvent.click(screen.getByLabelText('Scenario B'));
    fireEvent.click(screen.getByLabelText('Scenario C'));
    // All 3 selectable scenarios checked (at the cap) — none of them
    // should themselves be disabled, since baseline (implicit, unlisted)
    // never occupies a slot in the cap.
    expect(screen.getByLabelText('Scenario A').disabled).toBe(false);
    expect(screen.getByLabelText('Scenario B').disabled).toBe(false);
    expect(screen.getByLabelText('Scenario C').disabled).toBe(false);
  });
});

// Option A (compare consolidation): a pointer under the results grid to
// the app's other comparison surface — every variant is now saved as a
// real run too (persistComparisonRuns), so this is just a navigation
// shortcut to where saved runs are compared, not a deep link.
describe('ScenarioPanel — "Open Run History" pointer under results', () => {
  async function runComparison(props = {}) {
    getScenarios.mockResolvedValue({ data: fourScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" {...props} />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Scenario A'));
    act(() => { screen.getByText(/Run & Save Comparison/).click(); });
    await waitFor(() => expect(screen.getByText(/grid seriesList:/)).toBeTruthy());
  }

  test('renders with results when onOpenRunHistory is provided, and clicking it navigates', async () => {
    const onOpenRunHistory = vi.fn();
    await runComparison({ onOpenRunHistory });
    const link = screen.getByText('Open Run History →');
    fireEvent.click(link);
    expect(onOpenRunHistory).toHaveBeenCalledTimes(1);
  });

  test('absent without the callback (standalone mounts)', async () => {
    await runComparison();
    expect(screen.queryByText('Open Run History →')).toBeNull();
  });

  test('absent before any comparison has completed', async () => {
    getScenarios.mockResolvedValue({ data: fourScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" onOpenRunHistory={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());
    expect(screen.queryByText('Open Run History →')).toBeNull();
  });
});

// Scenarios: save with parameters, editable, described, full results canvas
// — a saved scenario now persists a description, can be edited in place
// (wiring up the previously-unused updateScenario), and running a
// comparison saves every variant as a real run (Run History permanence,
// full results canvas), not just an ephemeral in-browser re-simulation.
describe('ScenarioPanel — description, edit, and persisted comparison runs', () => {
  test('a description entered on the New Scenario form is passed to createScenario', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));
    fireEvent.change(screen.getByPlaceholderText('e.g. Aggressive expansion'), { target: { value: 'High growth' } });
    fireEvent.change(screen.getByPlaceholderText('What does this scenario represent, and why?'), { target: { value: 'Aggressive market entry.' } });
    const checkbox = screen.getByText('rate (Constant)').parentElement.querySelector('input[type="checkbox"]');
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByText('Save Scenario'));
    await waitFor(() => expect(createScenario).toHaveBeenCalled());
    expect(createScenario).toHaveBeenCalledWith('m1', 'u1', 'High growth', { c1: 0.1 }, 'Aggressive market entry.');
  });

  test('a scenario\'s description renders muted under its name in the list', async () => {
    getScenarios.mockResolvedValue({ data: [{ ...fourScenarios()[0], description: 'Why this exists.' }] });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());
    expect(screen.getByText('Why this exists.')).toBeTruthy();
  });

  test('clicking Edit opens the form pre-filled, and saving calls updateScenario with the new values', async () => {
    getScenarios.mockResolvedValue({ data: [{ ...fourScenarios()[0], description: 'Old description.' }] });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Edit Scenario A'));
    const nameInput = screen.getByPlaceholderText('e.g. Aggressive expansion');
    expect(nameInput.value).toBe('Scenario A');
    expect(screen.getByPlaceholderText('What does this scenario represent, and why?').value).toBe('Old description.');
    fireEvent.change(nameInput, { target: { value: 'Scenario A renamed' } });
    fireEvent.click(screen.getByText('Save Changes'));
    await waitFor(() => expect(updateScenario).toHaveBeenCalled());
    expect(updateScenario).toHaveBeenCalledWith('sc1', { name: 'Scenario A renamed', overrides: { c1: 0.2 }, description: 'Old description.' });
  });

  test('running a comparison saves the baseline and every ran scenario as a real run, tagged sourceType: scenario', async () => {
    getScenarios.mockResolvedValue({ data: fourScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Scenario A'));
    act(() => { screen.getByText(/Run & Save Comparison/).click(); });
    await waitFor(() => expect(screen.getByText(/grid seriesList:/)).toBeTruthy());
    await waitFor(() => expect(createRun).toHaveBeenCalledTimes(2));

    const [baselineCall, scenarioCall] = createRun.mock.calls.map(c => c[0]);
    expect(baselineCall.run_label).toBe('Baseline');
    expect(baselineCall.experiment_config.sourceType).toBe('scenario');
    expect(baselineCall.experiment_config.scenarioId).toBeUndefined();
    expect(baselineCall.model_id).toBe('m1');
    expect(baselineCall.user_id).toBe('u1');

    expect(scenarioCall.run_label).toBe('Scenario A');
    expect(scenarioCall.experiment_config.sourceType).toBe('scenario');
    expect(scenarioCall.experiment_config.scenarioId).toBe('sc1');

    await waitFor(() => expect(screen.getByText('Saved to Run History')).toBeTruthy());
  });
});

// User report: "in the parameter setting for a scenario .. Booleans should
// be edited as check boxes rather than 1 and 0, as in the slider" —
// LiveParameterSliders.jsx already renders a boolean constant as a
// checkbox with an ON/OFF label; the Scenario override editor now matches.
describe('ScenarioPanel — boolean constant overrides render as a checkbox', () => {
  test('a boolean constant\'s override row is a checkbox with an ON/OFF label, not a number input', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={boolModel()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));

    const row = screen.getByText('subsidy_active (Constant)').closest('div');
    expect(row.querySelector('input[type="number"]')).toBeNull();
    expect(screen.getByLabelText('subsidy_active')).toHaveProperty('type', 'checkbox');
    expect(screen.getByText('OFF')).toBeTruthy();

    // A non-boolean constant on the same form is unaffected.
    const rateRow = screen.getByText('rate (Constant)').closest('div');
    expect(rateRow.querySelector('input[type="number"]')).toBeTruthy();
  });

  test('toggling the boolean checkbox and saving passes 1/0, not true/false, to createScenario', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={boolModel()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));

    fireEvent.change(screen.getByPlaceholderText('e.g. Aggressive expansion'), { target: { value: 'Subsidy on' } });
    // Include the override (the row's own leading checkbox), then flip its
    // boolean value on.
    const row = screen.getByText('subsidy_active (Constant)').closest('div');
    fireEvent.click(row.querySelector('input[type="checkbox"]')); // include override
    expect(screen.getByText('OFF')).toBeTruthy(); // still 0 (the constant's own default) until toggled
    fireEvent.click(screen.getByLabelText('subsidy_active')); // flip the value itself
    expect(screen.getByText('ON')).toBeTruthy();

    fireEvent.click(screen.getByText('Save Scenario'));
    await waitFor(() => expect(createScenario).toHaveBeenCalled());
    expect(createScenario).toHaveBeenCalledWith('m1', 'u1', 'Subsidy on', { c2: 1 }, '');
  });

  test('editing a scenario with a boolean override re-opens it as a checked/unchecked checkbox, not a number field', async () => {
    getScenarios.mockResolvedValue({ data: [{ id: 'sc1', name: 'Subsidy scenario', overrides: { c2: 1 } }] });
    render(<ScenarioPanel model={boolModel()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Subsidy scenario')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Edit Subsidy scenario'));
    expect(screen.getByLabelText('subsidy_active')).toHaveProperty('checked', true);
    expect(screen.getByText('ON')).toBeTruthy();
  });
});

// B1: contrast line explaining what a Scenario gives you over sliders/
// direct editing — always visible, not just in the empty state.
describe('ScenarioPanel — B1 contrast line', () => {
  test('renders with no scenarios yet', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText(/No scenarios yet/)).toBeTruthy());
    expect(screen.getByText(/unlike the Live Parameter Sliders/i)).toBeTruthy();
  });

  test('renders once scenarios exist too', async () => {
    getScenarios.mockResolvedValue({ data: fourScenarios() });
    render(<ScenarioPanel model={model()} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('Scenario A')).toBeTruthy());
    expect(screen.getByText(/unlike the Live Parameter Sliders/i)).toBeTruthy();
  });
});

// User report: "Add a filter so users can easily find a parameter to
// edit" — same threshold/behavior as LiveParameterSliders.jsx's own new
// filter (shown once the override checklist is long enough to need one;
// never touches which overrides are actually included/valued).
describe('ScenarioPanel — override checklist filter', () => {
  function manyConstantsModel(n) {
    return {
      ...model(),
      // Stocks are also overridable (stock-initial) — clear them so the
      // checklist's length is exactly `n`, isolating the filter's own
      // threshold from model()'s own base fixture.
      stocks: [],
      constants: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `Param ${i}`, value: i })),
    };
  }

  test('no filter input for a short checklist (6 or fewer overridables)', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={manyConstantsModel(6)} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));
    expect(screen.queryByPlaceholderText('Filter parameters…')).toBeNull();
  });

  test('a filter input appears once the checklist is long, and narrows the shown rows by name', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={manyConstantsModel(7)} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));
    expect(screen.getByText('Param 0 (Constant)')).toBeTruthy();
    expect(screen.getByText('Param 5 (Constant)')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('Filter parameters…'), { target: { value: 'Param 3' } });
    expect(screen.getByText('Param 3 (Constant)')).toBeTruthy();
    expect(screen.queryByText('Param 0 (Constant)')).toBeNull();
  });

  test('a filter with no matches shows a message instead of an empty checklist', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={manyConstantsModel(7)} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));
    fireEvent.change(screen.getByPlaceholderText('Filter parameters…'), { target: { value: 'nonexistent' } });
    expect(screen.queryByText(/\(Constant\)/)).toBeNull();
    expect(screen.getByText(/No parameters match/)).toBeTruthy();
  });

  // Filtering out a row must not lose whatever include/value state it
  // already has — it's a display-only narrowing, not a reset. Also proves
  // the filtered-out row's value still makes it into the saved overrides.
  test('a param hidden by the filter keeps its checked/value state, and is still saved', async () => {
    getScenarios.mockResolvedValue({ data: [] });
    render(<ScenarioPanel model={manyConstantsModel(7)} modelId="m1" userId="u1" />);
    await waitFor(() => expect(screen.getByText('+ New Scenario')).toBeTruthy());
    fireEvent.click(screen.getByText('+ New Scenario'));
    fireEvent.change(screen.getByPlaceholderText('e.g. Aggressive expansion'), { target: { value: 'Hidden override' } });

    const row3 = screen.getByText('Param 3 (Constant)').closest('div');
    fireEvent.click(row3.querySelector('input[type="checkbox"]'));
    fireEvent.change(row3.querySelector('input[type="number"]'), { target: { value: '42' } });

    fireEvent.change(screen.getByPlaceholderText('Filter parameters…'), { target: { value: 'Param 0' } });
    expect(screen.queryByText('Param 3 (Constant)')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Filter parameters…'), { target: { value: '' } });

    fireEvent.click(screen.getByText('Save Scenario'));
    await waitFor(() => expect(createScenario).toHaveBeenCalled());
    expect(createScenario).toHaveBeenCalledWith('m1', 'u1', 'Hidden override', { c3: 42 }, '');
  });
});
