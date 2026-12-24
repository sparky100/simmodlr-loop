import { describe, test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import VisualDesigner, { structurePositionMapKey, seedStructureLayout } from '../../src/ui/visual-designer/VisualDesigner.jsx';
import { selectDiagram, currentDiagram, viewCheckbox, viewTrigger, openViewMenu } from './viewMenuHelpers.js';

beforeAll(() => {
  // @xyflow/react measures nodes via ResizeObserver, which jsdom doesn't
  // implement — a no-op stub is enough for a render-only smoke test.
});
afterEach(() => { cleanup(); localStorage.clear(); });

function setMobile(isMobile) {
  window.matchMedia = query => ({
    matches: query.includes('max-width') ? isMobile : false,
    media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
}

// One flow whose equation references a hidden auxiliary via an auto-synced
// causal link — enough to exercise both the stock/flow filter and the
// causal-link overlay without needing a full model. Mirrors the fixture in
// VisualDesignerReadOnly.test.jsx.
const model = {
  stocks: [{ id: 's1', name: 'reservoir', units: '', initialEquation: '100' }],
  flows: [{ id: 'f1', name: 'outflow', units: '', equation: 'reservoir * rate', sourceStockId: 's1', destStockId: null, biflow: false }],
  auxiliaries: [{ id: 'a1', name: 'rate', units: '', equation: '0.1' }],
  constants: [{ id: 'c1', name: 'cap', units: '', value: 200 }],
  tableFunctions: [], causalLinks: [{ id: 'cl1', fromId: 'a1', toId: 'f1', polarity: '+' }],
  graph: { nodes: {}, edges: [] },
  experimentDefaults: {},
};

// Same fixture, pre-seeded with an Amounts+Flows layout — used by tests
// that need to start from an already-seeded model rather than exercising
// the one-time seed itself.
const seededModel = {
  ...model,
  graph: { ...model.graph, structureNodes: { s1: { x: 10, y: 20 }, f1: { x: 210, y: 20 } } },
};

describe('structurePositionMapKey', () => {
  test('routes stock/flow drags to structureNodes only while Amounts+Flows view is active', () => {
    expect(structurePositionMapKey('stock', true)).toBe('structureNodes');
    expect(structurePositionMapKey('flow', true)).toBe('structureNodes');
    expect(structurePositionMapKey('stock', false)).toBe('nodes');
    expect(structurePositionMapKey('flow', false)).toBe('nodes');
  });

  test('every other kind always routes to nodes, even while active', () => {
    expect(structurePositionMapKey('auxiliary', true)).toBe('nodes');
    expect(structurePositionMapKey('constant', true)).toBe('nodes');
    expect(structurePositionMapKey('tableFunction', true)).toBe('nodes');
    expect(structurePositionMapKey('annotation', true)).toBe('nodes');
  });
});

describe('seedStructureLayout', () => {
  test('returns null when the model already has a structureNodes layout', () => {
    expect(seedStructureLayout(seededModel)).toBeNull();
  });

  test('returns null when the model has no stock or flow', () => {
    const empty = { stocks: [], flows: [], auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [], graph: {}, experimentDefaults: {} };
    expect(seedStructureLayout(empty)).toBeNull();
  });

  test('returns a position for every stock and flow on a fresh model', () => {
    const seeded = seedStructureLayout(model);
    expect(seeded).toBeTruthy();
    expect(Object.keys(seeded).sort()).toEqual(['f1', 's1']);
    expect(typeof seeded.s1.x).toBe('number');
    expect(typeof seeded.s1.y).toBe('number');
  });
});

// The Full / Stocks & flows diagram choice now lives in the canvas View menu
// (ViewMenu.jsx), alongside the kind checkboxes and overlays — see
// viewMenuHelpers.js for how these tests drive it.
describe('Design canvas Stocks & flows diagram (View menu)', () => {
  test('shows only stocks + flows, restoring exactly whatever per-kind visibility was set before, with no extra clicks', () => {
    setMobile(false);
    const { container } = render(<VisualDesigner model={seededModel} />);
    // Widen visibility to include Auxiliaries first, same as a user who'd
    // already opted into seeing them on canvas.
    fireEvent.click(viewCheckbox('Auxiliaries'));
    expect(container.textContent).toMatch(/AUX/);

    selectDiagram('Stocks & flows');
    expect(container.textContent).toMatch(/STOCK/);
    // 2G3: FlowNode has no "FLOW" text badge — assert via node id.
    expect(container.querySelector('.react-flow__node[data-id="f1"]')).toBeTruthy();
    expect(container.textContent).not.toMatch(/AUX/); // forced down to the backbone

    selectDiagram('Full'); // switch back
    expect(container.textContent).toMatch(/AUX/); // restored exactly, no extra clicks
  });

  // Regression guard for the "scattered layout" bug — a model that's NEVER
  // had this diagram opened (no graph.structureNodes yet) must auto-tidy the
  // first time, and that one-time tidy must persist via onChange.
  test('first switch to Stocks & flows on an unseeded model auto-tidies and persists via onChange exactly once', () => {
    setMobile(false);
    const scatteredModel = {
      ...model,
      graph: { nodes: { s1: { x: 0, y: 0 }, f1: { x: 4000, y: 4000 } }, edges: [] },
    };
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={scatteredModel} onChange={onChange} />);
    selectDiagram('Stocks & flows');
    expect(container.textContent).toMatch(/STOCK/);
    expect(container.querySelector('.react-flow__node[data-id="f1"]')).toBeTruthy();
    expect(onChange).toHaveBeenCalledTimes(1);
    const patched = onChange.mock.calls[0][0];
    expect(Object.keys(patched.graph.structureNodes).sort()).toEqual(['f1', 's1']);
    // The seed never touches graph.nodes — the Full diagram's own layout is
    // untouched by switching into Stocks & flows.
    expect(patched.graph.nodes).toEqual(scatteredModel.graph.nodes);
  });

  test('switching to Stocks & flows on an already-seeded model does not call onChange', () => {
    setMobile(false);
    const onChange = vi.fn();
    render(<VisualDesigner model={seededModel} onChange={onChange} />);
    selectDiagram('Stocks & flows');
    expect(onChange).not.toHaveBeenCalled();
  });

  test('does not force the causal-link overlay in Stocks & flows — it follows the View menu checkbox', () => {
    setMobile(false);
    render(<VisualDesigner model={seededModel} />);
    expect(viewCheckbox(/Causal links/).checked).toBe(true); // default on in Design
    fireEvent.click(viewCheckbox(/Causal links/)); // user turns it off
    selectDiagram('Stocks & flows');
    expect(viewCheckbox(/Causal links/).checked).toBe(false); // not forced on
    selectDiagram('Full');
    expect(viewCheckbox(/Causal links/).checked).toBe(false); // still whatever it already was
  });

  test('nodes are draggable in both diagrams — the Controls lock/unlock button stays visible', () => {
    setMobile(false);
    const { container } = render(<VisualDesigner model={seededModel} />);
    expect(container.querySelector('.react-flow__controls-interactive')).toBeTruthy();
    selectDiagram('Stocks & flows');
    expect(container.querySelector('.react-flow__controls-interactive')).toBeTruthy();
  });

  // User report: "when I switch to the run view diagram it takes the last
  // view I was on in design" — the readOnly Run diagram has the same View
  // menu and its own independent, per-model remembered settings.
  test('the View menu IS present and functional in readOnly Run', () => {
    setMobile(false);
    render(<VisualDesigner model={seededModel} readOnly />);
    expect(currentDiagram()).toBe('Stocks & flows'); // mirrors Design's default diagram
    selectDiagram('Full');
    expect(currentDiagram()).toBe('Full');
    selectDiagram('Stocks & flows');
    expect(currentDiagram()).toBe('Stocks & flows');
  });

  describe('readOnly Run shares Design\'s diagram/layout choice; other view prefs stay independent', () => {
    const idModel = { ...seededModel, id: 'm1' };

    test("switching the diagram in readOnly updates the shared choice so Design sees it too", () => {
      setMobile(false);
      const { unmount } = render(<VisualDesigner model={idModel} readOnly />);
      selectDiagram('Full');
      unmount();
      render(<VisualDesigner model={idModel} />);
      expect(currentDiagram()).toBe('Full');
    });

    test("switching Design's choice updates readOnly Run to the same diagram", () => {
      setMobile(false);
      const { unmount } = render(<VisualDesigner model={idModel} onChange={vi.fn()} />);
      selectDiagram('Stocks & flows');
      unmount();
      render(<VisualDesigner model={idModel} readOnly />);
      expect(currentDiagram()).toBe('Stocks & flows');
    });

    test('readOnly remembers its choice across remounts, per model (shared pref)', () => {
      setMobile(false);
      const { unmount } = render(<VisualDesigner model={idModel} readOnly />);
      selectDiagram('Full');
      unmount();
      render(<VisualDesigner model={idModel} readOnly />);
      expect(currentDiagram()).toBe('Full');
    });

    test('causal links and loop labels are independent between Design and Run too', () => {
      setMobile(false);
      const { unmount } = render(<VisualDesigner model={idModel} />);
      expect(viewCheckbox(/Causal links/).checked).toBe(true); // Design default
      fireEvent.click(viewCheckbox(/Causal links/)); // turn off in Design
      unmount();
      render(<VisualDesigner model={idModel} readOnly />);
      expect(viewCheckbox(/Causal links/).checked).toBe(true); // Run keeps its own pref
    });
  });

  test('in Stocks & flows the kind checkboxes are disabled; Full keeps its own kind choices', () => {
    setMobile(false);
    const { container } = render(<VisualDesigner model={seededModel} />);
    fireEvent.click(viewCheckbox('Auxiliaries'));
    selectDiagram('Stocks & flows');
    expect(viewCheckbox('Auxiliaries').disabled).toBe(true);
    expect(container.textContent).not.toMatch(/AUX/);
    selectDiagram('Full');
    expect(viewCheckbox('Auxiliaries').checked).toBe(true);
    expect(container.textContent).toMatch(/AUX/);
  });

  test('toggling causal links while in Stocks & flows stays there and reflects the click', () => {
    setMobile(false);
    render(<VisualDesigner model={seededModel} />);
    selectDiagram('Stocks & flows');
    fireEvent.click(viewCheckbox(/Causal links/)); // off (default is on)
    expect(viewCheckbox(/Causal links/).checked).toBe(false);
    expect(currentDiagram()).toBe('Stocks & flows'); // no jump back to Full
    fireEvent.click(viewCheckbox(/Causal links/)); // on
    expect(viewCheckbox(/Causal links/).checked).toBe(true);
    expect(currentDiagram()).toBe('Stocks & flows');
  });

  test('Stocks and Flows can never be hidden in the Full diagram', () => {
    setMobile(false);
    const { container } = render(<VisualDesigner model={seededModel} />);
    const stocks = viewCheckbox(/^Stocks/);
    expect(stocks.checked).toBe(true);
    expect(stocks.disabled).toBe(true);
    expect(container.textContent).toMatch(/STOCK/);
  });

  // On a phone the toolbar used to hold four buttons that wrapped into a
  // canvas-wide row and covered the Variable Explorer — now it's the single
  // View menu (plus Layout in Design), and the explorer stays usable.
  test('on mobile the toolbar is just View + Layout, and the explorer stays reachable', () => {
    setMobile(true);
    const { getByTitle, queryByRole } = render(<VisualDesigner model={seededModel} />);
    expect(queryByRole('group', { name: /canvas view/i })).toBeNull();
    expect(viewTrigger()).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Layout' })).toBeTruthy();
    fireEvent.click(getByTitle('Expand Variable Explorer'));
    expect(getByTitle('Collapse')).toBeTruthy();
  });
});

// User report: "I am in a stocks and flows view... I tidy the model, it
// moves its position." Every tidy entry point in this diagram must (a) write
// THIS diagram's layout map (graph.structureNodes — the Full map is only a
// fallback here, so writing graph.nodes either snapped back on rebuild or
// leaked Full positions into view) and (b) re-arrange in place: the drawn
// top-left of the tidied members is preserved exactly.
describe('Stocks & flows tidy writes structureNodes and keeps the diagram in place', () => {
  test('Layout → Tidy stocks & flows writes structureNodes, anchored at the drawn top-left; graph.nodes untouched', () => {
    setMobile(false);
    const onChange = vi.fn();
    render(<VisualDesigner model={seededModel} onChange={onChange} />);
    selectDiagram('Stocks & flows');
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(screen.getByText('Tidy stocks & flows'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(Object.keys(patch.graph.structureNodes).sort()).toEqual(['f1', 's1']);
    expect(patch.graph.nodes).toEqual(seededModel.graph.nodes);
    const min = {
      x: Math.min(patch.graph.structureNodes.s1.x, patch.graph.structureNodes.f1.x),
      y: Math.min(patch.graph.structureNodes.s1.y, patch.graph.structureNodes.f1.y),
    };
    expect(min.x).toBeCloseTo(10, 6);  // seeded at s1 (10, 20), f1 (210, 20)
    expect(min.y).toBeCloseTo(20, 6);
  });

  test('pane right-click → Re-layout writes structureNodes, not graph.nodes', () => {
    setMobile(false);
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={seededModel} onChange={onChange} />);
    selectDiagram('Stocks & flows');
    fireEvent.contextMenu(container.querySelector('.react-flow__pane'));
    fireEvent.click(screen.getByText('Re-layout'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(Object.keys(patch.graph.structureNodes).sort()).toEqual(['f1', 's1']);
    expect(patch.graph.nodes).toEqual(seededModel.graph.nodes);
  });

  test('sub-model right-click → Tidy this sub-model writes structureNodes for that lane only, anchored', () => {
    setMobile(false);
    const subModelFixture = {
      id: 'sfTidy',
      stocks: [
        { id: 'a1', name: 'a1', initialEquation: '1', subModelId: 'A' },
        { id: 'b1', name: 'b1', initialEquation: '1', subModelId: 'B' },
      ],
      flows: [
        { id: 'fa', name: 'fa', equation: '1', sourceStockId: null, destStockId: 'a1', subModelId: 'A' },
        { id: 'fb', name: 'fb', equation: '1', sourceStockId: null, destStockId: 'b1', subModelId: 'B' },
      ],
      auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
      subModels: [{ id: 'A', name: 'Lane A', color: '#3498DB' }, { id: 'B', name: 'Lane B', color: '#F59E0B' }],
      graph: {
        nodes: { a1: { x: 500, y: 500 }, b1: { x: 1500, y: 500 } },
        structureNodes: { a1: { x: 300, y: 300 }, fa: { x: 500, y: 300 }, b1: { x: 900, y: 800 }, fb: { x: 1100, y: 800 } },
      },
      experimentDefaults: {},
    };
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={subModelFixture} onChange={onChange} />);
    selectDiagram('Stocks & flows');
    fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="subModel:A"]'));
    fireEvent.click(screen.getByText('Tidy this sub-model'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    // lane A re-laid into structureNodes...
    expect(patch.graph.structureNodes.a1).toBeDefined();
    expect(patch.graph.structureNodes.fa).toBeDefined();
    // lane B untouched, Full map untouched (before the routing fix this
    // entry point called handleSDAwareLayout and wrote graph.nodes instead)
    expect(patch.graph.structureNodes.b1).toEqual({ x: 900, y: 800 });
    expect(patch.graph.structureNodes.fb).toEqual({ x: 1100, y: 800 });
    expect(patch.graph.nodes).toEqual(subModelFixture.graph.nodes);
    // anchored at lane A's drawn top-left (300, 300), re-arranged not moved
    expect(Math.min(patch.graph.structureNodes.a1.x, patch.graph.structureNodes.fa.x)).toBeCloseTo(300, 6);
    expect(Math.min(patch.graph.structureNodes.a1.y, patch.graph.structureNodes.fa.y)).toBeCloseTo(300, 6);
  });

  // User request: "tidy stocks and flows should unpin all in stock and flows
  // view and tidy". Every drag implicitly pins, so a tidy that honoured the
  // pins would leave hand-placed members exactly where they are.
  test('Layout → Tidy stocks & flows unpins every stock and flow in this view, then re-arranges', () => {
    setMobile(false);
    const pinnedModel = {
      ...seededModel,
      graph: { ...seededModel.graph, structurePinnedIds: ['s1', 'f1'] },
    };
    const onChange = vi.fn();
    render(<VisualDesigner model={pinnedModel} onChange={onChange} />);
    selectDiagram('Stocks & flows');
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    fireEvent.click(screen.getByText('Tidy stocks & flows'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    expect(patch.graph.structurePinnedIds).toEqual([]);            // all gone
    expect(Object.keys(patch.graph.structureNodes).sort()).toEqual(['f1', 's1']);
    expect(patch.graph.nodes).toEqual(seededModel.graph.nodes);    // Full untouched
  });

  // User request: "tidy sub model - should clear pins in the sub model and
  // tidy" — that lane only, so a neighbouring sub-model keeps both its pin
  // and its spot.
  test('Tidy this sub-model unpins that lane, re-arranging a member it was holding still', () => {
    setMobile(false);
    const laneModel = {
      id: 'sfPins',
      stocks: [
        { id: 'a1', name: 'a1', initialEquation: '1', subModelId: 'A' },
        { id: 'b1', name: 'b1', initialEquation: '1', subModelId: 'B' },
      ],
      flows: [{ id: 'fa', name: 'fa', equation: '1', sourceStockId: null, destStockId: 'a1', subModelId: 'A' }],
      auxiliaries: [], constants: [], tableFunctions: [], causalLinks: [],
      subModels: [{ id: 'A', name: 'Lane A', color: '#3498DB' }, { id: 'B', name: 'Lane B', color: '#F59E0B' }],
      graph: {
        nodes: {},
        structureNodes: { a1: { x: 300, y: 300 }, fa: { x: 300, y: 600 }, b1: { x: 900, y: 800 } },
        structurePinnedIds: ['fa', 'b1'],
      },
      experimentDefaults: {},
    };
    const onChange = vi.fn();
    const { container } = render(<VisualDesigner model={laneModel} onChange={onChange} />);
    selectDiagram('Stocks & flows');
    fireEvent.contextMenu(container.querySelector('.react-flow__node[data-id="subModel:A"]'));
    fireEvent.click(screen.getByText('Tidy this sub-model'));
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0][0];
    // lane A was unpinned, so the flow it had pinned is re-laid too...
    expect(patch.graph.structureNodes.fa).not.toEqual({ x: 300, y: 600 });
    // ...lane B keeps its pin, and its member keeps its exact spot.
    expect(patch.graph.structurePinnedIds).toEqual(['b1']);
    expect(patch.graph.structureNodes.b1).toEqual({ x: 900, y: 800 });
  });
});

describe('openOnStocksAndFlows (Design opens on Stocks & flows only by default)', () => {
  test('reopens on Full when this model last used Full', () => {
    setMobile(false);
    localStorage.setItem('sd.viewPrefs.sfDefault', JSON.stringify({ structureView: false }));
    render(<VisualDesigner model={{ ...seededModel, id: 'sfDefault' }} openOnStocksAndFlows />);
    expect(currentDiagram()).toBe('Full');
  });

  test('reopens on Stocks & flows when that was the last diagram, and by default', () => {
    setMobile(false);
    localStorage.setItem('sd.viewPrefs.sfDefault', JSON.stringify({ structureView: true }));
    const { unmount } = render(<VisualDesigner model={{ ...seededModel, id: 'sfDefault' }} openOnStocksAndFlows />);
    expect(currentDiagram()).toBe('Stocks & flows');
    unmount();
    localStorage.clear();
    render(<VisualDesigner model={{ ...seededModel, id: 'sfFresh' }} openOnStocksAndFlows />);
    expect(currentDiagram()).toBe('Stocks & flows');
  });

  test('without it, the last-used diagram is restored', () => {
    setMobile(false);
    localStorage.setItem('sd.viewPrefs.sfDefault', JSON.stringify({ structureView: false }));
    render(<VisualDesigner model={{ ...seededModel, id: 'sfDefault' }} />);
    expect(currentDiagram()).toBe('Full');
  });
});


describe('sub-model visibility preserves the selected diagram', () => {
  test.each(['Full', 'Stocks & flows'])('Only and Show all keep %s selected', diagram => {
    setMobile(false);
    const grouped = {
      ...seededModel,
      stocks: [{ ...seededModel.stocks[0], subModelId: 'sm1' }, { id: 's2', name: 'reserve', initialEquation: '0', subModelId: 'sm2' }],
      subModels: [{id:'sm1', name:'Supply', color:'#3498DB'}, {id:'sm2',name:'Demand',color:'#1ABC9C'}],
    };
    const onChange = vi.fn();
    render(<VisualDesigner model={grouped} onChange={onChange} />);
    selectDiagram(diagram);
    const menu = openViewMenu();
    fireEvent.click(menu.getByRole('button', {name:'Show only Supply'}));
    expect(currentDiagram()).toBe(diagram);
    expect(menu.getByLabelText('Demand').checked).toBe(false);
    fireEvent.click(menu.getByRole('button', {name:'Show all',exact:true}));
    expect(currentDiagram()).toBe(diagram);
    expect(menu.getByLabelText('Demand').checked).toBe(true);
  });
});
