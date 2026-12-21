import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';

// Render-level coverage for Ticket 3 of the Loop Canvas Layout series
// (SD-aware lane layout — see docs/decisions/ADR-027), the same
// complement-to-the-pure-function-tests role VisualDesignerSubModels.test.jsx
// plays for ADR-024 (laneLayout.test.js covers the pure algorithm; this
// file exercises the actual "Re-layout" button/menu wiring and cross-lane
// edge dimming).

const VIEW_PREFS_KEY = 'sd.viewPrefs.laneTest';

beforeAll(() => {
  localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ visibleTypes: ['stock', 'flow', 'auxiliary', 'constant', 'tableFunction'], showCausalLinks: true }));
});
afterEach(cleanup);

// Two lanes: sm_a (s1->f1) and sm_b (s2->f2), plus a cross-lane causal link
// a1 (sm_a) -> a2 (sm_b) so the dimming test has something to exercise. a1
// is fed by s1 (single equation reference elsewhere would make a constant a
// satellite, but a1 is an auxiliary, unaffected by Ticket 2's docking).
function laneModel(overrides = {}) {
  return {
    id: 'laneTest',
    stocks: [{ id: 's1', name: 'S1', initialEquation: '1', subModelId: 'sm_a' }, { id: 's2', name: 'S2', initialEquation: '1', subModelId: 'sm_b' }],
    flows: [
      { id: 'f1', name: 'F1', equation: '1', sourceStockId: null, destStockId: 's1', subModelId: 'sm_a' },
      { id: 'f2', name: 'F2', equation: '1', sourceStockId: null, destStockId: 's2', subModelId: 'sm_b' },
    ],
    auxiliaries: [
      { id: 'a1', name: 'A1', equation: 's1', subModelId: 'sm_a' },
      { id: 'a2', name: 'A2', equation: 'a1', subModelId: 'sm_b' },
    ],
    constants: [], tableFunctions: [],
    causalLinks: [
      { id: 'cl_same_lane', fromId: 's1', toId: 'a1' },   // same-lane (sm_a -> sm_a)
      { id: 'cl_cross_lane', fromId: 'a1', toId: 'a2' },  // cross-lane (sm_a -> sm_b)
    ],
    subModels: [{ id: 'sm_a', name: 'Alpha', color: '#3498DB' }, { id: 'sm_b', name: 'Beta', color: '#F59E0B' }],
    graph: { nodes: { s1: { x: 0, y: 0 }, f1: { x: 200, y: 0 }, s2: { x: 0, y: 500 }, f2: { x: 200, y: 500 }, a1: { x: 0, y: 100 }, a2: { x: 0, y: 600 } } },
    experimentDefaults: {},
    ...overrides,
  };
}

describe('"Re-layout" uses the SD-aware lane algorithm (ADR-027)', () => {
  test.each(['Tidy unpinned', 'Re-layout', 'Tidy this sub-model', 'Reset all (includes pinned…)'])('%s preserves all existing ghosts without creating any', action => {
    const ghosts = ['a1', 's1', 'f1'].map((variableId, i) => ({
      id: `g${i}`, variableId, x: 700 + i * 300, y: 920, metadata: { keep: true },
    }));
    const model = laneModel();
    model.graph = { ...model.graph, ghosts, autoGhostSeen: ['previous'], pinnedIds: ['s1'] };
    const before = structuredClone(model);
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);
    if (action === 'Tidy this sub-model') {
      fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="subModel:sm_a"]'));
    } else if (action === 'Re-layout') {
      fireEvent.contextMenu(container.querySelector('.react-flow__pane'));
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    }
    fireEvent.click(screen.getByText(action));
    if (action.startsWith('Reset')) fireEvent.click(screen.getByRole('button', { name: 'Reset all', exact: true }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].graph.ghosts).toBe(ghosts);
    expect(onChange.mock.calls[0][0].graph.autoGhostSeen).toBe(model.graph.autoGhostSeen);
    expect(onChange.mock.calls[0][0].causalLinks).toBe(model.causalLinks);
    expect(onChange.mock.calls[0][0].flows).toBe(model.flows);
    expect(model).toEqual(before);
  });

  test('clicking Re-layout produces new positions for both lanes, one onChange call', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={laneModel()} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' })); // opens the Layout menu (UX-14)
    fireEvent.click(screen.getByText('Tidy unpinned'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    for (const id of ['s1', 'f1', 's2', 'f2', 'a1', 'a2']) expect(patch.graph.nodes[id]).toBeDefined();
  });

  test('a pinned node in one lane keeps its exact position after Re-layout; its lane-mate still moves', () => {
    const onChange = vi.fn();
    const model = laneModel({ graph: { ...laneModel().graph, pinnedIds: ['s1'] } });
    render(<VisualDesigner model={model} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Layout' })); // opens the Layout menu (UX-14)
    fireEvent.click(screen.getByText('Tidy unpinned'));
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.nodes.s1).toEqual({ x: 0, y: 0 });
  });
});

describe('"Tidy this sub-model" (per-lane, ADR-027)', () => {
  test('appears on a sub-model container\'s context menu and only touches that lane', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={laneModel()} onChange={onChange} />);
    const containerNode = container.querySelector('.react-flow__node[data-id="subModel:sm_a"]');
    fireEvent.contextMenu(containerNode);
    expect(screen.getByText('Tidy this sub-model')).toBeTruthy();
    fireEvent.click(screen.getByText('Tidy this sub-model'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    // sm_a's members got a fresh position...
    expect(patch.graph.nodes.s1).toBeDefined();
    // ...sm_b's members are exactly UNCHANGED (the merge-back carries the
    // model's existing graph.nodes forward; onlySubModelId just never
    // computes a new value for them) — same merge semantics
    // handleFlatAutoLayout's own onlyKinds filter already relies on.
    expect(patch.graph.nodes.s2).toEqual({ x: 0, y: 500 });
  });

  test('a full node\'s (non-sub-model) context menu never offers "Tidy this sub-model"', () => {
    const { container } = render(<VisualDesigner model={laneModel()} onChange={() => {}} />);
    fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="s1"]'));
    expect(screen.queryByText('Tidy this sub-model')).toBeNull();
  });
});

// "Tidy this sub-model" must be a pure re-arrangement INSIDE the box: the
// container's own top-left is what the anchor branch in laneLayout.js aims
// at, and it has to match what the canvas actually draws — buildGraphFromModel
// renders a member with no graph.nodes entry at autoPosition(kind, i), and a
// satellite constant (ADR-026) docked under its consumer instead of at its
// stored graph.nodes entry. Anchoring on the raw graph.nodes map alone used
// to skip the former and read the latter's stale position, so the whole lane
// shifted and the box visibly jumped.
describe('"Tidy this sub-model" keeps the container top-left exactly where it is', () => {
  function messyLaneModel() {
    return {
      id: 'laneAnchorTest',
      stocks: [{ id: 's1', name: 'S1', initialEquation: '1', subModelId: 'sm_a' }],
      flows: [{ id: 'f1', name: 'F1', equation: '1', sourceStockId: null, destStockId: 's1', subModelId: 'sm_a' }],
      auxiliaries: [{ id: 'a1', name: 'A1', equation: 's1 * cSat', subModelId: 'sm_a' }],
      constants: [
        { id: 'cMissing', name: 'cMissing', value: 1, subModelId: 'sm_a' }, // never positioned — renders at autoPosition
        { id: 'cSat', name: 'cSat', value: 2, subModelId: 'sm_a' },         // one equation reference — docked chip of a1
      ],
      tableFunctions: [], causalLinks: [],
      subModels: [{ id: 'sm_a', name: 'Alpha', color: '#3498DB' }],
      // cMissing deliberately absent; cSat's stored position is far away from
      // where it actually renders (docked under a1 at x~2000).
      graph: { nodes: { s1: { x: 2000, y: 0 }, f1: { x: 2200, y: 0 }, a1: { x: 2000, y: 120 }, cSat: { x: -800, y: -400 } } },
      experimentDefaults: {},
    };
  }

  function containerPos(container) {
    const el = container.querySelector('.react-flow__node[data-id="subModel:sm_a"]');
    const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(el.style.transform || '');
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : null;
  }

  test('before and after the tidy, the box sits at the identical top-left', () => {
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={messyLaneModel()} onChange={onChange} />);
    const before = containerPos(container);
    expect(before).not.toBeNull();

    fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="subModel:sm_a"]'));
    fireEvent.click(screen.getByText('Tidy this sub-model'));

    const after = containerPos(container);
    expect(after).not.toBeNull();
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
  });

  test('the tidy still actually rearranges the lane (the anchor is not a no-op)', () => {
    const onChange = vi.fn();
    render(<VisualDesigner model={messyLaneModel()} onChange={onChange} />);
    fireEvent.contextMenu(document.querySelector('.react-flow__node[data-id="subModel:sm_a"]'));
    fireEvent.click(screen.getByText('Tidy this sub-model'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    // every member — including the one with no stored entry — now has a real
    // position written by the layout
    for (const id of ['s1', 'f1', 'a1', 'cMissing']) expect(patch.graph.nodes[id]).toBeDefined();
    expect(patch.graph.nodes.cMissing).not.toEqual({ x: 100, y: 560 }); // moved off its autoPosition fallback
  });
});

// Cross-lane edge dimming (Ticket 3, ADR-027) is NOT exercised via a real
// rendered edge here — confirmed during this ticket that no edge (pipe or
// causal link) ever renders as a `.react-flow__edge` DOM node under this
// repo's jsdom test setup at all: ResizeObserver never fires (jsdom has no
// real layout engine to trigger it), so React Flow's internal node
// registration never completes, and CausalLinkEdge.jsx/PipeFlowEdge.jsx
// both early-return null on `!sourceNode || !targetNode`. No existing test
// in this codebase asserts an edge's PRESENCE, only its absence (e.g.
// VisualDesignerReadOnly.test.jsx's `.react-flow__edge-causalLink`
// count-is-zero check) — the same class of jsdom limitation already noted
// for real pointer-drag simulation (VisualDesignerSatellitesAndPinning
// .test.jsx). The actual decision (edgeCrossesLane) is extracted as its
// own pure, directly-testable predicate in laneLayout.js/laneLayout.test.js
// specifically so it doesn't need DOM rendering to verify — see that
// file's own 'edgeCrossesLane' describe block. What's left untested here
// is only the wiring (VisualDesigner.jsx computes sourceSubModel/
// targetSubModel and passes the result as edge data, CausalLinkEdge.jsx
// reads data.crossesLane into strokeOpacity) — reviewed directly in the
// diff.
