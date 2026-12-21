import { describe, test, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { selectDiagram } from './viewMenuHelpers.js';

beforeAll(() => {
  // @xyflow/react measures nodes/viewport via ResizeObserver, which jsdom
  // doesn't implement — a no-op stub is enough for a drop-only test (no
  // real connection drag here, so none of VisualDesignerDropConnect.test.jsx's
  // other stubs -- DOMMatrix, elementFromPoint, offsetWidth/Height -- are
  // needed).
});
afterEach(cleanup);

// Bug fix: dragging an existing variable's row out of VariableExplorer used
// to silently create a brand-new, blank variable of that kind at the drop
// point instead of moving the one you dragged — VariableExplorer's
// onDragStart only ever put the row's KIND on the drag payload, never its
// id, so onDrop had no way to tell "place this exact variable" apart from
// "create a new one". Fixed by having VariableExplorer send a JSON
// {kind, id} payload and VisualDesigner's onDrop branch on whether it parses
// as one. NodePalette's own drag source is untouched (still a bare kind
// string), so it must keep creating new nodes exactly as before.
//
// onDrop/onDragOver are passed as extra props to <ReactFlow>, which spreads
// unrecognized props onto its own outer wrapper div (@xyflow/react's
// index.mjs: `jsx("div", { "data-testid": "rf__wrapper", ...rest, ... })`)
// — that's the real drop target, not .react-flow__pane (an inner element
// scoped to panning). rfInstance is never initialized in this jsdom
// environment (no ResizeObserver stub here), so onDrop's own
// `rfInstance ? ... : { x: 100, y: 100 }` fallback is what actually lands —
// asserted on below rather than mocked around.

function baseModel(overrides = {}) {
  return {
    stocks: [], flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
    graph: { nodes: {}, edges: [] },
    experimentDefaults: {},
    ...overrides,
  };
}

function wrapper(container) {
  return container.querySelector('[data-testid="rf__wrapper"]');
}

describe('VisualDesigner drag-to-place (VariableExplorer -> canvas)', () => {
  test('a {kind, id} JSON payload moves the existing variable to the drop point and creates no duplicate', () => {
    const onChange = vi.fn();
    const model = baseModel({ constants: [{ id: 'c1', name: 'rate', value: 5 }] });
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);

    fireEvent.drop(wrapper(container), { dataTransfer: { getData: () => JSON.stringify({ kind: 'constant', id: 'c1' }) } });

    expect(onChange).toHaveBeenCalledTimes(1);
    const patched = onChange.mock.calls[0][0];
    expect(patched.constants).toHaveLength(1); // still exactly one -- no duplicate minted
    expect(patched.constants[0].id).toBe('c1');
    expect(patched.constants[0].name).toBe('rate'); // untouched, not reset to a fresh default name
    expect(patched.graph.nodes.c1).toEqual({ x: 100, y: 100 }); // placed at the drop point
    expect(patched.graph.pinnedIds).toEqual(['c1']);
  });

  test('placing a stock/flow while Structure view is active writes into graph.structureNodes, not graph.nodes', () => {
    const onChange = vi.fn();
    const model = baseModel({
      stocks: [{ id: 's1', name: 'Population', initialEquation: '100' }],
      graph: { nodes: {}, structureNodes: { s1: { x: 0, y: 0 } }, edges: [] }, // pre-seeded, so Structure view is reachable
    });
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);

    // Switch to the Stocks & flows diagram via the View menu.
    selectDiagram('Stocks & flows');

    fireEvent.drop(wrapper(container), { dataTransfer: { getData: () => JSON.stringify({ kind: 'stock', id: 's1' }) } });

    expect(onChange).toHaveBeenCalled();
    const patched = onChange.mock.calls.at(-1)[0];
    expect(patched.graph.structureNodes.s1).toEqual({ x: 100, y: 100 });
    expect(patched.graph.structurePinnedIds).toEqual(['s1']);
    expect(patched.graph.pinnedIds).toBeUndefined();
  });

  test('a bare kind-string payload (NodePalette\'s format) still creates a new node exactly as before', () => {
    const onChange = vi.fn();
    const model = baseModel();
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);

    fireEvent.drop(wrapper(container), { dataTransfer: { getData: () => 'constant' } });

    expect(onChange).toHaveBeenCalledTimes(1);
    const patched = onChange.mock.calls[0][0];
    expect(patched.constants).toHaveLength(1); // one brand-new constant created
  });

  test('an unrecognized payload is a no-op', () => {
    const onChange = vi.fn();
    const model = baseModel();
    const { container } = render(<VisualDesigner model={model} onChange={onChange} />);

    fireEvent.drop(wrapper(container), { dataTransfer: { getData: () => '' } });

    expect(onChange).not.toHaveBeenCalled();
  });
});
