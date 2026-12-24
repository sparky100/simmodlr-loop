import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import HistoryPanel, { groupRunsByDay } from '../../src/ui/execute/HistoryPanel.jsx';

vi.mock('../../src/db/models.js', () => ({
  getRuns: vi.fn(),
  getRun: vi.fn(() => Promise.resolve({ data: null })),
  deleteRun: vi.fn(),
  updateRun: vi.fn(() => Promise.resolve({})),
}));
import { getRuns, getRun, deleteRun, updateRun } from '../../src/db/models.js';
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const modelSnapshot = {
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: { outputVariables: ['s1'] },
};

function makeRun(overrides) {
  return {
    id: 'run1', run_label: 'Test run', run_at: new Date().toISOString(),
    engine_version: '0.1.0', base_seed: 42,
    experiment_config: { integrationMethod: 'rk4', dt: 0.25, stopTime: 2 },
    ...overrides,
  };
}

// E: the run label used to be plain text (screen.getByText('Test run'))
// but is now an inline-editable <input> (E's rename feature) — every
// existing assertion below that used to match it by text now matches by
// display value instead. This IS the regression surface: an input's value
// is invisible to getByText by design, so this swap is itself evidence the
// rename feature actually replaced the old static text, not just added to
// it.
describe('HistoryPanel list view', () => {
  test('renders runs and calls onSelectRun when View is clicked', async () => {
    const run = makeRun();
    getRuns.mockResolvedValue({ data: [run] });
    const onSelectRun = vi.fn();
    render(<HistoryPanel modelId="m1" model={modelSnapshot} onSelectRun={onSelectRun} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByText('View'));
    expect(onSelectRun).toHaveBeenCalledWith('run1');
  });

  test('filters runs by label, seed, or method', async () => {
    getRuns.mockResolvedValue({ data: [makeRun(), makeRun({ id: 'run2', run_label: 'Other run', base_seed: 99 })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByDisplayValue('Other run')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/Filter by label/), { target: { value: 'Other' } });
    expect(screen.queryByDisplayValue('Test run')).toBeNull();
    expect(screen.getByDisplayValue('Other run')).toBeTruthy();
  });

  // Regression (UX-26): run deletion used to go through a native
  // window.confirm — now the same styled ConfirmDialog shell as variable
  // and model deletes.
  test('selects and deletes runs, via a styled confirm dialog', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    deleteRun.mockResolvedValue({});
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByRole('checkbox', { name: /Select all/i }));
    fireEvent.click(screen.getByText(/Delete 1 selected/));
    expect(deleteRun).not.toHaveBeenCalled();
    expect(screen.getByText('Delete run records?')).toBeTruthy();
    fireEvent.click(screen.getByText('Delete'));
    expect(deleteRun).toHaveBeenCalledWith('run1');
  });

  test('a refused delete keeps the run listed and says so', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    deleteRun.mockResolvedValue({ error: { message: 'permission denied' } });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByRole('checkbox', { name: /Select all/i }));
    fireEvent.click(screen.getByText(/Delete 1 selected/));
    fireEvent.click(screen.getByText('Delete'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Could not delete 1 of 1 run.*permission denied/);
    expect(screen.getByDisplayValue('Test run')).toBeTruthy();
  });

  test('a refused archive says so instead of failing silently', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    updateRun.mockResolvedValueOnce({ error: { message: 'permission denied' } });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByRole('button', { name: /archive/i }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Could not archive the run/);
    expect(screen.getByDisplayValue('Test run')).toBeTruthy();
  });

  test('cancelling the confirm dialog deletes nothing', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByRole('checkbox', { name: /Select all/i }));
    fireEvent.click(screen.getByText(/Delete 1 selected/));
    fireEvent.click(screen.getByText('Cancel'));
    expect(deleteRun).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Test run')).toBeTruthy();
  });

  test('shows empty state when there are no runs', async () => {
    getRuns.mockResolvedValue({ data: [] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByText(/No runs yet/);
  });
});

// E: inline rename — mirrors VersionHistoryPanel.jsx's onBlur-commit input
// pattern. Root cause this addresses: every run auto-names itself
// "<model name> — <date> — <seed>", so an unrenamed model's history reads
// as a wall of near-identical rows differing only by a meaningless seed.
describe('HistoryPanel — inline rename', () => {
  test('editing a row\'s name and blurring calls updateRun and updates the displayed value without a full refetch', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    const input = await screen.findByDisplayValue('Test run');
    fireEvent.change(input, { target: { value: 'Aggressive growth' } });
    fireEvent.blur(input);
    expect(updateRun).toHaveBeenCalledWith('run1', { run_label: 'Aggressive growth' });
    expect(getRuns).toHaveBeenCalledTimes(1); // no refetch — optimistic local update only
    expect(screen.getByDisplayValue('Aggressive growth')).toBeTruthy();
  });

  test('blurring with an unchanged value does not call updateRun', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    const input = await screen.findByDisplayValue('Test run');
    fireEvent.blur(input);
    expect(updateRun).not.toHaveBeenCalled();
  });

  test('blurring with a blank value does not call updateRun (keeps the previous name rather than clearing it)', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    const input = await screen.findByDisplayValue('Test run');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.blur(input);
    expect(updateRun).not.toHaveBeenCalled();
  });

  // Regression: a run selected for comparison before being renamed here
  // kept showing its stale label in the Run tab's overlay/table/export
  // (ModelDetail.runComparison.test.jsx covers the cache side of this) --
  // handleRename must tell the shared runComparison cache about the new
  // name too, via this optional prop.
  test('a successful rename also calls onRunPatched with the new run_label', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    const onRunPatched = vi.fn();
    render(<HistoryPanel modelId="m1" model={modelSnapshot} onRunPatched={onRunPatched} />);
    const input = await screen.findByDisplayValue('Test run');
    fireEvent.change(input, { target: { value: 'Aggressive growth' } });
    fireEvent.blur(input);
    // handleRename awaits updateRun before calling onRunPatched, so it
    // lands a tick after the synchronous updateRun call itself.
    await waitFor(() => expect(onRunPatched).toHaveBeenCalledWith('run1', { run_label: 'Aggressive growth' }));
  });

  test('an unchanged/blank blur (no updateRun call) does not call onRunPatched either', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    const onRunPatched = vi.fn();
    render(<HistoryPanel modelId="m1" model={modelSnapshot} onRunPatched={onRunPatched} />);
    const input = await screen.findByDisplayValue('Test run');
    fireEvent.blur(input);
    expect(onRunPatched).not.toHaveBeenCalled();
  });

  test('renaming without an onRunPatched prop (standalone HistoryPanel) does not throw', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    const input = await screen.findByDisplayValue('Test run');
    fireEvent.change(input, { target: { value: 'Aggressive growth' } });
    fireEvent.blur(input);
    expect(updateRun).toHaveBeenCalledWith('run1', { run_label: 'Aggressive growth' });
  });
});

describe('groupRunsByDay', () => {
  test('consecutive same-day runs merge into one group, in arrival order', () => {
    const groups = groupRunsByDay([
      { id: 'a', run_at: '2026-01-01T09:00:00Z' },
      { id: 'b', run_at: '2026-01-01T21:00:00Z' },
      { id: 'c', run_at: '2020-06-15T12:00:00Z' },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].runs.map(r => r.id)).toEqual(['a', 'b']);
    expect(groups[1].runs.map(r => r.id)).toEqual(['c']);
  });

  test('non-consecutive runs on the same calendar day (list not sorted) do NOT merge — grouping is order-based, not a second sort', () => {
    const groups = groupRunsByDay([
      { id: 'a', run_at: '2020-06-15T09:00:00Z' },
      { id: 'b', run_at: '2020-06-16T09:00:00Z' },
      { id: 'c', run_at: '2020-06-15T21:00:00Z' },
    ]);
    expect(groups).toHaveLength(3);
  });

  test('an empty list returns no groups', () => {
    expect(groupRunsByDay([])).toEqual([]);
  });

  test('today\'s runs are labeled "Today"', () => {
    const groups = groupRunsByDay([{ id: 'a', run_at: new Date().toISOString() }]);
    expect(groups[0].dayLabel).toBe('Today');
  });
});

// E: day grouping — replaces repeating the date in every row's subtitle
// with one header per calendar day.
describe('HistoryPanel — day grouping', () => {
  test('two runs on different calendar days render two date headers', async () => {
    const today = new Date().toISOString();
    const longAgo = new Date('2020-01-01T12:00:00Z').toISOString();
    getRuns.mockResolvedValue({
      data: [
        makeRun({ id: 'run1', run_label: 'Today\'s run', run_at: today }),
        makeRun({ id: 'run2', run_label: 'Old run', run_at: longAgo }),
      ],
    });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Today\'s run');
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText(new Date(longAgo).toLocaleDateString())).toBeTruthy();
  });

  test('two runs on the same day render only one header for the pair', async () => {
    const morning = new Date();
    morning.setHours(9, 0, 0, 0);
    const evening = new Date();
    evening.setHours(21, 0, 0, 0);
    getRuns.mockResolvedValue({
      data: [
        makeRun({ id: 'run1', run_label: 'Evening run', run_at: evening.toISOString() }),
        makeRun({ id: 'run2', run_label: 'Morning run', run_at: morning.toISOString() }),
      ],
    });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Evening run');
    expect(screen.getAllByText('Today')).toHaveLength(1);
  });
});

// 4A (FN-25, widened): the row-level "Compare" affordance is opt-in via
// props — omitted entirely (as every test above does) when the caller
// doesn't wire comparisonIds/onToggleCompare, so HistoryPanel used
// standalone is unaffected.
describe('HistoryPanel — Compare affordance', () => {
  test('no Compare button renders when comparisonIds/onToggleCompare are omitted', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.queryByText('Compare')).toBeNull();
  });

  test('clicking Compare calls onToggleCompare with the run id', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    const onToggleCompare = vi.fn();
    render(<HistoryPanel modelId="m1" model={modelSnapshot} comparisonIds={new Set()} onToggleCompare={onToggleCompare} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByText('Compare'));
    expect(onToggleCompare).toHaveBeenCalledWith('run1');
  });

  test('a run already in the comparison set shows the active "Comparing ✓" state', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} comparisonIds={new Set(['run1'])} onToggleCompare={vi.fn()} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('Comparing ✓')).toBeTruthy();
    expect(screen.queryByText('Compare')).toBeNull();
  });
});

// User report: "not too intuitive" — Compare's target (the run open in
// Summary) and View's relationship to it weren't visible anywhere on this
// list. `viewingRunId` (from ResultsShell's own selectedRunId) fixes that.
describe('HistoryPanel — viewingRunId', () => {
  test('the row matching viewingRunId shows a "Viewing" indicator instead of a View button, and no Compare button', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} onSelectRun={vi.fn()} comparisonIds={new Set()} onToggleCompare={vi.fn()} viewingRunId="run1" />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('Viewing')).toBeTruthy();
    expect(screen.queryByText('View')).toBeNull();
    expect(screen.queryByText('Compare')).toBeNull();
  });

  test('every other row still shows View and Compare as normal', async () => {
    getRuns.mockResolvedValue({ data: [makeRun(), makeRun({ id: 'run2', run_label: 'Other run' })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} onSelectRun={vi.fn()} comparisonIds={new Set()} onToggleCompare={vi.fn()} viewingRunId="run1" />);
    await screen.findByDisplayValue('Other run');
    expect(screen.getAllByText('View')).toHaveLength(1); // only run2's
    expect(screen.getAllByText('Compare')).toHaveLength(1); // only run2's
  });

  test('the caption above the list names the run being viewed', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} comparisonIds={new Set()} onToggleCompare={vi.fn()} viewingRunId="run1" />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('Test run', { selector: 'strong' })).toBeTruthy();
  });

  test('with no viewingRunId, every row still shows View and Compare (backward compatible)', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} onSelectRun={vi.fn()} comparisonIds={new Set()} onToggleCompare={vi.fn()} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('View')).toBeTruthy();
    expect(screen.getByText('Compare')).toBeTruthy();
    expect(screen.queryByText('Viewing')).toBeNull();
  });
});

// E follow-up: source badge, wired to the experiment_config.sourceType
// marker section C's saveSliderRun now sets — not a run_label prefix, so
// it survives an inline rename and isn't fooled by a user naming their own
// run "Slider test".
describe('HistoryPanel — slider-source badge', () => {
  test('a run whose experiment_config.sourceType is "slider" shows the badge', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ experiment_config: { integrationMethod: 'rk4', dt: 0.25, sourceType: 'slider' } })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('Slider')).toBeTruthy();
  });

  test('an ordinary run (no sourceType) shows no badge at all', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.queryByText('Slider')).toBeNull();
  });

  // Regression: an OLD run saved before this marker existed must not
  // crash or misrender — falls back to 'run' (no badge), not 'undefined'.
  test('an older run predating the sourceType marker falls back gracefully — no crash, no badge', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ experiment_config: { integrationMethod: 'rk4', dt: 0.25 } })] });
    expect(() => render(<HistoryPanel modelId="m1" model={modelSnapshot} />)).not.toThrow();
    await screen.findByDisplayValue('Test run');
    expect(screen.queryByText('Slider')).toBeNull();
  });

  test('renaming a slider-sourced run to a name with no "Slider" in it at all keeps the badge — it does not depend on the label text', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ experiment_config: { integrationMethod: 'rk4', dt: 0.25, sourceType: 'slider' } })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    const input = await screen.findByDisplayValue('Test run');
    fireEvent.change(input, { target: { value: 'Aggressive growth' } });
    fireEvent.blur(input);
    expect(screen.getByText('Slider')).toBeTruthy();
  });
});

// Scenarios: save with parameters, editable, described, full results canvas
// — a run saved from "Run & Save Comparison" (ScenarioPanel's
// persistComparisonRuns) gets a "Scenario" badge, same convention as the
// Slider badge above.
describe('HistoryPanel — scenario-source badge', () => {
  test('a run whose experiment_config.sourceType is "scenario" shows the badge', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ experiment_config: { integrationMethod: 'rk4', dt: 0.25, sourceType: 'scenario', scenarioId: 'sc1' } })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('Scenario')).toBeTruthy();
  });

  // The baseline variant of a comparison is also sourceType: 'scenario',
  // but has no scenarioId — still gets the badge (it's provenance from a
  // Scenario comparison run either way).
  test('the baseline variant (sourceType: scenario, no scenarioId) also shows the badge', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ experiment_config: { integrationMethod: 'rk4', dt: 0.25, sourceType: 'scenario' } })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('Scenario')).toBeTruthy();
  });

  test('an ordinary run shows neither the Slider nor the Scenario badge', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.queryByText('Slider')).toBeNull();
    expect(screen.queryByText('Scenario')).toBeNull();
  });
});

// ── Phase 0 (CA-17): the run record's own fields ──────────────────────────────
// sd_runs.notes and sd_runs.archived have existed in the schema since the
// table was created, and nothing ever wrote them: every run's note was the
// empty string and archiving was impossible. These are the affordances for
// them, plus the pagination that stops a long history being silently
// truncated at 50 rows.

describe('HistoryPanel — run notes', () => {
  test('the Note button opens an editor for the run', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByText('Note'));
    expect(screen.getByLabelText('Note for Test run')).toBeTruthy();
  });

  test('typing a note and blurring saves it', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByText('Note'));
    const note = screen.getByLabelText('Note for Test run');
    fireEvent.change(note, { target: { value: 'high-growth case for the board pack' } });
    fireEvent.blur(note);
    await waitFor(() => expect(updateRun).toHaveBeenCalledWith('run1', { notes: 'high-growth case for the board pack' }));
  });

  test('an existing note is shown on the row without opening anything', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ notes: 'baseline for the comparison' })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('baseline for the comparison')).toBeTruthy();
  });

  test('a note is searchable from the filter box', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ notes: 'board pack' }), makeRun({ id: 'run2', run_label: 'Other run' })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.change(screen.getByPlaceholderText(/Filter by label/), { target: { value: 'board pack' } });
    expect(screen.queryByDisplayValue('Other run')).toBeNull();
    expect(screen.getByDisplayValue('Test run')).toBeTruthy();
  });
});

describe('HistoryPanel — archive', () => {
  test('archiving a run writes archived: true and hides it from the list', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByText('Archive'));
    await waitFor(() => expect(updateRun).toHaveBeenCalledWith('run1', { archived: true }));
    expect(screen.queryByDisplayValue('Test run')).toBeNull();
  });

  test('archived runs are hidden by default and can be shown again', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ archived: true })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByText(/All 1 run is archived/);
    fireEvent.click(screen.getByText('Show archived (1)'));
    expect(await screen.findByDisplayValue('Test run')).toBeTruthy();
  });

  test('an archived run offers to be brought back', async () => {
    getRuns.mockResolvedValue({ data: [makeRun({ archived: true })] });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    fireEvent.click(await screen.findByText('Show archived (1)'));
    fireEvent.click(screen.getByText('Unarchive'));
    await waitFor(() => expect(updateRun).toHaveBeenCalledWith('run1', { archived: false }));
  });
});

describe('HistoryPanel — pagination', () => {
  test('the heading says how many of the total are loaded', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()], count: 212 });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.getByText('Run History (1 of 212)')).toBeTruthy();
  });

  test('"Show more" loads the next page and appends it', async () => {
    getRuns
      .mockResolvedValueOnce({ data: [makeRun()], count: 2 })
      .mockResolvedValueOnce({ data: [makeRun({ id: 'run2', run_label: 'Second page' })], count: 2 });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getByText(/Show more/));
    expect(await screen.findByDisplayValue('Second page')).toBeTruthy();
    // The second page is appended, not swapped in.
    expect(screen.getByDisplayValue('Test run')).toBeTruthy();
  });

  test('no "Show more" button when every run is already loaded', async () => {
    getRuns.mockResolvedValue({ data: [makeRun()], count: 1 });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    expect(screen.queryByText(/Show more/)).toBeNull();
  });
});

describe('HistoryPanel — Reproduce', () => {
  test('the Reproduce button opens the reproduction dialog for that run', async () => {
    getRuns.mockResolvedValue({ data: [makeRun(), makeRun({ id: 'run2', run_label: 'Other run' })] });
    getRun.mockResolvedValue({ data: null });
    render(<HistoryPanel modelId="m1" model={modelSnapshot} />);
    await screen.findByDisplayValue('Test run');
    fireEvent.click(screen.getAllByText('Reproduce')[1]);
    expect(await screen.findByText('Reproduce: Other run')).toBeTruthy();
  });
});
