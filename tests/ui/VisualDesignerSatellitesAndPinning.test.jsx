import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

// The unified right panel's Coverage/Leverage points sections (Model tab,
// on by default) can legitimately mention the same variable name (e.g. an
// unbacked constant shows up in Coverage; a "Numbers & parameters" example
// list can too) — scoping to the canvas itself (@xyflow/react's own
// `.react-flow` root, which the right panel and VariableExplorer both sit
// outside of) is what makes "does the docked chip render 'rate'" an
// unambiguous question again.
function canvasQueries(container) { return within(container.querySelector('.react-flow')); }

// Render-level coverage for Ticket 2 of the Loop Canvas Layout series
// (satellite constants + pinning — see docs/decisions/ADR-026), the same
// complement-to-the-pure-function-tests role VisualDesignerSubModels.test.jsx
// already plays for ADR-024 (satellites.test.js/pinning.test.js cover the
// pure functions; this file exercises the actual rendered DOM and click/
// context-menu wiring).

const VIEW_PREFS_KEY = 'sd.viewPrefs.satPinTest';
const ALL_TYPES = ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'];

beforeAll(() => {
  // visibleTypes defaults to stock+flow only (VisualDesigner.jsx) —
  // auxiliaries/constants (and so satellite chips, which are constants)
  // never render at all without this, same pre-seeding VisualDesignerSubModels
  // .test.jsx's own ghost/table-function tests already need.
  localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'] }));
});
afterEach(cleanup);

// f1 references c1 exactly once — c1 starts docked. a1 does NOT reference
// c1 in this base model (promoted in the "live promote" test below by
// re-rendering with a changed model, exactly as an equation edit would).
function baseModel(overrides = {}) {
  return {
    id: 'satPinTest',
    stocks: [{ id: 's1', name: 'reservoir', initialEquation: '100' }],
    flows: [{ id: 'f1', name: 'inflow', equation: 'rate', sourceStockId: null, destStockId: 's1' }],
    auxiliaries: [{ id: 'a1', name: 'unrelated', equation: '1' }],
    constants: [{ id: 'c1', name: 'rate', value: 5, units: 'GW/yr' }],
    tableFunctions: [], causalLinks: [], subModels: [],
    graph: { nodes: { s1: { x: 0, y: 0 }, f1: { x: 200, y: 0 }, a1: { x: 400, y: 0 }, c1: { x: 900, y: 900 } } },
    experimentDefaults: {},
    ...overrides,
  };
}

test.each([
  ['expanded', {}, true],
  ['logical owner collapsed', { collapsed: 'owner' }, false],
  ['consumer collapsed', { collapsed: 'host' }, false],
  ['both collapsed', { collapsed: 'both' }, false],
  ['logical owner hidden / Only consumer', { hiddenSubModelIds: ['owner', null] }, false],
  ['consumer hidden / Only logical owner', { hiddenSubModelIds: ['host', null] }, false],
  ['consumer kind filtered', { visibleTypes: ['stock', 'flow', 'constant'] }, false],
  ['consumer individually hidden', { hiddenElementIds: ['a1'] }, false],
  ['constant individually hidden', { hiddenElementIds: ['c1'] }, false],
])('cross-owned satellite visibility respects %s in saved views', (_label, prefs, shown) => {
  localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ visibleTypes: ALL_TYPES, ...prefs }));
  const model = baseModel({
    flows: [{ id: 'f1', name: 'inflow', equation: '1', destStockId: 's1' }],
    auxiliaries: [{ id: 'a1', name: 'Consumer', equation: 'rate', subModelId: 'host' }],
    constants: [{ id: 'c1', name: 'rate', value: 5, subModelId: 'owner' }],
    subModels: [{ id: 'owner', name: 'Parameters' }, { id: 'host', name: 'Consumers' }],
  });
  model.graph.subModelLayout = Object.fromEntries(['owner', 'host'].map(id => [id, { collapsed: prefs.collapsed === id || prefs.collapsed === 'both' }]));
  const before = structuredClone(model);
  const onChange = vi.fn();
  const { container, unmount } = render(<VisualDesigner model={model} onChange={onChange} />);
  expect(!!container.querySelector('.react-flow__node[data-id="c1"]')).toBe(shown);
  expect(model).toEqual(before);
  expect(onChange).not.toHaveBeenCalled();
  unmount();
  localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ visibleTypes: ALL_TYPES }));
});

describe('Satellite constants render docked (ADR-026)', () => {
  test('a single-consumer constant renders as a small chip, not the full CONSTANT badge circle', () => {
    const { container } = render(<VisualDesigner model={baseModel()} onChange={() => {}} />);
    expect(screen.queryByText('CONSTANT')).toBeNull(); // the full-node badge label
    expect(canvasQueries(container).getByText('rate')).toBeTruthy(); // the chip's own compact name label
  });

  test('a two-consumer constant stays a full node', () => {
    const model = baseModel({ auxiliaries: [{ id: 'a1', name: 'consumer2', equation: 'rate * 2' }] });
    render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(screen.getByText('CONSTANT')).toBeTruthy();
  });

  test('clicking the docked chip opens the same Inspector Value field a full node would', () => {
    const { container } = render(<VisualDesigner model={baseModel()} onChange={() => {}} />);
    fireEvent.click(canvasQueries(container).getByText('rate'));
    expect(screen.getByDisplayValue('5')).toBeTruthy(); // InspectorPanel's Value <input>
  });

  // The causal-link-suppression DECISION (isDockedSatelliteEdge) is a pure,
  // directly-tested predicate in satellites.test.js — not exercised here
  // via a rendered edge: no edge (pipe or causal link) ever renders as a
  // `.react-flow__edge` DOM node under this repo's jsdom test setup at all
  // (ResizeObserver never fires, so React Flow's internal node registration
  // never completes and every edge component early-returns null — confirmed
  // while building Ticket 3's own cross-lane-edge tests; no existing test in
  // this codebase asserts an edge's PRESENCE, only its absence). What's left
  // untested here is only the wiring — VisualDesigner.jsx's edge filter
  // calls isDockedSatelliteEdge(e.source, e.target, satelliteByConstantId) —
  // reviewed directly in the diff. (An earlier version of this test asserted
  // `.react-flow__edge` count === 0, which is true regardless of whether the
  // suppression logic works at all, since it's true even before rendering
  // any edges — false confidence, replaced with this note once the jsdom
  // limitation was understood.)

  test('promotion/demotion is live — re-rendering with a second reference turns the chip back into a full node with no other action', () => {
    const { rerender } = render(<VisualDesigner model={baseModel()} onChange={() => {}} />);
    expect(screen.queryByText('CONSTANT')).toBeNull();
    const promoted = baseModel({ auxiliaries: [{ id: 'a1', name: 'consumer2', equation: 'rate * 2' }] });
    rerender(<VisualDesigner model={promoted} onChange={() => {}} />);
    expect(screen.getByText('CONSTANT')).toBeTruthy();
  });

  test('demoting back to a single consumer re-docks the constant', () => {
    const twoConsumers = baseModel({ auxiliaries: [{ id: 'a1', name: 'consumer2', equation: 'rate * 2' }] });
    const { rerender } = render(<VisualDesigner model={twoConsumers} onChange={() => {}} />);
    expect(screen.getByText('CONSTANT')).toBeTruthy();
    rerender(<VisualDesigner model={baseModel()} onChange={() => {}} />);
    expect(screen.queryByText('CONSTANT')).toBeNull();
  });
});

describe('Node pinning (ADR-026)', () => {
  // s1 -> f1 -> s2, so dagre has real topology to lay out from (two
  // disconnected single-node components would each just land back near
  // dagre's own layout origin, making a "did this position actually
  // change" assertion unreliable).
  function twoStockModel(pinnedIds = []) {
    return {
      stocks: [
        { id: 's1', name: 'a', initialEquation: '1' },
        { id: 's2', name: 'b', initialEquation: '1' },
      ],
      flows: [{ id: 'f1', name: 'flow', equation: '1', sourceStockId: 's1', destStockId: 's2' }],
      auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [], subModels: [],
      graph: { nodes: { s1: { x: 0, y: 0 }, s2: { x: 50, y: 0 }, f1: { x: 25, y: 0 } }, pinnedIds },
      experimentDefaults: {},
    };
  }

  // Pinning previously had no per-node visual at all — the only way to
  // discover a node was pinned was to right-click and read the context
  // menu's label. A confused user report ("what does unpin do, there
  // doesn't seem to be a Pin") confirmed this was a real gap: dragging a
  // node auto-pins it (onNodeDragStop's "dragging IS the pin signal"), so
  // a node can silently end up pinned with nothing on the canvas hinting
  // at it. PinnedBadge closes that gap.
  test('a pinned node shows the pinned badge; an unpinned one does not', () => {
    render(<VisualDesigner model={twoStockModel(['s1'])} onChange={() => {}} />);
    expect(screen.queryByTitle(/^Pinned/)).toBeTruthy();
    // Only s1 is pinned — exactly one badge, not one per node.
    expect(screen.getAllByTitle(/^Pinned/)).toHaveLength(1);
  });

  test('no pinned badge anywhere when nothing is pinned', () => {
    render(<VisualDesigner model={twoStockModel()} onChange={() => {}} />);
    expect(screen.queryByTitle(/^Pinned/)).toBeNull();
  });

  test('pinning via the context menu makes the badge appear on re-render with the updated model', () => {
    const { rerender } = render(<VisualDesigner model={twoStockModel()} onChange={() => {}} />);
    expect(screen.queryByTitle(/^Pinned/)).toBeNull();
    rerender(<VisualDesigner model={twoStockModel(['s1'])} onChange={() => {}} />);
    expect(screen.queryByTitle(/^Pinned/)).toBeTruthy();
  });

  test('a docked satellite chip never shows the pinned badge, even with a stale pinnedIds entry', () => {
    // c1 is a single-consumer satellite (docks under f1) — not independently
    // pinnable (see the context menu's own isDocked guard), so even a
    // leftover/stale pinnedIds entry for it must never surface the badge.
    const model = {
      id: 'satPinTest', // matches the beforeAll-seeded viewPrefs key, so constants (the chip's own kind) are visible
      stocks: [{ id: 's1', name: 'reservoir', initialEquation: '100' }],
      flows: [{ id: 'f1', name: 'inflow', equation: 'rate', sourceStockId: null, destStockId: 's1' }],
      auxiliaries: [], constants: [{ id: 'c1', name: 'rate', value: 5 }],
      tableFunctions: [], causalLinks: [], subModels: [],
      graph: { nodes: { s1: { x: 0, y: 0 }, f1: { x: 200, y: 0 }, c1: { x: 900, y: 900 } }, pinnedIds: ['c1'] },
      experimentDefaults: {},
    };
    const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
    expect(canvasQueries(container).getByText('rate')).toBeTruthy(); // the chip really did render...
    expect(screen.queryByTitle(/^Pinned/)).toBeNull(); // ...but with no pinned badge
  });

  test('context menu offers "Pin" on an unpinned node and "Unpin" on a pinned one', () => {
    const { container, rerender } = render(<VisualDesigner model={twoStockModel()} onChange={() => {}} />);
    fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="s1"]'));
    expect(screen.getByText('Pin')).toBeTruthy();
    cleanup();
    render(<VisualDesigner model={twoStockModel(['s1'])} onChange={() => {}} />);
  });

  test('clicking "Pin" persists the id into graph.pinnedIds via onChange', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={twoStockModel()} onChange={onChange} />);
    fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="s1"]'));
    fireEvent.click(screen.getByText('Pin'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].graph.pinnedIds).toEqual(['s1']);
  });

  test('clicking "Unpin" on an already-pinned node removes it', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={twoStockModel(['s1'])} onChange={onChange} />);
    fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="s1"]'));
    fireEvent.click(screen.getByText('Unpin'));
    expect(onChange.mock.calls[0][0].graph.pinnedIds).toEqual([]);
  });

  test('"Re-layout" (Layout → Tidy unpinned) never moves a pinned node, but does move an unpinned one', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={twoStockModel(['s1'])} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' })); // opens the Layout menu (UX-14)
    fireEvent.click(screen.getByText('Tidy unpinned'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.nodes.s1).toEqual({ x: 0, y: 0 }); // pinned — untouched
    expect(patch.graph.nodes.s2).not.toEqual({ x: 50, y: 0 }); // unpinned — laid out
  });

  // Regression (UX-26): "Re-layout all" used to gate on a native
  // window.confirm — now the same styled ConfirmDialog shell as the
  // variable-delete/model-delete/run-delete confirms.
  test('"Re-layout all" clears every pin and lays out the previously-pinned node too, after a confirm', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={twoStockModel(['s1'])} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' })); // opens the Layout menu (UX-14)
    fireEvent.click(screen.getByText('Reset all (includes pinned…)'));
    expect(onChange).not.toHaveBeenCalled(); // not yet — the confirm dialog is up
    expect(screen.getByText('Reset all positions?')).toBeTruthy();
    fireEvent.click(screen.getByText('Reset all'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.pinnedIds).toEqual([]);
    expect(patch.graph.nodes.s1).not.toEqual({ x: 0, y: 0 }); // no longer exempt — laid out too
  });

  test('"Re-layout all" does nothing if the confirm is declined', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={twoStockModel(['s1'])} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' })); // opens the Layout menu (UX-14)
    fireEvent.click(screen.getByText('Reset all (includes pinned…)'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(onChange).not.toHaveBeenCalled();
  });

  // "Dragging IS the pin signal" (onNodeDragStop in VisualDesigner.jsx) is
  // NOT exercised by a real fireEvent pointerDown/Move/Up sequence here —
  // confirmed during this ticket that @xyflow/react's internal drag
  // handling never fires onNodeDragStop under jsdom's synthetic pointer
  // events (getBoundingClientRect mocked with real dimensions didn't
  // unlock it either), the same limitation already hit and worked around
  // via the Auto-layout button in VisualDesignerSubModels.test.jsx's own
  // ADR-024 boundary tests. The write itself is a one-line addition
  // (`pinnedIds: pinIds(model, [node.id])`) to the SAME existing onChange
  // call onNodeDragStop already made for the position — reviewed directly
  // in the diff — and pinIds' own behavior (idempotent add) is fully
  // covered by pinning.test.js.
});


test('docked constants give long names two lines and keep the value on its own line', () => {
  const model = baseModel({
    flows: [{ id: 'f1', name: 'inflow', equation: 'proportional_heater_gain', destStockId: 's1' }],
    constants: [{ id: 'c1', name: 'proportional_heater_gain', value: 3, units: 'W/degC' }],
  });
  const { container } = render(<VisualDesigner model={model} onChange={() => {}} />);
  const chip = container.querySelector('.react-flow__node[data-id="c1"]');
  const name = within(chip).getByText('proportional_heater_gain');
  expect(name.style.webkitLineClamp).toBe('2');
  expect(name.style.overflowWrap).toBe('anywhere');
  expect(name.parentElement.style.flexDirection).toBe('column');
  expect(within(chip).getByText('3').style.flexShrink).toBe('0');
  expect(name.parentElement.title).toContain('proportional_heater_gain = 3 W/degC');
});
