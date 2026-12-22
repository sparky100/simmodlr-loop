import { describe, test, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import RunControls from '../../src/ui/execute/RunControls.jsx';

afterEach(cleanup);

function renderControls(isMobile, overrides = {}) {
  return render(
    <RunControls
      status="idle" onRun={() => {}} onCancel={() => {}} validationErrors={[]}
      isMobile={isMobile}
      showSettings={false} onToggleSettings={() => {}}
      showRealityChecks={false} onToggleRealityChecks={() => {}}
      showSliders={false} onToggleSliders={() => {}}
      canSaveRun={false} onSaveRun={() => {}} runSaved={null}
      resolvedSeed={null}
      hasBaseline={false} showBaseline={false} onShowBaselineChange={() => {}}
      showViewToggle={false} view="Overlay" onViewChange={() => {}} viewOptions={[]}
      {...overrides}
    />
  );
}

describe('RunControls — Settings/Reality Checks toggle layout', () => {
  test('desktop: Settings and Reality Checks are directly visible, with no Goals toggle', () => {
    renderControls(false);
    expect(screen.getByRole('button', { name: /Settings/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Reality Checks/ })).toBeTruthy();
    // Goals editing now lives in At a glance's own "Edit goals" button.
    expect(screen.queryByRole('button', { name: /Goals/ })).toBeNull();
  });

  test('mobile: Settings/Reality Checks are buried in the ☰ menu', () => {
    renderControls(true);
    expect(screen.queryByRole('button', { name: /Settings/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reality Checks/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Goals/ })).toBeNull();
  });

  test('mobile: Settings/Reality Checks appear once the ☰ menu is opened', () => {
    renderControls(true);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: /Settings/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Reality Checks/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Goals/ })).toBeNull();
  });
});

describe('RunControls — compact phone layout', () => {
  const scenarios = [{ id: 's1', name: 'High demand' }];
  test('Run & Save, the scenario picker and Valid share one non-wrapping row', () => {
    renderControls(true, { scenarios, scenarioId: null, onScenarioChange: () => {} });
    const row = screen.getByTestId('run-main-row');
    expect(row.style.flexWrap).toBe('nowrap');
    expect(row.contains(screen.getByRole('button', { name: /Run & Save/ }))).toBe(true);
    expect(row.contains(screen.getByLabelText('Scenario to run'))).toBe(true);
    expect(row.textContent).toContain('Model valid');
    expect(row.contains(screen.getByRole('button', { name: 'Menu' }))).toBe(true);
  });

  test('Seed and Compare saved runs are not on the screen until the menu opens', () => {
    renderControls(true, { resolvedSeed: 42, modelId: 'm1', comparisonIds: new Set(), onToggleComparison: () => {} });
    expect(screen.queryByText('Seed: 42')).toBeNull();
    expect(screen.queryByText(/Compare saved runs/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByText('Seed: 42')).toBeTruthy();
    expect(screen.getByText(/Compare saved runs/)).toBeTruthy();
  });

  test('view modes and the extras share one scrolling row', () => {
    renderControls(true, { showViewToggle: true, view: 'Overlay', viewOptions: ['Overlay', 'Table'], phoneExtras: <button>EXTRA</button> });
    const row = screen.getByTestId('run-view-row');
    expect(row.style.flexWrap).toBe('nowrap');
    expect(row.style.overflowX).toBe('auto');
    expect(row.contains(screen.getByText('Overlay'))).toBe(true);
    expect(row.contains(screen.getByText('EXTRA'))).toBe(true);
    // The extras sit in a box that cannot shrink, so they never overlap.
    expect(screen.getByTestId('run-view-extras').style.flexShrink).toBe('0');
  });

  test('desktop keeps Seed and Compare in the toolbar', () => {
    renderControls(false, { resolvedSeed: 42 });
    expect(screen.getByText('Seed: 42')).toBeTruthy();
    expect(screen.getByText(/Compare saved runs/)).toBeTruthy();
    expect(screen.queryByTestId('run-main-row')).toBeNull();
  });
});

// 4E (FN-15): Reality Checks toggle sits beside Settings, same show/hide rules.
describe('RunControls — Reality Checks toggle (4E)', () => {
  test('desktop: Reality Checks is directly visible and calls onToggleRealityChecks', () => {
    const onToggle = vi.fn();
    renderControls(false, { onToggleRealityChecks: onToggle });
    const btn = screen.getByRole('button', { name: /Reality Checks/ });
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  test('mobile: Reality Checks is buried in the ☰ menu until opened', () => {
    renderControls(true);
    expect(screen.queryByRole('button', { name: /Reality Checks/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: /Reality Checks/ })).toBeTruthy();
  });
});

// The live-parameter sliders lost their own full-width header card —
// their toggle is now a "Parameters" button on the same row as Settings.
describe('RunControls — Parameters toggle', () => {
  test('desktop: Parameters sits on the settings row and calls onToggleSliders', () => {
    const onToggle = vi.fn();
    renderControls(false, { showSliders: false, onToggleSliders: onToggle });
    const btn = screen.getByRole('button', { name: /Parameters/ });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  test('desktop: aria-expanded follows showSliders', () => {
    renderControls(false, { showSliders: true });
    expect(screen.getByRole('button', { name: /Parameters/ }).getAttribute('aria-expanded')).toBe('true');
  });

  test('mobile: Parameters is in the ☰ menu alongside Settings', () => {
    renderControls(true);
    expect(screen.queryByRole('button', { name: /Parameters/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('button', { name: /Parameters/ })).toBeTruthy();
  });
});

// Regression (CR-16/UX-34): a failed run-record save used to show the same
// "✓ Run saved" text as a successful one — runSaved now distinguishes them.
describe('RunControls — run-save status', () => {
  test('runSaved=null shows neither the success nor the error indicator', () => {
    renderControls(false, { runSaved: null });
    expect(screen.queryByText(/Run saved/)).toBeNull();
    expect(screen.queryByText(/Couldn.t save run/)).toBeNull();
  });

  test("runSaved='saved' shows the success indicator", () => {
    renderControls(false, { runSaved: 'saved' });
    expect(screen.getByText('Run saved')).toBeTruthy();
    expect(screen.queryByText(/Couldn.t save run/)).toBeNull();
  });

  test("runSaved='error' shows a distinct failure indicator, never the success text", () => {
    renderControls(false, { runSaved: 'error' });
    expect(screen.getByText(/Couldn.t save run/)).toBeTruthy();
    expect(screen.queryByText('Run saved')).toBeNull();
  });
});

// The old standalone "Compare vs. previous run" toolbar checkbox is now
// the picker's pinned "Previous run" preset row — one widget for every way
// of comparing, instead of two adjacent controls doing overlapping jobs.
// Its predecessor's rules carry over: always discoverable (disabled with an
// explanatory tooltip until a second run exists, never hidden), and the
// PR #115 previous-non-slider-run semantics live untouched in ExecutePanel
// (this component only forwards hasBaseline/showBaseline/onShowBaselineChange).
describe('RunControls — "Previous run" preset inside the comparison picker', () => {
  function openPicker() {
    fireEvent.click(screen.getByText(/Compare saved runs|Comparing \d/));
  }

  test('present but disabled when there is no baseline yet', () => {
    renderControls(false, { hasBaseline: false, showBaseline: false });
    openPicker();
    const checkbox = screen.getByRole('checkbox', { name: /Previous run/ });
    expect(checkbox).toBeTruthy();
    expect(checkbox.disabled).toBe(true);
  });

  test('enabled and toggleable once a baseline exists', () => {
    const onShowBaselineChange = vi.fn();
    renderControls(false, { hasBaseline: true, showBaseline: false, onShowBaselineChange });
    openPicker();
    const checkbox = screen.getByRole('checkbox', { name: /Previous run/ });
    expect(checkbox.disabled).toBe(false);
    fireEvent.click(checkbox);
    expect(onShowBaselineChange).toHaveBeenCalledWith(true);
  });

  test('a checked preset counts in the trigger button\'s "Comparing N" label', () => {
    renderControls(false, { hasBaseline: true, showBaseline: true });
    expect(screen.getByText('Comparing 1 run ▾')).toBeTruthy();
  });

  test('the old standalone toolbar checkbox is gone', () => {
    renderControls(false, { hasBaseline: true, showBaseline: false });
    expect(screen.queryByText('Compare vs. previous run')).toBeNull();
  });
});

// 4A (FN-25, widened): the picker renders whenever EITHER half's props are
// supplied — saved-run comparison (modelId + comparisonIds) or the
// previous-run preset (onShowBaselineChange). renderControls' base props
// always include onShowBaselineChange, so the picker is present even for an
// unsaved model (its preset row still applies there); only stripping BOTH
// halves removes it.
describe('RunControls — comparison picker gating', () => {
  test('no picker at all when both the saved-run props and the preset callback are absent', () => {
    renderControls(false, { onShowBaselineChange: undefined });
    expect(screen.queryByText(/Compare saved runs/)).toBeNull();
  });

  test('the preset callback alone renders the picker (unsaved model keeps the previous-run affordance)', () => {
    renderControls(false); // base props: onShowBaselineChange set, no modelId/comparisonIds
    expect(screen.getByText('Compare saved runs ▾')).toBeTruthy();
  });

  test('the picker renders once modelId and comparisonIds are both supplied', () => {
    renderControls(false, { modelId: 'm1', comparisonIds: new Set(), onToggleComparison: () => {} });
    expect(screen.getByText('Compare saved runs ▾')).toBeTruthy();
  });
});

describe('RunControls — long runs', () => {
  test('while running, shows the progress and time left', () => {
    renderControls(false, { status: 'running', progress: { done: 2080, total: 8320, elapsedMs: 6000 } });
    expect(screen.getByRole('status').textContent).toBe('Step 2,080 of 8,320 · about 18 s left');
  });

  test('a quick run that has posted no progress shows nothing extra', () => {
    renderControls(false, { status: 'running', progress: null });
    expect(screen.queryByRole('status')).toBeNull();
  });

  test('before a heavy run, warns how long it will take', () => {
    renderControls(false, { costNote: { heavy: true, estimateMs: 25_000, text: 'details' } });
    expect(screen.getByText('Long run: about 25 s')).toBeTruthy();
  });

  test('no warning for a run that is not heavy', () => {
    renderControls(false, { costNote: { heavy: false, estimateMs: 50, text: 'details' } });
    expect(screen.queryByText(/Long run/)).toBeNull();
  });
});
