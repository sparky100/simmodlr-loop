import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import VisualDesigner, { withFoldOverride } from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { openViewMenu } from './viewMenuHelpers.js';

// Option A (ADR-024 amendment): a read-only canvas (Run/Results diagram,
// Dominance and Describe previews) may open and close sub-models for itself.
// The model's `graph.subModelLayout` stays the author's default and Design
// still writes it; a Run open/collapse is a per-surface override, saved with
// that surface's view prefs, so reviewing a run never edits the model.
afterEach(() => { cleanup(); localStorage.clear(); });

const RUN_PREFS = 'sd.runViewPrefs.runFoldTest';
const DESIGN_PREFS = 'sd.viewPrefs.runFoldTest';

const runPrefs = () => JSON.parse(localStorage.getItem(RUN_PREFS) || 'null');

function model(overrides = {}) {
  return {
    id: 'runFoldTest',
    stocks: [
      { id: 's1', name: 'S1', initialEquation: '1', subModelId: 'sm1' },
      { id: 's2', name: 'S2', initialEquation: '1' },
    ],
    flows: [{ id: 'f1', name: 'F1', equation: '1', sourceStockId: null, destStockId: 's1', subModelId: 'sm1' }],
    auxiliaries: [{ id: 'a1', name: 'A1', equation: 's1', subModelId: 'sm1' }],
    constants: [], tableFunctions: [], causalLinks: [], outputGroups: [],
    subModels: [{ id: 'sm1', name: 'Alpha', color: '#3498DB' }],
    graph: {
      nodes: { s1: { x: 0, y: 0 }, s2: { x: 400, y: 0 }, f1: { x: 200, y: 0 }, a1: { x: 0, y: 120 } },
      subModelLayout: { sm1: { collapsed: true } },
    },
    experimentDefaults: {},
    ...overrides,
  };
}

const nodeById = (container, id) => container.querySelector(`.react-flow__node[data-id="${id}"]`);

describe('withFoldOverride', () => {
  test('no override leaves the model untouched, and a fold only patches that sub-model', () => {
    const original = model();
    expect(withFoldOverride(original, {})).toBe(original);
    const opened = withFoldOverride(original, { sm1: false });
    expect(opened).not.toBe(original);
    expect(opened.graph.subModelLayout.sm1.collapsed).toBe(false);
    // The model's own fold state is untouched (and so is every other graph key).
    expect(original.graph.subModelLayout.sm1.collapsed).toBe(true);
    expect(opened.stocks).toBe(original.stocks);
    expect(opened.graph.nodes).toBe(original.graph.nodes);
  });
});

describe('read-only canvas sub-model folds', () => {
  test('opening a collapsed box shows its members without editing the model', () => {
    const onChange = vi.fn();
    const { container, unmount } = render(<VisualDesigner model={model()} readOnly onChange={onChange} />);
    // The model says folded, so the author's default applies on open.
    expect(nodeById(container, 's1')).toBeNull();
    const group = nodeById(container, 'subModel:sm1');
    fireEvent.click(within(group).getByTitle('Expand sub-model'));

    expect(onChange).not.toHaveBeenCalled();
    expect(nodeById(container, 's1')).not.toBeNull();
    expect(nodeById(container, 'f1')).not.toBeNull();
    // Saved to the RUN surface only; Design's bundle is untouched.
    expect(runPrefs().subModelFoldOverride).toEqual({ sm1: false });
    expect(localStorage.getItem(DESIGN_PREFS)).toBeNull();

    // And it survives a remount, so switching tabs or re-opening the run
    // does not fold it again.
    unmount();
    const remounted = render(<VisualDesigner model={model()} readOnly />);
    expect(nodeById(remounted.container, 's1')).not.toBeNull();
  });

  test('closing an expanded box is a Run override too', () => {
    localStorage.setItem(RUN_PREFS, JSON.stringify({ subModelFoldOverride: { sm1: false } }));
    const { container } = render(<VisualDesigner model={model()} readOnly />);
    expect(nodeById(container, 's1')).not.toBeNull();
    fireEvent.click(within(nodeById(container, 'subModel:sm1')).getByTitle('Collapse sub-model'));
    expect(nodeById(container, 's1')).toBeNull();
    expect(runPrefs().subModelFoldOverride).toEqual({ sm1: true });
  });

  test('Design still writes the fold into the model, and keeps no Run override', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={model()} onChange={onChange} />);
    fireEvent.click(within(nodeById(container, 'subModel:sm1')).getByTitle('Expand sub-model'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0][0];
    expect(updated.graph.subModelLayout.sm1.collapsed).toBe(false);
    expect((runPrefs()?.subModelFoldOverride) ?? {}).toEqual({});
  });

  test('focusing a variable inside a collapsed sub-model opens its box', () => {
    const { container } = render(<VisualDesigner model={model()} readOnly />);
    expect(nodeById(container, 's1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open S1 details' }));
    expect(nodeById(container, 's1')).not.toBeNull();
    expect(runPrefs().subModelFoldOverride).toEqual({ sm1: false });
  });

  test('"Use Design\'s folds" resets the surface to the author\'s fold state', () => {
    localStorage.setItem(RUN_PREFS, JSON.stringify({ subModelFoldOverride: { sm1: false } }));
    const { container } = render(<VisualDesigner model={model()} readOnly />);
    expect(nodeById(container, 's1')).not.toBeNull();
    const menu = openViewMenu();
    fireEvent.click(menu.getByRole('button', { name: "Use Design's folds" }));
    expect(nodeById(container, 's1')).toBeNull();
    expect(runPrefs().subModelFoldOverride).toEqual({});
  });
});
